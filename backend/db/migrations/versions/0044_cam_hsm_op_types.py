"""CAM NX-grade upgrade (C11~C14): HSM op types.

Adds TROCHOIDAL_SLOT, ADAPTIVE_CLEAR, SPIRAL_POCKET, THREAD_MILL to
cam_operations.op_type CHECK constraint.

Revision ID: 0044
Revises: 0043
"""

from alembic import op

revision = "0044"
down_revision = "0043"


def upgrade() -> None:
    op.execute("ALTER TABLE cam_operations DROP CONSTRAINT cam_operations_op_type_check")
    op.execute(
        """ALTER TABLE cam_operations ADD CONSTRAINT cam_operations_op_type_check
        CHECK (op_type IN (
            'CONTOUR', 'POCKET', 'DRILL', 'LASER_CUT',
            'ROUGH_3D', 'FINISH_WATERLINE', 'FINISH_SCALLOP',
            'TURN_ROUGH', 'TURN_FINISH', 'TURN_GROOVE', 'TURN_THREAD',
            'INDEXED_3PLUS2', 'SWARF_5AX', 'MULTIAXIS_5AX',
            'TROCHOIDAL_SLOT', 'ADAPTIVE_CLEAR', 'SPIRAL_POCKET', 'THREAD_MILL'
        ))"""
    )


def downgrade() -> None:
    op.execute(
        "DELETE FROM cam_operations WHERE op_type IN "
        "('TROCHOIDAL_SLOT', 'ADAPTIVE_CLEAR', 'SPIRAL_POCKET', 'THREAD_MILL')"
    )
    op.execute("ALTER TABLE cam_operations DROP CONSTRAINT cam_operations_op_type_check")
    op.execute(
        """ALTER TABLE cam_operations ADD CONSTRAINT cam_operations_op_type_check
        CHECK (op_type IN (
            'CONTOUR', 'POCKET', 'DRILL', 'LASER_CUT',
            'ROUGH_3D', 'FINISH_WATERLINE', 'FINISH_SCALLOP',
            'TURN_ROUGH', 'TURN_FINISH', 'TURN_GROOVE', 'TURN_THREAD',
            'INDEXED_3PLUS2', 'SWARF_5AX', 'MULTIAXIS_5AX'
        ))"""
    )
