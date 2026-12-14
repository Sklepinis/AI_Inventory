from datetime import datetime

from sqlalchemy import func, or_, select, update
from sqlalchemy.orm import Session, joinedload

from ..models import (
    CONFIRMED,
    COUNT,
    SALE,
    Category,
    InventoryItem,
    InventoryTransaction,
    RecognitionOperation,
    StockLot,
)
from .stock_service import StockService

SORTS = {
    "name": InventoryItem.name,
    "quantity": InventoryItem.quantity,
    "min_quantity": InventoryItem.min_quantity,
    "updated_at": InventoryItem.updated_at,
    "created_at": InventoryItem.created_at,
    "category": Category.name,
}


class InventoryService:
    def __init__(self, db: Session):
        self.db = db

    def _query(self, q=None, category_id=None, location_id=None, low_stock=False):
        stmt = (
            select(InventoryItem)
            .join(Category, InventoryItem.category_id == Category.id)
            .options(joinedload(InventoryItem.category), joinedload(InventoryItem.location))
        )
        if q:  # name, variant, barcode or SKU
            ql = q.lower().strip()
            stmt = stmt.where(
                or_(
                    func.lower(InventoryItem.name).contains(ql),
                    func.lower(InventoryItem.variant_label).contains(ql),
                    InventoryItem.barcode == q.strip(),
                    func.lower(InventoryItem.sku) == ql,
                )
            )
        if category_id:
            stmt = stmt.where(InventoryItem.category_id == category_id)
        if location_id:
            stmt = stmt.where(InventoryItem.location_id == location_id)
        if low_stock:
            stmt = stmt.where(
                InventoryItem.min_quantity > 0, InventoryItem.quantity < InventoryItem.min_quantity
            )
        return stmt

    def search(
        self,
        q=None,
        category_id=None,
        location_id=None,
        low_stock=False,
        sort="name",
        order="asc",
        page=1,
        page_size=25,
    ):
        stmt = self._query(q, category_id, location_id, low_stock)
        total = self.db.scalar(
            select(func.count()).select_from(select(InventoryItem.id).where(*stmt._where_criteria).subquery())
        )
        col = SORTS.get(sort, InventoryItem.name)
        col = col.desc() if order == "desc" else col.asc()
        label = func.coalesce(InventoryItem.variant_label, "")
        items = (
            self.db.scalars(
                stmt.order_by(col, label, InventoryItem.id).offset((page - 1) * page_size).limit(page_size)
            )
            .unique()
            .all()
        )
        return items, total

    def search_all(self, q=None, category_id=None, location_id=None, low_stock=False):
        return (
            self.db.scalars(self._query(q, category_id, location_id, low_stock).order_by(InventoryItem.name))
            .unique()
            .all()
        )

    def low_stock(self) -> list[InventoryItem]:
        return list(self.search_all(low_stock=True))

    def set_quantity(
        self,
        item: InventoryItem,
        new_qty: int,
        reason: str,
        op_type: str,
        operation_id: int | None = None,
        user_id: int | None = None,
        movement: str | None = None,
    ) -> InventoryTransaction | None:
        """Sets the item's total; a decrease is a sale unless movement says otherwise (see StockService)."""
        return StockService(self.db).set_total(
            item, new_qty, reason, movement, user_id, op_type, operation_id
        )

    def create_item(self, data: dict, user_id: int | None = None) -> InventoryItem:
        qty = data.pop("quantity", 0)
        item = InventoryItem(quantity=0, **data)
        item.cost_price, item.sale_price = data.get("cost_price") or 0, data.get("sale_price") or 0
        self.db.add(item)
        self.db.flush()
        self.set_quantity(item, qty, "Item created", "manual", user_id=user_id)
        self.db.commit()
        return item

    def update_item(self, item: InventoryItem, data: dict, user_id: int | None = None) -> InventoryItem:
        """Updates the item in a single transaction together with the history entry."""
        reason = data.pop("reason", "Manual edit")
        movement = data.pop("movement", None)
        qty = data.pop("quantity", None)
        for k, v in data.items():  # (prices first, so a decrease in the same edit uses them)
            if v is not None:
                setattr(item, k, v)
        if qty is not None:
            self.set_quantity(item, qty, reason, "manual", user_id=user_id, movement=movement)
        self.db.commit()
        return item

    def apply_operation(
        self,
        op: RecognitionOperation,
        mode: str = "set",
        zero_missing: bool = False,
        user_id: int | None = None,
    ) -> list[InventoryTransaction]:
        """mode="set": the quantity becomes equal to the counted one; "add": the counted quantity is added.
        zero_missing: items in the same location that are not visible in the photo are set to 0.
        A single DB transaction: either everything changes, or nothing."""
        counts: dict[int, int] = {}
        for d in op.detections:
            if d.removed or d.category_id is None:
                continue
            counts[d.category_id] = counts.get(d.category_id, 0) + d.quantity
        from .runtime_settings import get_settings

        stock = StockService(self.db)
        # what a lower count means: by default the difference was sold (organization setting)
        decrease = SALE if get_settings(self.db).get("count_decrease_is_sale", True) else COUNT
        changes = []
        try:
            for cat_id, n in counts.items():
                cat = self.db.get(Category, cat_id)
                item = self.db.scalar(
                    select(InventoryItem)
                    .where(
                        InventoryItem.category_id == cat_id,
                        InventoryItem.location_id == cat.default_location_id,
                    )
                    .order_by(InventoryItem.id)
                )
                if item is None:  # one item per category/location, not one per detection
                    item = InventoryItem(
                        name=cat.name, category_id=cat_id, location_id=cat.default_location_id
                    )
                    self.db.add(item)
                    self.db.flush()
                here = stock.level(item, item.location_id) if item.quantity else 0
                counted = here + n if mode == "add" else n
                tx = stock.set_level(
                    item,
                    item.location_id,
                    counted,
                    f"Recognition operation #{op.id}",
                    COUNT,
                    decrease,
                    user_id,
                    "recognition",
                    op.id,
                )
                if tx:
                    changes.append(tx)
            if zero_missing and mode == "set":
                locs = {self.db.get(Category, c).default_location_id for c in counts} - {None}
                if locs:
                    stale = self.db.scalars(
                        select(InventoryItem).where(
                            InventoryItem.location_id.in_(locs),
                            InventoryItem.category_id.not_in(list(counts)),
                            InventoryItem.quantity > 0,
                        )
                    )
                    for item in stale:
                        tx = stock.set_level(
                            item,
                            item.location_id,
                            0,
                            f"Recognition operation #{op.id}: not found in the photo",
                            COUNT,
                            decrease,
                            user_id,
                            "recognition",
                            op.id,
                        )
                        if tx:
                            changes.append(tx)
            op.status = CONFIRMED
            self.db.commit()
        except Exception:
            self.db.rollback()
            raise
        return changes

    def delete_item(self, item: InventoryItem):
        """History is kept (item_id is cleared, the name stays in the entry)."""
        self.db.execute(
            update(InventoryTransaction).where(InventoryTransaction.item_id == item.id).values(item_id=None)
        )
        for lot in self.db.scalars(select(StockLot).where(StockLot.item_id == item.id)):
            self.db.delete(lot)
        self.db.delete(item)
        self.db.commit()

    def history(
        self,
        item_id=None,
        op_type=None,
        date_from: datetime | None = None,
        date_to: datetime | None = None,
        limit=1000,
    ):
        stmt = select(InventoryTransaction)
        if item_id:
            stmt = stmt.where(InventoryTransaction.item_id == item_id)
        if op_type:
            stmt = stmt.where(InventoryTransaction.op_type == op_type)
        if date_from:
            stmt = stmt.where(InventoryTransaction.created_at >= date_from)
        if date_to:
            stmt = stmt.where(InventoryTransaction.created_at <= date_to)
        return self.db.scalars(
            stmt.order_by(InventoryTransaction.created_at.desc(), InventoryTransaction.id.desc()).limit(limit)
        ).all()
