import logging
import math
import secrets
from datetime import timedelta
from typing import Annotated

from aiosmtplib.errors import SMTPException
from fastapi import APIRouter, BackgroundTasks, HTTPException, Request, Response
from pydantic import BaseModel, EmailStr, Field, StringConstraints
from sqlalchemy import select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from cavilia.accounts import (
    Admin,
    Current,
    check_new_email,
    cookie,
    locked_user,
    set_verified_email,
    signed_in,
)
from cavilia.config import settings
from cavilia.db import DB, sessions
from cavilia.mail import ensure_smtp, send_link
from cavilia.models import AccountLink, LinkPurpose, Locale, User, now
from cavilia.passwords import (
    Password,
    PasswordCheck,
    confirm_password,
    device_cookie,
    digest,
    limited_response,
    replace_password,
)

router = APIRouter()
logger = logging.getLogger(__name__)
lifetime = timedelta(minutes=30)

reset_text: dict[Locale, tuple[str, str, str]] = {
    "en": (
        "Reset your Cavilia password",
        "Use this one-time link to choose a new password for @{username}:",
        "It expires in 30 minutes. If you didn't request this, ignore this message.",
    ),
    "es": (
        "Restablece tu contraseña de Cavilia",
        "Usa este enlace de un solo uso para elegir una nueva contraseña para @{username}:",
        "Caduca en 30 minutos. Si no lo has solicitado, ignora este mensaje.",
    ),
    "de": (
        "Dein Cavilia-Passwort zurücksetzen",
        "Mit diesem einmaligen Link kannst du ein neues Passwort für @{username} festlegen:",
        "Der Link ist 30 Minuten gültig. Wenn du ihn nicht angefordert hast, ignoriere diese Nachricht.",
    ),
    "fr": (
        "Réinitialisez votre mot de passe Cavilia",
        "Utilisez ce lien à usage unique pour choisir un nouveau mot de passe pour @{username} :",
        "Il expire dans 30 minutes. Si vous n’avez rien demandé, ignorez ce message.",
    ),
}
verification_text: dict[Locale, tuple[str, str, str]] = {
    "en": (
        "Verify your Cavilia email",
        "Confirm this address for password recovery on @{username} using this one-time link:",
        "It expires in 30 minutes. If you didn't request this, ignore this message.",
    ),
    "es": (
        "Verifica tu correo de Cavilia",
        "Confirma este correo para recuperar la contraseña de @{username} con este enlace de un solo uso:",
        "Caduca en 30 minutos. Si no lo has solicitado, ignora este mensaje.",
    ),
    "de": (
        "Deine E-Mail-Adresse für Cavilia bestätigen",
        "Bestätige diese Adresse zur Passwortwiederherstellung für @{username} mit diesem einmaligen Link:",
        "Der Link ist 30 Minuten gültig. Wenn du ihn nicht angefordert hast, ignoriere diese Nachricht.",
    ),
    "fr": (
        "Vérifiez votre adresse e-mail Cavilia",
        "Confirmez cette adresse pour récupérer le mot de passe de @{username} avec ce lien à usage unique :",
        "Il expire dans 30 minutes. Si vous n’avez rien demandé, ignorez ce message.",
    ),
}


class RecoveryRequest(BaseModel):
    identifier: Annotated[
        str, StringConstraints(strip_whitespace=True, min_length=1, max_length=254)
    ]


class LinkToken(BaseModel):
    token: str = Field(min_length=1, max_length=128)


class PasswordReset(LinkToken):
    password: Password


class EmailSetup(PasswordCheck):
    email: EmailStr


class ResetLink(BaseModel):
    url: str


async def issue_link(
    db: AsyncSession,
    user: User,
    purpose: LinkPurpose,
    *,
    manual: bool = False,
    email: str | None = None,
) -> str:
    token = secrets.token_urlsafe(32)
    await db.merge(
        AccountLink(
            user_id=user.id,
            purpose=purpose,
            digest=digest(token),
            email=email,
            expires_at=now() + lifetime,
            active=manual,
        )
    )
    await db.commit()
    return token


