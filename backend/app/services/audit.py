"""Audit log: who did what, when, with the values before and after.

    audit.record(db, user, "item.update", item, "Changed Hammer", changes=audit.diff(before, after))

Entries are written in their own small transaction, so a failing audit never blocks the action
and an audit entry is only written once the action itself was saved.
"""

import logging
from typing import Any

from fastapi import Request
from sqlalchemy.orm import Session

from ..models import AuditLog, User
from ..tenancy import get_org

log = logging.getLogger("inventory.audit")

# fields never stored in the log
SECRET = {"password", "password_hash"}


def snapshot(obj: Any, fields: tuple[str, ...]) -> dict:
    return {f: getattr(obj, f, None) for f in fields}


def _plain(v: Any) -> Any:
    if isinstance(v, (str, int, float, bool)) or v is None:
        return v
    if isinstance(v, (list, tuple)):
        return [_plain(x) for x in v]
    if isinstance(v, dict):
        return {str(k): _plain(x) for k, x in v.items()}
    return str(v)


def diff(before: dict, after: dict) -> dict:
    """{field: [before, after]} for the fields that changed (secrets are masked)."""
    out = {}
    for k in sorted(set(before) | set(after)):
        a, b = before.get(k), after.get(k)
        if a != b:
            out[k] = ["•••", "•••"] if k in SECRET else [_plain(a), _plain(b)]
    return out


def record(db: Session, user: User | None, action: str, entity: Any = None, summary: str = "",
           changes: dict | None = None, request: Request | None = None, org_id: int | None = None,
           entity_type: str | None = None, entity_id: int | None = None):
    """Writes one audit entry. org_id defaults to the session's organization (None = platform)."""
    try:
        entry = AuditLog(
            organization_id=org_id if org_id is not None else get_org(db),
            user_id=user.id if user else None,
            user_name=(user.name or user.email) if user else "",
            action=action,
            entity_type=entity_type or (type(entity).__name__ if entity is not None else ""),
            entity_id=entity_id if entity_id is not None else getattr(entity, "id", None),
            summary=summary[:300],
            changes=changes or None,
            ip=(request.client.host if request and request.client else None),
        )
        db.add(entry)
        db.commit()
    except Exception:  # the audit must never break the action it describes
        db.rollback()
        log.exception("Could not write audit entry %s", action)
