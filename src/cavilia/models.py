from datetime import UTC, date, datetime
from decimal import Decimal
from typing import Literal, TypedDict
from uuid import UUID

from sqlalchemy import (
    JSON,
    BigInteger,
    DateTime,
    ForeignKey,
    Index,
    Numeric,
    String,
    UniqueConstraint,
    false,
    true,
)
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column

Locale = Literal["en", "es", "de", "fr"]
MemberRole = Literal["editor", "reader"]
Role = Literal["owner", "editor", "reader"]
Kind = Literal["idea", "task", "improvement", "bug", "reminder"]
KindMode = Literal["include", "exclude"]
SortField = Literal[
    "created_at", "updated_at", "title", "kind", "column_id", "tags", "reviewed", "content"
]
SortDirection = Literal["asc", "desc"]
CaptureState = Literal["queued", "processing", "failed", "manual", "ready"]
LinkPurpose = Literal["reset", "verify_email"]


def now() -> datetime:
    return datetime.now(UTC)


class Column(TypedDict):
    id: str
    name: str


class Grant(TypedDict):
    backlog_id: int
    role: MemberRole


def initial_columns() -> list[Column]:
    return [{"id": key, "name": ""} for key in ("todo", "doing", "done")]


class Base(DeclarativeBase):
    type_annotation_map = {datetime: DateTime(timezone=True)}


class User(Base):
    __tablename__ = "users"

    id: Mapped[int] = mapped_column(primary_key=True)
    username: Mapped[str] = mapped_column(unique=True)
    name: Mapped[str]
    email: Mapped[str | None] = mapped_column(unique=True)
    password_hash: Mapped[str | None]
    password_version: Mapped[int] = mapped_column(server_default="0")
    google_subject: Mapped[str | None] = mapped_column(unique=True)
    is_admin: Mapped[bool] = mapped_column(default=False)
    locale: Mapped[Locale] = mapped_column(String)
    onboarding_pending: Mapped[bool] = mapped_column(server_default=true())
    seen_news: Mapped[list[str] | None] = mapped_column(JSON)
    backlog_order: Mapped[list[int] | None] = mapped_column(JSON)
    classification_limit_usd: Mapped[Decimal | None] = mapped_column(Numeric(20, 10))
    transcription_limit_minutes: Mapped[int | None]
    classification_paused: Mapped[bool] = mapped_column(server_default=false())


class AIUsage(Base):
    __tablename__ = "ai_usage"

    user_id: Mapped[int] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), primary_key=True
    )
    month: Mapped[date] = mapped_column(primary_key=True)
    classification_usd: Mapped[Decimal] = mapped_column(Numeric(26, 10), server_default="0")
    input_tokens: Mapped[int] = mapped_column(BigInteger, server_default="0")
    output_tokens: Mapped[int] = mapped_column(BigInteger, server_default="0")
    transcription_ms: Mapped[int] = mapped_column(BigInteger, server_default="0")
    cost_partial: Mapped[bool] = mapped_column(server_default=false())
    tokens_partial: Mapped[bool] = mapped_column(server_default=false())
    transcription_partial: Mapped[bool] = mapped_column(server_default=false())
    # Keep the charge independent of the original: it can be deleted during the request.
    classification_key: Mapped[UUID | None]
    lease_until: Mapped[datetime | None]


class LoginSession(Base):
    __tablename__ = "login_sessions"

    digest: Mapped[str] = mapped_column(primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    expires_at: Mapped[datetime]


class LoginLimit(Base):
    __tablename__ = "login_limits"

    key: Mapped[str] = mapped_column(primary_key=True)
    user_id: Mapped[int | None] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), index=True
    )
    failures: Mapped[int]
    failed_at: Mapped[datetime] = mapped_column(index=True)


class AccountLink(Base):
    __tablename__ = "account_links"

    user_id: Mapped[int] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), primary_key=True
    )
    purpose: Mapped[LinkPurpose] = mapped_column(String, primary_key=True)
    digest: Mapped[str] = mapped_column(unique=True)
    email: Mapped[str | None]
    expires_at: Mapped[datetime]
    active: Mapped[bool]


class DataImport(Base):
    __tablename__ = "data_imports"

    user_id: Mapped[int] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), primary_key=True
    )
    digest: Mapped[str] = mapped_column(primary_key=True)


