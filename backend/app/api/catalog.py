from fastapi import APIRouter, Depends, HTTPException, Request
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from ..db import get_db
from ..models import Category, DetectionResult, InventoryItem, StorageLocation, User
from ..permissions import EDIT, require
from ..schemas import CategoryIn, CategoryOut, LocationIn, LocationOut
from ..services import audit

loc_editor, cat_editor = require("locations", EDIT), require("categories", EDIT)
LOC_FIELDS, CAT_FIELDS = (
    ("name", "description"),
    ("name", "description", "model_class", "default_location_id"),
)

router = APIRouter(prefix="/api", tags=["catalog"])


def _commit(db: Session, what: str):
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        raise HTTPException(409, f"A {what} with this name already exists")


# ---- storage locations ----
@router.get("/locations", response_model=list[LocationOut])
def list_locations(db: Session = Depends(get_db)):
    return db.scalars(select(StorageLocation).order_by(StorageLocation.name)).all()


@router.post("/locations", response_model=LocationOut, status_code=201)
def create_location(
    body: LocationIn, request: Request, db: Session = Depends(get_db), user: User = Depends(loc_editor)
):
    loc = StorageLocation(**body.model_dump())
    db.add(loc)
    _commit(db, "storage location")
    audit.record(db, user, "location.create", loc, f"Created storage location {loc.name}", request=request)
    return loc


@router.put("/locations/{lid}", response_model=LocationOut)
def update_location(
    lid: int,
    body: LocationIn,
    request: Request,
    db: Session = Depends(get_db),
    user: User = Depends(loc_editor),
):
    loc = db.get(StorageLocation, lid)
    if not loc:
        raise HTTPException(404, "Location not found")
    before = audit.snapshot(loc, LOC_FIELDS)
    for k, v in body.model_dump().items():
        setattr(loc, k, v)
    _commit(db, "storage location")
    changes = audit.diff(before, audit.snapshot(loc, LOC_FIELDS))
    if changes:
        audit.record(
            db, user, "location.update", loc, f"Changed storage location {loc.name}", changes, request
        )
    return loc


@router.delete("/locations/{lid}", status_code=204)
def delete_location(
    lid: int, request: Request, db: Session = Depends(get_db), user: User = Depends(loc_editor)
):
    loc = db.get(StorageLocation, lid)
    if not loc:
        raise HTTPException(404, "Location not found")
    if db.scalar(select(InventoryItem.id).where(InventoryItem.location_id == lid).limit(1)):
        raise HTTPException(409, "Location is used by inventory items")
    for c in db.scalars(select(Category).where(Category.default_location_id == lid)):
        c.default_location_id = None
    name = loc.name
    db.delete(loc)
    db.commit()
    audit.record(
        db,
        user,
        "location.delete",
        None,
        f"Deleted storage location {name}",
        request=request,
        entity_type="StorageLocation",
        entity_id=lid,
    )


# ---- categories ----
@router.get("/categories", response_model=list[CategoryOut])
def list_categories(db: Session = Depends(get_db)):
    return db.scalars(select(Category).order_by(Category.name)).all()


def _check_location(db: Session, body: CategoryIn):
    if body.default_location_id and not db.get(StorageLocation, body.default_location_id):
        raise HTTPException(422, "The specified storage location does not exist")


@router.post("/categories", response_model=CategoryOut, status_code=201)
def create_category(
    body: CategoryIn, request: Request, db: Session = Depends(get_db), user: User = Depends(cat_editor)
):
    _check_location(db, body)
    c = Category(**body.model_dump())
    db.add(c)
    _commit(db, "category")
    audit.record(db, user, "category.create", c, f"Created category {c.name}", request=request)
    return c


@router.put("/categories/{cid}", response_model=CategoryOut)
def update_category(
    cid: int,
    body: CategoryIn,
    request: Request,
    db: Session = Depends(get_db),
    user: User = Depends(cat_editor),
):
    c = db.get(Category, cid)
    if not c:
        raise HTTPException(404, "Category not found")
    _check_location(db, body)
    before = audit.snapshot(c, CAT_FIELDS)
    for k, v in body.model_dump().items():
        setattr(c, k, v)
    _commit(db, "category")
    changes = audit.diff(before, audit.snapshot(c, CAT_FIELDS))
    if changes:
        audit.record(db, user, "category.update", c, f"Changed category {c.name}", changes, request)
    return c


@router.delete("/categories/{cid}", status_code=204)
def delete_category(
    cid: int, request: Request, db: Session = Depends(get_db), user: User = Depends(cat_editor)
):
    c = db.get(Category, cid)
    if not c:
        raise HTTPException(404, "Category not found")
    if db.scalar(select(InventoryItem.id).where(InventoryItem.category_id == cid).limit(1)):
        raise HTTPException(409, "Category is used by inventory items")
    for d in db.scalars(select(DetectionResult).where(DetectionResult.category_id == cid)):
        d.category_id = None
    name = c.name
    db.delete(c)
    db.commit()
    audit.record(
        db,
        user,
        "category.delete",
        None,
        f"Deleted category {name}",
        request=request,
        entity_type="Category",
        entity_id=cid,
    )
