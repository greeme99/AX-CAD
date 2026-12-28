"""12/28: a project can be deleted from the projects screen. Its documents, quotes and audit trail
are evidence (append-only, never DELETEd by the API role), so deleting marks the project DELETED:
it leaves every list and screen, and an ADMIN can restore it.

Revision ID: 0050
Revises: 0049
"""

from alembic import op

revision = "0050"
down_revision = "0049"


def upgrade() -> None:
    op.execute("ALTER TABLE projects DROP CONSTRAINT IF EXISTS projects_status_check")
    op.execute(
        "ALTER TABLE projects ADD CONSTRAINT projects_status_check"
        " CHECK (status IN ('ACTIVE', 'ARCHIVED', 'DELETED'))"
    )


def downgrade() -> None:
    op.execute("UPDATE projects SET status = 'ARCHIVED' WHERE status = 'DELETED'")
    op.execute("ALTER TABLE projects DROP CONSTRAINT IF EXISTS projects_status_check")
    op.execute(
        "ALTER TABLE projects ADD CONSTRAINT projects_status_check"
        " CHECK (status IN ('ACTIVE', 'ARCHIVED'))"
    )
