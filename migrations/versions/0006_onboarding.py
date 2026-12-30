"""Offer the interactive guide only to new accounts."""

import sqlalchemy as sa
from alembic import op

revision = "0006"
down_revision = "0005"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "users",
        sa.Column("onboarding_pending", sa.Boolean(), server_default=sa.false(), nullable=False),
    )
    op.alter_column("users", "onboarding_pending", server_default=sa.true())


def downgrade() -> None:
    op.drop_column("users", "onboarding_pending")
