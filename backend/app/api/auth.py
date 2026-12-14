import hashlib
import secrets
from datetime import UTC, datetime, timedelta
from pathlib import Path

from fastapi import APIRouter, Depends, File, HTTPException, Request, UploadFile
from fastapi.concurrency import run_in_threadpool
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from ..config import settings
from ..db import get_db
from ..models import PasswordReset, User
from ..schemas import (
    CodeIn,
    DisableMfaIn,
    ForgotIn,
    LoginIn,
    MeOut,
    MfaLoginIn,
    NotifyIn,
    PasswordChange,
    ProfileUpdate,
    ResetIn,
    TokenOut,
)
from ..security import (
    check_organization,
    check_password,
    create_mfa_token,
    create_token,
    current_user,
    hash_password,
    throttle_check,
    throttle_fail,
    throttle_reset,
    user_from_token,
)
from ..serializers import me_out
from ..services import audit, mailer, notifications, totp
from ..services.image_service import ImageError, ImageService

router = APIRouter(prefix="/api/auth", tags=["auth"])


@router.post("/login", response_model=TokenOut)
def login(body: LoginIn, request: Request, db: Session = Depends(get_db)):
    email = body.email.strip().lower()
    throttle_check(request, email)
    user = db.scalar(select(User).where(User.email == email))
    if not user or not check_password(body.password, user.password_hash):
        throttle_fail(request, email)
        if user:  # failed attempts on a real account are worth knowing about
            audit.record(
                db,
                user,
                "user.login_failed",
                user,
                f"Failed sign-in for {email}",
                request=request,
                org_id=user.organization_id if user.role != "owner" else None,
            )
            notifications.failed_logins(db, user, request.client.host if request.client else None)
        raise HTTPException(401, "Incorrect email or password")
    if not user.is_active:
        raise HTTPException(403, "Account is disabled. Please contact an administrator.")
    check_organization(user)
    throttle_reset(request, email)
    if user.totp_enabled:  # second step: the code from the authenticator app
        return TokenOut(mfa_required=True, mfa_token=create_mfa_token(user))
    return _signed_in(db, user, request)


def _org_of(user: User) -> int | None:
    return user.organization_id if user.role != "owner" else None


def _signed_in(db: Session, user: User, request: Request, how: str = "") -> TokenOut:
    audit.record(
        db, user, "user.login", user, f"{user.email} signed in{how}", request=request, org_id=_org_of(user)
    )
    return TokenOut(access_token=create_token(user), user=me_out(user))


@router.post("/login/2fa", response_model=TokenOut)
def login_second_step(body: MfaLoginIn, request: Request, db: Session = Depends(get_db)):
    """The 6-digit code from the authenticator app (or a one-time recovery code)."""
    user = user_from_token(body.mfa_token, db, typ="mfa")
    key = f"2fa:{user.id}"
    throttle_check(request, key)
    if totp.verify(user.totp_secret, body.code):
        throttle_reset(request, key)
        return _signed_in(db, user, request, " (two-factor)")
    left = totp.use_recovery_code(user.recovery_codes, body.code)
    if left is not None:
        user.recovery_codes = left
        db.commit()
        throttle_reset(request, key)
        audit.record(
            db,
            user,
            "user.recovery_code",
            user,
            f"{user.email} used a recovery code ({len(left)} left)",
            request=request,
            org_id=_org_of(user),
        )
        return _signed_in(db, user, request, " (recovery code)")
    throttle_fail(request, key)
    audit.record(
        db,
        user,
        "user.login_failed",
        user,
        f"Wrong two-factor code for {user.email}",
        request=request,
        org_id=_org_of(user),
    )
    raise HTTPException(401, "The code is not correct (or has expired) - try the newest one")


