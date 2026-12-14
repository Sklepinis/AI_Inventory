"""Platform owner console: monitor every organization (read-only numbers, computed per organization)."""

from datetime import datetime
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from pydantic import BaseModel, EmailStr, Field
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from ..db import get_db
from ..deps import get_detector
from ..models import (
    ADMIN,
    OWNER,
    AuditLog,
    Category,
    InventoryTransaction,
    Organization,
    RecognitionOperation,
    Role,
    StorageLocation,
    User,
)
from ..schemas import AuditPage
from ..security import hash_password, owner_only
from ..services import audit, training_service
from ..services import report_service as rs
from ..services.object_detector import ObjectDetector
from ..services.runtime_settings import get_settings, save_settings
from ..tenancy import set_org
from . import audit as audit_api

router = APIRouter(prefix="/api/platform", tags=["platform"], dependencies=[Depends(owner_only)])

SUMMARY_KPIS = (
    "items_count",
    "units_total",
    "stock_value_cost",
    "revenue",
    "gross_profit",
    "units_sold",
    "movements_count",
    "recognitions_count",
    "confirm_rate",
    "failed_count",
    "low_stock_count",
    "active_users",
)


def _period(days: int, date_from: datetime | None, date_to: datetime | None) -> rs.Period:
    try:
        return rs.make_period(days, date_from, date_to)
    except ValueError as e:
        raise HTTPException(422, str(e))


def _members(org_id: int):
    return select(User).where(User.organization_id == org_id, User.role != OWNER)


def _last_activity(db: Session) -> datetime | None:
    """Latest stock change or recognition of the session's organization."""
    times = [
        db.scalar(select(func.max(InventoryTransaction.created_at))),
        db.scalar(select(func.max(RecognitionOperation.created_at))),
    ]
    times = [rs._aware(t) for t in times if t]
    return max(times) if times else None


def _summary(db: Session, org: Organization, period: rs.Period) -> dict:
    set_org(db, org.id)  # every query below sees only this organization
    try:
        ctx = rs.Ctx(db, period, prices=True)
        k = {m: rs.compute(ctx, m) for m in SUMMARY_KPIS}
        users = db.scalar(select(func.count()).select_from(_members(org.id).subquery())) or 0
        return {
            "id": org.id,
            "name": org.name,
            "is_active": org.is_active,
            "created_at": org.created_at,
            "users": users,
            "admins": [
                u.email for u in db.scalars(_members(org.id).where(User.role == ADMIN).order_by(User.id))
            ],
            "kpis": k,
            "revenue_series": rs.compute(ctx, "revenue_series")["points"],
            "movements_series": rs.compute(ctx, "movements_series")["points"],
            "recognitions_series": rs.compute(ctx, "recognitions_series")["points"],
            "last_activity": _last_activity(db),
        }
    finally:
        set_org(db, None)


def _sum_points(series: list[list[dict]]) -> list[dict]:
    if not series:
        return []
    return [
        {"label": pts[0]["label"], "value": round(sum(p["value"] for p in pts), 2)} for pts in zip(*series)
    ]


@router.get("/overview")
def overview(
    days: int = Query(30, ge=1, le=1100),
    date_from: datetime | None = None,
    date_to: datetime | None = None,
    db: Session = Depends(get_db),
):
    """Totals across the platform and a summary row per organization."""
    period = _period(days, date_from, date_to)
    orgs = [_summary(db, o, period) for o in db.scalars(select(Organization).order_by(Organization.name))]

    def total(metric: str, field: str = "value") -> float:
        return round(sum((o["kpis"][metric].get(field) or 0) for o in orgs), 2)

    return {
        "period": {"start": period.start.isoformat(), "end": period.end.isoformat()},
        "totals": {
            "organizations": len(orgs),
            "active_organizations": sum(o["is_active"] for o in orgs),
            "users": sum(o["users"] for o in orgs),
            "items": total("items_count"),
            "units": total("units_total"),
            "stock_value": total("stock_value_cost"),
            "revenue": {"value": total("revenue"), "previous": total("revenue", "previous")},
            "gross_profit": {"value": total("gross_profit"), "previous": total("gross_profit", "previous")},
            "movements": {
                "value": total("movements_count"),
                "previous": total("movements_count", "previous"),
            },
            "recognitions": {
                "value": total("recognitions_count"),
                "previous": total("recognitions_count", "previous"),
            },
            "low_stock": total("low_stock_count"),
        },
        "series": {
            "revenue": _sum_points([o["revenue_series"] for o in orgs]),
            "movements": _sum_points([o["movements_series"] for o in orgs]),
            "recognitions": _sum_points([o["recognitions_series"] for o in orgs]),
        },
        "organizations": orgs,
    }


DETAIL = {
    "kpis": SUMMARY_KPIS + ("margin_pct", "units_in", "units_out", "out_of_stock_count", "reorder_cost"),
    "series": ("revenue_series", "movements_series", "net_change_series", "recognitions_series"),
    "breakdowns": (
        "units_by_category",
        "value_by_category",
        "revenue_by_item",
        "recognitions_by_status",
        "movements_by_user",
        "detected_classes",
    ),
    "tables": ("movements_table", "recognition_table", "low_stock_table"),
}


