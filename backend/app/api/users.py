from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from ..db import get_db
from ..models import User
from ..schemas import UserAdminUpdate, UserCreate, UserOut
from ..security import admin_only, hash_password
from ..serializers import user_out

router = APIRouter(prefix="/api/users", tags=["users"])


@router.get("", response_model=list[UserOut])
def list_users(db: Session = Depends(get_db), _=Depends(admin_only)):
    return [user_out(u) for u in db.scalars(select(User).order_by(User.id))]


@router.post("", response_model=UserOut, status_code=201)
def create_user(body: UserCreate, db: Session = Depends(get_db), _=Depends(admin_only)):
    u = User(email=body.email.lower(), name=body.name.strip(), role=body.role,
             password_hash=hash_password(body.password))
    db.add(u)
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        raise HTTPException(409, "This email is already in use")
    return user_out(u)


@router.put("/{uid}", response_model=UserOut)
def update_user(uid: int, body: UserAdminUpdate, db: Session = Depends(get_db),
                admin: User = Depends(admin_only)):
    u = db.get(User, uid)
    if not u:
        raise HTTPException(404, "User not found")
    data = body.model_dump(exclude_unset=True)
    if u.id == admin.id and (data.get("role", u.role) != "admin" or data.get("is_active") is False):
        raise HTTPException(409, "You cannot remove your own admin rights or disable your own account")
    if "password" in data:
        if data["password"]:
            u.password_hash = hash_password(data["password"])
        data.pop("password")
    if "email" in data and data["email"]:
        data["email"] = data["email"].lower()
    for k, v in data.items():
        if v is not None:
            setattr(u, k, v)
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        raise HTTPException(409, "This email is already in use")
    return user_out(u)
