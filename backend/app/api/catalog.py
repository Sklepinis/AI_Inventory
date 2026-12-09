from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from ..db import get_db
from ..models import Category, DetectionResult, InventoryItem, StorageLocation
from ..permissions import EDIT, require
from ..schemas import CategoryIn, CategoryOut, LocationIn, LocationOut

loc_editor, cat_editor = require("locations", EDIT), require("categories", EDIT)

router = APIRouter(prefix="/api", tags=["catalog"])


# ---- storage locations ----
@router.get("/locations", response_model=list[LocationOut])
def list_locations(db: Session = Depends(get_db)):
    return db.scalars(select(StorageLocation).order_by(StorageLocation.name)).all()


@router.post("/locations", response_model=LocationOut, status_code=201)
def create_location(body: LocationIn, db: Session = Depends(get_db), _=Depends(loc_editor)):
    loc = StorageLocation(**body.model_dump())
    db.add(loc)
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        raise HTTPException(409, "A storage location with this name already exists")
    return loc


@router.put("/locations/{lid}", response_model=LocationOut)
def update_location(lid: int, body: LocationIn, db: Session = Depends(get_db), _=Depends(loc_editor)):
    loc = db.get(StorageLocation, lid)
    if not loc:
        raise HTTPException(404, "Location not found")
    for k, v in body.model_dump().items():
        setattr(loc, k, v)
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        raise HTTPException(409, "A storage location with this name already exists")
    return loc


@router.delete("/locations/{lid}", status_code=204)
def delete_location(lid: int, db: Session = Depends(get_db), _=Depends(loc_editor)):
    loc = db.get(StorageLocation, lid)
    if not loc:
        raise HTTPException(404, "Location not found")
    if db.scalar(select(InventoryItem.id).where(InventoryItem.location_id == lid).limit(1)):
        raise HTTPException(409, "Location is used by inventory items")
    for c in db.scalars(select(Category).where(Category.default_location_id == lid)):
        c.default_location_id = None
    db.delete(loc)
    db.commit()


# ---- categories ----
@router.get("/categories", response_model=list[CategoryOut])
def list_categories(db: Session = Depends(get_db)):
    return db.scalars(select(Category).order_by(Category.name)).all()


def _check_location(db: Session, body: CategoryIn):
    if body.default_location_id and not db.get(StorageLocation, body.default_location_id):
        raise HTTPException(422, "The specified storage location does not exist")


@router.post("/categories", response_model=CategoryOut, status_code=201)
def create_category(body: CategoryIn, db: Session = Depends(get_db), _=Depends(cat_editor)):
    _check_location(db, body)
    c = Category(**body.model_dump())
    db.add(c)
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        raise HTTPException(409, "A category with this name already exists")
    return c


@router.put("/categories/{cid}", response_model=CategoryOut)
def update_category(cid: int, body: CategoryIn, db: Session = Depends(get_db), _=Depends(cat_editor)):
    c = db.get(Category, cid)
    if not c:
        raise HTTPException(404, "Category not found")
    _check_location(db, body)
    for k, v in body.model_dump().items():
        setattr(c, k, v)
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        raise HTTPException(409, "A category with this name already exists")
    return c


@router.delete("/categories/{cid}", status_code=204)
def delete_category(cid: int, db: Session = Depends(get_db), _=Depends(cat_editor)):
    c = db.get(Category, cid)
    if not c:
        raise HTTPException(404, "Category not found")
    if db.scalar(select(InventoryItem.id).where(InventoryItem.category_id == cid).limit(1)):
        raise HTTPException(409, "Category is used by inventory items")
    for d in db.scalars(select(DetectionResult).where(DetectionResult.category_id == cid)):
        d.category_id = None
    db.delete(c)
    db.commit()
