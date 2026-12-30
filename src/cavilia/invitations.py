import logging
import secrets
from datetime import datetime, timedelta
from email.message import EmailMessage
from typing import Literal

import aiosmtplib
import httpx
from aiosmtplib.errors import SMTPException
from authlib.integrations.base_client.errors import OAuthError
from authlib.integrations.starlette_client import OAuth
from fastapi import APIRouter, HTTPException, Request, Response
from fastapi.responses import RedirectResponse
from joserfc.errors import JoseError
from pydantic import BaseModel, ConfigDict, EmailStr, Field, ValidationError
from sqlalchemy import delete, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from cavilia.accounts import (
    Account,
    AccountInput,
    Admin,
    DisplayName,
    Username,
    add_user,
    create_local,
    digest,
    establish_session,
    signed_in,
)
from cavilia.backlogs import confirm_sharing, owned, set_member
from cavilia.config import settings
from cavilia.db import DB
from cavilia.models import Backlog, Grant, Invitation, Locale, User, now

router = APIRouter()
logger = logging.getLogger(__name__)

invitation_text: dict[Locale, tuple[str, str, str]] = {
    "en": (
        "Your invitation to Cavilia",
        "You've been invited to Cavilia. Create your account with this one-time link:",
        "It expires in 7 days. If you didn't expect this invitation, ignore it.",
    ),
    "es": (
        "Tu invitación a Cavilia",
        "Te han invitado a Cavilia. Crea tu cuenta con este enlace de un solo uso:",
        "Caduca en 7 días. Si no esperabas la invitación, ignora este mensaje.",
    ),
    "de": (
        "Deine Einladung zu Cavilia",
        "Du wurdest zu Cavilia eingeladen. Erstelle dein Konto über diesen einmalig nutzbaren Link:",
        "Der Link ist 7 Tage gültig. Wenn du keine Einladung erwartet hast, ignoriere diese Nachricht.",
    ),
    "fr": (
        "Votre invitation à Cavilia",
        "Vous avez reçu une invitation à rejoindre Cavilia. Créez votre compte avec ce lien à usage unique :",
        "Ce lien expire dans 7 jours. Si vous n’attendiez pas cette invitation, ignorez ce message.",
    ),
}


class InviteInput(BaseModel):
    email: EmailStr
    locale: Locale
    grants: list[Grant] = Field(default_factory=list, max_length=100)
    confirm_share: bool = False


