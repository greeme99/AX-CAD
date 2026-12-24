"""12/24: var_files keeps the API's data files (VAR_DIR) in Postgres for hosts whose disk is wiped
on every restart (Render free plan). Only used when AXCAD_VAR_IN_DB=1 (backend/api/var_store.py).

Revision ID: 0049
Revises: 0048
"""

from alembic import op

revision = "0049"
down_revision = "0048"


def upgrade() -> None:
    op.execute(
        "CREATE TABLE var_files ("
        " path TEXT PRIMARY KEY,"
        " data BYTEA NOT NULL,"
        " mtime DOUBLE PRECISION NOT NULL,"
        " updated_at TIMESTAMPTZ NOT NULL DEFAULT now())"
    )


def downgrade() -> None:
    op.execute("DROP TABLE var_files")
