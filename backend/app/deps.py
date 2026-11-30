from fastapi import Depends
from sqlalchemy.orm import Session

from .db import get_db
from .services.object_detector import ObjectDetector
from .services.runtime_settings import get_settings

_detector: ObjectDetector | None = None


def get_detector(db: Session = Depends(get_db)) -> ObjectDetector:
    """One shared detector for the whole app (the model is loaded once)."""
    global _detector
    if _detector is None:
        _detector = ObjectDetector(get_settings(db)["model_weights"])
    return _detector
