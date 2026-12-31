import asyncio
import hashlib
import hmac
import math
import secrets
from datetime import datetime, timedelta
from typing import Annotated

from anyio import CapacityLimiter, to_thread
from argon2 import PasswordHasher
from argon2.exceptions import VerifyMismatchError
from fastapi import HTTPException, Request, Response
from itsdangerous import BadSignature, TimestampSigner
from pydantic import BaseModel, Field
from sqlalchemy import delete, select, text
from sqlalchemy.ext.asyncio import AsyncSession

from cavilia.config import settings
from cavilia.models import AccountLink, LoginLimit, LoginSession, User, now

Password = Annotated[str, Field(min_length=10, max_length=256)]
hasher = PasswordHasher()
dummy_hash = hasher.hash(secrets.token_urlsafe(32))
# Bound both memory-intensive work and requests waiting with a database connection.
hash_slots = CapacityLimiter(2)
login_slots = asyncio.Semaphore(6)
waits = (60, 120, 240, 480, 900)
device_cookie = "cavilia_device"
device_lifetime = 30 * 24 * 60 * 60
limited_response = {
    "description": "Too many password attempts",
    "headers": {"Retry-After": {"schema": {"type": "integer"}, "description": "Seconds to wait"}},
}


class PasswordCheck(BaseModel):
    current_password: str = Field(min_length=1, max_length=256)


def digest(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


async def hash_password(password: str) -> str:
    return await to_thread.run_sync(hasher.hash, password, limiter=hash_slots)


def device_signer(user: User) -> TimestampSigner:
    return TimestampSigner(settings.secret_key, salt=f"device:{user.id}:{user.password_version}")


def remember_device(user: User, response: Response) -> None:
    token = device_signer(user).sign(secrets.token_urlsafe(24)).decode()
    response.set_cookie(
        device_cookie,
        token,
        path="/api",
        max_age=device_lifetime,
        httponly=True,
        secure=settings.secure,
        samesite="lax",
    )


async def limit_key(db: AsyncSession, request: Request, username: str, user: User | None) -> str:
    if user is None:
        # Unknown names have no user row to lock. Bound their storage without sharing
        # any bucket with real accounts or storing submitted names.
        key = hmac.digest(settings.secret_key.encode(), username.encode(), "sha256")
        bucket = int.from_bytes(key[:2])
        await db.execute(text("SELECT pg_advisory_xact_lock(102732, :bucket)"), {"bucket": bucket})
        return f"unknown:{bucket}"
    token = request.cookies.get(device_cookie)
    if token:
        try:
            device = device_signer(user).unsign(token, max_age=device_lifetime)
        except BadSignature:
            pass  # Expired, revoked or issued for another account: use the shared limit.
        else:
            return f"device:{digest(device.decode())}"
    return f"user:{user.id}"


def check_wait(limit: LoginLimit, at: datetime) -> None:
    if limit.failures >= 5:
        delay = waits[min(limit.failures - 5, len(waits) - 1)]
        remaining = math.ceil(delay - (at - limit.failed_at).total_seconds())
        if remaining > 0:
            raise HTTPException(429, "login_limited", headers={"Retry-After": str(remaining)})


async def authenticate(
    db: AsyncSession, request: Request, username: str, password: str, *, current: User | None = None
) -> User:
    if login_slots.locked():
        raise HTTPException(429, "login_busy", headers={"Retry-After": "1"})
    async with login_slots:
        username = username.strip().lower()
        version = current.password_version if current else None
        # Hold the lock through session creation or the protected change. A reset
        # cannot race a successful verification of the old password.
        user = await db.scalar(
            select(User)
            .where(User.username == username)
            .with_for_update()
            .execution_options(populate_existing=True)
        )
        if current and (user is not current or user.password_version != version):
            raise HTTPException(401, "login_required")
        key = await limit_key(db, request, username, user)
        at = now()
        await db.execute(delete(LoginLimit).where(LoginLimit.failed_at <= at - timedelta(hours=1)))
        limit = await db.get(LoginLimit, key, with_for_update=True)
        if limit:
            check_wait(limit, at)

        stored = user.password_hash if user else None
        try:
            await to_thread.run_sync(
                hasher.verify, stored or dummy_hash, password, limiter=hash_slots
            )
        except VerifyMismatchError:
            stored = None
        if not stored or not user:
            if not limit:
                limit = LoginLimit(key=key, user_id=user.id if user else None, failures=0)
                db.add(limit)
            limit.failures += 1
            limit.failed_at = now()
            await db.commit()
            check_wait(limit, limit.failed_at)
            raise HTTPException(401, "invalid_password" if current else "invalid_login")
        if limit:
            await db.delete(limit)
        if hasher.check_needs_rehash(stored):
            user.password_hash = await hash_password(password)
        return user


async def confirm_password(
    db: AsyncSession, request: Request, user: User, data: PasswordCheck
) -> None:
    if not user.password_hash:
        raise HTTPException(403, "forbidden")
    await authenticate(db, request, user.username, data.current_password, current=user)


async def replace_password(db: AsyncSession, user: User, password: str) -> None:
    """The caller holds the user lock until the password and all revocations commit."""
    user.password_hash = await hash_password(password)
    user.password_version += 1
    await db.execute(delete(LoginSession).where(LoginSession.user_id == user.id))
    await db.execute(delete(LoginLimit).where(LoginLimit.user_id == user.id))
    await db.execute(delete(AccountLink).where(AccountLink.user_id == user.id))
