import time
from collections import defaultdict
from datetime import UTC, datetime, timedelta

import bcrypt
import jwt
from fastapi import Depends, HTTPException, Request
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy.orm import Session

from .config import settings
from .db import get_db
from .models import ADMIN, OWNER, User
from .tenancy import set_org

_bearer = HTTPBearer(auto_error=False)


def hash_password(p: str) -> str:
    return bcrypt.hashpw(p.encode()[:72], bcrypt.gensalt()).decode()


def check_password(p: str, h: str) -> bool:
    try:
        return bcrypt.checkpw(p.encode()[:72], h.encode())
    except ValueError:
        return False


def create_token(user: User) -> str:
    exp = datetime.now(UTC) + timedelta(minutes=settings.token_ttl_min)
    return jwt.encode(
        {"sub": str(user.id), "role": user.role, "exp": exp, "v": user.token_version or 0},
        settings.secret_key,
        algorithm="HS256",
    )


def create_mfa_token(user: User) -> str:
    """Proves the password was right; only good for the 2nd step (the code) within 5 minutes."""
    exp = datetime.now(UTC) + timedelta(minutes=5)
    return jwt.encode(
        {"sub": str(user.id), "typ": "mfa", "exp": exp, "v": user.token_version or 0},
        settings.secret_key,
        algorithm="HS256",
    )


def user_from_token(token: str, db: Session, typ: str = "access") -> User:
    try:
        data = jwt.decode(token, settings.secret_key, algorithms=["HS256"])
        user = db.get(User, int(data["sub"]))
    except (jwt.PyJWTError, KeyError, ValueError):
        raise HTTPException(401, "Session expired - please sign in again")
    if data.get("typ", "access") != typ:
        raise HTTPException(401, "Session expired - please sign in again")
    if not user or not user.is_active:
        raise HTTPException(401, "Account is inactive")
    if data.get("v", 0) != (user.token_version or 0):  # password changed since this sign-in
        raise HTTPException(401, "Your password was changed - please sign in again")
    return user


def two_factor_required(db: Session, user: User) -> bool:
    """Administrators must set up two-factor sign-in when the platform owner requires it."""
    from .models import AppSetting

    if user.role not in (ADMIN, OWNER) or user.totp_enabled:
        return False
    row = db.get(AppSetting, "require_admin_2fa")
    return bool(row and row.value == "true")


def check_organization(user: User):
    """Users of a disabled organization cannot work; the platform owner always can."""
    if user.role == OWNER:
        return
    if user.organization_id is None:
        raise HTTPException(403, "Your account does not belong to an organization")
    if not user.organization.is_active:
        raise HTTPException(403, "Your organization is disabled. Please contact the platform owner.")


def current_user(
    request: Request,
    cred: HTTPAuthorizationCredentials | None = Depends(_bearer),
    db: Session = Depends(get_db),
) -> User:
    """The signed-in user. From here on, every query of this request is limited to their organization."""
    if not cred:
        raise HTTPException(401, "Sign-in required")
    user = user_from_token(cred.credentials, db)
    check_organization(user)
    if not request.url.path.startswith("/api/auth/") and two_factor_required(db, user):
        raise HTTPException(403, "Set up two-factor sign-in first (your profile)")
    if user.organization_id is None:  # an owner who has not picked an organization yet
        raise HTTPException(409, "Choose an organization to work in")
    set_org(db, user.organization_id)
    return user


def admin_only(user: User = Depends(current_user)) -> User:
    """Organization administrator (or the platform owner)."""
    if user.role not in (ADMIN, OWNER):
        raise HTTPException(403, "Administrator rights required")
    return user


def owner_only(
    cred: HTTPAuthorizationCredentials | None = Depends(_bearer), db: Session = Depends(get_db)
) -> User:
    """Platform owner. These requests are not limited to one organization."""
    if not cred:
        raise HTTPException(401, "Sign-in required")
    user = user_from_token(cred.credentials, db)
    if user.role != OWNER:
        raise HTTPException(403, "Only the platform owner can manage organizations")
    if two_factor_required(db, user):
        raise HTTPException(403, "Set up two-factor sign-in first (your profile)")
    return user


# ---- simple login attempt throttling (protection against password guessing) ----
_fails: dict[str, list[float]] = defaultdict(list)
MAX_FAILS, WINDOW = 8, 300


def _key(request: Request, email: str) -> str:
    return f"{request.client.host if request.client else '?'}|{email.lower()}"


def throttle_check(request: Request, email: str):
    k = _key(request, email)
    _fails[k] = [t for t in _fails[k] if time.time() - t < WINDOW]
    if len(_fails[k]) >= MAX_FAILS:
        raise HTTPException(429, "Too many failed attempts. Please wait a few minutes.")


def throttle_fail(request: Request, email: str):
    _fails[_key(request, email)].append(time.time())


def throttle_reset(request: Request, email: str):
    _fails.pop(_key(request, email), None)
