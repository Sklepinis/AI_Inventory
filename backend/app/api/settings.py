from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session

from ..config import DEFAULT_MODEL
from ..db import get_db
from ..deps import get_detector
from ..schemas import ModelInfo, SettingsIO, SettingsOut
from ..security import admin_only
from ..services.object_detector import ObjectDetector
from ..services.runtime_settings import get_settings, save_settings

router = APIRouter(prefix="/api/settings", tags=["settings"])


def _out(db: Session, det: ObjectDetector) -> SettingsOut:
    cfg = get_settings(db)
    real, fallback = det.resolve(cfg["model_weights"])
    note = (f"File '{cfg['model_weights']}' not found - using the default model {real}"
            if fallback else None)
    return SettingsOut(**cfg, model=ModelInfo(
        weights=real, is_custom=real != DEFAULT_MODEL and not fallback,
        loaded=det.model is not None, error=det.load_error or note))


@router.get("", response_model=SettingsOut)
def read(db: Session = Depends(get_db), det: ObjectDetector = Depends(get_detector)):
    return _out(db, det)


@router.put("", response_model=SettingsOut)
def write(body: SettingsIO, db: Session = Depends(get_db),
          det: ObjectDetector = Depends(get_detector), _=Depends(admin_only)):
    save_settings(db, body.model_dump())
    det.set_weights(body.model_weights)
    return _out(db, det)
