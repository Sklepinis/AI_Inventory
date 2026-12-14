"""The six customisable reports of an organization."""

from datetime import datetime
from typing import Literal

from fastapi import APIRouter, Body, Depends, HTTPException, Query, Request, Response
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..db import get_db
from ..models import Report, ReportSchedule, User
from ..permissions import EDIT, VIEW, can, require
from ..schemas import ScheduleIn
from ..services import audit
from ..services import report_service as rs
from ..services.export_service import ExportService

router = APIRouter(prefix="/api/reports", tags=["reports"], dependencies=[Depends(require("reports"))])


def _report(db: Session, key: str) -> Report:
    """The organization's copy of a report (created with the default widgets on first use)."""
    if key not in rs.REPORT_KEYS:
        raise HTTPException(404, "Report not found")
    r = db.scalar(select(Report).where(Report.key == key))
    if r is None:
        name, desc = rs.default_meta(key)
        r = Report(key=key, name=name, description=desc, config=rs.default_config(key))
        db.add(r)
        db.commit()
    return r


def _check(user: User, key: str, level: int = VIEW):
    if not can(user, f"reports.{key}", level):
        what = "customise" if level >= EDIT else "see"
        raise HTTPException(403, f"You don't have permission to {what} this report")


def _out(r: Report, user: User) -> dict:
    return {
        "key": r.key,
        "name": r.name,
        "description": r.description,
        "config": r.config,
        "updated_at": r.updated_at,
        "can_edit": can(user, f"reports.{r.key}", EDIT),
    }


def _ctx(db: Session, r: Report, user: User, days, date_from, date_to, category_id, location_id):
    cfg = r.config or {}
    try:
        period = rs.make_period(days or cfg.get("days") or 30, date_from, date_to)
    except ValueError as e:
        raise HTTPException(422, str(e))
    return rs.Ctx(
        db,
        period,
        category_id=category_id if category_id is not None else cfg.get("category_id"),
        location_id=location_id if location_id is not None else cfg.get("location_id"),
        prices=can(user, "inventory.prices", VIEW),
    )


@router.get("")
def list_reports(db: Session = Depends(get_db), user: User = Depends(require("reports"))):
    return [_out(_report(db, k), user) for k in rs.REPORT_KEYS if can(user, f"reports.{k}", VIEW)]


@router.get("/metrics")
def metrics():
    """Every metric a widget can show, with the display types it supports."""
    return {"metrics": rs.metrics_catalog(), "sizes": list(rs.SIZES), "periods": list(rs.PERIODS)}


@router.get("/{key}")
def get_report(key: str, db: Session = Depends(get_db), user: User = Depends(require("reports"))):
    _check(user, key)
    return _out(_report(db, key), user)


@router.put("/{key}")
def save_report(
    key: str,
    request: Request,
    name: str = Body(min_length=1, max_length=120),
    description: str = Body("", max_length=300),
    config: dict = Body(...),
    db: Session = Depends(get_db),
    user: User = Depends(require("reports")),
):
    _check(user, key, EDIT)
    r = _report(db, key)
    try:
        r.config = rs.validate_config(config)
    except ValueError as e:
        raise HTTPException(422, str(e))
    r.name, r.description = name.strip(), description.strip()
    db.commit()
    audit.record(
        db,
        user,
        "report.update",
        r,
        f"Customised report {r.name} ({len(r.config['widgets'])} widgets)",
        request=request,
    )
    return _out(r, user)


@router.post("/{key}/reset")
def reset_report(
    key: str, request: Request, db: Session = Depends(get_db), user: User = Depends(require("reports"))
):
    _check(user, key, EDIT)
    r = _report(db, key)
    r.name, r.description = rs.default_meta(key)
    r.config = rs.default_config(key)
    db.commit()
    audit.record(db, user, "report.reset", r, f"Reset report {r.name} to its default layout", request=request)
    return _out(r, user)


@router.get("/{key}/data")
def report_data(
    key: str,
    days: int | None = Query(None, ge=1, le=1100),
    date_from: datetime | None = None,
    date_to: datetime | None = None,
    category_id: int | None = None,
    location_id: int | None = None,
    db: Session = Depends(get_db),
    user: User = Depends(require("reports")),
):
    """Numbers for every widget. Query values override the report's saved filters."""
    _check(user, key)
    r = _report(db, key)
    return rs.report_data(_ctx(db, r, user, days, date_from, date_to, category_id, location_id), r.config)


