from pathlib import Path
from typing import Literal

from fastapi import APIRouter, Depends, File, HTTPException, Query, Request, UploadFile
from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from ..config import settings
from ..db import get_db
from ..models import Category, InventoryItem, StorageLocation, User
from ..permissions import EDIT, VIEW, can, require
from ..schemas import AdjustIn, ItemIn, ItemOut, ItemPage, ItemUpdate
from ..security import current_user
from ..serializers import item_out
from ..services import audit
from ..services.barcodes import find_item
from ..services.image_service import ImageError, ImageService
from ..services.inventory_service import InventoryService

router = APIRouter(prefix="/api/inventory", tags=["inventory"])
viewer, editor = require("inventory", VIEW), require("inventory", EDIT)

# fields recorded in the audit log when an item changes
AUDIT_FIELDS = (
    "name",
    "description",
    "category_id",
    "location_id",
    "quantity",
    "min_quantity",
    "cost_price",
    "sale_price",
    "barcode",
    "sku",
    "unit",
    "pack_size",
    "variant_of_id",
    "variant_label",
)


def _variant_counts(db: Session, ids: list[int]) -> dict[int, int]:
    if not ids:
        return {}
    rows = db.execute(
        select(InventoryItem.variant_of_id, func.count(InventoryItem.id))
        .where(InventoryItem.variant_of_id.in_(ids))
        .group_by(InventoryItem.variant_of_id)
    )
    return dict(rows.all())


def _out(item: InventoryItem, user: User, db: Session | None = None, counts: dict | None = None) -> ItemOut:
    if counts is None and db is not None:
        counts = _variant_counts(db, [item.id])
    return item_out(item, can(user, "inventory.prices", VIEW), (counts or {}).get(item.id, 0))


def _check_prices(user: User, data: dict, item: InventoryItem | None = None):
    """Changing prices needs edit access to 'Prices & stock value'."""
    if can(user, "inventory.prices", EDIT):
        return
    for k in ("cost_price", "sale_price"):
        if k in data and data[k] is not None and data[k] != ((getattr(item, k) or 0) if item else 0):
            raise HTTPException(403, "You don't have permission to change prices")


def _get(db: Session, item_id: int) -> InventoryItem:
    item = db.get(InventoryItem, item_id)
    if not item:
        raise HTTPException(404, "Item not found")
    return item


def _check_refs(db: Session, category_id: int | None, location_id: int | None):
    if category_id and not db.get(Category, category_id):
        raise HTTPException(422, "Category does not exist")
    if location_id and not db.get(StorageLocation, location_id):
        raise HTTPException(422, "Storage location does not exist")


def _clean_codes(data: dict):
    for k in ("barcode", "sku", "variant_label"):
        if k in data and isinstance(data[k], str):
            data[k] = data[k].strip() or None


def _check_variant(db: Session, data: dict, item: InventoryItem | None = None):
    """A variant points to a base item of the same organization; variants are one level deep."""
    if "variant_of_id" not in data or data["variant_of_id"] is None:
        if "variant_of_id" in data and data.get("variant_label") is None and item is not None:
            data["variant_label"] = None  # no longer a variant
        return
    base = db.get(InventoryItem, data["variant_of_id"])  # other organizations' items are not visible
    if not base:
        raise HTTPException(422, "The base item does not exist")
    if item is not None and base.id == item.id:
        raise HTTPException(422, "An item cannot be a variant of itself")
    if base.variant_of_id is not None:
        raise HTTPException(422, "Choose the base item, not one of its variants")
    if item is not None and db.scalar(
        select(InventoryItem.id).where(InventoryItem.variant_of_id == item.id).limit(1)
    ):
        raise HTTPException(422, "This item has variants of its own, so it cannot become a variant")
    if not (data.get("variant_label") or (item and item.variant_label)):
        raise HTTPException(422, "Give the variant a label, e.g. 'Red / L'")


@router.get("", response_model=ItemPage)
def list_items(
    q: str | None = None,
    category_id: int | None = None,
    location_id: int | None = None,
    low_stock: bool = False,
    sort: Literal["name", "quantity", "min_quantity", "updated_at", "created_at", "category"] = "name",
    order: Literal["asc", "desc"] = "asc",
    page: int = Query(1, ge=1),
    page_size: int = Query(25, ge=1, le=100),
    db: Session = Depends(get_db),
    user: User = Depends(viewer),
):
    items, total = InventoryService(db).search(
        q, category_id, location_id, low_stock, sort, order, page, page_size
    )
    counts = _variant_counts(db, [i.id for i in items])
    return ItemPage(
        items=[_out(i, user, counts=counts) for i in items], total=total, page=page, page_size=page_size
    )


@router.get("/low-stock", response_model=list[ItemOut])
def low_stock(db: Session = Depends(get_db), user: User = Depends(current_user)):
    """Used by the notification bell, so it only needs any access to stock information."""
    if not (can(user, "inventory") or can(user, "dashboard.low_stock")):
        return []
    return [_out(i, user) for i in InventoryService(db).low_stock()]


@router.get("/barcode/{code}", response_model=ItemOut)
def by_barcode(code: str, db: Session = Depends(get_db), user: User = Depends(viewer)):
    """The item with this barcode (or SKU) - used after scanning."""
    item = find_item(db, code)  # UPC-A / EAN-13 / UPC-E spellings of one code all match
    if not item:
        raise HTTPException(404, "No item has this barcode yet")
    return _out(item, user, db)


