"""Audit log of one organization (its administrators); the platform owner's view is in platform.py."""

from datetime import datetime
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Query, Response
from sqlalchemy import Select, func, or_, select
from sqlalchemy.orm import Session

from ..db import get_db
from ..models import AuditLog, Organization
from ..schemas import AuditOut, AuditPage
from ..security import admin_only
from ..services.export_service import ExportService
from ..tenancy import get_org

router = APIRouter(prefix="/api/audit", tags=["audit"], dependencies=[Depends(admin_only)])


def filtered(
    stmt: Select,
    q: str | None,
    action: str | None,
    user: str | None,
    date_from: datetime | None,
    date_to: datetime | None,
) -> Select:
    if q:
        like = f"%{q.lower()}%"
        stmt = stmt.where(
            or_(func.lower(AuditLog.summary).like(like), func.lower(AuditLog.user_name).like(like))
        )
    if action:  # "item" matches item.create / item.update ...
        stmt = stmt.where(or_(AuditLog.action == action, AuditLog.action.like(f"{action}.%")))
    if user:
        stmt = stmt.where(AuditLog.user_name == user)
    if date_from:
        stmt = stmt.where(AuditLog.created_at >= date_from)
    if date_to:
        stmt = stmt.where(AuditLog.created_at <= date_to)
    return stmt


def page_of(db: Session, stmt: Select, page: int, page_size: int) -> AuditPage:
    total = db.scalar(select(func.count()).select_from(stmt.subquery())) or 0
    rows = db.scalars(
        stmt.order_by(AuditLog.created_at.desc(), AuditLog.id.desc())
        .offset((page - 1) * page_size)
        .limit(page_size)
    ).all()
    orgs = {o.id: o.name for o in db.scalars(select(Organization))}
    return AuditPage(items=[out(a, orgs) for a in rows], total=total, page=page, page_size=page_size)


def out(a: AuditLog, orgs: dict[int, str]) -> AuditOut:
    return AuditOut(
        id=a.id,
        organization_id=a.organization_id,
        organization_name=orgs.get(a.organization_id),
        user_name=a.user_name,
        action=a.action,
        entity_type=a.entity_type,
        entity_id=a.entity_id,
        summary=a.summary,
        changes=a.changes,
        ip=a.ip,
        created_at=a.created_at,
    )


def export_rows(db: Session, stmt: Select) -> list[dict]:
    orgs = {o.id: o.name for o in db.scalars(select(Organization))}
    return [
        {
            "Time": a.created_at.strftime("%Y-%m-%d %H:%M:%S"),
            "Organization": orgs.get(a.organization_id, "Platform"),
            "User": a.user_name,
            "Action": a.action,
            "What": a.summary,
            "Changes": "; ".join(f"{k}: {v[0]} → {v[1]}" for k, v in (a.changes or {}).items()),
            "IP": a.ip or "",
        }
        for a in db.scalars(stmt.order_by(AuditLog.created_at.desc()).limit(20000))
    ]


def file(rows: list[dict], fmt: str, name: str) -> Response:
    if not rows:
        raise HTTPException(404, "Nothing to export")
    if fmt == "xlsx":
        xlsx = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
        return Response(
            ExportService.to_xlsx(rows),
            media_type=xlsx,
            headers={"Content-Disposition": f'attachment; filename="{name}.xlsx"'},
        )
    return Response(
        ExportService.to_csv(rows),
        media_type="text/csv; charset=utf-8",
        headers={"Content-Disposition": f'attachment; filename="{name}.csv"'},
    )


def _own(db: Session) -> Select:
    return select(AuditLog).where(AuditLog.organization_id == get_org(db))


@router.get("", response_model=AuditPage)
def list_audit(
    q: str | None = None,
    action: str | None = None,
    user: str | None = None,
    date_from: datetime | None = None,
    date_to: datetime | None = None,
    page: int = Query(1, ge=1),
    page_size: int = Query(50, ge=1, le=200),
    db: Session = Depends(get_db),
):
    return page_of(db, filtered(_own(db), q, action, user, date_from, date_to), page, page_size)


@router.get("/filters")
def filters(db: Session = Depends(get_db)):
    """Values for the filter menus: actions and people that appear in this organization's log."""
    own = AuditLog.organization_id == get_org(db)
    return {
        "actions": sorted(db.scalars(select(AuditLog.action).where(own).distinct())),
        "users": sorted(u for u in db.scalars(select(AuditLog.user_name).where(own).distinct()) if u),
    }


@router.get("/export")
def export(
    format: Literal["csv", "xlsx"] = "csv",
    q: str | None = None,
    action: str | None = None,
    user: str | None = None,
    date_from: datetime | None = None,
    date_to: datetime | None = None,
    db: Session = Depends(get_db),
):
    return file(export_rows(db, filtered(_own(db), q, action, user, date_from, date_to)), format, "audit_log")
