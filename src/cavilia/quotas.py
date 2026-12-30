from datetime import date, timedelta
from decimal import Decimal
from typing import Annotated

from pydantic import BaseModel, ConfigDict, Field, StrictInt, field_serializer
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from cavilia.db import sessions
from cavilia.models import AIUsage, Capture, User, now

USD = Annotated[Decimal, Field(ge=0, max_digits=20, decimal_places=10)]


def current_month() -> date:
    return now().date().replace(day=1)


class QuotaLimits(BaseModel):
    model_config = ConfigDict(extra="forbid")

    classification_limit_usd: USD | None
    transcription_limit_minutes: Annotated[StrictInt, Field(ge=0, le=2_147_483_647)] | None


class QuotaView(QuotaLimits):
    resets_on: date
    classification_usd: Decimal
    input_tokens: int
    output_tokens: int
    transcription_ms: int
    cost_partial: bool
    tokens_partial: bool
    transcription_partial: bool
    classification_paused: bool

    @field_serializer(
        "classification_limit_usd", "classification_usd", when_used="json-unless-none"
    )
    def format_usd(self, value: Decimal) -> str:
        return format(value.normalize(), "f")


def quota_view(user: User, month: date, usage: AIUsage | None) -> QuotaView:
    return QuotaView(
        classification_limit_usd=user.classification_limit_usd,
        transcription_limit_minutes=user.transcription_limit_minutes,
        resets_on=(month + timedelta(days=32)).replace(day=1),
        classification_usd=usage.classification_usd if usage else Decimal(0),
        input_tokens=usage.input_tokens if usage else 0,
        output_tokens=usage.output_tokens if usage else 0,
        transcription_ms=usage.transcription_ms if usage else 0,
        cost_partial=bool(usage and usage.cost_partial),
        tokens_partial=bool(usage and usage.tokens_partial),
        transcription_partial=bool(usage and usage.transcription_partial),
        classification_paused=user.classification_paused,
    )


def quota_error(user: User, usage: AIUsage | None, source: Capture) -> str | None:
    if source.text or source.transcript:
        if user.classification_paused:
            return "classification_paused"
        budget = user.classification_limit_usd
        if budget == 0:
            return "classification_disabled"
        if budget is not None and usage and usage.classification_usd >= budget:
            return "classification_quota_exceeded"
    else:
        minutes = user.transcription_limit_minutes
        if minutes == 0:
            return "transcription_disabled"
        if minutes is not None:
            remaining = minutes * 60_000 - (usage.transcription_ms if usage else 0)
            if remaining <= 0 or (source.audio_duration_ms or 0) > remaining:
                return "transcription_quota_exceeded"
    return None


async def lock_owner(db: AsyncSession, user_id: int) -> User:
    return (await db.scalars(select(User).where(User.id == user_id).with_for_update())).one()


def finish_charge(
    user: User,
    usage: AIUsage,
    cost: Decimal | None,
    input_tokens: int | None,
    output_tokens: int | None,
) -> None:
    usage.classification_key = None
    usage.lease_until = None
    if cost is None:
        usage.cost_partial = True
        if user.classification_limit_usd is not None:
            user.classification_paused = True
    else:
        usage.classification_usd += cost
    if input_tokens is None or output_tokens is None:
        usage.tokens_partial = True
    usage.input_tokens += input_tokens or 0
    usage.output_tokens += output_tokens or 0


async def authorize_attempt(job: Capture) -> bool:
    """Charge audio or hold the account's classification slot until the response arrives."""
    async with sessions.begin() as db:
        capture = await db.scalar(
            select(Capture)
            .where(
                Capture.id == job.id, Capture.job_key == job.job_key, Capture.lease_until > now()
            )
            .with_for_update()
        )
        if not capture:
            return False  # Deleted or reclaimed during request preparation.
        user = await lock_owner(db, job.owner_id)
        classify = bool(job.text or job.transcript)
        if classify:
            pending = await db.scalar(
                select(AIUsage).where(
                    AIUsage.user_id == user.id, AIUsage.classification_key.is_not(None)
                )
            )
            if pending:
                if pending.lease_until and pending.lease_until > now():
                    # Two workers claimed different captures before either reserved the slot.
                    capture.state = "queued"
                    capture.job_key = capture.lease_until = None
                    return False
                # The previous worker disappeared after dispatch. Its cost is unknown.
                finish_charge(user, pending, None, None, None)
        else:
            capture.audio_duration_ms = job.audio_duration_ms

        month = current_month()
        usage = await db.get(AIUsage, (user.id, month))
        reason = quota_error(user, usage, job)
        if not classify and job.audio_duration_ms is None and user.transcription_limit_minutes:
            reason = "transcription_duration_unknown"
        if reason:
            capture.state = "manual"
            capture.error = reason
            capture.job_key = capture.lease_until = None
            return False

        if not usage:
            usage = AIUsage(user_id=user.id, month=month)
            db.add(usage)
            await db.flush()
        if classify:
            usage.classification_key = job.job_key
            usage.lease_until = job.lease_until
        elif job.audio_duration_ms is not None:
            usage.transcription_ms += job.audio_duration_ms
        else:
            usage.transcription_partial = True
        return True


async def record_classification(
    job: Capture, cost: Decimal | None, input_tokens: int | None, output_tokens: int | None
) -> None:
    async with sessions.begin() as db:
        user = await lock_owner(db, job.owner_id)
        # Match the original month and attempt even after rollover or deletion.
        usage = await db.scalar(
            select(AIUsage).where(
                AIUsage.user_id == job.owner_id, AIUsage.classification_key == job.job_key
            )
        )
        if usage:
            finish_charge(user, usage, cost, input_tokens, output_tokens)
