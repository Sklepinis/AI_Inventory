"""E-mail notifications and background jobs.

Users choose per notification (profile -> E-mail notifications):
  low_stock       immediate | daily | off   an item dropped below its minimum
  expiring        daily | off               batches that expire within the warning period
  pending_review  daily | off               AI recognitions waiting for confirmation
  security        on | off                  (administrators) repeated failed sign-ins on an account

run_jobs() is called every minute by the scheduler: daily digests (after the organization's digest
hour, once a day), scheduled reports that are due, then sending the outbox.
"""

import logging
from datetime import UTC, date, datetime, timedelta

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from ..config import settings
from ..models import (
    ADMIN,
    OWNER,
    PENDING_REVIEW,
    AuditLog,
    InventoryItem,
    Organization,
    RecognitionOperation,
    Report,
    ReportSchedule,
    User,
)
from ..permissions import VIEW, can
from ..tenancy import set_org
from . import mailer

log = logging.getLogger("inventory.notify")

CHOICES = {
    "low_stock": ("immediate", "daily", "off"),
    "expiring": ("daily", "off"),
    "pending_review": ("daily", "off"),
    "security": ("on", "off"),
}
FAILED_LIMIT, FAILED_WINDOW = 5, timedelta(minutes=15)


def prefs(user: User) -> dict:
    """The user's choices, with defaults for anything not chosen yet."""
    admin = user.role in (ADMIN, OWNER)
    out = {
        "low_stock": "daily" if can(user, "inventory") else "off",
        "expiring": "daily" if can(user, "inventory") else "off",
        "pending_review": "daily"
        if (can(user, "recognition_history") or can(user, "recognition"))
        else "off",
        "security": "on" if admin else "off",
    }
    for k, v in (user.notify or {}).items():
        if k in CHOICES and v in CHOICES[k]:
            out[k] = v
    return out


def _members(db: Session, org_id: int) -> list[User]:
    return list(
        db.scalars(
            select(User).where(User.organization_id == org_id, User.is_active.is_(True), User.role != OWNER)
        )
    )


# ---------------------------------------------------------------- immediate alerts
def low_stock_crossed(db: Session, item: InventoryItem, old: int):
    """Called when a stock change takes an item below its minimum (it was at or above it before)."""
    if not item.min_quantity or item.quantity >= item.min_quantity or old < item.min_quantity:
        return
    for u in _members(db, item.organization_id):
        if prefs(u)["low_stock"] == "immediate" and can(u, "inventory"):
            mailer.queue(
                db,
                u.email,
                f"Low stock: {item.display_name}",
                f"Hello {u.name or u.email},\n\n{item.display_name} has dropped to {item.quantity} {item.unit} "
                f"(minimum {item.min_quantity}).\n\nOpen the inventory: {settings.app_url}/inventory?low_stock=1"
                + mailer.footer(),
                "low_stock",
                item.organization_id,
            )


def failed_logins(db: Session, user: User, ip: str | None):
    """After repeated failed sign-ins on an account, warn its administrators (once per window)."""
    since = datetime.now(UTC) - FAILED_WINDOW
    n = (
        db.scalar(
            select(func.count(AuditLog.id)).where(
                AuditLog.action == "user.login_failed",
                AuditLog.entity_id == user.id,
                AuditLog.created_at >= since,
            )
        )
        or 0
    )
    if n < FAILED_LIMIT:
        return
    if db.scalar(
        select(AuditLog.id)
        .where(
            AuditLog.action == "security.alert", AuditLog.entity_id == user.id, AuditLog.created_at >= since
        )
        .limit(1)
    ):
        return
    if user.role == OWNER:
        to = [user]
    else:
        to = [
            u for u in _members(db, user.organization_id) if u.role == ADMIN and prefs(u)["security"] == "on"
        ]
    for a in to:
        mailer.queue(
            db,
            a.email,
            f"Security: {n} failed sign-ins for {user.email}",
            f"Hello {a.name or a.email},\n\nThere were {n} failed sign-in attempts for {user.email} in the last "
            f"{int(FAILED_WINDOW.total_seconds() // 60)} minutes (last from {ip or 'unknown address'}).\n"
            "If this was not them, consider resetting the password and turning on two-factor sign-in."
            + mailer.footer(),
            "security",
            user.organization_id,
        )
    db.add(
        AuditLog(
            organization_id=user.organization_id if user.role != OWNER else None,
            user_id=None,
            user_name="System",
            action="security.alert",
            entity_type="User",
            entity_id=user.id,
            summary=f"{n} failed sign-ins for {user.email} - {len(to)} administrator(s) notified",
            ip=ip,
        )
    )
    db.commit()


# ---------------------------------------------------------------- daily digest
def digest_for(db: Session, u: User, org: Organization) -> str | None:
    """The daily summary for one user, or None when there is nothing to report."""
    from .inventory_service import InventoryService
    from .runtime_settings import get_settings
    from .stock_service import StockService

    p, parts = prefs(u), []
    if p["low_stock"] == "daily" and can(u, "inventory"):
        low = InventoryService(db).low_stock()
        if low:
            parts.append(
                f"Low stock ({len(low)}):\n"
                + "\n".join(
                    f"  • {i.display_name}: {i.quantity} {i.unit} (minimum {i.min_quantity})"
                    for i in low[:20]
                )
            )
    if p["expiring"] == "daily" and can(u, "inventory"):
        days = get_settings(db)["expiry_warning_days"]
        lots = StockService(db).expiring(days)
        if lots:
            today = date.today()
            parts.append(
                f"Expiring within {days} days ({len(lots)} batches):\n"
                + "\n".join(
                    f"  • {lot.item.display_name}{' batch ' + lot.lot_code if lot.lot_code else ''}: {lot.quantity} "
                    f"{lot.item.unit}, {'EXPIRED' if lot.expiry_date < today else 'expires ' + lot.expiry_date.isoformat()}"
                    for lot in lots[:20]
                )
            )
    if p["pending_review"] == "daily" and (can(u, "recognition_history") or can(u, "recognition")):
        n = db.scalar(
            select(func.count(RecognitionOperation.id)).where(RecognitionOperation.status == PENDING_REVIEW)
        )
        if n:
            parts.append(
                f"{n} AI recognition(s) waiting for your confirmation: {settings.app_url}/recognition-history"
                "?status=PENDING_REVIEW"
            )
    if not parts:
        return None
    return (
        f"Good morning {u.name or u.email},\n\nYour daily summary for {org.name}:\n\n"
        + "\n\n".join(parts)
        + mailer.footer()
    )


