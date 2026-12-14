"""stock per location and batch (lots), movement types, stock-takes

Existing stock becomes one lot per item at the item's location. Existing history gets movement
types: decreases stay sales (as they were counted before), increases become corrections.

Revision ID: 0008
Revises: 0007
"""

import sqlalchemy as sa
from alembic import op

revision = "0008"
down_revision = "0007"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "stock_lots",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("organization_id", sa.Integer(), sa.ForeignKey("organizations.id"), nullable=False),
        sa.Column(
            "item_id", sa.Integer(), sa.ForeignKey("inventory_items.id", ondelete="CASCADE"), nullable=False
        ),
        sa.Column("location_id", sa.Integer(), sa.ForeignKey("storage_locations.id"), nullable=True),
        sa.Column("lot_code", sa.String(64), nullable=True),
        sa.Column("expiry_date", sa.Date(), nullable=True),
        sa.Column("quantity", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("received_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.CheckConstraint("quantity >= 0", name="ck_lots_quantity_nonneg"),
    )
    for col in ("organization_id", "item_id", "location_id", "expiry_date"):
        op.create_index(f"ix_stock_lots_{col}", "stock_lots", [col])
    op.execute(
        "INSERT INTO stock_lots (organization_id, item_id, location_id, quantity) "
        "SELECT organization_id, id, location_id, quantity FROM inventory_items WHERE quantity > 0"
    )

    with op.batch_alter_table("inventory_transactions") as b:
        b.add_column(sa.Column("movement", sa.String(20), nullable=False, server_default="adjust"))
        b.add_column(sa.Column("subtype", sa.String(20), nullable=True))
        b.add_column(sa.Column("units", sa.Integer(), nullable=True))
        b.add_column(sa.Column("location_id", sa.Integer(), nullable=True))
        b.add_column(sa.Column("to_location_id", sa.Integer(), nullable=True))
        b.add_column(sa.Column("lot_code", sa.String(64), nullable=True))
        b.add_column(sa.Column("expiry_date", sa.Date(), nullable=True))
        b.add_column(sa.Column("reference", sa.String(120), nullable=True))
        b.create_foreign_key("fk_tx_location", "storage_locations", ["location_id"], ["id"])
        b.create_foreign_key("fk_tx_to_location", "storage_locations", ["to_location_id"], ["id"])
        b.create_index("ix_inventory_transactions_movement", ["movement"])
    op.execute("UPDATE inventory_transactions SET movement = 'sale' WHERE new_quantity < old_quantity")
    op.execute("UPDATE inventory_transactions SET units = ABS(new_quantity - old_quantity)")

    op.create_table(
        "stock_takes",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("organization_id", sa.Integer(), sa.ForeignKey("organizations.id"), nullable=False),
        sa.Column("location_id", sa.Integer(), sa.ForeignKey("storage_locations.id"), nullable=True),
        sa.Column("status", sa.String(12), nullable=False, server_default="open"),
        sa.Column("note", sa.String(300), nullable=False, server_default=""),
        sa.Column("created_by", sa.Integer(), sa.ForeignKey("users.id"), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.Column("applied_at", sa.DateTime(timezone=True), nullable=True),
    )
    op.create_index("ix_stock_takes_organization_id", "stock_takes", ["organization_id"])
    op.create_table(
        "stock_take_lines",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column(
            "stocktake_id", sa.Integer(), sa.ForeignKey("stock_takes.id", ondelete="CASCADE"), nullable=False
        ),
        sa.Column(
            "item_id", sa.Integer(), sa.ForeignKey("inventory_items.id", ondelete="SET NULL"), nullable=True
        ),
        sa.Column("item_name", sa.String(330), nullable=False),
        sa.Column("expected", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("counted", sa.Integer(), nullable=True),
        sa.Column("unit_cost", sa.Numeric(12, 2), nullable=False, server_default="0"),
    )
    op.create_index("ix_stock_take_lines_stocktake_id", "stock_take_lines", ["stocktake_id"])


def downgrade() -> None:
    op.drop_table("stock_take_lines")
    op.drop_table("stock_takes")
    with op.batch_alter_table("inventory_transactions") as b:
        b.drop_index("ix_inventory_transactions_movement")
        b.drop_constraint("fk_tx_to_location", type_="foreignkey")
        b.drop_constraint("fk_tx_location", type_="foreignkey")
        for c in (
            "reference",
            "expiry_date",
            "lot_code",
            "to_location_id",
            "location_id",
            "units",
            "subtype",
            "movement",
        ):
            b.drop_column(c)
    op.drop_table("stock_lots")
