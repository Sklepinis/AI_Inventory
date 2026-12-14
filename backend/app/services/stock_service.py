"""All stock changes go through here.

An item's stock is held in lots (StockLot): units at one storage location, optionally of one batch with an
expiry date. The item's quantity is always the sum of its lots. Units leave the earliest-expiring lot first
(FEFO), at the requested location first. Every change is recorded as an InventoryTransaction with its
movement type; only 'sale' movements are revenue.
"""

from datetime import date

from sqlalchemy import case, select
from sqlalchemy.orm import Session

from ..models import (
    ADJUST,
    COUNT,
    RECEIVE,
    SALE,
    STOCKTAKE,
    TRANSFER,
    WRITEOFF,
    WRITEOFF_REASONS,
    InventoryItem,
    InventoryTransaction,
    StockLot,
    StorageLocation,
)

ANY = object()  # "any location"


class StockError(ValueError):
    pass


class StockService:
    def __init__(self, db: Session):
        self.db = db

    # ---------------------------------------------------------------- reading
    def lots(self, item: InventoryItem, location_id=ANY) -> list[StockLot]:
        """Lots with stock, earliest expiry first (no expiry last), oldest first."""
        stmt = select(StockLot).where(StockLot.item_id == item.id, StockLot.quantity > 0)
        if location_id is not ANY:
            stmt = stmt.where(
                StockLot.location_id.is_(None) if location_id is None else StockLot.location_id == location_id
            )
        stmt = stmt.order_by(
            case((StockLot.expiry_date.is_(None), 1), else_=0),
            StockLot.expiry_date,
            StockLot.received_at,
            StockLot.id,
        )
        return list(self.db.scalars(stmt))

    def level(self, item: InventoryItem, location_id) -> int:
        return sum(lot.quantity for lot in self.lots(item, location_id))

    def levels(self, item: InventoryItem) -> list[dict]:
        """Stock per location with its lots (for the item's stock view)."""
        self._reconcile(item)
        by_loc: dict[int | None, dict] = {}
        for lot in self.lots(item):
            row = by_loc.setdefault(
                lot.location_id,
                {
                    "location_id": lot.location_id,
                    "location_name": lot.location.name if lot.location else "No location",
                    "quantity": 0,
                    "lots": [],
                },
            )
            row["quantity"] += lot.quantity
            row["lots"].append(
                {
                    "id": lot.id,
                    "lot_code": lot.lot_code,
                    "expiry_date": lot.expiry_date,
                    "quantity": lot.quantity,
                    "received_at": lot.received_at,
                }
            )
        return sorted(
            by_loc.values(), key=lambda r: (r["location_id"] != item.location_id, r["location_name"])
        )

    # ---------------------------------------------------------------- internals
    def _reconcile(self, item: InventoryItem):
        """Keeps sum(lots) == item.quantity (e.g. items from before lots existed)."""
        total = sum(lot.quantity for lot in self.lots(item))
        if total < item.quantity:
            self._add(item, item.location_id, item.quantity - total)
        elif total > item.quantity:
            self._take(item, total - item.quantity)

    def _add(
        self,
        item: InventoryItem,
        location_id,
        qty: int,
        lot_code: str | None = None,
        expiry: date | None = None,
    ) -> StockLot:
        lot = self.db.scalar(
            select(StockLot).where(
                StockLot.item_id == item.id,
                StockLot.location_id.is_(None)
                if location_id is None
                else StockLot.location_id == location_id,
                StockLot.lot_code.is_(None) if lot_code is None else StockLot.lot_code == lot_code,
                StockLot.expiry_date.is_(None) if expiry is None else StockLot.expiry_date == expiry,
            )
        )
        if lot is None:
            lot = StockLot(
                item_id=item.id, location_id=location_id, lot_code=lot_code, expiry_date=expiry, quantity=0
            )
            self.db.add(lot)
        lot.quantity += qty
        self.db.flush()
        return lot

    def _take(
        self, item: InventoryItem, qty: int, location_id=ANY, strict: bool = False
    ) -> list[tuple[StockLot, int]]:
        """Removes qty units, FEFO, from location_id first. strict: only from that location."""
        order = self.lots(item, location_id) if location_id is not ANY else []
        if not strict:
            order += [lot for lot in self.lots(item) if lot not in order]
        available = sum(lot.quantity for lot in order)
        if available < qty:
            where = self._loc_name(location_id) if strict and location_id is not ANY else "stock"
            raise StockError(f"Only {available} {item.unit} of {item.display_name} in {where}")
        taken, left = [], qty
        for lot in order:
            if left == 0:
                break
            n = min(lot.quantity, left)
            lot.quantity -= n
            left -= n
            taken.append((lot, n))
        self.db.flush()
        return taken

    def _loc_name(self, location_id) -> str:
        if location_id is None:
            return "no location"
        loc = self.db.get(StorageLocation, location_id)
        return loc.name if loc else "that location"

    def _check_location(self, location_id):
        if location_id is not None and not self.db.get(StorageLocation, location_id):
            raise StockError("Storage location does not exist")

    def _record(
        self,
        item: InventoryItem,
        old: int,
        movement: str,
        reason: str,
        user_id: int | None = None,
        op_type: str = "manual",
        operation_id: int | None = None,
        units: int | None = None,
        unit_cost: float | None = None,
        **fields,
    ) -> InventoryTransaction:
        tx = InventoryTransaction(
            item_id=item.id,
            item_name=item.display_name,
            old_quantity=old,
            new_quantity=item.quantity,
            reason=reason[:300],
            op_type=op_type,
            operation_id=operation_id,
            user_id=user_id,
            movement=movement,
            units=units if units is not None else abs(item.quantity - old),
            unit_price=item.sale_price or 0,
            unit_cost=unit_cost if unit_cost is not None else (item.cost_price or 0),
            **fields,
        )
        self.db.add(tx)
        from .notifications import (
            low_stock_crossed,  # (import here: notifications imports this module's users)
        )

        low_stock_crossed(self.db, item, old)
        return tx

    @staticmethod
    def _positive(qty: int):
        if qty <= 0:
            raise StockError("The quantity must be at least 1")

    # ---------------------------------------------------------------- operations
    def receive(
        self,
        item: InventoryItem,
        qty: int,
        location_id=None,
        unit_cost: float | None = None,
        lot_code: str | None = None,
        expiry: date | None = None,
        reference: str | None = None,
        update_cost: bool = False,
        user_id: int | None = None,
    ) -> InventoryTransaction:
        """A delivery: units arrive at a location, optionally as a batch with an expiry date."""
        self._positive(qty)
        self._check_location(location_id)
        self._reconcile(item)
        if update_cost and unit_cost is not None:
            item.cost_price = unit_cost
        old = item.quantity
        self._add(item, location_id, qty, lot_code or None, expiry)
        item.quantity += qty
        what = f"Received {qty} {item.unit}" + (f" from {reference}" if reference else "")
        return self._record(
            item,
            old,
            RECEIVE,
            what,
            user_id,
            location_id=location_id,
            lot_code=lot_code or None,
            expiry_date=expiry,
            reference=reference or None,
            unit_cost=unit_cost,
        )

    def sell(
        self, item: InventoryItem, qty: int, location_id=ANY, reason: str = "Sold", user_id: int | None = None
    ) -> InventoryTransaction:
        self._positive(qty)
        self._reconcile(item)
        old = item.quantity
        taken = self._take(item, qty, location_id)
        item.quantity -= qty
        return self._record(
            item, old, SALE, reason or "Sold", user_id, location_id=taken[0][0].location_id if taken else None
        )

    def writeoff(
        self,
        item: InventoryItem,
        qty: int,
        location_id=ANY,
        reason_code: str = "other",
        note: str = "",
        user_id: int | None = None,
    ) -> InventoryTransaction:
        """Damaged, expired, lost...: leaves the stock without being a sale (valued at cost)."""
        self._positive(qty)
        if reason_code not in WRITEOFF_REASONS:
            raise StockError("Unknown write-off reason")
        self._reconcile(item)
        old = item.quantity
        # expired goods: take the earliest-expiring lots, wherever they are
        taken = self._take(item, qty, location_id, strict=location_id is not ANY)
        item.quantity -= qty
        text = f"Written off ({reason_code})" + (f": {note}" if note else "")
        return self._record(
            item,
            old,
            WRITEOFF,
            text,
            user_id,
            subtype=reason_code,
            location_id=taken[0][0].location_id if taken else None,
            lot_code=taken[0][0].lot_code if len(taken) == 1 else None,
        )

    def transfer(
        self, item: InventoryItem, qty: int, from_location_id, to_location_id, user_id: int | None = None
    ) -> InventoryTransaction:
        """Moves units between locations; batches and expiry dates move with them. Same total."""
        self._positive(qty)
        if from_location_id == to_location_id:
            raise StockError("Choose two different locations")
        self._check_location(to_location_id)
        self._reconcile(item)
        for lot, n in self._take(item, qty, from_location_id, strict=True):
            self._add(item, to_location_id, n, lot.lot_code, lot.expiry_date)
        src, dst = self._loc_name(from_location_id), self._loc_name(to_location_id)
        text = f"Moved {qty} {item.unit} from {src} to {dst}"
        return self._record(
            item,
            item.quantity,
            TRANSFER,
            text,
            user_id,
            units=qty,
            location_id=from_location_id,
            to_location_id=to_location_id,
        )

    def set_total(
        self,
        item: InventoryItem,
        new_qty: int,
        reason: str,
        movement: str | None = None,
        user_id: int | None = None,
        op_type: str = "manual",
        operation_id: int | None = None,
    ) -> InventoryTransaction | None:
        """Sets the item's total (manual edit). Increases go to the home location, decreases leave it first.
        movement: what a decrease is (sale / writeoff / adjust); an increase is 'adjust' unless 'receive'."""
        if new_qty < 0:
            raise StockError("Quantity cannot be negative")
        self._reconcile(item)
        old = item.quantity
        if new_qty == old:
            return None
        if new_qty > old:
            self._add(item, item.location_id, new_qty - old)
            mv = movement if movement in (RECEIVE, COUNT, STOCKTAKE) else ADJUST
        else:
            self._take(item, old - new_qty, item.location_id)
            mv = movement if movement in (SALE, WRITEOFF, ADJUST, COUNT, STOCKTAKE) else SALE
        item.quantity = new_qty
        return self._record(
            item, old, mv, reason, user_id, op_type, operation_id, location_id=item.location_id
        )

    def set_level(
        self,
        item: InventoryItem,
        location_id,
        counted: int,
        reason: str,
        movement: str = STOCKTAKE,
        decrease_movement: str | None = None,
        user_id: int | None = None,
        op_type: str = "manual",
        operation_id: int | None = None,
    ) -> InventoryTransaction | None:
        """Sets the stock at one location to a counted number (stock-take, AI count)."""
        if counted < 0:
            raise StockError("Quantity cannot be negative")
        self._reconcile(item)
        here = self.level(item, location_id)
        if counted == here:
            return None
        old = item.quantity
        if counted > here:
            self._add(item, location_id, counted - here)
            mv = movement
        else:
            self._take(item, here - counted, location_id, strict=True)
            mv = decrease_movement or movement
        item.quantity += counted - here
        return self._record(item, old, mv, reason, user_id, op_type, operation_id, location_id=location_id)

    def expiring(self, within_days: int = 30, today: date | None = None) -> list[StockLot]:
        """Lots with stock that expire within the given days (or already expired)."""
        from datetime import timedelta

        limit = (today or date.today()) + timedelta(days=within_days)
        return list(
            self.db.scalars(
                select(StockLot)
                .where(
                    StockLot.quantity > 0, StockLot.expiry_date.is_not(None), StockLot.expiry_date <= limit
                )
                .order_by(StockLot.expiry_date)
            )
        )
