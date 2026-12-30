import asyncio
from datetime import timedelta
from unittest.mock import AsyncMock

import pytest
from conftest import browser, credentials
from fastapi.responses import RedirectResponse
from httpx import AsyncClient, MockTransport, Request, Response
from sqlalchemy import update

from cavilia import invitations, releases
from cavilia.config import settings
from cavilia.db import sessions
from cavilia.models import Invitation, now


async def test_first_admin_is_atomic() -> None:
    async with browser() as first, browser() as second:
        assert not (await first.get("/api/auth/status")).json()["initialized"]
        responses = await asyncio.gather(
            first.post("/api/auth/setup", json=credentials("alice")),
            second.post("/api/auth/setup", json=credentials("bob")),
        )
        assert sorted(r.status_code for r in responses) == [201, 409]
        users = [(await c.get("/api/auth/status")).json()["user"] for c in (first, second)]
        assert sum(bool(u and u["is_admin"]) for u in users) == 1


async def test_roles_board_archive_and_review(admin: AsyncClient, member: AsyncClient) -> None:
    assert (await member.get("/api/admin/users")).status_code == 403
    space = (await member.post("/api/backlogs", json={"title": "Casa"})).json()
    url = f"/api/backlogs/{space['id']}"
    note = {
        "title": "Pintar",
        "content": "Pasillo",
        "kind": "task",
        "tags": ["#DIY", "diy"],
        "backlog_id": space["id"],
    }
    created = (await member.post("/api/notes", json=note)).json()
    assert created["tags"] == ["diy"]
    assert (await admin.get("/api/notes")).json() == []
    assert (await admin.get("/api/backlogs")).json() == []
    assert (await admin.post("/api/notes", json=note)).status_code == 404
    reader = {"username": "owner", "role": "reader"}
    assert (await member.put(url + "/members", json=reader)).status_code == 409
    grant = await member.put(url + "/members", json={**reader, "confirm_share": True})
    assert grant.status_code == 200
    assert not (await admin.get("/api/notes")).json()[0]["reviewed"]
    note_url = f"/api/notes/{created['id']}"
    assert (await admin.put(note_url, json=note)).status_code == 404
    assert (await admin.get(url + "/members")).status_code == 404
    await member.put(url + "/members", json={**reader, "role": "editor"})
    assert (await admin.put(note_url, json={**note, "archived": True})).status_code == 200
    board = {"columns": [{"id": "custom", "name": "Con calma"}]}
    assert (await admin.put(url + "/columns", json=board)).status_code == 404
    assert (await member.put(url + "/columns", json=board)).status_code == 409
    changed = await member.put(url + "/columns", json={**board, "move_to": "custom"})
    assert changed.status_code == 200
    moved = (await member.get("/api/notes")).json()[0]
    assert moved["archived"] and moved["column_id"] == "custom"
    assert (await member.delete(f"{url}/members/{grant.json()['id']}")).status_code == 204
    assert (await admin.get("/api/notes")).json() == []
    assert (await admin.post(note_url + "/review")).status_code == 404


async def test_member_can_leave_shared_backlog_without_removing_others(
    admin: AsyncClient, member: AsyncClient
) -> None:
    space = (await member.post("/api/backlogs", json={"title": "Casa"})).json()
    url = f"/api/backlogs/{space['id']}/members"
    owner_id = (await member.get("/api/auth/status")).json()["user"]["id"]
    admin_id = (await admin.get("/api/auth/status")).json()["user"]["id"]
    assert (
        await member.put(url, json={"username": "owner", "role": "editor", "confirm_share": True})
    ).status_code == 200
    assert (await member.delete(f"{url}/{owner_id}")).status_code == 404
    assert (await admin.delete(f"{url}/{owner_id}")).status_code == 404
    assert (await admin.delete(f"{url}/{admin_id}")).status_code == 204
    assert (await admin.delete(f"{url}/{admin_id}")).status_code == 404
    assert (await admin.get("/api/backlogs")).json() == []
    assert (await member.get("/api/backlogs")).json()[0]["shared"] is True


async def backlog_ids(client: AsyncClient) -> list[int]:
    response = await client.get("/api/backlogs")
    assert response.status_code == 200
    return [b["id"] for b in response.json()]


