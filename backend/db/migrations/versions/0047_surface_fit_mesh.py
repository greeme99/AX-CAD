"""plan §23 S9: feature type SURF_FIT_MESH (B-spline sheet fitted to an STL mesh).

Revision ID: 0047
Revises: 0046
"""

from alembic import op

revision = "0047"
down_revision = "0046"

PREV = (
    "'EXTRUDE', 'REVOLVE', 'BOOLEAN', 'IMPORT', 'FILLET', 'CHAMFER', 'HOLE', 'PATTERN', "
    "'MIRROR', 'SHELL', 'SKETCH', 'POCKET', 'PRIMITIVE', 'SWEEP', 'LOFT', 'DRAFT', 'STANDARD', "
    "'SHEET_BASE', 'SHEET_FLANGE', 'SHEET_CUT', 'SHEET_CONVERT', "
    "'SHEET_UNFOLD', 'SHEET_REFOLD', 'SHEET_FORM', 'SHEET_CONVERT_SHARP', "
    "'SURF_LOFT', 'SURF_SWEEP', 'SURF_EXTRUDE', 'SURF_REVOLVE', "
    "'SURF_BOUNDARY', 'SURF_FILL', 'SURF_OFFSET', "
    "'SURF_EXTEND', 'SURF_TRIM', 'SURF_SPLIT', 'SURF_KNIT', 'SURF_THICKEN', 'SURF_REPLACE', "
    "'SURF_DELETE_FACE', 'SURF_POLES'"
)


def _check(features: str) -> None:
    op.execute("ALTER TABLE features DROP CONSTRAINT features_feature_type_check")
    op.execute(
        "ALTER TABLE features ADD CONSTRAINT features_feature_type_check "
        f"CHECK (feature_type IN ({features}))"
    )


def upgrade() -> None:
    _check(PREV + ", 'SURF_FIT_MESH'")


def downgrade() -> None:
    _check(PREV)
