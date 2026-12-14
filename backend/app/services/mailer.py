"""E-mail: every message is stored in the outbox (email_messages) and sent by SMTP when a mail server
is configured (SMTP_HOST ...). Without one, messages are kept with status 'stored' so the platform owner
can read them in Platform settings -> E-mail (useful for demos and development).

Sending happens in the background (scheduler), so a slow mail server never slows a request down.
"""

import logging
import smtplib
from datetime import UTC, datetime
from email.message import EmailMessage as MimeMessage

from sqlalchemy import select
from sqlalchemy.orm import Session

from ..config import settings
from ..models import EmailMessage

log = logging.getLogger("inventory.mail")


def configured() -> bool:
    return bool(settings.smtp_host)


def queue(
    db: Session,
    to: str,
    subject: str,
    body: str,
    kind: str = "",
    org_id: int | None = None,
    attachment: tuple[str, bytes] | None = None,
) -> EmailMessage:
    """Adds a message to the outbox (committed by the caller)."""
    msg = EmailMessage(
        organization_id=org_id,
        to=to,
        subject=subject[:300],
        body=body,
        kind=kind,
        status="queued" if configured() else "stored",
    )
    if attachment:
        msg.attachment_name, msg.attachment = attachment
    db.add(msg)
    return msg


def footer() -> str:
    return f"\n\n--\nAI Inventory · {settings.app_url}\nYou can change which e-mails you get in your profile."


def _send(msg: EmailMessage):
    m = MimeMessage()
    m["From"], m["To"], m["Subject"] = settings.smtp_from, msg.to, msg.subject
    m.set_content(msg.body)
    if msg.attachment and msg.attachment_name:
        sub = (
            "vnd.openxmlformats-officedocument.spreadsheetml.sheet"
            if msg.attachment_name.endswith(".xlsx")
            else "csv"
        )
        m.add_attachment(
            msg.attachment,
            maintype="application" if sub != "csv" else "text",
            subtype=sub,
            filename=msg.attachment_name,
        )
    with smtplib.SMTP(settings.smtp_host, settings.smtp_port, timeout=20) as s:
        if settings.smtp_starttls:
            s.starttls()
        if settings.smtp_user:
            s.login(settings.smtp_user, settings.smtp_password)
        s.send_message(m)


def flush(db: Session, limit: int = 50) -> int:
    """Sends queued messages (called by the scheduler). Returns how many were sent."""
    if not configured():
        return 0
    sent = 0
    for msg in db.scalars(
        select(EmailMessage).where(EmailMessage.status == "queued").order_by(EmailMessage.id).limit(limit)
    ):
        try:
            _send(msg)
            msg.status, msg.sent_at, msg.error = "sent", datetime.now(UTC), None
            sent += 1
        except Exception as e:  # keep it for the outbox; the owner sees the error
            msg.status, msg.error = "failed", str(e)[:500]
            log.warning("E-mail to %s failed: %s", msg.to, e)
        db.commit()
    return sent
