from email.message import EmailMessage

import aiosmtplib
from fastapi import HTTPException

from cavilia.config import settings


def ensure_smtp() -> None:
    if settings.smtp != "ready":
        raise HTTPException(409, "smtp_unavailable")


async def send_link(email: str, link: str, text: tuple[str, str, str]) -> None:
    subject, introduction, expiry = text
    message = EmailMessage()
    message["From"] = settings.smtp_from
    message["To"] = email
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
