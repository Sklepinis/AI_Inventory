from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session

from ..config import DEFAULT_MODEL
from ..db import get_db
from ..deps import get_detector
from ..models import OWNER, User
from ..permissions import EDIT, require
from ..schemas import ModelInfo, SettingsIO, SettingsOut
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
def read(db: Session = Depends(get_db), det: ObjectDetector = Depends(get_detector),
         _=Depends(require("settings"))):
    return _out(db, det)


@router.put("", response_model=SettingsOut)
def write(body: SettingsIO, db: Session = Depends(get_db),
          det: ObjectDetector = Depends(get_detector),
          user: User = Depends(require("settings.recognition", EDIT))):
    """Recognition settings belong to the organization; the AI model is shared by the whole
    platform, so only the platform owner can change it."""
    data = body.model_dump()
    if data["model_weights"] != get_settings(db)["model_weights"]:
        if user.role != OWNER:
            raise HTTPException(403, "Only the platform owner can change the AI model")
        det.set_weights(data["model_weights"])
    save_settings(db, data)
    return _out(db, det)
