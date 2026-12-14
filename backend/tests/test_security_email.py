"""Password reset by e-mail, two-factor sign-in, e-mail notifications and scheduled reports."""
import os
import re
import sys
import tempfile
from datetime import UTC, datetime, timedelta

if "app.main" not in sys.modules:  # running this file on its own
    _tmp = tempfile.mkdtemp()
    os.environ["DATABASE_URL"] = f"sqlite:///{_tmp}/test.db"
    os.environ["UPLOAD_DIR"] = f"{_tmp}/uploads"
    os.environ["PRELOAD_MODEL"] = "false"
    os.environ["SCHEDULER_ENABLED"] = "false"

import pytest
from fastapi.testclient import TestClient

from app.db import SessionLocal
from app.main import app
from app.models import EmailMessage
from app.services import totp
from app.services.notifications import run_jobs


def login(email, password):
    return TestClient(app).post("/api/auth/login", json={"email": email, "password": password})


def signed_in(email, password) -> TestClient:
    c = TestClient(app)
    r = c.post("/api/auth/login", json={"email": email, "password": password})
    assert r.status_code == 200 and r.json()["access_token"], r.text
    c.headers["Authorization"] = f"Bearer {r.json()['access_token']}"
    return c


def outbox(to: str) -> list[EmailMessage]:
    with SessionLocal() as db:
        return list(db.query(EmailMessage).filter(EmailMessage.to == to).order_by(EmailMessage.id))


@pytest.fixture(scope="module")
def org():
    with TestClient(app):
        owner = signed_in("admin@example.com", "admin123")
        r = owner.post("/api/organizations", json={"name": "Safe Co", "admin_name": "Sam", "admin_email": "sam@safe.com",
                                                   "admin_password": "sam-password-1"})
        assert r.status_code == 201, r.text
        sam = signed_in("sam@safe.com", "sam-password-1")
        sam.post("/api/users", json={"email": "ula@safe.com", "name": "Ula", "password": "ula-password-1"})
        yield {"owner": owner, "sam": sam}


def test_totp_matches_the_rfc():
    secret = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ"  # RFC 6238 test key "12345678901234567890"
    assert totp.now_code(secret, at=59) == "287082"
    assert totp.verify(secret, "287082", at=59 + 25) and not totp.verify(secret, "287082", at=59 + 95)


def test_password_reset_by_email(org):
    old = signed_in("ula@safe.com", "ula-password-1")
    assert TestClient(app).post("/api/auth/forgot", json={"email": "nobody@safe.com"}).status_code == 202
    assert outbox("nobody@safe.com") == []  # same answer, nothing sent
    assert TestClient(app).post("/api/auth/forgot", json={"email": "ULA@safe.com"}).status_code == 202
    mail = outbox("ula@safe.com")[-1]
    assert mail.kind == "password_reset" and mail.status == "stored"  # no SMTP: kept in the outbox
    token = re.search(r"reset-password\?token=([\w-]+)", mail.body).group(1)
    c = TestClient(app)
    assert c.post("/api/auth/reset", json={"token": "x" * 30, "password": "new-ula-pass1"}).status_code == 400
    assert c.post("/api/auth/reset", json={"token": token, "password": "new-ula-pass1"}).status_code == 204
    assert c.post("/api/auth/reset", json={"token": token, "password": "again-ula-pass"}).status_code == 400  # one use
    assert login("ula@safe.com", "ula-password-1").status_code == 401
    assert login("ula@safe.com", "new-ula-pass1").status_code == 200
    assert old.get("/api/auth/me").status_code == 401  # signed out everywhere
    log = org["sam"].get("/api/audit?action=user").json()["items"]
    assert any(e["action"] == "user.password_reset" for e in log)


def test_two_factor_sign_in(org):
    ula = signed_in("ula@safe.com", "new-ula-pass1")
    setup = ula.post("/api/auth/2fa/setup").json()
    assert setup["uri"].startswith("otpauth://totp/") and setup["secret"] in setup["uri"]
    assert ula.post("/api/auth/2fa/enable", json={"code": "000000"}).status_code == 400
    codes = ula.post("/api/auth/2fa/enable", json={"code": totp.now_code(setup["secret"])}).json()["recovery_codes"]
    assert len(codes) == 10 and ula.get("/api/auth/me").json()["totp_enabled"]
    # password alone is not enough any more
    r = login("ula@safe.com", "new-ula-pass1").json()
    assert r["mfa_required"] and r["access_token"] is None
    c = TestClient(app)
    assert c.post("/api/auth/login/2fa", json={"mfa_token": r["mfa_token"], "code": "123456"}).status_code == 401
    ok = c.post("/api/auth/login/2fa", json={"mfa_token": r["mfa_token"], "code": totp.now_code(setup["secret"])})
    assert ok.status_code == 200 and ok.json()["access_token"]
    # the half-way token cannot be used as a sign-in
    c.headers["Authorization"] = f"Bearer {r['mfa_token']}"
    assert c.get("/api/auth/me").status_code == 401
    # a recovery code works once
    r2 = login("ula@safe.com", "new-ula-pass1").json()
    assert TestClient(app).post("/api/auth/login/2fa", json={"mfa_token": r2["mfa_token"], "code": codes[0]}).status_code == 200
    r3 = login("ula@safe.com", "new-ula-pass1").json()
    assert TestClient(app).post("/api/auth/login/2fa", json={"mfa_token": r3["mfa_token"], "code": codes[0]}).status_code == 401
    # turning it off needs the password and a code
    assert ula.post("/api/auth/2fa/disable", json={"password": "wrong", "code": codes[1]}).status_code == 400
    assert ula.post("/api/auth/2fa/disable", json={"password": "new-ula-pass1", "code": codes[1]}).status_code == 204
    assert login("ula@safe.com", "new-ula-pass1").json()["access_token"]