# ---- password reset by e-mail
@router.post("/forgot", status_code=202)
def forgot(body: ForgotIn, request: Request, db: Session = Depends(get_db)):
    """Always answers the same, so it cannot be used to find out which e-mails have accounts."""
    email = body.email.strip().lower()
    throttle_check(request, f"forgot:{email}")
    throttle_fail(request, f"forgot:{email}")  # counts requests: at most a few per 5 minutes
    user = db.scalar(select(User).where(User.email == email))
    if user and user.is_active:
        token = secrets.token_urlsafe(32)
        db.add(
            PasswordReset(
                user_id=user.id,
                token_hash=hashlib.sha256(token.encode()).hexdigest(),
                expires_at=datetime.now(UTC) + timedelta(hours=1),
            )
        )
        mailer.queue(
            db,
            user.email,
            "Reset your AI Inventory password",
            f"Hello {user.name or user.email},\n\nSomeone (hopefully you) asked to reset your password. "
            "Open this link within 1 hour to choose a new one:\n\n"
            f"{settings.app_url}/reset-password?token={token}"
            "\n\nIf it was not you, ignore this e-mail - your password stays the same." + mailer.footer(),
            "password_reset",
            _org_of(user),
        )
        db.commit()
        audit.record(
            db,
            user,
            "user.password_reset_requested",
            user,
            f"Password reset requested for {email}",
            request=request,
            org_id=_org_of(user),
        )
    return {"detail": "If an account exists for this e-mail, a reset link has been sent."}


@router.post("/reset", status_code=204)
def reset_password(body: ResetIn, request: Request, db: Session = Depends(get_db)):
    h = hashlib.sha256(body.token.encode()).hexdigest()
    pr = db.scalar(select(PasswordReset).where(PasswordReset.token_hash == h))
    expires = (
        pr.expires_at.replace(tzinfo=UTC)
        if pr and pr.expires_at.tzinfo is None
        else (pr.expires_at if pr else None)
    )
    if not pr or pr.used_at or expires < datetime.now(UTC):
        raise HTTPException(400, "This reset link is invalid or has expired - ask for a new one")
    user = db.get(User, pr.user_id)
    user.password_hash = hash_password(body.password)
    user.token_version = (user.token_version or 0) + 1  # sign out everywhere
    now = datetime.now(UTC)
    for other in db.scalars(
        select(PasswordReset).where(PasswordReset.user_id == user.id, PasswordReset.used_at.is_(None))
    ):
        other.used_at = now
    db.commit()
    audit.record(
        db,
        user,
        "user.password_reset",
        user,
        f"Password reset by e-mail for {user.email}",
        {"password": ["•••", "•••"]},
        request,
        org_id=_org_of(user),
    )


# ---- two-factor sign-in
@router.get("/2fa")
def mfa_status(user: User = Depends(current_user)):
    return {"enabled": bool(user.totp_enabled), "recovery_codes_left": len(user.recovery_codes or [])}


@router.post("/2fa/setup")
def mfa_setup(user: User = Depends(current_user), db: Session = Depends(get_db)):
    """A new secret to add to the authenticator app (not active until confirmed with a code)."""
    if user.totp_enabled:
        raise HTTPException(409, "Two-factor sign-in is already on")
    user.totp_secret = totp.new_secret()
    db.commit()
    return {"secret": user.totp_secret, "uri": totp.uri(user.totp_secret, user.email)}


@router.post("/2fa/enable")
def mfa_enable(
    body: CodeIn, request: Request, user: User = Depends(current_user), db: Session = Depends(get_db)
):
    if user.totp_enabled:
        raise HTTPException(409, "Two-factor sign-in is already on")
    if not totp.verify(user.totp_secret, body.code):
        raise HTTPException(
            400, "The code is not correct - check the time on your phone and try the newest code"
        )
    codes, hashes = totp.new_recovery_codes()
    user.totp_enabled, user.recovery_codes = True, hashes
    db.commit()
    audit.record(
        db,
        user,
        "user.2fa_enabled",
        user,
        f"{user.email} turned on two-factor sign-in",
        request=request,
        org_id=_org_of(user),
    )
    return {"recovery_codes": codes}


