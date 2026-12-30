"""Keep saved backlog filters when switching to multiple selections."""

import sqlalchemy as sa
from alembic import op

revision = "0007"
down_revision = "0006"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("backlog_preferences", sa.Column("kinds", sa.JSON()))
    op.add_column("backlog_preferences", sa.Column("kind_mode", sa.String()))
    op.add_column("backlog_preferences", sa.Column("tags", sa.JSON()))
    op.add_column("backlog_preferences", sa.Column("column_ids", sa.JSON()))
    op.execute(
        """
        UPDATE backlog_preferences SET
            kinds = CASE WHEN kind IS NULL THEN '[]'::json ELSE json_build_array(kind) END,
            kind_mode = 'include',
            tags = CASE WHEN tag IS NULL THEN '[]'::json ELSE json_build_array(tag) END,
            column_ids = '[]'::json
        """
    )
    for column in ("kinds", "kind_mode", "tags", "column_ids"):
        op.alter_column("backlog_preferences", column, nullable=False)
    op.drop_column("backlog_preferences", "kind")
    op.drop_column("backlog_preferences", "tag")


def downgrade() -> None:
    op.add_column("backlog_preferences", sa.Column("kind", sa.String()))
    op.add_column("backlog_preferences", sa.Column("tag", sa.String()))
    # Restore only representable criteria; an excluded type must never become an inclusion.
    op.execute(
        """
        UPDATE backlog_preferences SET
            kind = CASE WHEN kind_mode = 'include' AND json_array_length(kinds) = 1
                        THEN kinds ->> 0 END,
            tag = CASE WHEN json_array_length(tags) = 1 THEN tags ->> 0 END
        """
    )
    for column in ("kinds", "kind_mode", "tags", "column_ids"):
        op.drop_column("backlog_preferences", column)