async def deliver_link(db: AsyncSession, user: User, purpose: LinkPurpose, email: str) -> None:
    previous = await db.get(AccountLink, (user.id, purpose), with_for_update=True)
    if previous:
        interval = timedelta(minutes=5 if purpose == "reset" else 1)
        remaining = math.ceil((previous.expires_at - lifetime + interval - now()).total_seconds())
        if remaining > 0:
            if purpose == "reset":
                return
            raise HTTPException(429, "email_limited", headers={"Retry-After": str(remaining)})

    # Commit an inactive link before SMTP. No database lock spans the network call.
    token = await issue_link(db, user, purpose, email=email if purpose == "verify_email" else None)
    text = reset_text if purpose == "reset" else verification_text
    subject, introduction, expiry = text[user.locale]
    path = "reset-password" if purpose == "reset" else "verify-email"
    try:
        await send_link(
            email,
            f"{settings.public_url}/{path}#{token}",
            (subject, introduction.format(username=user.username), expiry),
        )
    except (SMTPException, OSError, ValueError) as exc:
        logger.error("Account mail (%s) delivery failed: %s", purpose, type(exc).__name__)
        if purpose == "verify_email":
            raise HTTPException(502, "mail_failed") from exc
        return
    # A concurrent change or resend may already have invalidated this delivery.
    await db.execute(
        update(AccountLink).where(AccountLink.digest == digest(token)).values(active=True)
    )
    await db.commit()


async def send_reset(identifier: str) -> None:
    async with sessions() as db:
        field = User.email if "@" in identifier else User.username
        user = await db.scalar(select(User).where(field == identifier).with_for_update())
        if user and user.password_hash and user.email:
            await deliver_link(db, user, "reset", user.email)


@router.post("/auth/password/forgot", status_code=204)
async def forgot_password(data: RecoveryRequest, tasks: BackgroundTasks) -> None:
    ensure_smtp()
    # Neither account lookup nor SMTP delivery belongs on the public response path.
    tasks.add_task(send_reset, data.identifier.lower())


@router.post("/auth/email", status_code=204, responses={429: limited_response})
async def add_email(data: EmailSetup, db: DB, user: Current, request: Request) -> None:
    ensure_smtp()
    await confirm_password(db, request, user, data)
    if user.email:
        raise HTTPException(409, "account_exists")
    email = data.email.lower()
    await check_new_email(db, email)
    await deliver_link(db, user, "verify_email", email)


@router.post("/admin/users/{user_id}/password-reset", responses={429: limited_response})
async def manual_reset(
    user_id: int, data: PasswordCheck, db: DB, admin: Admin, request: Request
) -> ResetLink:
    await confirm_password(db, request, admin, data)
    user = await locked_user(db, user_id)
    if not user.password_hash or (settings.smtp == "ready" and user.email):
        raise HTTPException(409, "manual_reset_unavailable")
    token = await issue_link(db, user, "reset", manual=True)
    return ResetLink(url=f"{settings.public_url}/reset-password#{token}")


async def valid_link(
    db: AsyncSession, token: str, purpose: LinkPurpose
) -> tuple[User, AccountLink]:
    query = select(AccountLink).where(
        AccountLink.digest == digest(token), AccountLink.purpose == purpose, AccountLink.active
    )
    user_id = await db.scalar(query.with_only_columns(AccountLink.user_id))
    if user_id is None:
        raise HTTPException(400, "invalid_account_link")
    # Issuers and consumers always lock the user first. Re-read the link after waiting.
    user = await db.get(User, user_id, with_for_update=True)
    link = await db.scalar(query.with_for_update())
    if not user or not user.password_hash or not link or link.expires_at <= now():
        raise HTTPException(400, "invalid_account_link")
    return user, link


@router.post("/auth/email/verify", status_code=204)
async def verify_email(data: LinkToken, db: DB) -> None:
    user, link = await valid_link(db, data.token, "verify_email")
    if not link.email:
        raise HTTPException(400, "invalid_account_link")
    try:
        await set_verified_email(db, user, link.email)
        await db.commit()
    except IntegrityError as exc:
        await db.rollback()
        raise HTTPException(409, "account_exists") from exc


@router.post("/auth/password/reset", status_code=204)
async def reset_password(data: PasswordReset, db: DB, request: Request, response: Response) -> None:
    user, _ = await valid_link(db, data.token, "reset")
    if await signed_in(db, request) is user:
        request.session.clear()
        response.delete_cookie(cookie)
        response.delete_cookie(device_cookie, path="/api")
    await replace_password(db, user, data.password)
    await db.commit()
