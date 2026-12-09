from datetime import UTC, datetime

from fastapi import APIRouter, Depends
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..db import get_db
from ..models import Category, MonitoringConfiguration, RecognitionOperation
from ..permissions import EDIT, VIEW, require
from ..schemas import MonitoringConfigIn, MonitoringOut
from ..serializers import op_out

router = APIRouter(prefix="/api/monitoring", tags=["monitoring"])
viewer, editor = require("monitoring", VIEW), require("monitoring", EDIT)


def get_config(db: Session) -> MonitoringConfiguration:
    """The monitoring configuration of the session's organization (created on first use)."""
    cfg = db.scalar(select(MonitoringConfiguration).order_by(MonitoringConfiguration.id))
    if cfg is None:
        cfg = MonitoringConfiguration()
        db.add(cfg)
        db.commit()
    return cfg


def _out(db: Session, cfg: MonitoringConfiguration) -> MonitoringOut:
    cats = {c.id: c for c in db.scalars(select(Category))}
    ops = db.scalars(select(RecognitionOperation).where(RecognitionOperation.source == "monitor")
                     .order_by(RecognitionOperation.id.desc()).limit(10))
    return MonitoringOut(enabled=cfg.enabled, interval_minutes=cfg.interval_minutes,
                         started_at=cfg.started_at, last_capture_at=cfg.last_capture_at,
                         recent_operations=[op_out(o, cats) for o in ops])


@router.get("", response_model=MonitoringOut)
def read(db: Session = Depends(get_db), _=Depends(viewer)):
    return _out(db, get_config(db))


@router.post("/start", response_model=MonitoringOut)
def start(db: Session = Depends(get_db), _=Depends(editor)):
    cfg = get_config(db)
    cfg.enabled, cfg.started_at = True, datetime.now(UTC)
    db.commit()
    return _out(db, cfg)


@router.post("/stop", response_model=MonitoringOut)
def stop(db: Session = Depends(get_db), _=Depends(editor)):
    cfg = get_config(db)
    cfg.enabled = False
    db.commit()
    return _out(db, cfg)


@router.put("/configuration", response_model=MonitoringOut)
def configure(body: MonitoringConfigIn, db: Session = Depends(get_db), _=Depends(editor)):
    cfg = get_config(db)
    cfg.interval_minutes = body.interval_minutes
    db.commit()
    return _out(db, cfg)
