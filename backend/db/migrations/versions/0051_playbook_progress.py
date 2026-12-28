"""12/28: each user's playbook progress (ticked steps per case), kept with the account so the same
progress shows on every PC and browser. One row per user; resetting a playbook updates the row.

Revision ID: 0051
Revises: 0050
"""

from alembic import op

revision = "0051"
down_revision = "0050"


def upgrade() -> None:
    op.execute(
        "CREATE TABLE playbook_progress ("
        " user_id BIGINT PRIMARY KEY REFERENCES users ON DELETE CASCADE,"
        " progress JSONB NOT NULL DEFAULT '{}'::jsonb,"
        " updated_at TIMESTAMPTZ NOT NULL DEFAULT now())"
    )


def downgrade() -> None:
    op.execute("DROP TABLE playbook_progress")