async def test_backlog_order_follows_the_account_not_the_backlogs(
    admin: AsyncClient, member: AsyncClient
) -> None:
    path = "/api/backlogs"
    shared = []
    for role in ("reader", "editor"):
        bid = (await admin.post(path, json={"title": role})).json()["id"]
        grant = {"username": "guest", "role": role, "confirm_share": True}
        assert (await admin.put(f"{path}/{bid}/members", json=grant)).status_code == 200
        shared.append(bid)
    own = (await member.post(path, json={"title": "Personal"})).json()["id"]
    assert await backlog_ids(member) == [*shared, own]
    order = [shared[1], own, shared[0]]
    assert (await member.put(path + "/order", json={"ids": order})).status_code == 204
    assert await backlog_ids(admin) == shared
    assert (await member.put(f"{path}/{shared[0]}", json={"title": "Edit"})).status_code == 404

    async with browser() as other_device:
        await other_device.post("/api/auth/login", json=credentials("guest"))
        assert await backlog_ids(other_device) == order
        new = (await member.post(path, json={"title": "New"})).json()["id"]
        assert await backlog_ids(other_device) == [*order, new]
        guest = (await member.get("/api/auth/status")).json()["user"]["id"]
        assert (await admin.delete(f"{path}/{shared[1]}/members/{guest}")).status_code == 204
        assert await backlog_ids(other_device) == [own, shared[0], new]
        stale = await other_device.put(path + "/order", json={"ids": [*order, new]})
        assert stale.status_code == 409
        assert stale.json() == {"detail": "backlogs_changed"}


async def test_invalid_backlog_order_leaves_the_saved_order_intact(
    admin: AsyncClient, member: AsyncClient
) -> None:
    path = "/api/backlogs"
    private = (await member.post(path, json={"title": "Private"})).json()["id"]
    first = (await admin.post(path, json={"title": "First"})).json()["id"]
    last = (await admin.post(path, json={"title": "Last"})).json()["id"]
    assert (await admin.put(path + "/order", json={"ids": [last, first]})).status_code == 204
    for ids, status in [
        ([first, last, last], 422),
        ([str(first), last], 422),
        ([first], 409),
        ([first, private], 409),
    ]:
        assert (await admin.put(path + "/order", json={"ids": ids})).status_code == status
        assert await backlog_ids(admin) == [last, first]