@router.get("/organizations/{oid}")
def organization_detail(
    oid: int,
    days: int = Query(30, ge=1, le=1100),
    date_from: datetime | None = None,
    date_to: datetime | None = None,
    db: Session = Depends(get_db),
):
    """Everything the owner needs to monitor one organization (read-only)."""
    org = db.get(Organization, oid)
    if not org:
        raise HTTPException(404, "Organization not found")
    period = _period(days, date_from, date_to)
    out = _summary(db, org, period)
    set_org(db, org.id)
    try:
        ctx = rs.Ctx(db, period, prices=True)
        for group, metrics in DETAIL.items():
            out[group] = {m: rs.compute(ctx, m) for m in metrics}
        for table in ("movements_table", "recognition_table"):
            out["tables"][table]["rows"] = out["tables"][table]["rows"][:15]
        out["counts"] = {
            "categories": db.scalar(select(func.count(Category.id))) or 0,
            "locations": db.scalar(select(func.count(StorageLocation.id))) or 0,
            "roles": [
                {
                    "name": r.name,
                    "users": db.scalar(select(func.count(User.id)).where(User.role_id == r.id)) or 0,
                }
                for r in db.scalars(select(Role).order_by(Role.name))
            ],
        }
        last = {}
        for uid, t in db.execute(
            select(InventoryTransaction.user_id, func.max(InventoryTransaction.created_at)).group_by(
                InventoryTransaction.user_id
            )
        ):
            last[uid] = rs._aware(t)
        for uid, t in db.execute(
            select(RecognitionOperation.user_id, func.max(RecognitionOperation.created_at)).group_by(
                RecognitionOperation.user_id
            )
        ):
            last[uid] = max(filter(None, [last.get(uid), rs._aware(t)]))
        out["user_list"] = [
            {
                "id": u.id,
                "name": u.name,
                "email": u.email,
                "role": u.role,
                "is_active": u.is_active,
                "role_name": u.access_role.name if u.access_role else None,
                "created_at": u.created_at,
                "last_activity": last.get(u.id),
            }
            for u in db.scalars(_members(org.id).order_by(User.role, User.name))
        ]
    finally:
        set_org(db, None)
    return out


