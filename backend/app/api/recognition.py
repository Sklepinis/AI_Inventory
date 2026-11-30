from datetime import UTC, datetime
from typing import Literal

from fastapi import APIRouter, BackgroundTasks, Depends, File, Form, HTTPException, UploadFile
from fastapi.concurrency import run_in_threadpool
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..db import SessionLocal, get_db
from ..deps import get_detector
from ..models import (
    FAILED,
    PENDING_REVIEW,
    REJECTED,
    Category,
    RecognitionOperation,
    User,
)
from ..realtime import manager
from ..schemas import ConfirmIn, ConfirmOut, OperationOut, RetryIn
from ..security import current_user
from ..serializers import item_out, op_out
from ..services.image_service import ImageError, ImageService
from ..services.object_detector import ObjectDetector
from ..services.recognition_service import RecognitionService
from .monitoring import get_config

router = APIRouter(prefix="/api/recognition", tags=["recognition"])

__all__ = ["router", "get_detector"]


def _cats(db: Session) -> dict[int, Category]:
    return {c.id: c for c in db.scalars(select(Category))}


def _service(db: Session, det: ObjectDetector) -> RecognitionService:
    return RecognitionService(db, det, ImageService())


async def _notify(op: RecognitionOperation, db: Session):
    await manager.broadcast({"type": "operation", "operation": op_out(op, _cats(db)).model_dump(mode="json")})


def _get_op(db: Session, op_id: int) -> RecognitionOperation:
    op = db.get(RecognitionOperation, op_id)
    if not op:
        raise HTTPException(404, "Operation not found")
    return op


def _process_job(op_id: int, det: ObjectDetector):
    """Runs in a worker thread with its own DB session (the request session is already closed)."""
    with SessionLocal() as db:
        op = db.get(RecognitionOperation, op_id)
        _service(db, det).process(op)
        return op_out(op, _cats(db)).model_dump(mode="json")


async def _run_job(op_id: int, det: ObjectDetector):
    await manager.broadcast({"type": "operation", "operation": {"id": op_id, "status": "PROCESSING"}})
    payload = await run_in_threadpool(_process_job, op_id, det)
    await manager.broadcast({"type": "operation", "operation": payload})


async def _accept(background: BackgroundTasks, file: UploadFile, source: str,
                  db: Session, det: ObjectDetector, user: User,
                  focus: str = "all", known_only: bool | None = None) -> OperationOut:
    """Accepts the image and returns the operation at once (PROCESSING); recognition runs in background."""
    svc = _service(db, det)
    try:
        op = await run_in_threadpool(svc.create, await file.read(), source, user.id,
                                 focus, known_only)
    except ImageError as e:
        raise HTTPException(400, str(e))
    if source == "monitor":
        cfg = get_config(db)
        cfg.last_capture_at = datetime.now(UTC)
        db.commit()
    background.add_task(_run_job, op.id, det)
    return op_out(op, _cats(db))


@router.post("/upload", response_model=OperationOut, status_code=202)
async def upload(background: BackgroundTasks, file: UploadFile = File(...),
                 focus: Literal["all", "single"] = Form("all"), known_only: bool | None = Form(None),
                 db: Session = Depends(get_db), det: ObjectDetector = Depends(get_detector),
                 user: User = Depends(current_user)):
    return await _accept(background, file, "upload", db, det, user, focus, known_only)


@router.post("/camera", response_model=OperationOut, status_code=202)
async def camera(background: BackgroundTasks, file: UploadFile = File(...),
                 monitor: bool = Form(False),
                 focus: Literal["all", "single"] = Form("all"), known_only: bool | None = Form(None),
                 db: Session = Depends(get_db), det: ObjectDetector = Depends(get_detector),
                 user: User = Depends(current_user)):
    """Camera frame; monitor=true marks an automatic-monitoring frame."""
    return await _accept(background, file, "monitor" if monitor else "camera", db, det, user,
                         focus, known_only)


@router.get("", response_model=list[OperationOut])
def list_operations(status: str | None = None, limit: int = 100, db: Session = Depends(get_db)):
    stmt = select(RecognitionOperation).order_by(RecognitionOperation.id.desc()).limit(min(limit, 500))
    if status:
        stmt = stmt.where(RecognitionOperation.status == status.upper())
    cats = _cats(db)
    return [op_out(o, cats) for o in db.scalars(stmt)]


@router.get("/{op_id}", response_model=OperationOut)
def get_operation(op_id: int, db: Session = Depends(get_db)):
    return op_out(_get_op(db, op_id), _cats(db))


@router.post("/{op_id}/confirm", response_model=ConfirmOut)
async def confirm(op_id: int, body: ConfirmIn, db: Session = Depends(get_db),
                  det: ObjectDetector = Depends(get_detector),
                  user: User = Depends(current_user)):
    op = _get_op(db, op_id)
    try:
        _, low = _service(db, det).confirm(op, body.corrections, body.mode, body.zero_missing, user.id)
    except ValueError as e:
        raise HTTPException(409, str(e))
    await _notify(op, db)
    return ConfirmOut(operation=op_out(op, _cats(db)), low_stock=[item_out(i) for i in low])


@router.post("/{op_id}/reject", response_model=OperationOut)
async def reject(op_id: int, db: Session = Depends(get_db),
                 det: ObjectDetector = Depends(get_detector)):
    op = _get_op(db, op_id)
    if op.status not in (PENDING_REVIEW, FAILED):
        raise HTTPException(409, "This operation cannot be rejected")
    _service(db, det).reject(op)
    await _notify(op, db)
    return op_out(op, _cats(db))


@router.post("/{op_id}/retry", response_model=OperationOut)
async def retry(op_id: int, background: BackgroundTasks, body: RetryIn | None = None,
                db: Session = Depends(get_db), det: ObjectDetector = Depends(get_detector)):
    """Re-runs recognition on the stored image, optionally with different options (e.g. show all objects)."""
    op = _get_op(db, op_id)
    if op.status not in (FAILED, REJECTED, PENDING_REVIEW):
        raise HTTPException(409, "Only a failed, rejected or unconfirmed operation can be re-run")
    if body:
        op.options = {**(op.options or {}), **body.model_dump(exclude_none=True)}
    op.status, op.error = "PROCESSING", None
    db.commit()
    background.add_task(_run_job, op.id, det)
    return op_out(op, _cats(db))
