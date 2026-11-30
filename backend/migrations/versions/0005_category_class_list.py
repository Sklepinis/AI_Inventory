"""categories can list several model class names

Revision ID: 0005
Revises: 0004
"""
import sqlalchemy as sa
from alembic import op

revision = "0005"
down_revision = "0004"
branch_labels = None
depends_on = None


def upgrade() -> None:
    with op.batch_alter_table("categories") as b:
        b.alter_column("model_class", existing_type=sa.String(120), type_=sa.String(300), existing_nullable=True)


def downgrade() -> None:
    with op.batch_alter_table("categories") as b:
        b.alter_column("model_class", existing_type=sa.String(300), type_=sa.String(120), existing_nullable=True)
