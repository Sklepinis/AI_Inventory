from sqlalchemy.orm import Session

from ..config import settings as env
from ..models import AppSetting, Organization
from ..tenancy import get_org

ORG_KEYS = ("confidence_threshold", "max_image_px", "known_only", "min_area_pct", "count_decrease_is_sale",
            "expiry_warning_days", "digest_hour")
GLOBAL_KEYS = ("model_weights",)  # one AI model for the whole platform (owner only)


def get_settings(db: Session, org_id: int | None = None) -> dict:
    """Platform settings + the settings of the session's (or the given) organization."""
    rows = {r.key: r.value for r in db.query(AppSetting).all()}
    org_id = org_id or get_org(db)
    org = db.get(Organization, org_id) if org_id else None
    own = (org.settings or {}) if org else {}
    return {
        "confidence_threshold": float(own.get("confidence_threshold", env.default_conf)),
        "max_image_px": int(own.get("max_image_px", env.default_max_image_px)),
        "model_weights": rows.get("model_weights", env.yolo_model_path),
        "known_only": bool(own.get("known_only", True)),
        "min_area_pct": float(own.get("min_area_pct", 1.0)),
        # an AI count lower than the stock: the difference was sold (else: recorded as a count correction)
        "count_decrease_is_sale": bool(own.get("count_decrease_is_sale", True)),
        "expiry_warning_days": int(own.get("expiry_warning_days", 30)),
        "digest_hour": int(own.get("digest_hour", 7)),
    }


def save_settings(db: Session, data: dict, org_id: int | None = None):
    org_id = org_id or get_org(db)
    org = db.get(Organization, org_id) if org_id else None
    if org is not None:
        own = dict(org.settings or {})
        own.update({k: v for k, v in data.items() if k in ORG_KEYS})
        org.settings = own
    for k in GLOBAL_KEYS:
        if k in data:
            row = db.get(AppSetting, k)
            if row:
                row.value = str(data[k])
            else:
                db.add(AppSetting(key=k, value=str(data[k])))
    db.commit()
