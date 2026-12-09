"""organizations, access roles, prices and reports

Existing data becomes the first organization. The first administrator becomes the
platform owner; other users get the "Staff" access role (what they could do before).

Revision ID: 0006
Revises: 0005
"""
import sqlalchemy as sa
from alembic import op

revision = "0006"
down_revision = "0005"
branch_labels = None
depends_on = None

TENANT_TABLES = ["storage_locations", "categories", "inventory_items", "recognition_operations",
                 "inventory_transactions", "monitoring_configuration"]
ORG_SETTING_KEYS = {"confidence_threshold": float, "max_image_px": int, "min_area_pct": float,
                    "known_only": lambda v: str(v).lower() == "true"}

# default access roles (snapshot of app.permissions.DEFAULT_ROLES at the time of this migration)
_TABS = ["dashboard", "inventory", "recognition", "monitoring", "recognition_history",
         "inventory_history", "reports", "categories", "locations", "settings"]
_MAX = {"dashboard": 1, "inventory_history": 1}


def _all(level):
    return {t: min(level, _MAX.get(t, 2)) for t in _TABS}


DEFAULT_ROLES = [
    ("Manager", "Everything except managing users", _all(2)),
    ("Staff", "Day-to-day stock work: inventory, recognition, monitoring",
     {**_all(1), "inventory": 2, "inventory.delete": 0, "inventory.prices": 1, "recognition": 2,
      "monitoring": 2, "recognition_history": 2, "reports.sales": 0, "reports.team": 0, "settings": 0}),
    ("Viewer", "Read-only access, no prices",
     {**_all(1), "inventory.prices": 0, "recognition": 0, "monitoring": 0, "reports.sales": 0,
      "settings": 0}),
]


def _replace_name_unique(table: str, new_name: str):
    """Names were unique platform-wide; now they are unique per organization."""
    bind = op.get_bind()
    if bind.dialect.name == "sqlite":  # unnamed constraint: name it by convention to drop it
        with op.batch_alter_table(
                table, recreate="always",
                naming_convention={"uq": "uq_%(table_name)s_%(column_0_name)s"}) as b:
            b.drop_constraint(f"uq_{table}_name", type_="unique")
            b.create_unique_constraint(new_name, ["organization_id", "name"])
        return
    for uc in sa.inspect(bind).get_unique_constraints(table):
        if uc["column_names"] == ["name"]:
            op.drop_constraint(uc["name"], table, type_="unique")
    op.create_unique_constraint(new_name, table, ["organization_id", "name"])