class AdminIn(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    email: EmailStr
    password: str = Field(min_length=8, max_length=128)


@router.post("/organizations/{oid}/admins", status_code=201)
def add_admin(
    oid: int,
    body: AdminIn,
    request: Request,
    db: Session = Depends(get_db),
    owner: User = Depends(owner_only),
):
    """An extra administrator, e.g. when the organization's admin has left or is locked out."""
    if not db.get(Organization, oid):
        raise HTTPException(404, "Organization not found")
    if db.scalar(select(User.id).where(User.email == body.email.lower())):
        raise HTTPException(409, "This email is already in use")
    u = User(
        email=body.email.lower(),
        name=body.name.strip(),
        role=ADMIN,
        password_hash=hash_password(body.password),
        organization_id=oid,
    )
    db.add(u)
    db.commit()
    audit.record(
        db,
        owner,
        "user.create",
        u,
        f"Platform owner added administrator {u.email}",
        request=request,
        org_id=oid,
    )
    return {"id": u.id, "email": u.email, "name": u.name}


class ModelIn(BaseModel):
    model_weights: str = Field(min_length=1, max_length=300)


def _model_out(db: Session, det: ObjectDetector) -> dict:
    cfg = get_settings(db)
    real, fallback = det.resolve(cfg["model_weights"])
    note = f"File '{cfg['model_weights']}' not found - using the default model {real}" if fallback else None
    return {
        "model_weights": cfg["model_weights"],
        "active": real,
        "loaded": det.model is not None,
        "error": det.load_error or note,
    }


@router.get("/model")
def model(db: Session = Depends(get_db), det: ObjectDetector = Depends(get_detector)):
    """The AI model shared by every organization."""
    return _model_out(db, det)


@router.put("/model")
def set_model(
    body: ModelIn,
    request: Request,
    db: Session = Depends(get_db),
    det: ObjectDetector = Depends(get_detector),
    owner: User = Depends(owner_only),
):
    before = get_settings(db)["model_weights"]
    save_settings(db, {"model_weights": body.model_weights.strip()})
    if before != body.model_weights.strip():
        audit.record(
            db,
            owner,
            "platform.model",
            None,
            f"AI model changed to {body.model_weights.strip()}",
            {"model_weights": [before, body.model_weights.strip()]},
            request,
            entity_type="Platform",
        )
    det.set_weights(body.model_weights.strip())
    return _model_out(db, det)


@router.get("/audit", response_model=AuditPage)
def platform_audit(
    org_id: int | None = Query(None, description="0 = platform-level actions only"),
    q: str | None = None,
    action: str | None = None,
    user: str | None = None,
    date_from: datetime | None = None,
    date_to: datetime | None = None,
    page: int = Query(1, ge=1),
    page_size: int = Query(50, ge=1, le=200),
    db: Session = Depends(get_db),
):
    """The audit log of every organization (and of the platform owner's own actions)."""
    return audit_api.page_of(
        db, audit_api.filtered(_audit_scope(org_id), q, action, user, date_from, date_to), page, page_size
    )


@router.get("/audit/export")
def platform_audit_export(
    format: Literal["csv", "xlsx"] = "csv",
    org_id: int | None = None,
    q: str | None = None,
    action: str | None = None,
    user: str | None = None,
    date_from: datetime | None = None,
    date_to: datetime | None = None,
    db: Session = Depends(get_db),
):
    stmt = audit_api.filtered(_audit_scope(org_id), q, action, user, date_from, date_to)
    return audit_api.file(audit_api.export_rows(db, stmt), format, "platform_audit_log")


@router.get("/audit/filters")
def platform_audit_filters(db: Session = Depends(get_db)):
    return {
        "actions": sorted(db.scalars(select(AuditLog.action).distinct())),
        "users": sorted(u for u in db.scalars(select(AuditLog.user_name).distinct()) if u),
    }


def _audit_scope(org_id: int | None):
    stmt = select(AuditLog)
    if org_id == 0:
        return stmt.where(AuditLog.organization_id.is_(None))
    if org_id:
        return stmt.where(AuditLog.organization_id == org_id)
    return stmt


@router.get("/training")
def training_overview(db: Session = Depends(get_db)):
    """How much each organization has taught the AI: corrected recognitions and 'teach' photos."""
    rows, classes = [], {}
    for org in db.scalars(select(Organization).order_by(Organization.name)):
        set_org(db, org.id)
        try:
            st = training_service.stats(db)
        finally:
            set_org(db, None)
        rows.append(
            {
                "id": org.id,
                "name": org.name,
                "images": st["images"],
                "boxes": st["boxes"],
                "corrected": st["corrected"],
                "taught": st["taught"],
                "classes": len(st["classes"]),
            }
        )
        for c in st["classes"]:
            agg = classes.setdefault(
                c["name"], {"name": c["name"], "boxes": 0, "images": 0, "organizations": 0}
            )
            agg["boxes"] += c["boxes"]
            agg["images"] += c["images"]
            agg["organizations"] += 1
    return {
        "organizations": rows,
        "classes": sorted(classes.values(), key=lambda c: -c["boxes"]),
        "target": training_service.TARGET_PER_CLASS,
        "minimum": training_service.MIN_PER_CLASS,
        "command": "python -m training all --config training/configs/learn.yaml",
    }


# ---- e-mail outbox and security (platform owner)
@router.get("/emails")
def emails(limit: int = Query(50, ge=1, le=200), db: Session = Depends(get_db)):
    """The latest e-mails (sent, or kept here when no mail server is configured)."""
    from ..models import EmailMessage
    from ..services import mailer

    orgs = {o.id: o.name for o in db.scalars(select(Organization))}
    rows = db.scalars(select(EmailMessage).order_by(EmailMessage.id.desc()).limit(limit))
    return {
        "configured": mailer.configured(),
        "messages": [
            {
                "id": m.id,
                "to": m.to,
                "subject": m.subject,
                "kind": m.kind,
                "status": m.status,
                "error": m.error,
                "organization": orgs.get(m.organization_id),
                "created_at": m.created_at,
                "body": m.body,
                "attachment_name": m.attachment_name,
            }
            for m in rows
        ],
    }


class TestMailIn(BaseModel):
    to: EmailStr


@router.post("/emails/test")
def test_email(body: TestMailIn, db: Session = Depends(get_db)):
    from ..services import mailer

    mailer.queue(
        db,
        body.to,
        "AI Inventory test e-mail",
        "This is a test e-mail from AI Inventory." + mailer.footer(),
        "test",
    )
    db.commit()
    sent = mailer.flush(db)
    return {"configured": mailer.configured(), "sent": sent}


class SecurityIn(BaseModel):
    require_admin_2fa: bool


@router.get("/security")
def security(db: Session = Depends(get_db)):
    from ..models import AppSetting

    row = db.get(AppSetting, "require_admin_2fa")
    return {"require_admin_2fa": bool(row and row.value == "true")}


@router.put("/security")
def set_security(
    body: SecurityIn, request: Request, db: Session = Depends(get_db), owner: User = Depends(owner_only)
):
    from ..models import AppSetting

    if body.require_admin_2fa and not owner.totp_enabled:
        raise HTTPException(409, "Turn on two-factor sign-in for your own account first (your profile)")
    row = db.get(AppSetting, "require_admin_2fa") or AppSetting(key="require_admin_2fa", value="false")
    before = row.value
    row.value = "true" if body.require_admin_2fa else "false"
    db.add(row)
    db.commit()
    if before != row.value:
        audit.record(
            db,
            owner,
            "platform.security",
            None,
            f"Two-factor sign-in for administrators {'required' if body.require_admin_2fa else 'optional'}",
            {"require_admin_2fa": [before == "true", body.require_admin_2fa]},
            request,
            entity_type="Platform",
        )
    return {"require_admin_2fa": body.require_admin_2fa}
