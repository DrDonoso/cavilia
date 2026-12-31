from __future__ import annotations

import secrets
from datetime import date, timedelta
from importlib.metadata import version as package_version
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from pydantic import BaseModel, Field, StringConstraints
from sqlalchemy import and_, delete, exists, select, text, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from cavilia.config import ServiceState, settings
from cavilia.db import DB
from cavilia.models import AccountLink, AIUsage, Invitation, Locale, LoginSession, User, now
from cavilia.passwords import (
    Password,
    PasswordCheck,
    authenticate,
    confirm_password,
    digest,
    hash_password,
    limited_response,
    remember_device,
    replace_password,
)
from cavilia.quotas import QuotaLimits, QuotaView, current_month, quota_view
from cavilia.releases import VersionCheck, check_version

router = APIRouter()
cookie = "cavilia_session"
lifetime = timedelta(days=30)
Username = Annotated[
    str, StringConstraints(strip_whitespace=True, pattern=r"^[a-zA-Z0-9][a-zA-Z0-9_.-]{2,47}$")
]
DisplayName = Annotated[str, StringConstraints(strip_whitespace=True, max_length=80)]


class AccountInput(BaseModel):
    username: Username
    password: Password
    name: DisplayName = ""
    locale: Locale = "en"


class Credentials(BaseModel):
    username: str = Field(max_length=48)
    password: str = Field(max_length=256)


class PasswordChange(PasswordCheck):
    password: Password


class Profile(BaseModel):
    locale: Locale


class Account(BaseModel):
    id: int
    username: str
    name: str
    email: str | None
    is_admin: bool
    locale: Locale
    has_password: bool
    google_linked: bool
    ai_quota: QuotaView

    @classmethod
    def of(cls, user: User, month: date, usage: AIUsage | None) -> Account:
        return cls(
            id=user.id,
            username=user.username,
            name=user.name,
            email=user.email,
            is_admin=user.is_admin,
            locale=user.locale,
            has_password=user.password_hash is not None,
            google_linked=user.google_subject is not None,
            ai_quota=quota_view(user, month, usage),
        )


async def account(db: AsyncSession, user: User) -> Account:
    month = current_month()
    return Account.of(user, month, await db.get(AIUsage, (user.id, month)))


class Status(BaseModel):
    initialized: bool
    user: Account | None
    onboarding_pending: bool
    google: ServiceState
    smtp: ServiceState
    transcription: ServiceState
    classification: ServiceState
    max_audio_bytes: int
    max_transfer_bytes: int
    version: str


async def signed_in(db: AsyncSession, request: Request) -> User | None:
    token = request.cookies.get(cookie)
    if not token:
        return None
    return await db.scalar(
        select(User)
        .join(LoginSession)
        .where(LoginSession.digest == digest(token), LoginSession.expires_at > now())
    )


async def require_user(db: DB, request: Request) -> User:
    user = await signed_in(db, request)
    if user is None:
        raise HTTPException(401, "login_required")
    return user


Current = Annotated[User, Depends(require_user)]


def require_admin(user: Current) -> User:
    if not user.is_admin:
        raise HTTPException(403, "forbidden")
    return user


Admin = Annotated[User, Depends(require_admin)]


async def add_user(db: AsyncSession, user: User) -> None:
    db.add(user)
    try:
        await db.flush()
    except IntegrityError as exc:
        await db.rollback()
        raise HTTPException(409, "account_exists") from exc


async def check_new_email(db: AsyncSession, email: str) -> None:
    # Invitation and verification compete for the same address across two tables.
    await db.execute(
        text("SELECT pg_advisory_xact_lock(102733, hashtext(:email))"), {"email": email}
    )
    if await db.scalar(select(User.id).where(User.email == email)):
        raise HTTPException(409, "account_exists")
    if await db.scalar(select(Invitation.id).where(Invitation.email == email)):
        raise HTTPException(409, "invitation_exists")


async def set_verified_email(db: AsyncSession, user: User, email: str) -> None:
    if user.email:
        raise HTTPException(409, "account_exists")
    await check_new_email(db, email)
    user.email = email
    # A manual reset link issued while the account had no email is no longer appropriate.
    await db.execute(delete(AccountLink).where(AccountLink.user_id == user.id))


async def create_local(
    db: AsyncSession, data: AccountInput, *, admin: bool = False, email: str | None = None
) -> User:
    user = User(
        name=data.name or data.username,
        username=data.username.lower(),
        password_hash=await hash_password(data.password),
        email=email,
        is_admin=admin,
        locale=data.locale,
    )
    await add_user(db, user)
    return user


async def establish_session(
    db: AsyncSession, user: User, response: Response, *, local: bool = False
) -> Account:
    token = secrets.token_urlsafe(32)
    await db.execute(delete(LoginSession).where(LoginSession.expires_at <= now()))
    await db.execute(delete(AccountLink).where(AccountLink.expires_at <= now()))
    db.add(LoginSession(digest=digest(token), user_id=user.id, expires_at=now() + lifetime))
    await db.commit()
    if local:
        remember_device(user, response)
    response.set_cookie(
        cookie,
        token,
        max_age=int(lifetime.total_seconds()),
        httponly=True,
        secure=settings.secure,
        samesite="lax",
    )
    return await account(db, user)


