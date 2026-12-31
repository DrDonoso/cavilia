import asyncio
from datetime import timedelta
from unittest.mock import AsyncMock, Mock
from urllib.parse import urlsplit

import pytest
from conftest import browser, credentials
from httpx import AsyncClient
from sqlalchemy import select, update

from cavilia import mail, passwords, reset_admin
from cavilia.config import settings
from cavilia.db import sessions
from cavilia.models import AccountLink, User, now

login = "/api/auth/login"
status = "/api/auth/status"
forgot = "/api/auth/password/forgot"
reset = "/api/auth/password/reset"
email_setup = "/api/auth/email"
verify = "/api/auth/email/verify"


@pytest.fixture
def smtp(monkeypatch: pytest.MonkeyPatch) -> AsyncMock:
    monkeypatch.setattr(settings, "smtp_host", "mail.test")
    monkeypatch.setattr(settings, "smtp_from", "admin@example.org")
    send = AsyncMock()
    monkeypatch.setattr(mail.aiosmtplib, "send", send)
    return send


def mail_token(smtp: AsyncMock, path: str) -> str:
    message = smtp.await_args.args[0]
    body = message.get_content()
    prefix = f"{settings.public_url}/{path}#"
    assert body.count(prefix) == 1
    return body.split(prefix)[1].splitlines()[0]