async def test_optional_smtp_and_single_use_invitation(
    admin: AsyncClient, member: AsyncClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    space = (await admin.post("/api/backlogs", json={"title": "Team"})).json()
    payload = {
        "email": "person@example.org",
        "locale": "en",
        "confirm_share": True,
        "grants": [{"backlog_id": space["id"], "role": "editor"}],
    }
    path = "/api/admin/invitations"
    assert (await admin.post(path, json=payload)).status_code == 409
    assert (await member.post(path, json=payload)).status_code == 403
    monkeypatch.setattr(settings, "smtp_host", "mail.test")
    monkeypatch.setattr(settings, "smtp_from", "admin@example.org")
    sender = AsyncMock(side_effect=OSError)
    monkeypatch.setattr(invitations, "send_mail", sender)
    assert (await admin.post(path, json=payload)).status_code == 502
    failed = (await admin.get(path)).json()[0]
    assert not failed["sent"]
    sender.side_effect = None
    resend = path + f"/{failed['id']}/resend"
    assert (await admin.post(resend)).status_code == 200
    async with browser() as client:
        data = {**credentials("new-user"), "token": sender.call_args.args[1]}
        async with sessions.begin() as db:
            await db.execute(update(Invitation).values(expires_at=now() - timedelta(hours=1)))
        assert (await client.post("/api/auth/accept", json=data)).status_code == 400
        await admin.post(resend)
        data["token"] = sender.call_args.args[1]
        await admin.delete(path + f"/{failed['id']}")
        assert (await client.post("/api/auth/accept", json=data)).status_code == 400
        await admin.post(path, json=payload)
        data["token"] = sender.call_args.args[1]
        assert (await client.post("/api/auth/accept", json=data)).status_code == 201
        assert (await client.get("/api/backlogs")).json()[0]["role"] == "editor"
        assert (await client.post("/api/auth/accept", json=data)).status_code == 400


async def test_google_requires_link_or_matching_invitation(
    admin: AsyncClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(settings, "google_client_id", "test")
    monkeypatch.setattr(settings, "google_client_secret", "test")
    monkeypatch.setattr(settings, "smtp_host", "mail.test")
    monkeypatch.setattr(settings, "smtp_from", "admin@example.org")
    sender = AsyncMock()
    monkeypatch.setattr(invitations, "send_mail", sender)
    await admin.post("/api/admin/invitations", json={"email": "new@example.org", "locale": "en"})
    redirect = AsyncMock(return_value=RedirectResponse("https://accounts.google.com"))
    monkeypatch.setattr(invitations.google, "authorize_redirect", redirect)
    identity = invitations.GoogleIdentity(
        email="new@example.org",
        sub="unique",
        iss="https://accounts.google.com",
        email_verified=True,
    )
    mock_identity = AsyncMock(return_value=identity)
    monkeypatch.setattr(invitations, "google_identity", mock_identity)

    async with browser() as client:

        async def sign_in(**data: str) -> str:
            assert (await client.post("/api/auth/google", json=data)).status_code == 200
            result = await client.get(
                "/api/auth/google/callback", params={"state": redirect.call_args.kwargs["state"]}
            )
            return result.headers["location"]

        assert "google_unlinked" in await sign_in(intent="login")
        invite = {"intent": "invite", "token": sender.call_args.args[1], "username": "new"}
        mock_identity.return_value = identity.model_copy(update={"email": "other@example.org"})
        assert "email_mismatch" in await sign_in(**invite)
        mock_identity.return_value = identity
        assert await sign_in(**invite) == "/"
        await client.post("/api/auth/logout")
        assert await sign_in(intent="login") == "/"
        assert (await client.get("/api/auth/status")).json()["user"]["username"] == "new"


async def test_news_is_synced_per_account(admin: AsyncClient, member: AsyncClient) -> None:
    path = "/api/whats-new"
    assert (await admin.get(path)).json() is None
    await admin.post(path + "/seen", json={"seen": ["first"]})
    async with browser() as other_device:
        await other_device.post("/api/auth/login", json=credentials("owner"))
        await other_device.post(path + "/seen", json={"seen": ["next"]})
    assert (await admin.get(path)).json() == {"seen": ["first", "next"]}
    assert (await member.get(path)).json() is None


async def test_release_check_compares_calver_and_shares_cached_result(
    admin: AsyncClient, member: AsyncClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    calls = 0

    def latest(request: Request) -> Response:
        nonlocal calls
        calls += 1
        assert request.url.path == "/repos/DrDonoso/cavilia/releases/latest"
        assert "cookie" not in request.headers
        return Response(200, json={"tag_name": "20261229.10"})

    monkeypatch.setattr(releases, "_cached", None)
    monkeypatch.setattr(
        releases.httpx,
        "AsyncClient",
        lambda **kw: AsyncClient(transport=MockTransport(latest), **kw),
    )
    monkeypatch.setattr(settings, "app_version", "local")
    assert (await admin.get("/api/version")).json()["state"] == "local"
    assert calls == 0
    for installed, expected in [
        ("20261228.99", "outdated"),
        ("20261229", "outdated"),
        ("20261229.09", "outdated"),
        ("20261229.10", "current"),
    ]:
        monkeypatch.setattr(settings, "app_version", installed)
        assert (await member.get("/api/version")).json() == {
            "state": expected,
            "latest": "20261229.10",
        }
    assert (await admin.get("/api/version")).json()["state"] == "current"
    assert calls == 1


@pytest.mark.parametrize("status,tag", [(404, None), (200, "unknown"), (200, "20261340")])
async def test_missing_or_invalid_release_does_not_report_current(
    admin: AsyncClient, monkeypatch: pytest.MonkeyPatch, status: int, tag: str | None
) -> None:
    monkeypatch.setattr(settings, "app_version", "20261229")
    monkeypatch.setattr(releases, "_cached", None)
    transport = MockTransport(lambda request: Response(status, json={"tag_name": tag}))
    monkeypatch.setattr(
        releases.httpx, "AsyncClient", lambda **kw: AsyncClient(transport=transport, **kw)
    )
    assert (await admin.get("/api/version")).json() == {"state": "unknown", "latest": None}