@router.post("", response_model=ItemOut, status_code=201)
def create_item(body: ItemIn, request: Request, db: Session = Depends(get_db), user: User = Depends(editor)):
    _check_refs(db, body.category_id, body.location_id)
    data = body.model_dump()
    _clean_codes(data)
    _check_prices(user, data)
    _check_variant(db, data)
    try:
        item = InventoryService(db).create_item(data, user.id)
    except IntegrityError:
        db.rollback()
        raise HTTPException(409, "Another item already has this barcode")
    audit.record(
        db,
        user,
        "item.create",
        item,
        f"Created {item.display_name} ({item.quantity} {item.unit})",
        audit.diff({}, audit.snapshot(item, AUDIT_FIELDS)),
        request,
    )
    return _out(item, user, db)


@router.get("/{item_id}", response_model=ItemOut)
def get_item(item_id: int, db: Session = Depends(get_db), user: User = Depends(viewer)):
    return _out(_get(db, item_id), user, db)


@router.put("/{item_id}", response_model=ItemOut)
def update_item(
    item_id: int,
    body: ItemUpdate,
    request: Request,
    db: Session = Depends(get_db),
    user: User = Depends(editor),
):
    item = _get(db, item_id)
    data = body.model_dump(exclude_unset=True)
    _clean_codes(data)
    _check_refs(db, data.get("category_id"), data.get("location_id"))
    _check_prices(user, data, item)
    _check_variant(db, data, item)
    before = audit.snapshot(item, AUDIT_FIELDS)
    # nullable fields that were explicitly cleared
    for k in ("location_id", "barcode", "sku", "pack_size", "variant_of_id", "variant_label"):
        if k in data and data[k] is None:
            setattr(item, k, None)
    try:
        InventoryService(db).update_item(item, data, user.id)
    except IntegrityError:
        db.rollback()
        raise HTTPException(409, "Another item already has this barcode")
    db.refresh(item)
    changes = audit.diff(before, audit.snapshot(item, AUDIT_FIELDS))
    if changes:
        what = "prices" if set(changes) <= {"cost_price", "sale_price"} else ", ".join(changes)
        audit.record(
            db, user, "item.update", item, f"Changed {item.display_name}: {what}"[:300], changes, request
        )
    return _out(item, user, db)


@router.post("/{item_id}/adjust", response_model=ItemOut)
def adjust(
    item_id: int,
    body: AdjustIn,
    request: Request,
    db: Session = Depends(get_db),
    user: User = Depends(editor),
):
    """+/- units or set the quantity (e.g. right after scanning a barcode)."""
    item = _get(db, item_id)
    if (body.delta is None) == (body.set_to is None):
        raise HTTPException(422, "Send either delta or set_to")
    new = body.set_to if body.set_to is not None else item.quantity + body.delta
    if new < 0:
        raise HTTPException(422, f"Only {item.quantity} {item.unit} in stock")
    old = item.quantity
    try:
        InventoryService(db).set_quantity(item, new, body.reason or "Barcode scan", "manual", user_id=user.id,
                                          movement=body.movement)
    except ValueError as e:
        db.rollback()
        raise HTTPException(422, str(e))
    db.commit()
    if new != old:
        audit.record(
            db,
            user,
            "item.adjust",
            item,
            f"{item.display_name}: {old} → {new} {item.unit}",
            {"quantity": [old, new]},
            request,
        )
    return _out(item, user, db)


@router.delete("/{item_id}", status_code=204)
def delete_item(
    item_id: int,
    request: Request,
    db: Session = Depends(get_db),
    user: User = Depends(require("inventory.delete", EDIT)),
):
    item = _get(db, item_id)
    name, iid, snap = item.display_name, item.id, audit.snapshot(item, AUDIT_FIELDS)
    for v in db.scalars(select(InventoryItem).where(InventoryItem.variant_of_id == item.id)):
        v.variant_of_id = None  # variants stay as separate items
    InventoryService(db).delete_item(item)
    audit.record(
        db,
        user,
        "item.delete",
        None,
        f"Deleted {name}",
        audit.diff(snap, {}),
        request,
        entity_type="InventoryItem",
        entity_id=iid,
    )


@router.post("/{item_id}/image", response_model=ItemOut)
async def upload_image(
    item_id: int, file: UploadFile = File(...), db: Session = Depends(get_db), user: User = Depends(editor)
):
    """Optional item photo (JPG/PNG up to 10 MB)."""
    item = _get(db, item_id)
    svc = ImageService()
    try:
        img = svc.validate(await file.read())
    except ImageError as e:
        raise HTTPException(400, str(e))
    name = svc.save(svc.preprocess(img, 800))
    if item.image_path:
        (Path(settings.upload_dir) / item.image_path).unlink(missing_ok=True)
    item.image_path = name
    db.commit()
    return _out(item, user, db)


@router.delete("/{item_id}/image", response_model=ItemOut)
def delete_image(item_id: int, db: Session = Depends(get_db), user: User = Depends(editor)):
    item = _get(db, item_id)
    if item.image_path:
        (Path(settings.upload_dir) / item.image_path).unlink(missing_ok=True)
        item.image_path = None
        db.commit()
    return _out(item, user, db)
