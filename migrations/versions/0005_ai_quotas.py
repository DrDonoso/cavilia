"""Track monthly classification spend and transcription time per account."""

import sqlalchemy as sa
from alembic import op

revision = "0005"
down_revision = "0004"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "ai_usage",
        sa.Column("user_id", sa.Integer(), nullable=False),
        sa.Column("month", sa.Date(), nullable=False),
        sa.Column(
            "classification_usd",
            sa.Numeric(precision=26, scale=10),
            server_default="0",
            nullable=False,
        ),
        sa.Column("input_tokens", sa.BigInteger(), server_default="0", nullable=False),
        sa.Column("output_tokens", sa.BigInteger(), server_default="0", nullable=False),
        sa.Column("transcription_ms", sa.BigInteger(), server_default="0", nullable=False),
        sa.Column("cost_partial", sa.Boolean(), server_default=sa.text("false"), nullable=False),
        sa.Column("tokens_partial", sa.Boolean(), server_default=sa.text("false"), nullable=False),
        sa.Column(
            "transcription_partial", sa.Boolean(), server_default=sa.text("false"), nullable=False
        ),
        sa.Column("classification_key", sa.Uuid(), nullable=True),
        sa.Column("lease_until", sa.DateTime(timezone=True), nullable=True),
        sa.ForeignKeyConstraint(["user_id"], ["users.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("user_id", "month"),
    )
    op.add_column("captures", sa.Column("audio_duration_ms", sa.BigInteger(), nullable=True))
    op.add_column(
        "users",
        sa.Column("classification_limit_usd", sa.Numeric(precision=20, scale=10), nullable=True),
    )
    op.add_column("users", sa.Column("transcription_limit_minutes", sa.Integer(), nullable=True))
    op.add_column(
        "users",
        sa.Column(
            "classification_paused", sa.Boolean(), server_default=sa.text("false"), nullable=False
        ),
    )


def downgrade() -> None:
    op.drop_column("users", "classification_paused")
    op.drop_column("users", "transcription_limit_minutes")
    op.drop_column("users", "classification_limit_usd")
    op.drop_column("captures", "audio_duration_ms")
    op.drop_table("ai_usage")