@router.post("/{key}/preview")
def preview_report(
    key: str,
    config: dict = Body(...),
    days: int | None = Query(None, ge=1, le=1100),
    date_from: datetime | None = None,
    date_to: datetime | None = None,
    category_id: int | None = None,
    location_id: int | None = None,
    db: Session = Depends(get_db),
    user: User = Depends(require("reports")),
):
    """Numbers for an unsaved configuration (live preview while customising)."""
    _check(user, key, EDIT)
    r = _report(db, key)
    try:
        cfg = rs.validate_config(config)
    except ValueError as e:
        raise HTTPException(422, str(e))
    return rs.report_data(_ctx(db, r, user, days, date_from, date_to, category_id, location_id), cfg)


@router.get("/{key}/export")
def export_report(
    key: str,
    format: Literal["csv", "xlsx"] = "xlsx",
    days: int | None = Query(None, ge=1, le=1100),
    date_from: datetime | None = None,
    date_to: datetime | None = None,
    category_id: int | None = None,
    location_id: int | None = None,
    db: Session = Depends(get_db),
    user: User = Depends(require("reports")),
):
    _check(user, key)
    r = _report(db, key)
    sheets = rs.export_sheets(_ctx(db, r, user, days, date_from, date_to, category_id, location_id), r.config)
    if not sheets:
        raise HTTPException(404, "Nothing to export")
    name = f"report_{key}"
    if format == "xlsx":
        xlsx = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
        return Response(
            ExportService.sheets_to_xlsx(sheets),
            media_type=xlsx,
            headers={"Content-Disposition": f'attachment; filename="{name}.xlsx"'},
        )
    return Response(
        ExportService.sheets_to_csv(sheets),
        media_type="text/csv; charset=utf-8",
        headers={"Content-Disposition": f'attachment; filename="{name}.csv"'},
    )


# ---- scheduled e-mails of a report (each user manages their own)
def _sched_out(s: ReportSchedule) -> dict:
    return {
        "id": s.id,
        "report_key": s.report_key,
        "frequency": s.frequency,
        "weekday": s.weekday,
        "day_of_month": s.day_of_month,
        "hour": s.hour,
        "format": s.format,
        "days": s.days,
        "active": s.active,
        "last_sent_at": s.last_sent_at,
        "created_at": s.created_at,
    }


def _own_schedule(db: Session, user: User, key: str, sid: int) -> ReportSchedule:
    s = db.scalar(
        select(ReportSchedule).where(
            ReportSchedule.id == sid, ReportSchedule.report_key == key, ReportSchedule.user_id == user.id
        )
    )
    if not s:
        raise HTTPException(404, "Schedule not found")
    return s


@router.get("/{key}/schedules")
def list_schedules(key: str, db: Session = Depends(get_db), user: User = Depends(require("reports"))):
    _check(user, key)
    return [
        _sched_out(s)
        for s in db.scalars(
            select(ReportSchedule)
            .where(ReportSchedule.report_key == key, ReportSchedule.user_id == user.id)
            .order_by(ReportSchedule.id)
        )
    ]


@router.post("/{key}/schedules", status_code=201)
def add_schedule(
    key: str,
    body: ScheduleIn,
    request: Request,
    db: Session = Depends(get_db),
    user: User = Depends(require("reports")),
):
    _check(user, key)
    _report(db, key)
    s = ReportSchedule(report_key=key, user_id=user.id, **body.model_dump())
    db.add(s)
    db.commit()
    audit.record(
        db,
        user,
        "report.schedule",
        s,
        f"Scheduled the {key} report ({s.frequency}, {s.format})",
        request=request,
    )
    return _sched_out(s)


@router.put("/{key}/schedules/{sid}")
def update_schedule(
    key: str,
    sid: int,
    body: ScheduleIn,
    db: Session = Depends(get_db),
    user: User = Depends(require("reports")),
):
    s = _own_schedule(db, user, key, sid)
    for k, v in body.model_dump().items():
        setattr(s, k, v)
    db.commit()
    return _sched_out(s)


@router.delete("/{key}/schedules/{sid}", status_code=204)
def delete_schedule(
    key: str, sid: int, db: Session = Depends(get_db), user: User = Depends(require("reports"))
):
    db.delete(_own_schedule(db, user, key, sid))
    db.commit()