def run_digests(db: Session, org: Organization, now: datetime) -> int:
    own = dict(org.settings or {})
    if now.hour < int(own.get("digest_hour", 7)) or own.get("digest_last") == now.date().isoformat():
        return 0
    sent = 0
    for u in _members(db, org.id):
        body = digest_for(db, u, org)
        if body:
            mailer.queue(db, u.email, f"Daily summary - {org.name}", body, "digest", org.id)
            sent += 1
    own["digest_last"] = now.date().isoformat()
    org.settings = own
    db.commit()
    return sent


# ---------------------------------------------------------------- scheduled reports
def last_slot(s: ReportSchedule, now: datetime) -> datetime:
    """The most recent moment the schedule was meant to run (at or before now)."""
    base = now.replace(hour=s.hour, minute=0, second=0, microsecond=0)
    if s.frequency == "daily":
        return base if base <= now else base - timedelta(days=1)
    if s.frequency == "weekly":
        slot = base - timedelta(days=(now.weekday() - s.weekday) % 7)
        return slot if slot <= now else slot - timedelta(days=7)
    slot = base.replace(day=min(s.day_of_month, 28))
    if slot > now:
        prev = slot.replace(day=1) - timedelta(days=1)
        slot = prev.replace(day=min(s.day_of_month, 28))
    return slot


def is_due(s: ReportSchedule, now: datetime) -> bool:
    slot = last_slot(s, now)
    created = s.created_at if s.created_at.tzinfo else s.created_at.replace(tzinfo=UTC)
    last = (
        s.last_sent_at.replace(tzinfo=UTC) if s.last_sent_at and not s.last_sent_at.tzinfo else s.last_sent_at
    )
    return s.active and (last < slot if last else created <= slot)


def send_report(db: Session, s: ReportSchedule, now: datetime) -> bool:
    from . import report_service as rs
    from .export_service import ExportService

    u = s.user
    if not u or not u.is_active or not can(u, f"reports.{s.report_key}", VIEW):
        return False
    r = db.scalar(select(Report).where(Report.key == s.report_key))
    cfg = r.config if r else rs.default_config(s.report_key)
    name = r.name if r else rs.default_meta(s.report_key)[0]
    ctx = rs.Ctx(
        db,
        rs.make_period(s.days),
        category_id=cfg.get("category_id"),
        location_id=cfg.get("location_id"),
        prices=can(u, "inventory.prices", VIEW),
    )
    lines = []
    for w in cfg.get("widgets", []):
        if w["type"] != "kpi":
            continue
        d = rs.compute(ctx, w["metric"])
        if "value" not in d:
            continue
        label, fmt = w.get("title") or rs.METRICS[w["metric"]][0], rs.METRICS[w["metric"]][3]
        val = (
            f"€{d['value']:,.2f}"
            if fmt == "money"
            else f"{d['value']:,.1f}%"
            if fmt == "percent"
            else f"{d['value']:,.0f}"
        )
        prev = d.get("previous")
        change = f" ({(d['value'] - prev) / abs(prev) * 100:+.0f}% vs previous {s.days} days)" if prev else ""
        lines.append(f"  • {label}: {val}{change}")
    sheets = rs.export_sheets(ctx, cfg)
    data = ExportService.sheets_to_xlsx(sheets) if s.format == "xlsx" else ExportService.sheets_to_csv(sheets)
    when = now.strftime("%d %b %Y")
    body = (
        f"Hello {u.name or u.email},\n\nHere is your {s.frequency} {name} report for the last {s.days} days "
        f"(until {when}).\n\n"
        + ("\n".join(lines) + "\n\n" if lines else "")
        + f"The full report is attached. Open it online: {settings.app_url}/reports/{s.report_key}"
        + mailer.footer()
    )
    mailer.queue(
        db,
        u.email,
        f"{name} report - {when}",
        body,
        "report",
        s.organization_id,
        (f"{s.report_key}_{now.date().isoformat()}.{s.format}", data),
    )
    s.last_sent_at = now
    db.commit()
    return True


# ---------------------------------------------------------------- the loop
def run_jobs(db: Session, now: datetime | None = None) -> dict:
    now = now or datetime.now(UTC)
    done = {"digests": 0, "reports": 0, "sent": 0}
    for org in list(db.scalars(select(Organization).where(Organization.is_active.is_(True)))):
        set_org(db, org.id)
        try:
            done["digests"] += run_digests(db, org, now)
            for s in list(db.scalars(select(ReportSchedule).where(ReportSchedule.active.is_(True)))):
                if is_due(s, now):
                    done["reports"] += send_report(db, s, now)
        except Exception:
            db.rollback()
            log.exception("Background jobs failed for organization %s", org.id)
        finally:
            set_org(db, None)
    done["sent"] = mailer.flush(db)
    return done