class InviteView(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: int
    email: str
    locale: Locale
    grants: list[Grant]
    expires_at: datetime
    sent: bool


class AcceptInput(AccountInput):
    token: str = Field(min_length=1, max_length=128)


async def send_mail(invite: Invitation, token: str) -> None:
    link = f"{settings.public_url}/invite#{token}"
    message = EmailMessage()
    message["From"] = settings.smtp_from
    message["To"] = invite.email
    subject, introduction, expiry = invitation_text[invite.locale]
    message["Subject"] = subject
    message.set_content(f"{introduction}\n\n{link}\n\n{expiry}")
    await aiosmtplib.send(
        message,
        hostname=settings.smtp_host,
        port=settings.smtp_port,
        username=settings.smtp_username or None,
        password=settings.smtp_password or None,
        use_tls=settings.smtp_security == "tls",
        start_tls=settings.smtp_security == "starttls",
        timeout=15,
    )


def ensure_smtp() -> None:
    if settings.smtp != "ready":
        raise HTTPException(409, "smtp_unavailable")


async def deliver(db: AsyncSession, invite: Invitation) -> InviteView:
    token = secrets.token_urlsafe(32)
    invite.digest = digest(token)
    invite.sent = False
    invite.expires_at = now() + timedelta(days=7)
    await db.flush()
    try:
        await send_mail(invite, token)
    except (SMTPException, OSError, ValueError) as exc:
        logger.error("Invitation %s delivery failed: %s", invite.id, type(exc).__name__)
        await db.commit()
        raise HTTPException(502, "mail_failed") from exc
    invite.sent = True
    await db.commit()
    return InviteView.model_validate(invite)


@router.get("/admin/invitations")
async def pending(db: DB, admin: Admin) -> list[InviteView]:
    invites = await db.scalars(
        select(Invitation).where(Invitation.creator_id == admin.id).order_by(Invitation.id.desc())
    )
    return [InviteView.model_validate(i) for i in invites]


@router.post("/admin/invitations", status_code=201)
async def invite_user(data: InviteInput, db: DB, admin: Admin) -> InviteView:
    ensure_smtp()
    email = data.email.lower()
    if await db.scalar(select(User.id).where(User.email == email)):
        raise HTTPException(409, "account_exists")
    if await db.scalar(select(Invitation.id).where(Invitation.email == email)):
        raise HTTPException(409, "invitation_exists")
    if len({g["backlog_id"] for g in data.grants}) != len(data.grants):
        raise HTTPException(422, "invalid_input")
    for grant in sorted(data.grants, key=lambda g: g["backlog_id"]):
        backlog = await owned(db, admin.id, grant["backlog_id"])
        confirm_sharing(backlog, data.confirm_share)
    invite = Invitation(creator_id=admin.id, email=email, grants=data.grants, locale=data.locale)
    db.add(invite)
    return await deliver(db, invite)


@router.post("/admin/invitations/{invite_id}/resend")
async def resend(invite_id: int, db: DB, admin: Admin) -> InviteView:
    ensure_smtp()
    invitation = await db.scalar(
        select(Invitation)
        .where(Invitation.id == invite_id, Invitation.creator_id == admin.id)
        .with_for_update()
    )
    if not invitation:
        raise HTTPException(404, "not_found")
    return await deliver(db, invitation)


@router.delete("/admin/invitations/{invite_id}", status_code=204)
async def revoke(invite_id: int, db: DB, admin: Admin) -> None:
    removed = await db.scalar(
        delete(Invitation)
        .where(Invitation.id == invite_id, Invitation.creator_id == admin.id)
        .returning(Invitation.id)
    )
    if not removed:
        raise HTTPException(404, "not_found")
    await db.commit()


async def valid_invitation(
    db: AsyncSession, token_hash: str, *, accepting: bool = False
) -> Invitation:
    query = select(Invitation).where(Invitation.digest == token_hash)
    if accepting:
        # Deletion locks the backlog before pruning grants. Re-read the invitation after waiting.
        grants = await db.scalar(query.with_only_columns(Invitation.grants))
        if grants:
            await db.execute(
                select(Backlog.id)
                .where(Backlog.id.in_([g["backlog_id"] for g in grants]))
                .order_by(Backlog.id)
                .with_for_update()
            )
    invite = await db.scalar(query.with_for_update())
    if not invite or not invite.sent or invite.expires_at <= now():
        raise HTTPException(400, "invalid_invitation")
    return invite


async def accept_grants(db: AsyncSession, invite: Invitation, user: User) -> None:
    for grant in sorted(invite.grants, key=lambda g: g["backlog_id"]):
        backlog = await owned(db, invite.creator_id, grant["backlog_id"])
        if not backlog.shared:
            raise HTTPException(409, "confirm_share")
        await set_member(db, backlog.id, user.id, grant["role"])
    await db.delete(invite)


@router.post("/auth/accept", status_code=201)
async def accept(data: AcceptInput, db: DB, response: Response) -> Account:
    invite = await valid_invitation(db, digest(data.token), accepting=True)
    user = await create_local(db, data, email=invite.email)
    await accept_grants(db, invite, user)
    return await establish_session(db, user, response)


class GoogleStart(BaseModel):
    intent: Literal["login", "link", "invite"]
    token: str | None = Field(default=None, max_length=128)
    username: Username | None = None
    name: DisplayName = ""
    locale: Locale = "en"


class GoogleIdentity(BaseModel):
    sub: str = Field(min_length=1)
    email: EmailStr
    email_verified: Literal[True]
    iss: Literal["https://accounts.google.com", "accounts.google.com"]


oauth = OAuth()
google = oauth.register(
    "google",
    client_id=settings.google_client_id,
    client_secret=settings.google_client_secret,
    server_metadata_url="https://accounts.google.com/.well-known/openid-configuration",
    client_kwargs={"scope": "openid email", "code_challenge_method": "S256"},
)


@router.post("/auth/google")
async def start_google(data: GoogleStart, db: DB, request: Request) -> dict[str, str]:
    if settings.google != "ready":
        raise HTTPException(409, "google_unavailable")
    user = await signed_in(db, request)
    if (data.intent == "link") != bool(user):
        raise HTTPException(403, "forbidden")
    if data.intent == "invite":
        if not data.token or not data.username:
            raise HTTPException(400, "invalid_invitation")
        await valid_invitation(db, digest(data.token))
    state = secrets.token_urlsafe(32)
    request.session.clear()
    request.session["flow"] = {
        "state": state,
        "intent": data.intent,
        "user_id": user.id if user else None,
        "invite": digest(data.token) if data.token else None,
        "username": data.username,
        "name": data.name,
        "locale": data.locale,
    }
    try:
        redirect = await google.authorize_redirect(
            request, f"{settings.public_url}/api/auth/google/callback", state=state
        )
    except (OAuthError, httpx.HTTPError, OSError, ValueError) as exc:
        raise HTTPException(502, "google_unavailable") from exc
    return {"url": redirect.headers["location"]}


async def google_identity(request: Request) -> GoogleIdentity:
    token = await google.authorize_access_token(request)
    return GoogleIdentity.model_validate(token.get("userinfo"))


@router.get("/auth/google/callback")
async def google_callback(request: Request, db: DB) -> RedirectResponse:
    flow = request.session.pop("flow", None)
    if (
        settings.google != "ready"
        or not flow
        or not secrets.compare_digest(request.query_params.get("state", ""), flow["state"])
    ):
        return RedirectResponse("/?auth_error=google_failed")
    response = RedirectResponse("/", status_code=303)
    try:
        identity = await google_identity(request)
        email = identity.email.lower()
        if flow["intent"] == "link":
            user = await signed_in(db, request)
            if not user or user.id != flow["user_id"] or user.google_subject:
                return RedirectResponse("/?auth_error=google_failed")
            if user.email and user.email != email:
                return RedirectResponse("/?auth_error=email_mismatch")
            user.google_subject = identity.sub
            user.email = email
            await db.commit()
            return RedirectResponse("/settings?linked=1")
        if flow["intent"] == "invite":
            invitation = await valid_invitation(db, flow["invite"], accepting=True)
            if email != invitation.email:
                return RedirectResponse("/?auth_error=email_mismatch")
            user = User(
                username=flow["username"].lower(),
                name=flow["name"] or flow["username"],
                email=email,
                locale=flow["locale"],
                google_subject=identity.sub,
            )
            await add_user(db, user)
            await accept_grants(db, invitation, user)
        else:
            user = await db.scalar(select(User).where(User.google_subject == identity.sub))
            if not user:
                return RedirectResponse("/?auth_error=google_unlinked")
        await establish_session(db, user, response)
    except (OAuthError, JoseError, httpx.HTTPError, OSError, ValidationError, ValueError) as exc:
        logger.warning("Google sign-in failed: %s", type(exc).__name__)
        return RedirectResponse("/?auth_error=google_failed")
    except (HTTPException, IntegrityError) as exc:
        await db.rollback()
        reason = (
            "invalid_invitation"
            if isinstance(exc, HTTPException) and exc.status_code == 400
            else "account_exists"
        )
        return RedirectResponse(f"/?auth_error={reason}")
    return response