def upgrade() -> None:
    bind = op.get_bind()
    now = sa.func.now()

    # ---- organizations (existing data -> the first one)
    op.create_table(
        "organizations",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("name", sa.String(120), nullable=False, unique=True),
        sa.Column("is_active", sa.Boolean(), nullable=False, server_default=sa.true()),
        sa.Column("settings", sa.JSON(), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=now),
    )
    old = dict(bind.execute(sa.text("SELECT key, value FROM app_settings")).all())
    org_settings = {k: cast(old[k]) for k, cast in ORG_SETTING_KEYS.items() if k in old}
    orgs = sa.table("organizations", sa.column("id", sa.Integer), sa.column("name", sa.String),
                    sa.column("is_active", sa.Boolean), sa.column("settings", sa.JSON))
    op.bulk_insert(orgs, [{"id": 1, "name": "My organization", "is_active": True,
                           "settings": org_settings or None}])
    if bind.dialect.name == "postgresql":
        bind.execute(sa.text("SELECT setval(pg_get_serial_sequence('organizations', 'id'), 1)"))
    bind.execute(sa.text("DELETE FROM app_settings WHERE key <> 'model_weights'"))

    # ---- access roles
    op.create_table(
        "roles",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("organization_id", sa.Integer(), sa.ForeignKey("organizations.id"), nullable=False),
        sa.Column("name", sa.String(80), nullable=False),
        sa.Column("description", sa.String(300), nullable=False, server_default=""),
        sa.Column("permissions", sa.JSON(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=now),
        sa.UniqueConstraint("organization_id", "name", name="uq_roles_org_name"),
    )
    op.create_index("ix_roles_organization_id", "roles", ["organization_id"])
    roles = sa.table("roles", sa.column("organization_id", sa.Integer), sa.column("name", sa.String),
                     sa.column("description", sa.String), sa.column("permissions", sa.JSON))
    op.bulk_insert(roles, [{"organization_id": 1, "name": n, "description": d, "permissions": p}
                           for n, d, p in DEFAULT_ROLES])
    staff_id = bind.execute(sa.text("SELECT id FROM roles WHERE name = 'Staff'")).scalar()

    # ---- users: organization, access role, personal overrides
    with op.batch_alter_table("users") as b:
        b.add_column(sa.Column("organization_id", sa.Integer(), nullable=True))
        b.add_column(sa.Column("role_id", sa.Integer(), nullable=True))
        b.add_column(sa.Column("permission_overrides", sa.JSON(), nullable=True))
        b.create_foreign_key("fk_users_org", "organizations", ["organization_id"], ["id"])
        b.create_foreign_key("fk_users_role", "roles", ["role_id"], ["id"], ondelete="SET NULL")
        b.create_index("ix_users_organization_id", ["organization_id"])
    bind.execute(sa.text("UPDATE users SET organization_id = 1"))
    bind.execute(sa.text("UPDATE users SET role_id = :r WHERE role = 'user'"), {"r": staff_id})
    first_admin = bind.execute(sa.text("SELECT min(id) FROM users WHERE role = 'admin'")).scalar()
    if first_admin:
        bind.execute(sa.text("UPDATE users SET role = 'owner' WHERE id = :i"), {"i": first_admin})

    # ---- every tenant table belongs to an organization
    for t in TENANT_TABLES:
        with op.batch_alter_table(t) as b:
            b.add_column(sa.Column("organization_id", sa.Integer(), nullable=True))
        bind.execute(sa.text(f"UPDATE {t} SET organization_id = 1"))
        with op.batch_alter_table(t) as b:
            b.alter_column("organization_id", existing_type=sa.Integer(), nullable=False)
            b.create_foreign_key(f"fk_{t}_org", "organizations", ["organization_id"], ["id"])
            b.create_index(f"ix_{t}_organization_id", ["organization_id"])
    _replace_name_unique("categories", "uq_categories_org_name")
    _replace_name_unique("storage_locations", "uq_locations_org_name")

    # ---- prices; every stock change remembers the prices at that moment
    with op.batch_alter_table("inventory_items") as b:
        b.add_column(sa.Column("cost_price", sa.Numeric(12, 2), nullable=False, server_default="0"))
        b.add_column(sa.Column("sale_price", sa.Numeric(12, 2), nullable=False, server_default="0"))
    with op.batch_alter_table("inventory_transactions") as b:
        b.add_column(sa.Column("unit_price", sa.Numeric(12, 2), nullable=True))
        b.add_column(sa.Column("unit_cost", sa.Numeric(12, 2), nullable=True))

    # ---- reports
    op.create_table(
        "reports",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("organization_id", sa.Integer(), sa.ForeignKey("organizations.id"), nullable=False),
        sa.Column("key", sa.String(40), nullable=False),
        sa.Column("name", sa.String(120), nullable=False),
        sa.Column("description", sa.String(300), nullable=False, server_default=""),
        sa.Column("config", sa.JSON(), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False, server_default=now),
        sa.UniqueConstraint("organization_id", "key", name="uq_reports_org_key"),
    )
    op.create_index("ix_reports_organization_id", "reports", ["organization_id"])


def downgrade() -> None:
    op.drop_index("ix_reports_organization_id", table_name="reports")
    op.drop_table("reports")
    with op.batch_alter_table("inventory_transactions") as b:
        b.drop_column("unit_cost")
        b.drop_column("unit_price")
    with op.batch_alter_table("inventory_items") as b:
        b.drop_column("sale_price")
        b.drop_column("cost_price")
    for t, uq in (("categories", "uq_categories_org_name"), ("storage_locations", "uq_locations_org_name")):
        with op.batch_alter_table(t) as b:
            b.drop_constraint(uq, type_="unique")
            b.create_unique_constraint(f"uq_{t}_name", ["name"])
    for t in TENANT_TABLES:
        with op.batch_alter_table(t) as b:
            b.drop_index(f"ix_{t}_organization_id")
            b.drop_constraint(f"fk_{t}_org", type_="foreignkey")
            b.drop_column("organization_id")
    op.get_bind().execute(sa.text("UPDATE users SET role = 'admin' WHERE role = 'owner'"))
    with op.batch_alter_table("users") as b:
        b.drop_index("ix_users_organization_id")
        b.drop_constraint("fk_users_role", type_="foreignkey")
        b.drop_constraint("fk_users_org", type_="foreignkey")
        b.drop_column("permission_overrides")
        b.drop_column("role_id")
        b.drop_column("organization_id")
    op.drop_index("ix_roles_organization_id", table_name="roles")
    op.drop_table("roles")
    op.drop_table("organizations")
