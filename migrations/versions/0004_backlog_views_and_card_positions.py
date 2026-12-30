"""Save personal backlog views and shared card positions."""

import sqlalchemy as sa
from alembic import op

revision = "0004"
down_revision = "0003"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "backlog_preferences",
        sa.Column("user_id", sa.Integer(), nullable=False),
        sa.Column("backlog_id", sa.Integer(), nullable=False),
        sa.Column("board", sa.Boolean(), nullable=False),
        sa.Column("sort_by", sa.String(), nullable=False),
        sa.Column("direction", sa.String(), nullable=False),
        sa.Column("kind", sa.String(), nullable=True),
        sa.Column("tag", sa.String(), nullable=True),
        sa.ForeignKeyConstraint(["backlog_id"], ["backlogs.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["user_id"], ["users.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("user_id", "backlog_id"),
    )
    op.add_column("notes", sa.Column("board_position", sa.Integer(), nullable=True))


def downgrade() -> None:
    op.drop_column("notes", "board_position")
    op.drop_table("backlog_preferences")
