from fastapi import APIRouter, Depends, HTTPException, Response
from fastapi.concurrency import run_in_threadpool
from sqlalchemy.orm import Session

from ..db import get_db
from ..permissions import require
from ..services import training_service

router = APIRouter(prefix="/api/training", tags=["training"],
                   dependencies=[Depends(require("settings.training"))])


@router.get("/stats")
def training_stats(db: Session = Depends(get_db)):
    """How much labelled data the confirmed photos provide, per YOLO class."""
    return training_service.stats(db)


@router.get("/export")
async def export_dataset(db: Session = Depends(get_db)):
    """Downloads the confirmed photos and labels as a YOLO dataset (ZIP) for training."""
    try:
        data = await run_in_threadpool(training_service.build_zip, db)
    except ValueError as e:
        raise HTTPException(404, str(e))
    return Response(data, media_type="application/zip",
                    headers={"Content-Disposition": 'attachment; filename="training_dataset.zip"'})
