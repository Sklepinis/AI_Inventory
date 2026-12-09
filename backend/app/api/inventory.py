from pathlib import Path
from typing import Literal

from fastapi import APIRouter, Depends, File, HTTPException, Query, UploadFile
from sqlalchemy.orm import Session

from ..config import settings
from ..db import get_db
from ..models import Category, InventoryItem, StorageLocation, User
from ..permissions import EDIT, VIEW, can, require
from ..schemas import ItemIn, ItemOut, ItemPage, ItemUpdate
from ..security import current_user
from ..serializers import item_out
from ..services.image_service import ImageError, ImageService
from ..services.inventory_service import InventoryService

router = APIRouter(prefix="/api/inventory", tags=["inventory"])
viewer, editor = require("inventory", VIEW), require("inventory", EDIT)


def _out(item: InventoryItem, user: User) -> ItemOut:
    return item_out(item, can(user, "inventory.prices", VIEW))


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


@router.get("", response_model=ItemPage)
def list_items(q: str | None = None, category_id: int | None = None,
               location_id: int | None = None, low_stock: bool = False,
               sort: Literal["name", "quantity", "min_quantity", "updated_at",
                             "created_at", "category"] = "name",
               order: Literal["asc", "desc"] = "asc",
               page: int = Query(1, ge=1), page_size: int = Query(25, ge=1, le=100),
               db: Session = Depends(get_db), user: User = Depends(viewer)):
    items, total = InventoryService(db).search(q, category_id, location_id, low_stock,
                                               sort, order, page, page_size)
    return ItemPage(items=[_out(i, user) for i in items], total=total, page=page, page_size=page_size)


@router.get("/low-stock", response_model=list[ItemOut])
def low_stock(db: Session = Depends(get_db), user: User = Depends(current_user)):
    """Used by the notification bell, so it only needs any access to stock information."""
    if not (can(user, "inventory") or can(user, "dashboard.low_stock")):
        return []
    return [_out(i, user) for i in InventoryService(db).low_stock()]


@router.post("", response_model=ItemOut, status_code=201)
def create_item(body: ItemIn, db: Session = Depends(get_db), user: User = Depends(editor)):
    _check_refs(db, body.category_id, body.location_id)
    data = body.model_dump()
    _check_prices(user, data)
    item = InventoryService(db).create_item(data, user.id)
    return _out(item, user)


@router.get("/{item_id}", response_model=ItemOut)
def get_item(item_id: int, db: Session = Depends(get_db), user: User = Depends(viewer)):
    return _out(_get(db, item_id), user)


@router.put("/{item_id}", response_model=ItemOut)
def update_item(item_id: int, body: ItemUpdate, db: Session = Depends(get_db),
                user: User = Depends(editor)):
    item = _get(db, item_id)
    data = body.model_dump(exclude_unset=True)
    _check_refs(db, data.get("category_id"), data.get("location_id"))
    _check_prices(user, data, item)
    if "location_id" in data and data["location_id"] is None:
        item.location_id = None  # location explicitly cleared
    InventoryService(db).update_item(item, data, user.id)
    db.refresh(item)
    return _out(item, user)


@router.delete("/{item_id}", status_code=204)
def delete_item(item_id: int, db: Session = Depends(get_db), _=Depends(require("inventory.delete", EDIT))):
    InventoryService(db).delete_item(_get(db, item_id))


@router.post("/{item_id}/image", response_model=ItemOut)
async def upload_image(item_id: int, file: UploadFile = File(...), db: Session = Depends(get_db),
                       user: User = Depends(editor)):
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
    return _out(item, user)


@router.delete("/{item_id}/image", response_model=ItemOut)
def delete_image(item_id: int, db: Session = Depends(get_db), user: User = Depends(editor)):
    item = _get(db, item_id)
    if item.image_path:
        (Path(settings.upload_dir) / item.image_path).unlink(missing_ok=True)
        item.image_path = None
        db.commit()
    return _out(item, user)