@router.get("/auth/status")
async def status(db: DB, request: Request) -> Status:
    user = await signed_in(db, request)
    return Status(
        initialized=bool(await db.scalar(select(exists().where(User.is_admin)))),
        user=await account(db, user) if user else None,
        onboarding_pending=user.onboarding_pending if user else False,
        google=settings.google,
        smtp=settings.smtp,
        transcription=settings.transcription,
        classification=settings.classification,
        max_audio_bytes=settings.audio_limit,
        max_transfer_bytes=settings.transfer_limit,
        version=f"{package_version('cavilia')} (local)"
        if settings.app_version == "local"
        else settings.app_version,
    )


@router.post("/onboarding/start")
async def start_onboarding(db: DB, user: Current) -> bool:
    """Return true only to the first device opening the guide for this account."""
    claimed = await db.scalar(
        update(User)
        .where(User.id == user.id, User.onboarding_pending)
        .values(onboarding_pending=False)
        .returning(User.id)
    )
    await db.commit()
    return claimed is not None


@router.get("/version")
async def version_status(user: Current) -> VersionCheck:
    return await check_version()


@router.post("/auth/setup", status_code=201)
async def setup(data: AccountInput, db: DB, response: Response) -> Account:
    # Serialize the empty-instance check even when two application processes start together.
    await db.execute(text("SELECT pg_advisory_xact_lock(102731)"))
    if await db.scalar(select(exists().where(User.is_admin))):
        raise HTTPException(409, "already_initialized")
    user = await create_local(db, data, admin=True)
    return await establish_session(db, user, response, local=True)


@router.post("/auth/login", responses={429: limited_response})
async def login(data: Credentials, db: DB, request: Request, response: Response) -> Account:
    user = await authenticate(db, request, data.username, data.password)
    return await establish_session(db, user, response, local=True)


@router.post("/auth/logout", status_code=204)
async def logout(db: DB, request: Request, response: Response) -> None:
    token = request.cookies.get(cookie)
    if token:
        await db.execute(delete(LoginSession).where(LoginSession.digest == digest(token)))
        await db.commit()
    request.session.clear()
    response.delete_cookie(cookie)


@router.put("/auth/password", responses={429: limited_response})
async def change_password(
    data: PasswordChange, db: DB, user: Current, request: Request, response: Response
) -> Account:
    await confirm_password(db, request, user, data)
    await replace_password(db, user, data.password)
    request.session.clear()
    return await establish_session(db, user, response, local=True)


@router.put("/auth/profile")
async def change_profile(data: Profile, db: DB, user: Current) -> Account:
    user.locale = data.locale
    await db.commit()
    return await account(db, user)


@router.get("/admin/users")
async def list_users(db: DB, admin: Admin) -> list[Account]:
    month = current_month()
    rows = await db.execute(
        select(User, AIUsage)
        .outerjoin(AIUsage, and_(AIUsage.user_id == User.id, AIUsage.month == month))
        .order_by(User.id)
    )
    return [Account.of(user, month, usage) for user, usage in rows]


@router.post("/admin/users", status_code=201)
async def create_account(data: AccountInput, db: DB, admin: Admin) -> Account:
    user = await create_local(db, data)
    await db.commit()
    return await account(db, user)


async def locked_user(db: DB, user_id: int) -> User:
    user = await db.get(User, user_id, with_for_update=True, populate_existing=True)
    if user is None:
        raise HTTPException(404, "not_found")
    return user


@router.put("/admin/users/{user_id}/ai-quota")
async def set_quota(user_id: int, data: QuotaLimits, db: DB, admin: Admin) -> Account:
    user = await locked_user(db, user_id)
    user.classification_limit_usd = data.classification_limit_usd
    user.transcription_limit_minutes = data.transcription_limit_minutes
    await db.commit()
    return await account(db, user)


@router.post("/admin/users/{user_id}/ai-quota/resume")
async def resume_classification(user_id: int, db: DB, admin: Admin) -> Account:
    user = await locked_user(db, user_id)
    user.classification_paused = False
    await db.commit()
    return await account(db, user)


class News(BaseModel):
    seen: list[Annotated[str, StringConstraints(max_length=160)]] = Field(max_length=2000)


@router.get("/whats-new")
async def news(user: Current) -> News | None:
    return News(seen=user.seen_news) if user.seen_news is not None else None


@router.post("/whats-new/seen")
async def mark_news(data: News, db: DB, user: Current) -> News:
    await db.refresh(user, with_for_update=True)
    user.seen_news = sorted(set(user.seen_news or []).union(data.seen))
    await db.commit()
    return News(seen=user.seen_news)