def test_owner_can_require_two_factor_for_admins(org):
    owner, sam = org["owner"], org["sam"]
    assert owner.put("/api/platform/security", json={"require_admin_2fa": True}).status_code == 409  # owner first
    s = owner.post("/api/auth/2fa/setup").json()
    owner.post("/api/auth/2fa/enable", json={"code": totp.now_code(s["secret"])})
    assert owner.put("/api/platform/security", json={"require_admin_2fa": True}).json()["require_admin_2fa"]
    try:
        # an admin without two-factor can only reach their profile until they set it up
        assert sam.get("/api/inventory").status_code == 403
        assert sam.get("/api/auth/me").json()["mfa_setup_required"] is True
        ss = sam.post("/api/auth/2fa/setup").json()
        sam.post("/api/auth/2fa/enable", json={"code": totp.now_code(ss["secret"])})
        assert sam.get("/api/inventory").status_code == 200
        # ordinary users are not affected
        assert signed_in("ula@safe.com", "new-ula-pass1").get("/api/inventory").status_code == 200
    finally:
        owner.put("/api/platform/security", json={"require_admin_2fa": False})
        # the owner account is shared with the other test files: back to password-only sign-in
        owner.post("/api/auth/2fa/disable", json={"password": "admin123", "code": totp.now_code(s["secret"])})


def test_notifications(org):
    sam = org["sam"]
    prefs = sam.get("/api/auth/me/notifications").json()
    assert prefs["values"]["low_stock"] == "daily" and prefs["values"]["security"] == "on"
    assert sam.put("/api/auth/me/notifications", json={"low_stock": "immediate"}).json()["values"]["low_stock"] == "immediate"
    assert sam.put("/api/auth/me/notifications", json={"low_stock": "hourly"}).status_code == 422
    cat = sam.post("/api/categories", json={"name": "Safes"}).json()["id"]
    item = sam.post("/api/inventory", json={"name": "Small safe", "category_id": cat, "quantity": 5, "min_quantity": 3}).json()
    sam.post(f"/api/inventory/{item['id']}/sell", json={"quantity": 1})  # 4: still fine
    assert not [m for m in outbox("sam@safe.com") if m.kind == "low_stock"]
    sam.post(f"/api/inventory/{item['id']}/sell", json={"quantity": 2})  # 2 < 3: alert, once
    sam.post(f"/api/inventory/{item['id']}/sell", json={"quantity": 1})
    alerts = [m for m in outbox("sam@safe.com") if m.kind == "low_stock"]
    assert len(alerts) == 1 and "Small safe" in alerts[0].subject
    # repeated failed sign-ins warn the administrators (once per 15 minutes)
    for _ in range(6):
        TestClient(app).post("/api/auth/login", json={"email": "ula@safe.com", "password": "nope-nope"})
    sec = [m for m in outbox("sam@safe.com") if m.kind == "security"]
    assert len(sec) == 1 and "ula@safe.com" in sec[0].subject
    # the daily summary (after the digest hour, once a day)
    with SessionLocal() as db:
        morning = datetime.now(UTC).replace(hour=8, minute=0) + timedelta(days=1)
        run_jobs(db, morning)
        run_jobs(db, morning + timedelta(hours=1))
    # Sam chose immediate low-stock alerts, so his summary has nothing new; Ula gets low stock daily
    assert not [m for m in outbox("sam@safe.com") if m.kind == "digest"]
    digests = [m for m in outbox("ula@safe.com") if m.kind == "digest"]
    assert len(digests) == 1 and "Small safe" in digests[0].body


def test_scheduled_report(org):
    sam = org["sam"]
    r = sam.post("/api/reports/sales/schedules", json={"frequency": "weekly", "weekday": 0, "hour": 6, "days": 7})
    assert r.status_code == 201, r.text
    assert len(sam.get("/api/reports/sales/schedules").json()) == 1
    assert sam.post("/api/reports/sales/schedules", json={"frequency": "hourly"}).status_code == 422
    now = datetime.now(UTC)
    next_monday = (now + timedelta(days=(7 - now.weekday()) % 7 or 7)).replace(hour=6, minute=5)
    with SessionLocal() as db:
        run_jobs(db, next_monday)
        run_jobs(db, next_monday + timedelta(hours=3))  # not again the same week
    mails = [m for m in outbox("sam@safe.com") if m.kind == "report"]
    assert len(mails) == 1
    assert mails[0].attachment_name.endswith(".xlsx") and mails[0].attachment[:2] == b"PK"
    assert "Revenue" in mails[0].body
    # owner's outbox view
    box = org["owner"].get("/api/platform/emails").json()
    assert box["configured"] is False and any(m["kind"] == "report" for m in box["messages"])
    sid = r.json()["id"]
    assert sam.delete(f"/api/reports/sales/schedules/{sid}").status_code == 204