@router.post("/2fa/disable", status_code=204)
def mfa_disable(
    body: DisableMfaIn, request: Request, user: User = Depends(current_user), db: Session = Depends(get_db)
):
    if not user.totp_enabled:
        raise HTTPException(409, "Two-factor sign-in is not on")
    if not check_password(body.password, user.password_hash):
        raise HTTPException(400, "The password is incorrect")
    if not (
        totp.verify(user.totp_secret, body.code)
        or totp.use_recovery_code(user.recovery_codes, body.code) is not None
    ):
        raise HTTPException(400, "The code is not correct")
    user.totp_enabled, user.totp_secret, user.recovery_codes = False, None, None
    db.commit()
    audit.record(
        db,
        user,
        "user.2fa_disabled",
        user,
        f"{user.email} turned off two-factor sign-in",
        request=request,
        org_id=_org_of(user),
    )


@router.post("/2fa/recovery-codes")
def mfa_new_codes(body: CodeIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    """New recovery codes (the old ones stop working)."""
    if not user.totp_enabled or not totp.verify(user.totp_secret, body.code):
        raise HTTPException(400, "The code is not correct")
    codes, hashes = totp.new_recovery_codes()
    user.recovery_codes = hashes
    db.commit()
    return {"recovery_codes": codes}


# ---- e-mail notifications
@router.get("/me/notifications")
def my_notifications(user: User = Depends(current_user)):
    return {
        "choices": {k: list(v) for k, v in notifications.CHOICES.items()},
        "values": notifications.prefs(user),
        "email_configured": mailer.configured(),
    }


@router.put("/me/notifications")
def set_notifications(body: NotifyIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    user.notify = {**(user.notify or {}), **body.model_dump(exclude_none=True)}
    db.commit()
    return {"values": notifications.prefs(user)}


@router.get("/me", response_model=MeOut)
def me(user: User = Depends(current_user)):
    return me_out(user)


@router.put("/me", response_model=MeOut)
def update_me(body: ProfileUpdate, user: User = Depends(current_user), db: Session = Depends(get_db)):
    user.name, user.email = body.name.strip(), body.email.lower()
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        raise HTTPException(409, "This email is already in use")
    return me_out(user)


@router.post("/me/password", response_model=TokenOut)
def change_password(
    body: PasswordChange, request: Request, user: User = Depends(current_user), db: Session = Depends(get_db)
):
    """Other sessions are signed out; this one gets a fresh token."""
    if not check_password(body.current_password, user.password_hash):
        raise HTTPException(400, "The current password is incorrect")
    user.password_hash = hash_password(body.new_password)
    user.token_version = (user.token_version or 0) + 1
    db.commit()
    audit.record(
        db,
        user,
        "user.password_changed",
        user,
        f"{user.email} changed their password",
        {"password": ["•••", "•••"]},
        request,
        org_id=_org_of(user),
    )
    return TokenOut(access_token=create_token(user), user=me_out(user))


def _drop_avatar(user: User):
    if user.avatar_path:
        (Path(settings.upload_dir) / user.avatar_path).unlink(missing_ok=True)
        user.avatar_path = None


@router.post("/me/avatar", response_model=MeOut)
async def upload_avatar(
    file: UploadFile = File(...), user: User = Depends(current_user), db: Session = Depends(get_db)
):
    svc = ImageService()
    try:
        img = await run_in_threadpool(svc.validate, await file.read())
    except ImageError as e:
        raise HTTPException(400, str(e))
    name = await run_in_threadpool(lambda: svc.save(svc.square(img, 256)))
    _drop_avatar(user)
    user.avatar_path = name
    db.commit()
    return me_out(user)


@router.delete("/me/avatar", response_model=MeOut)
def delete_avatar(user: User = Depends(current_user), db: Session = Depends(get_db)):
    _drop_avatar(user)
    db.commit()
    return me_out(user)