async def test_login_backoff_is_shared_but_known_browsers_have_their_own_limits(
    admin: AsyncClient, member: AsyncClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    clock = now()
    monkeypatch.setattr(passwords, "now", lambda: clock)
    wrong = {"username": " OWNER ", "password": "wrong"}
    async with browser() as first, browser() as second:
        for client in (first, second, first, second):
            assert (await client.post(login, json=wrong)).status_code == 401
        for delay in (60, 120, 240, 480, 900, 900):
            locked = await first.post(login, json=wrong)
            assert locked.status_code == 429
            assert locked.headers["retry-after"] == str(delay)
            clock += timedelta(seconds=delay - 1)
            blocked = await second.post(login, json=credentials("owner"))
            assert blocked.status_code == 429
            assert blocked.headers["retry-after"] == "1"
            clock += timedelta(seconds=1)

        assert (await second.post(login, json=wrong)).status_code == 429
        assert (await admin.get(status)).json()["user"]["username"] == "owner"
        await admin.post("/api/auth/logout")
        assert (await admin.get(status)).json()["user"] is None
        assert (await admin.post(login, json=credentials("owner"))).status_code == 200
        # Knowing another account, or succeeding on a known device, cannot lift this wait.
        assert (await member.post(login, json=credentials("owner"))).status_code == 429
        assert (await first.post(login, json=credentials("guest"))).status_code == 200
        clock += timedelta(hours=1)
        assert (await second.post(login, json=wrong)).status_code == 401


async def test_simultaneous_failures_cannot_skip_the_limit(
    admin: AsyncClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    hasher = Mock(wraps=passwords.hasher)
    monkeypatch.setattr(passwords, "hasher", hasher)
    async with browser() as client:
        for name in ("owner", "unknown"):
            wrong = {"username": name, "password": "no"}
            results = await asyncio.gather(*(client.post(login, json=wrong) for _ in range(6)))
            assert sorted(r.status_code for r in results) == [401, 401, 401, 401, 429, 429]
            assert hasher.verify.call_count == 5
            hasher.reset_mock()


async def test_success_clears_failures_and_a_forged_device_is_not_trusted(
    admin: AsyncClient,
) -> None:
    wrong = {"username": "owner", "password": "incorrect"}
    async with browser() as client, browser() as other:
        for _ in range(4):
            assert (await client.post(login, json=wrong)).status_code == 401
        signed_in = await client.post(login, json=credentials("owner"))
        assert signed_in.status_code == 200
        assert "HttpOnly" in signed_in.headers["set-cookie"]
        for _ in range(4):
            assert (await other.post(login, json=wrong)).status_code == 401
        other.cookies.set(passwords.device_cookie, "not-a-known-browser")
        assert (await other.post(login, json=wrong)).status_code == 429
        for _ in range(4):
            assert (await client.post(login, json=wrong)).status_code == 401
        assert (await client.post(login, json=wrong)).status_code == 429
        assert (await admin.post(login, json=credentials("owner"))).status_code == 200


async def test_changing_password_rotates_current_session_and_revokes_other_devices(
    admin: AsyncClient, member: AsyncClient
) -> None:
    change = "/api/auth/password"
    old = credentials("guest")
    new = {**old, "password": "a new test password"}
    data = {"current_password": old["password"], "password": new["password"]}
    async with browser() as other, browser() as stranger:
        assert (await other.put(change, json=data)).status_code == 401
        await other.post(login, json=old)
        original = member.cookies["cavilia_session"]
        short = await member.put(change, json={**data, "password": "short"})
        assert short.status_code == 422
        wrong = await member.put(change, json={**data, "current_password": "incorrect"})
        assert wrong.status_code == 401
        assert (await other.get(status)).json()["user"]
        changed = await member.put(change, json=data)
        assert changed.status_code == 200
        assert changed.json()["has_password"]
        assert member.cookies["cavilia_session"] != original
        assert (await member.get(status)).json()["user"]["username"] == "guest"
        assert (await admin.get(status)).json()["user"]["username"] == "owner"
        assert (await other.get(status)).json()["user"] is None
        for _ in range(4):
            assert (await stranger.post(login, json=old)).status_code == 401
        # The revoked browser now shares the same counter as a new one.
        assert (await other.post(login, json=old)).status_code == 429
        assert (await member.post(login, json=new)).status_code == 200


async def test_password_confirmation_cannot_bypass_login_wait(member: AsyncClient) -> None:
    path = "/api/auth/password"
    data = {"current_password": "wrong", "password": "a new test password"}
    for _ in range(4):
        assert (await member.put(path, json=data)).status_code == 401
    assert (await member.put(path, json=data)).status_code == 429
    assert (await member.post(login, json=credentials("guest"))).status_code == 429
    assert (await member.get(status)).json()["user"]


async def test_admin_links_require_authorization_and_work_once_without_smtp(
    admin: AsyncClient, member: AsyncClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    user = (await member.get(status)).json()["user"]
    path = f"/api/admin/users/{user['id']}/password-reset"
    confirm = {"current_password": credentials("owner")["password"]}
    async with browser() as public:
        for host in ("", "mail.test"):
            monkeypatch.setattr(settings, "smtp_host", host)
            assert (await public.post(forgot, json={"identifier": "guest"})).status_code == 409
            setup = await member.post(email_setup, json={**confirm, "email": "guest@example.org"})
            assert setup.status_code == 409
        assert (await public.post(path, json=confirm)).status_code == 401
        assert (await member.post(path, json=confirm)).status_code == 403
        wrong = await admin.post(path, json={"current_password": "wrong"})
        assert wrong.status_code == 401

        async def issue() -> str:
            result = await admin.post(path, json=confirm)
            assert result.status_code == 200
            assert result.json()["url"].startswith(f"{settings.public_url}/reset-password#")
            return urlsplit(result.json()["url"]).fragment

        new = {**credentials("guest"), "password": "another test password"}
        old = {"token": await issue(), "password": new["password"]}
        data = {**old, "token": await issue()}
        assert (await public.post(reset, json=old)).status_code == 400
        assert (await public.post(verify, json=data)).status_code == 400
        assert (await public.post(reset, json={**data, "password": "short"})).status_code == 422
        assert (await member.get(status)).json()["user"] == user
        async with sessions() as db:
            link = await db.get(AccountLink, (user["id"], "reset"))
            assert link and link.digest == passwords.digest(data["token"])
        results = await asyncio.gather(public.post(reset, json=data), public.post(reset, json=data))
        assert sorted(r.status_code for r in results) == [204, 400]
        assert (await member.get(status)).json()["user"] is None
        assert (await public.get(status)).json()["user"] is None
        assert (await admin.get(status)).json()["user"]["is_admin"]
        assert (await member.post(login, json=credentials("guest"))).status_code == 401
        assert (await member.post(login, json=new)).status_code == 200


async def test_verified_email_enables_private_rate_limited_recovery(
    admin: AsyncClient, member: AsyncClient, smtp: AsyncMock, monkeypatch: pytest.MonkeyPatch
) -> None:
    guest = (await member.get(status)).json()["user"]
    path = f"/api/admin/users/{guest['id']}/password-reset"
    confirm = {"current_password": credentials("owner")["password"]}
    manual = (await admin.post(path, json=confirm)).json()["url"]
    setup = {"email": "Guest@Example.org", "current_password": credentials("guest")["password"]}
    assert (await member.post(email_setup, json=setup)).status_code == 204
    assert (await member.post(email_setup, json=setup)).status_code == 429
    assert (await member.get(status)).json()["user"]["email"] is None
    proof = mail_token(smtp, "verify-email")
    async with browser() as public:
        for identifier in ("missing", "guest", setup["email"]):
            response = await public.post(forgot, json={"identifier": identifier})
            assert response.status_code == 204 and not response.content
        assert smtp.await_count == 1
        data = {"password": "changed by link", "token": proof}
        assert (await public.post(reset, json=data)).status_code == 400
        assert (await public.post(verify, json={"token": proof})).status_code == 204
        assert (await public.post(verify, json={"token": proof})).status_code == 400
        assert (await member.get(status)).json()["user"]["email"] == "guest@example.org"
        assert (await member.post(email_setup, json=setup)).status_code == 409
        assert (await admin.post(path, json=confirm)).status_code == 409
        stale = {**data, "token": urlsplit(manual).fragment}
        assert (await public.post(reset, json=stale)).status_code == 400

        for identifier in (" Guest@EXAMPLE.org ", "guest", "nobody@example.org"):
            response = await public.post(forgot, json={"identifier": identifier})
            assert response.status_code == 204 and not response.content
        assert smtp.await_count == 2
        message = smtp.await_args.args[0]
        assert message["To"] == "guest@example.org"
        assert message["Subject"] == "Restablece tu contraseña de Cavilia"
        assert "30 minutos" in message.get_content()
        token = mail_token(smtp, "reset-password")
        assert (await public.post(verify, json={"token": token})).status_code == 400
        async with sessions.begin() as db:
            await db.execute(update(AccountLink).values(expires_at=now() - timedelta(seconds=1)))
        assert (await public.post(reset, json={**data, "token": token})).status_code == 400
        assert (await public.post(forgot, json={"identifier": "GUEST"})).status_code == 204
        fresh = mail_token(smtp, "reset-password")
        assert fresh != token
        assert (await member.post(reset, json={**data, "token": fresh})).status_code == 204
        assert (await member.get(status)).json()["user"] is None
        assert (
            await public.post(login, json={**credentials("guest"), "password": data["password"]})
        ).status_code == 200
        monkeypatch.setattr(settings, "smtp_host", "")
        assert (await admin.post(path, json=confirm)).status_code == 200


async def test_failed_delivery_does_not_disclose_accounts_or_enable_a_link(
    admin: AsyncClient, member: AsyncClient, smtp: AsyncMock, caplog: pytest.LogCaptureFixture
) -> None:
    async with sessions.begin() as db:
        await db.execute(
            update(User).where(User.username == "guest").values(email="guest@example.org")
        )
    smtp.side_effect = OSError("private provider message")
    async with browser() as public:
        assert (await public.post(forgot, json={"identifier": "guest"})).status_code == 204
        token = mail_token(smtp, "reset-password")
        data = {"password": "another test password", "token": token}
        assert (await public.post(reset, json=data)).status_code == 400
    setup = {"email": "owner@example.org", "current_password": credentials("owner")["password"]}
    assert (await admin.post(email_setup, json=setup)).status_code == 502
    assert (
        await admin.post(verify, json={"token": mail_token(smtp, "verify-email")})
    ).status_code == 400
    assert (await member.get(status)).json()["user"]
    assert "delivery failed" in caplog.text
    for sensitive in ("private provider message", "guest@example.org", token):
        assert sensitive not in caplog.text


async def test_email_confirmation_rechecks_invitations_and_does_not_add_google_passwords(
    admin: AsyncClient, member: AsyncClient, smtp: AsyncMock
) -> None:
    email = "new@example.org"
    setup = {"email": email, "current_password": credentials("guest")["password"]}
    assert (await member.post(email_setup, json=setup)).status_code == 204
    proof = mail_token(smtp, "verify-email")
    invite = await admin.post("/api/admin/invitations", json={"email": email, "locale": "en"})
    assert invite.status_code == 201
    assert (await member.post(verify, json={"token": proof})).status_code == 409
    assert (await member.get(status)).json()["user"]["email"] is None
    async with sessions.begin() as db:
        user = User(
            username="external",
            name="Example",
            google_subject="external",
            email="external@example.org",
            locale="fr",
        )
        db.add(user)
    smtp.reset_mock()
    assert (await member.post(forgot, json={"identifier": "external"})).status_code == 204
    assert not smtp.await_count
    path = f"/api/admin/users/{user.id}/password-reset"
    check = {"current_password": credentials("owner")["password"]}
    assert (await admin.post(path, json=check)).status_code == 409
    assert (await member.post(login, json=credentials("external"))).status_code == 401
    async with sessions() as db:
        assert await db.scalar(select(User.password_hash).where(User.id == user.id)) is None


async def test_operator_command_resets_only_the_administrator_and_revokes_links(
    admin: AsyncClient, member: AsyncClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    account = (await admin.get(status)).json()["user"]
    path = f"/api/admin/users/{account['id']}/password-reset"
    confirm = {"current_password": credentials("owner")["password"]}
    link = (await admin.post(path, json=confirm)).json()["url"]
    password = "new operator password"
    monkeypatch.setattr(reset_admin.sys.stdin, "isatty", lambda: True)
    monkeypatch.setattr(
        reset_admin,
        "getpass",
        Mock(side_effect=["short", password, "mismatch", password, password]),
    )
    with pytest.raises(SystemExit, match="10 to 256"):
        reset_admin.read_password()
    with pytest.raises(SystemExit, match="do not match"):
        reset_admin.read_password()
    await reset_admin.main()
    assert (await admin.get(status)).json()["user"] is None
    assert (await member.get(status)).json()["user"]["username"] == "guest"
    data = {"password": "a stale password", "token": urlsplit(link).fragment}
    assert (await admin.post(reset, json=data)).status_code == 400
    assert (await admin.post(login, json=credentials("owner"))).status_code == 401
    assert (
        await admin.post(login, json={"username": "owner", "password": password})
    ).status_code == 200
