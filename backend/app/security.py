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
from .models import User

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
    return jwt.encode({"sub": str(user.id), "role": user.role, "exp": exp},
                      settings.secret_key, algorithm="HS256")


def user_from_token(token: str, db: Session) -> User:
    try:
        data = jwt.decode(token, settings.secret_key, algorithms=["HS256"])
        user = db.get(User, int(data["sub"]))
    except (jwt.PyJWTError, KeyError, ValueError):
        raise HTTPException(401, "Session expired - please sign in again")
    if not user or not user.is_active:
        raise HTTPException(401, "Account is inactive")
    return user


def current_user(cred: HTTPAuthorizationCredentials | None = Depends(_bearer),
                 db: Session = Depends(get_db)) -> User:
    if not cred:
        raise HTTPException(401, "Sign-in required")
    return user_from_token(cred.credentials, db)


def admin_only(user: User = Depends(current_user)) -> User:
    if user.role != "admin":
        raise HTTPException(403, "Administrator rights required")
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
