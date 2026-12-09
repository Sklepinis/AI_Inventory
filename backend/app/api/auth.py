from pathlib import Path

from fastapi import APIRouter, Depends, File, HTTPException, Request, UploadFile
from fastapi.concurrency import run_in_threadpool
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from ..config import settings
from ..db import get_db
from ..models import User
from ..schemas import LoginIn, MeOut, PasswordChange, ProfileUpdate, TokenOut
from ..security import (
    check_organization,
    check_password,
    create_token,
    current_user,
    hash_password,
    throttle_check,
    throttle_fail,
    throttle_reset,
)
from ..serializers import me_out
from ..services import audit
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
            audit.record(db, user, "user.login_failed", user, f"Failed sign-in for {email}", request=request,
                         org_id=user.organization_id if user.role != "owner" else None)
        raise HTTPException(401, "Incorrect email or password")
    if not user.is_active:
        raise HTTPException(403, "Account is disabled. Please contact an administrator.")
    check_organization(user)
    throttle_reset(request, email)
    audit.record(db, user, "user.login", user, f"{email} signed in", request=request,
                 org_id=user.organization_id if user.role != "owner" else None)
    return TokenOut(access_token=create_token(user), user=me_out(user))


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


@router.post("/me/password", status_code=204)
def change_password(body: PasswordChange, user: User = Depends(current_user),
                    db: Session = Depends(get_db)):
    if not check_password(body.current_password, user.password_hash):
        raise HTTPException(400, "The current password is incorrect")
    user.password_hash = hash_password(body.new_password)
    db.commit()


def _drop_avatar(user: User):
    if user.avatar_path:
        (Path(settings.upload_dir) / user.avatar_path).unlink(missing_ok=True)
        user.avatar_path = None


@router.post("/me/avatar", response_model=MeOut)
async def upload_avatar(file: UploadFile = File(...), user: User = Depends(current_user),
                        db: Session = Depends(get_db)):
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
