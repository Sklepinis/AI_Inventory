"""translate seeded reference data and stored reasons to English

Only rows that still hold the exact original Lithuanian values are changed, so names that
users have edited themselves are left untouched.

Revision ID: 0003
Revises: 0002
"""
import sqlalchemy as sa
from alembic import op

revision = "0003"
down_revision = "0002"
branch_labels = None
depends_on = None

NAMES = [("Buteliai", "Bottles"), ("Puodeliai", "Cups"), ("Knygos", "Books"),
         ("Lentyna A", "Shelf A"), ("Sandėlis", "Warehouse")]
DESCRIPTIONS = [("Buteliai ir gėrimų tara", "Bottles and drink containers"),
                ("Puodeliai ir taurės", "Cups and glasses"),
                ("Knygos ir žurnalai", "Books and magazines"),
                ("Pagrindinė lentyna", "Main shelf"), ("Atsargų sandėlis", "Stock warehouse")]
REASONS = [("Rankinis redagavimas", "Manual edit"), ("Įrašo sukūrimas", "Item created")]


def _swap(table: str, column: str, pairs, reverse=False):
    for a, b in pairs:
        old, new = (b, a) if reverse else (a, b)
        op.execute(sa.text(f"UPDATE {table} SET {column} = :new WHERE {column} = :old").bindparams(old=old, new=new))


def _replace(table: str, column: str, a: str, b: str):
    op.execute(sa.text(f"UPDATE {table} SET {column} = REPLACE({column}, :a, :b) WHERE {column} LIKE :like")
               .bindparams(a=a, b=b, like=f"%{a}%"))


def _apply(reverse=False):
    for table, column in [("categories", "name"), ("storage_locations", "name"),
                          ("inventory_items", "name"), ("inventory_transactions", "item_name")]:
        _swap(table, column, NAMES, reverse)
    _swap("categories", "description", DESCRIPTIONS, reverse)
    _swap("storage_locations", "description", DESCRIPTIONS, reverse)
    _swap("inventory_transactions", "reason", REASONS, reverse)
    _swap("users", "name", [("Administratorius", "Administrator")], reverse)
    _swap("recognition_operations", "error", [("Objektų nerasta", "No objects found")], reverse)
    for a, b in [("Atpažinimo operacija", "Recognition operation"),
                 (": nerasta nuotraukoje", ": not found in the photo")]:
        _replace("inventory_transactions", "reason", *((b, a) if reverse else (a, b)))


def upgrade() -> None:
    _apply()


def downgrade() -> None:
    _apply(reverse=True)
