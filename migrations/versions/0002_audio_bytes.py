"""Store the size of each original recording."""

import logging
from stat import S_ISREG

import sqlalchemy as sa
from alembic import op

from cavilia.config import settings

revision = "0002"
down_revision = "0001"
branch_labels = None
depends_on = None

logger = logging.getLogger(__name__)


def upgrade() -> None:
    op.add_column("captures", sa.Column("audio_bytes", sa.BigInteger(), nullable=True))
    db = op.get_bind()
    recordings = db.execute(
        sa.text("SELECT id, audio_file FROM captures WHERE audio_file IS NOT NULL")
    )
    for batch in recordings.partitions(500):
        sizes = []
        for capture_id, filename in batch:
            path = settings.audio_dir / filename
            try:
                info = path.stat(follow_symlinks=False)
            except OSError as exc:
                logger.warning(
                    "Capture %d: cannot read audio size (%s)", capture_id, type(exc).__name__
                )
                continue
            if not S_ISREG(info.st_mode):
                logger.warning("Capture %d: original is not a regular file", capture_id)
                continue
            sizes.append({"id": capture_id, "size": info.st_size})
        if sizes:
            db.execute(sa.text("UPDATE captures SET audio_bytes = :size WHERE id = :id"), sizes)


def downgrade() -> None:
    op.drop_column("captures", "audio_bytes")
