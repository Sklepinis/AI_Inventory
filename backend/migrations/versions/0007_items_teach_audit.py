"""item barcode/SKU/units/variants, teaching photos, audit log

Revision ID: 0007
Revises: 0006
"""

import sqlalchemy as sa
from alembic import op

revision = "0007"
down_revision = "0006"
branch_labels = None
depends_on = None


def upgrade() -> None:
    with op.batch_alter_table("inventory_items") as b:
        b.add_column(sa.Column("barcode", sa.String(64), nullable=True))
        b.add_column(sa.Column("sku", sa.String(64), nullable=True))
        b.add_column(sa.Column("unit", sa.String(8), nullable=False, server_default="pcs"))
        b.add_column(sa.Column("pack_size", sa.Integer(), nullable=True))
        b.add_column(sa.Column("variant_of_id", sa.Integer(), nullable=True))
        b.add_column(sa.Column("variant_label", sa.String(120), nullable=True))
        b.create_foreign_key(
            "fk_items_variant_of", "inventory_items", ["variant_of_id"], ["id"], ondelete="SET NULL"
        )
        b.create_index("ix_inventory_items_barcode", ["barcode"])
        b.create_index("ix_inventory_items_variant_of_id", ["variant_of_id"])
        b.create_unique_constraint("uq_items_org_barcode", ["organization_id", "barcode"])

    op.create_table(
        "training_samples",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("organization_id", sa.Integer(), sa.ForeignKey("organizations.id"), nullable=False),
        sa.Column(
            "category_id", sa.Integer(), sa.ForeignKey("categories.id", ondelete="CASCADE"), nullable=False
        ),
        sa.Column("image_path", sa.String(500), nullable=False),
        sa.Column("bbox", sa.JSON(), nullable=False),
        sa.Column("width", sa.Integer(), nullable=False),
        sa.Column("height", sa.Integer(), nullable=False),
        sa.Column("user_id", sa.Integer(), sa.ForeignKey("users.id"), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
    )
    op.create_index("ix_training_samples_organization_id", "training_samples", ["organization_id"])
    op.create_index("ix_training_samples_category_id", "training_samples", ["category_id"])
    op.create_index("ix_training_samples_created_at", "training_samples", ["created_at"])

    op.create_table(
        "audit_logs",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("organization_id", sa.Integer(), sa.ForeignKey("organizations.id"), nullable=True),
        sa.Column("user_id", sa.Integer(), sa.ForeignKey("users.id", ondelete="SET NULL"), nullable=True),
        sa.Column("user_name", sa.String(255), nullable=False, server_default=""),
        sa.Column("action", sa.String(40), nullable=False),
        sa.Column("entity_type", sa.String(40), nullable=False, server_default=""),
        sa.Column("entity_id", sa.Integer(), nullable=True),
        sa.Column("summary", sa.String(300), nullable=False, server_default=""),
        sa.Column("changes", sa.JSON(), nullable=True),
        sa.Column("ip", sa.String(64), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
    )
    op.create_index("ix_audit_logs_organization_id", "audit_logs", ["organization_id"])
    op.create_index("ix_audit_logs_action", "audit_logs", ["action"])
    op.create_index("ix_audit_logs_created_at", "audit_logs", ["created_at"])


def downgrade() -> None:
    op.drop_table("audit_logs")
    op.drop_table("training_samples")
    with op.batch_alter_table("inventory_items") as b:
        b.drop_constraint("uq_items_org_barcode", type_="unique")
        b.drop_index("ix_inventory_items_variant_of_id")
        b.drop_index("ix_inventory_items_barcode")
        b.drop_constraint("fk_items_variant_of", type_="foreignkey")
        for c in ("variant_label", "variant_of_id", "pack_size", "unit", "sku", "barcode"):
            b.drop_column(c)
