"""Users and access roles of one organization (organization admins and the platform owner)."""

from fastapi import APIRouter, Depends, HTTPException, Request
from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from ..db import get_db
from ..models import ADMIN, OWNER, USER, Role, User
from ..permissions import catalog_out, clean
from ..schemas import RoleIn, RoleOut, UserAdminUpdate, UserCreate, UserOut
from ..security import admin_only, hash_password
from ..serializers import user_out
from ..services import audit
from ..tenancy import get_org

router = APIRouter(prefix="/api/users", tags=["users"])
roles_router = APIRouter(prefix="/api/roles", tags=["users"])
catalog_router = APIRouter(prefix="/api/permissions", tags=["users"])


def _org_users(db: Session):
    # the platform owner is not a member of the organizations they visit
    return select(User).where(User.organization_id == get_org(db), User.role != OWNER)


def _role(db: Session, role_id: int | None) -> int | None:
    if role_id is not None and not db.get(Role, role_id):  # also rejects other organizations' roles
        raise HTTPException(422, "Access role does not exist")
    return role_id


def _get_user(db: Session, uid: int) -> User:
    u = db.scalar(_org_users(db).where(User.id == uid))
    if not u:
        raise HTTPException(404, "User not found")
    return u


@router.get("", response_model=list[UserOut])
def list_users(db: Session = Depends(get_db), _=Depends(admin_only)):
    return [user_out(u) for u in db.scalars(_org_users(db).order_by(User.id))]


def _default_role(db: Session) -> int | None:
    """New users without a chosen role get 'Staff' (what users could do before roles existed)."""
    return db.scalar(select(Role.id).where(Role.name == "Staff"))


@router.post("", response_model=UserOut, status_code=201)
def create_user(
    body: UserCreate, request: Request, db: Session = Depends(get_db), admin: User = Depends(admin_only)
):
    role_id = _role(db, body.role_id) if body.role_id is not None else _default_role(db)
    u = User(
        email=body.email.lower(),
        name=body.name.strip(),
        role=body.role,
        password_hash=hash_password(body.password),
        organization_id=get_org(db),
        role_id=role_id if body.role == USER else None,
        permission_overrides=clean(body.permission_overrides) if body.role == USER else None,
    )
    db.add(u)
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        raise HTTPException(409, "This email is already in use")
    audit.record(
        db,
        admin,
        "user.create",
        u,
        f"Created user {u.email} ({u.role}{', ' + u.access_role.name if u.access_role else ''})",
        request=request,
    )
    return user_out(u)


USER_FIELDS = ("name", "email", "role", "is_active", "role_id", "permission_overrides")


@router.put("/{uid}", response_model=UserOut)
def update_user(
    uid: int,
    body: UserAdminUpdate,
    request: Request,
    db: Session = Depends(get_db),
    admin: User = Depends(admin_only),
):
    u = _get_user(db, uid)
    data = body.model_dump(exclude_unset=True)
    before = audit.snapshot(u, USER_FIELDS)
    password_reset = bool(data.get("password"))
    if u.id == admin.id and (data.get("role", u.role) != ADMIN or data.get("is_active") is False):
        raise HTTPException(409, "You cannot remove your own admin rights or disable your own account")
    if "password" in data:
        if data["password"]:
            u.password_hash = hash_password(data["password"])
        data.pop("password")
    if "email" in data and data["email"]:
        data["email"] = data["email"].lower()
    if "role_id" in data:
        u.role_id = _role(db, data.pop("role_id"))
    if "permission_overrides" in data:
        u.permission_overrides = clean(data.pop("permission_overrides")) or None
    for k, v in data.items():
        if v is not None:
            setattr(u, k, v)
    if u.role == ADMIN:  # admins have every permission; a role would be misleading
        u.role_id, u.permission_overrides = None, None
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        raise HTTPException(409, "This email is already in use")
    changes = audit.diff(before, audit.snapshot(u, USER_FIELDS))
    if password_reset:
        changes["password"] = ["•••", "•••"]
    if changes:
        audit.record(
            db, admin, "user.update", u, f"Changed user {u.email}: {', '.join(changes)}", changes, request
        )
    return user_out(u)


# ---- access roles ----
def _role_out(db: Session, r: Role) -> RoleOut:
    n = db.scalar(select(func.count(User.id)).where(User.role_id == r.id)) or 0
    return RoleOut(id=r.id, name=r.name, description=r.description, permissions=clean(r.permissions), users=n)


def _get_role(db: Session, rid: int) -> Role:
    r = db.get(Role, rid)
    if not r:
        raise HTTPException(404, "Access role not found")
    return r


@roles_router.get("", response_model=list[RoleOut])
def list_roles(db: Session = Depends(get_db), _=Depends(admin_only)):
    return [_role_out(db, r) for r in db.scalars(select(Role).order_by(Role.name))]


@roles_router.post("", response_model=RoleOut, status_code=201)
def create_role(
    body: RoleIn, request: Request, db: Session = Depends(get_db), admin: User = Depends(admin_only)
):
    r = Role(name=body.name.strip(), description=body.description, permissions=clean(body.permissions))
    db.add(r)
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        raise HTTPException(409, "An access role with this name already exists")
    audit.record(
        db,
        admin,
        "role.create",
        r,
        f"Created access role {r.name}",
        {"permissions": [None, r.permissions]},
        request,
    )
    return _role_out(db, r)


@roles_router.put("/{rid}", response_model=RoleOut)
def update_role(
    rid: int, body: RoleIn, request: Request, db: Session = Depends(get_db), admin: User = Depends(admin_only)
):
    r = _get_role(db, rid)
    before = audit.snapshot(r, ("name", "description", "permissions"))
    r.name, r.description, r.permissions = body.name.strip(), body.description, clean(body.permissions)
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        raise HTTPException(409, "An access role with this name already exists")
    old_p, new_p = before.pop("permissions") or {}, r.permissions or {}
    changes = audit.diff(before, audit.snapshot(r, ("name", "description")))
    changes |= {
        f"permission {k}": [old_p.get(k), new_p.get(k)]
        for k in sorted(set(old_p) | set(new_p))
        if old_p.get(k) != new_p.get(k)
    }
    if changes:
        audit.record(
            db,
            admin,
            "role.update",
            r,
            f"Changed access role {r.name} ({len(changes)} change(s))",
            changes,
            request,
        )
    return _role_out(db, r)


@roles_router.delete("/{rid}", status_code=204)
def delete_role(rid: int, request: Request, db: Session = Depends(get_db), admin: User = Depends(admin_only)):
    r = _get_role(db, rid)
    n = db.scalar(select(func.count(User.id)).where(User.role_id == r.id)) or 0
    if n:
        raise HTTPException(409, f"This role is assigned to {n} user(s) - give them another role first")
    name = r.name
    db.delete(r)
    db.commit()
    audit.record(
        db,
        admin,
        "role.delete",
        None,
        f"Deleted access role {name}",
        request=request,
        entity_type="Role",
        entity_id=rid,
    )


@catalog_router.get("/catalog")
def permission_catalog():
    """Every tab and view that has a permission level (for the role editor)."""
    return catalog_out()
