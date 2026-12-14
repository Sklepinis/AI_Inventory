"""Copies every table from a SQLite database (the development copy) into PostgreSQL, replacing its data.

    python -m scripts.copy_sqlite_to_postgres /path/to/inventory.db

DATABASE_URL must point to the PostgreSQL database (as inside the Docker 'api' container). Both databases
must be on the same migration (alembic) version. IDs are kept, so every link between rows survives;
sequences are moved past the copied IDs. Runs in one transaction: all or nothing.
"""

import sys

from sqlalchemy import create_engine, func, select, text

from app import models  # noqa: F401  (registers every table)
from app.config import settings
from app.db import Base


def main(sqlite_path: str):
    src = create_engine(f"sqlite:///{sqlite_path}")
    dst = create_engine(settings.database_url)
    if dst.dialect.name != "postgresql":
        sys.exit("DATABASE_URL must point to PostgreSQL")
    tables = Base.metadata.sorted_tables  # parents before children
    with src.connect() as s, dst.begin() as d:
        d.execute(text("SET session_replication_role = replica"))  # self-references (variants) in any order
        d.execute(text("TRUNCATE " + ", ".join(f'"{t.name}"' for t in tables) + " RESTART IDENTITY CASCADE"))
        for t in tables:
            rows = [dict(r._mapping) for r in s.execute(select(t))]
            if rows:
                d.execute(t.insert(), rows)
            pk = next(iter(t.primary_key.columns), None)
            if pk is not None and pk.autoincrement and str(pk.type).startswith("INTEGER"):
                top = d.execute(select(func.max(pk))).scalar() or 0
                d.execute(
                    text(f"SELECT setval(pg_get_serial_sequence('{t.name}', '{pk.name}'), :v, :called)"),
                    {"v": max(top, 1), "called": top > 0},
                )
            print(f"{t.name:<28} {len(rows):>6} rows")
        d.execute(text("SET session_replication_role = origin"))
    print("Done.")


if __name__ == "__main__":
    main(sys.argv[1])
