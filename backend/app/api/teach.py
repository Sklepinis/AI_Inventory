"""'Teach a new item': photos with a box around the item, stored as training data for its category."""

import json
from pathlib import Path

from fastapi import APIRouter, Depends, File, Form, HTTPException, Request, UploadFile
from fastapi.concurrency import run_in_threadpool
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from ..config import settings
from ..db import get_db
from ..models import Category, TrainingSample, User
from ..permissions import EDIT, VIEW, require
from ..schemas import SampleOut
from ..services import audit
from ..services.image_service import ImageError, ImageService
from ..services.training_service import MIN_PER_CLASS, TARGET_PER_CLASS, category_label

router = APIRouter(prefix="/api/teach", tags=["teach"])
viewer, teacher = require("categories.teach", VIEW), require("categories.teach", EDIT)
RECOMMENDED = 20  # photos per item for a useful start (more is better)


def _out(t: TrainingSample) -> SampleOut:
    return SampleOut(
        id=t.id,
        category_id=t.category_id,
        image_url=f"/media/{t.image_path}",
        bbox=t.bbox,
        width=t.width,
        height=t.height,
        created_at=t.created_at,
    )


@router.get("")
def overview(db: Session = Depends(get_db), _=Depends(viewer)):
    """Every category with how many teaching photos it has."""
    counts = dict(
        db.execute(
            select(TrainingSample.category_id, func.count(TrainingSample.id)).group_by(
                TrainingSample.category_id
            )
        ).all()
    )
    return {
        "recommended": RECOMMENDED,
        "minimum": MIN_PER_CLASS,
        "target": TARGET_PER_CLASS,
        "categories": [
            {"id": c.id, "name": c.name, "label": category_label(c), "samples": counts.get(c.id, 0)}
            for c in db.scalars(select(Category).order_by(Category.name))
        ],
    }


@router.get("/{category_id}", response_model=list[SampleOut])
def samples(category_id: int, db: Session = Depends(get_db), _=Depends(viewer)):
    if not db.get(Category, category_id):
        raise HTTPException(404, "Category not found")
    return [
        _out(t)
        for t in db.scalars(
            select(TrainingSample)
            .where(TrainingSample.category_id == category_id)
            .order_by(TrainingSample.id.desc())
        )
    ]


@router.post("/{category_id}", response_model=SampleOut, status_code=201)
async def add_sample(
    category_id: int,
    request: Request,
    file: UploadFile = File(...),
    bbox: str = Form(...),
    db: Session = Depends(get_db),
    user: User = Depends(teacher),
):
    """One photo + the box around the item, as fractions of the image: [x1, y1, x2, y2]."""
    cat = db.get(Category, category_id)
    if not cat:
        raise HTTPException(404, "Category not found")
    try:
        box = [float(v) for v in json.loads(bbox)]
        assert len(box) == 4
    except Exception:
        raise HTTPException(422, "bbox must be [x1, y1, x2, y2]")
    x1, y1, x2, y2 = (min(1.0, max(0.0, v)) for v in box)
    x1, x2, y1, y2 = min(x1, x2), max(x1, x2), min(y1, y2), max(y1, y2)
    if x2 - x1 < 0.02 or y2 - y1 < 0.02:
        raise HTTPException(422, "The box is too small - draw it around the whole item")
    svc = ImageService()
    try:
        img = await run_in_threadpool(svc.validate, await file.read())
    except ImageError as e:
        raise HTTPException(400, str(e))
    arr = await run_in_threadpool(svc.preprocess, img, 1280)
    name = await run_in_threadpool(svc.save, arr)
    h, w = arr.shape[:2]
    if not cat.model_class:  # the category's name becomes the class the model learns
        cat.model_class = category_label(cat)
    t = TrainingSample(
        category_id=cat.id, image_path=name, bbox=[x1, y1, x2, y2], width=w, height=h, user_id=user.id
    )
    db.add(t)
    db.commit()
    n = db.scalar(select(func.count(TrainingSample.id)).where(TrainingSample.category_id == cat.id))
    audit.record(db, user, "teach.add", t, f"Taught '{cat.name}' (photo {n})", request=request)
    return _out(t)


@router.delete("/sample/{sample_id}", status_code=204)
def delete_sample(
    sample_id: int, request: Request, db: Session = Depends(get_db), user: User = Depends(teacher)
):
    t = db.get(TrainingSample, sample_id)
    if not t:
        raise HTTPException(404, "Photo not found")
    (Path(settings.upload_dir) / t.image_path).unlink(missing_ok=True)
    name = t.category.name
    db.delete(t)
    db.commit()
    audit.record(
        db,
        user,
        "teach.delete",
        None,
        f"Removed a teaching photo of '{name}'",
        request=request,
        entity_type="TrainingSample",
        entity_id=sample_id,
    )
