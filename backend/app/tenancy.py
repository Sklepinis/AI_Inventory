"""Organization isolation.

Once a session knows its organization (`set_org`), every ORM query on a tenant table
(models with TenantMixin) is filtered to that organization automatically - including
relationship loads, counts, joins and bulk UPDATE/DELETE - and new rows get the
organization id on insert. Code therefore cannot forget the filter.

A session without an organization (login, start-up seeding, platform-owner pages) is
not filtered; request handlers always run with one (see security.current_user).
"""

from sqlalchemy import event
from sqlalchemy.orm import Session, with_loader_criteria

from .models import TenantMixin

ORG_KEY = "organization_id"


def set_org(db: Session, org_id: int | None):
    if org_id is None:
        db.info.pop(ORG_KEY, None)
    else:
        db.info[ORG_KEY] = org_id


def get_org(db: Session) -> int | None:
    return db.info.get(ORG_KEY)


@event.listens_for(Session, "do_orm_execute")
def _filter_by_org(state):
    org_id = state.session.info.get(ORG_KEY)
    if org_id is None or state.execution_options.get("all_orgs"):
        return
    if state.is_select or state.is_update or state.is_delete:
        state.statement = state.statement.options(
            with_loader_criteria(TenantMixin, lambda cls: cls.organization_id == org_id,
                                 include_aliases=True)
        )


@event.listens_for(Session, "before_flush")
def _stamp_org(session, _ctx, _instances):
    org_id = session.info.get(ORG_KEY)
    for obj in session.new:
        if isinstance(obj, TenantMixin) and getattr(obj, "organization_id", None) is None:
            if org_id is None:
                raise RuntimeError(f"{type(obj).__name__} created without an organization")
            obj.organization_id = org_id
