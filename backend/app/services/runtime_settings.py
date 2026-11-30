from sqlalchemy.orm import Session

from ..config import settings as env
from ..models import AppSetting


def get_settings(db: Session) -> dict:
    rows = {r.key: r.value for r in db.query(AppSetting).all()}
    return {
        "confidence_threshold": float(rows.get("confidence_threshold", env.default_conf)),
        "max_image_px": int(rows.get("max_image_px", env.default_max_image_px)),
        "model_weights": rows.get("model_weights", env.yolo_model_path),
        "known_only": rows.get("known_only", "true").lower() == "true",
        "min_area_pct": float(rows.get("min_area_pct", 1.0)),
    }


def save_settings(db: Session, data: dict):
    for k, v in data.items():
        row = db.get(AppSetting, k)
        if row:
            row.value = str(v).lower() if isinstance(v, bool) else str(v)
        else:
            db.add(AppSetting(key=k, value=str(v).lower() if isinstance(v, bool) else str(v)))
    db.commit()