class Invitation(Base):
    __tablename__ = "invitations"

    id: Mapped[int] = mapped_column(primary_key=True)
    creator_id: Mapped[int] = mapped_column(ForeignKey("users.id"))
    email: Mapped[str] = mapped_column(index=True)
    digest: Mapped[str] = mapped_column(unique=True)
    grants: Mapped[list[Grant]] = mapped_column(JSON)
    locale: Mapped[Locale] = mapped_column(String)
    expires_at: Mapped[datetime]
    sent: Mapped[bool] = mapped_column(default=False)


class Backlog(Base):
    __tablename__ = "backlogs"

    id: Mapped[int] = mapped_column(primary_key=True)
    owner_id: Mapped[int] = mapped_column(ForeignKey("users.id"), index=True)
    title: Mapped[str]
    description: Mapped[str]
    color: Mapped[str]
    shared: Mapped[bool] = mapped_column(default=False)
    imported_from_shared: Mapped[bool] = mapped_column(server_default=false())
    columns: Mapped[list[Column]] = mapped_column(JSON, default=initial_columns)

    @property
    def has_shared_history(self) -> bool:
        # A private copy still contains collaborative material, but needs its own first-share warning.
        return self.shared or self.imported_from_shared


class Member(Base):
    __tablename__ = "members"

    backlog_id: Mapped[int] = mapped_column(ForeignKey("backlogs.id"), primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), primary_key=True, index=True)
    role: Mapped[MemberRole] = mapped_column(String)


class BacklogPreference(Base):
    __tablename__ = "backlog_preferences"

    user_id: Mapped[int] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), primary_key=True
    )
    backlog_id: Mapped[int] = mapped_column(
        ForeignKey("backlogs.id", ondelete="CASCADE"), primary_key=True
    )
    board: Mapped[bool]
    sort_by: Mapped[SortField] = mapped_column(String)
    direction: Mapped[SortDirection] = mapped_column(String)
    kinds: Mapped[list[Kind]] = mapped_column(JSON)
    kind_mode: Mapped[KindMode] = mapped_column(String)
    tags: Mapped[list[str]] = mapped_column(JSON)
    column_ids: Mapped[list[str]] = mapped_column(JSON)


class Capture(Base):
    __tablename__ = "captures"
    __table_args__ = (
        UniqueConstraint("owner_id", "request_id"),
        Index("ix_capture_work", "state", "lease_until"),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    request_id: Mapped[UUID]
    owner_id: Mapped[int] = mapped_column(ForeignKey("users.id"), index=True)
    text: Mapped[str | None]
    audio_file: Mapped[str | None]
    audio_type: Mapped[str | None]
    audio_bytes: Mapped[int | None] = mapped_column(BigInteger)
    audio_duration_ms: Mapped[int | None] = mapped_column(BigInteger)
    transcript: Mapped[str | None]
    state: Mapped[CaptureState] = mapped_column(String)
    error: Mapped[str | None]
    lease_until: Mapped[datetime | None]
    job_key: Mapped[UUID | None]
    created_at: Mapped[datetime] = mapped_column(default=now)


class Note(Base):
    __tablename__ = "notes"

    id: Mapped[int] = mapped_column(primary_key=True)
    author_id: Mapped[int] = mapped_column(ForeignKey("users.id"), index=True)
    capture_id: Mapped[int | None] = mapped_column(ForeignKey("captures.id"), index=True)
    # An unassigned proposal is private to its author, even when it suggests a shared space.
    backlog_id: Mapped[int | None] = mapped_column(ForeignKey("backlogs.id"), index=True)
    suggested_backlog_id: Mapped[int | None] = mapped_column(ForeignKey("backlogs.id"))
    column_id: Mapped[str | None]
    board_position: Mapped[int | None]
    title: Mapped[str]
    content: Mapped[str]
    kind: Mapped[Kind] = mapped_column(String)
    tags: Mapped[list[str]] = mapped_column(JSON)
    archived: Mapped[bool] = mapped_column(default=False)
    created_at: Mapped[datetime] = mapped_column(default=now)
    updated_at: Mapped[datetime] = mapped_column(default=now, onupdate=now)


class Review(Base):
    __tablename__ = "reviews"

    note_id: Mapped[int] = mapped_column(
        ForeignKey("notes.id", ondelete="CASCADE"), primary_key=True
    )
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), primary_key=True)
