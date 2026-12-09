"""Organizations - the platform owner's level above all organizations."""

from fastapi import APIRouter, Depends, HTTPException, Request
from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from ..db import get_db
from ..models import ADMIN, OWNER, InventoryItem, Organization, Role, User
from ..permissions import DEFAULT_ROLES
from ..schemas import OrganizationCreate, OrganizationOut, OrganizationUpdate
from ..security import hash_password, owner_only
from ..services import audit

router = APIRouter(prefix="/api/organizations", tags=["organizations"])


def add_default_roles(db: Session, org_id: int):
    for name, desc, perms in DEFAULT_ROLES:
        db.add(Role(organization_id=org_id, name=name, description=desc, permissions=perms))


def _out(db: Session, o: Organization) -> OrganizationOut:
    members = select(User).where(User.organization_id == o.id, User.role != OWNER)
    return OrganizationOut(
        id=o.id,
        name=o.name,
        is_active=o.is_active,
        created_at=o.created_at,
        users=db.scalar(select(func.count()).select_from(members.subquery())) or 0,
        admins=[u.email for u in db.scalars(members.where(User.role == ADMIN).order_by(User.id))],
        items=db.scalar(select(func.count(InventoryItem.id)).where(InventoryItem.organization_id == o.id))
        or 0,
    )


def _get(db: Session, oid: int) -> Organization:
    o = db.get(Organization, oid)
    if not o:
        raise HTTPException(404, "Organization not found")
    return o


@router.get("", response_model=list[OrganizationOut])
def list_orgs(db: Session = Depends(get_db), _=Depends(owner_only)):
    return [_out(db, o) for o in db.scalars(select(Organization).order_by(Organization.name))]


@router.post("", response_model=OrganizationOut, status_code=201)
def create_org(
    body: OrganizationCreate,
    request: Request,
    db: Session = Depends(get_db),
    owner: User = Depends(owner_only),
):
    """A new organization with its first administrator and the default access roles."""
    if db.scalar(select(User.id).where(User.email == body.admin_email.lower())):
        raise HTTPException(409, "This email is already in use")
    o = Organization(name=body.name.strip())
    db.add(o)
    try:
        db.flush()
    except IntegrityError:
        db.rollback()
        raise HTTPException(409, "An organization with this name already exists")
    db.add(
        User(
            email=body.admin_email.lower(),
            name=body.admin_name.strip(),
            role=ADMIN,
            password_hash=hash_password(body.admin_password),
            organization_id=o.id,
        )
    )
    add_default_roles(db, o.id)
    db.commit()
    audit.record(
        db,
        owner,
        "organization.create",
        o,
        f"Created organization {o.name} (admin {body.admin_email.lower()})",
        request=request,
        org_id=None,
    )
    return _out(db, o)


@router.put("/{oid}", response_model=OrganizationOut)
def update_org(
    oid: int,
    body: OrganizationUpdate,
    request: Request,
    db: Session = Depends(get_db),
    owner: User = Depends(owner_only),
):
    o = _get(db, oid)
    before = audit.snapshot(o, ("name", "is_active"))
    for k, v in body.model_dump(exclude_unset=True).items():
        if v is not None:
            setattr(o, k, v.strip() if isinstance(v, str) else v)
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        raise HTTPException(409, "An organization with this name already exists")
    changes = audit.diff(before, audit.snapshot(o, ("name", "is_active")))
    if changes:
        what = ("disabled" if not o.is_active else "enabled") if "is_active" in changes else "renamed"
        audit.record(
            db,
            owner,
            "organization.update",
            o,
            f"Organization {o.name} {what}",
            changes,
            request,
            org_id=None,
        )
    return _out(db, o)
