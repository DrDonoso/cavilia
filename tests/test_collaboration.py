import asyncio
from datetime import timedelta
from decimal import Decimal
from unittest.mock import AsyncMock
from uuid import uuid4

import pytest
from conftest import browser, credentials
from fastapi.responses import RedirectResponse
from httpx import AsyncClient, MockTransport, Request, Response
from sqlalchemy import update

from cavilia import invitations, releases
from cavilia.config import settings
from cavilia.db import sessions
from cavilia.models import Invitation, Note, now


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


async def test_locale_follows_the_account_across_sessions() -> None:
    async with browser() as first, browser() as second:
        data = {**credentials("owner"), "locale": "de"}
        assert (await first.post("/api/auth/setup", json=data)).json()["locale"] == "de"
        login = await second.post("/api/auth/login", json=credentials("owner"))
        assert login.json()["locale"] == "de"
        profile = "/api/auth/profile"
        assert (await first.put(profile, json={"locale": "fr"})).json()["locale"] == "fr"
        assert (await first.put(profile, json={"locale": "it"})).status_code == 422
        assert (await second.get("/api/auth/status")).json()["user"]["locale"] == "fr"


async def test_onboarding_starts_once_across_devices(
    admin: AsyncClient, member: AsyncClient
) -> None:
    status = "/api/auth/status"
    start = "/api/onboarding/start"
    async with browser() as other:
        assert not (await other.get(status)).json()["onboarding_pending"]
        assert (await other.post(start)).status_code == 401
        await other.post("/api/auth/login", json=credentials("owner"))
        assert (await other.get(status)).json()["onboarding_pending"]
        assert (await admin.get(status)).json()["onboarding_pending"]
        results = await asyncio.gather(admin.post(start), other.post(start))
        assert sorted(r.json() for r in results) == [False, True]
        assert not (await other.get(status)).json()["onboarding_pending"]
    assert (await admin.post(start)).json() is False
    assert (await member.get(status)).json()["onboarding_pending"]
    assert (await member.post(start)).json() is True
    assert (await member.get("/api/whats-new")).json() is None


async def test_only_admin_manages_independent_ai_limits(
    admin: AsyncClient, member: AsyncClient
) -> None:
    users = (await admin.get("/api/admin/users")).json()
    owner, guest = users
    assert owner["ai_quota"]["classification_limit_usd"] is None
    assert guest["ai_quota"]["transcription_limit_minutes"] is None
    path = f"/api/admin/users/{guest['id']}/ai-quota"
    limits = {"classification_limit_usd": "1.2345678901", "transcription_limit_minutes": 0}
    async with browser() as anonymous:
        assert (await anonymous.put(path, json=limits)).status_code == 401
    assert (await member.put(path, json=limits)).status_code == 403
    assert (await member.post(path + "/resume")).status_code == 403
    assert (await admin.put("/api/admin/users/9999/ai-quota", json=limits)).status_code == 404
    for invalid in [
        {"classification_limit_usd": "-0.01"},
        {"classification_limit_usd": "0.00000000001"},
        {"classification_limit_usd": "NaN"},
        {"transcription_limit_minutes": -1},
        {"transcription_limit_minutes": True},
        {"classification_usd": 0},
        {"is_admin": True},
    ]:
        assert (await admin.put(path, json={**limits, **invalid})).status_code == 422

    saved = await admin.put(path, json=limits)
    assert saved.status_code == 200
    mine = (await member.get("/api/auth/status")).json()["user"]["ai_quota"]
    assert mine == saved.json()["ai_quota"]
    assert Decimal(mine["classification_limit_usd"]) == Decimal("1.2345678901")
    assert mine["transcription_limit_minutes"] == 0
    assert (await admin.get("/api/admin/users")).json() == [owner, saved.json()]
    assert (await admin.get("/api/auth/status")).json()["user"] == owner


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


async def test_deleting_a_backlog_returns_notes_to_each_author(
    admin: AsyncClient, member: AsyncClient
) -> None:
    bid = (await admin.post("/api/backlogs", json={"title": "Shared"})).json()["id"]
    url = f"/api/backlogs/{bid}"
    grant = {"username": "guest", "role": "editor", "confirm_share": True}
    await admin.put(url + "/members", json=grant)
    text = {"text": "Private original", "request_id": str(uuid4())}
    source = (await member.post("/api/captures/text", json=text)).json()
    fields = {"kind": "idea", "tags": ["tag"], "content": "Details", "confirm_share": True}
    active = {
        **fields,
        "title": "Active",
        "backlog_id": bid,
        "capture_id": source["id"],
    }
    note = (await member.post("/api/notes", json=active)).json()
    archived = {**fields, "title": "Archived", "backlog_id": bid, "archived": True}
    saved = (await admin.post("/api/notes", json=archived)).json()
    proposal = {**fields, "title": "Suggestion", "backlog_id": None}
    suggested = (await admin.post("/api/notes", json=proposal)).json()
    async with sessions.begin() as db:
        await db.execute(update(Note).where(Note.id == note["id"]).values(board_position=1))
        await db.execute(
            update(Note).where(Note.id == suggested["id"]).values(suggested_backlog_id=bid)
        )
    assert (await member.delete(url)).status_code == 404
    assert len((await member.get("/api/notes")).json()) == 2
    assert (await admin.delete(url)).status_code == 204
    assert (await admin.delete(url)).status_code == 404
    assert (await member.get("/api/backlogs")).json() == []
    assert (await admin.get("/api/backlogs")).json() == []
    (private,) = (await member.get("/api/notes")).json()
    assert private["id"] == note["id"] and private["content"] == active["content"]
    assert private["backlog_id"] is private["column_id"] is private["board_position"] is None
    assert not private["reviewed"] and not private["archived"]
    assert private["capture_id"] == source["id"]
    assert (await member.get("/api/captures")).json()[0]["text"] == text["text"]
    owner_notes = {n["id"]: n for n in (await admin.get("/api/notes")).json()}
    assert set(owner_notes) == {saved["id"], suggested["id"]}
    assert owner_notes[suggested["id"]]["suggested_backlog_id"] is None
    assert owner_notes[saved["id"]]["archived"] and owner_notes[saved["id"]]["backlog_id"] is None
    assert (await admin.get("/api/captures")).json() == []


async def test_deleting_a_backlog_keeps_other_invitation_grants(
    admin: AsyncClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(settings, "smtp_host", "mail.test")
    monkeypatch.setattr(settings, "smtp_from", "admin@example.org")
    sender = AsyncMock()
    monkeypatch.setattr(invitations, "send_mail", sender)
    first, second = [
        (await admin.post("/api/backlogs", json={"title": title})).json()["id"]
        for title in ("One", "Two")
    ]
    keep = {"backlog_id": second, "role": "reader"}
    payload = {
        "email": "new@example.org",
        "locale": "en",
        "grants": [{"backlog_id": first, "role": "editor"}, keep],
        "confirm_share": True,
    }
    path = "/api/admin/invitations"
    assert (await admin.post(path, json=payload)).status_code == 201
    assert (await admin.delete(f"/api/backlogs/{first}")).status_code == 204
    assert (await admin.get(path)).json()[0]["grants"] == [keep]
    async with browser() as client:
        data = {**credentials("new-user"), "token": sender.call_args.args[1]}
        assert (await client.post("/api/auth/accept", json=data)).status_code == 201
        (backlog,) = (await client.get("/api/backlogs")).json()
        assert backlog["id"] == second and backlog["role"] == "reader"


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


async def test_saved_view_is_private_to_each_member_and_backlog(
    admin: AsyncClient, member: AsyncClient
) -> None:
    path = "/api/backlogs"
    shared = (await admin.post(path, json={"title": "Shared"})).json()["id"]
    await admin.post(path, json={"title": "Private"})
    url = f"{path}/{shared}/view"
    view = {
        "board": True,
        "sort_by": "title",
        "direction": "asc",
        "kinds": ["bug", "reminder"],
        "kind_mode": "exclude",
        "tags": ["diy", "garden"],
        "column_ids": ["todo", "doing"],
    }
    assert (await member.put(url, json=view)).status_code == 404
    assert (await member.delete(url)).status_code == 404
    grant = {"username": "guest", "role": "reader", "confirm_share": True}
    await admin.put(f"{path}/{shared}/members", json=grant)
    assert (await member.put(url, json=view)).status_code == 204
    assert [b["saved_view"] for b in (await admin.get(path)).json()] == [None, None]

    async with browser() as other_device:
        await other_device.post("/api/auth/login", json=credentials("guest"))
        assert (await other_device.get(path)).json()[0]["saved_view"] == view
        replacement = {
            **view,
            "board": False,
            "direction": "desc",
            "kinds": [],
            "kind_mode": "include",
            "tags": [],
            "column_ids": [],
        }
        assert (await other_device.put(url, json=replacement)).status_code == 204
    for invalid in [
        {"sort_by": "author_id"},
        {"direction": "up"},
        {"query": "not saved"},
        {"kinds": ["other"]},
        {"kind_mode": "mixed"},
        {"tags": [" "]},
        {"tags": ["x" * 61]},
        {"tags": ["diy", "diy"]},
        {"column_ids": ["todo", "todo"]},
    ]:
        assert (await member.put(url, json={**view, **invalid})).status_code == 422
    assert (await member.get(path)).json()[0]["saved_view"] == replacement
    assert (await admin.put(url, json=view)).status_code == 204
    assert (await member.delete(url)).status_code == 204
    assert (await member.get(path)).json()[0]["saved_view"] is None
    assert [b["saved_view"] for b in (await admin.get(path)).json()] == [view, None]


async def test_deleted_columns_leave_other_filters_intact_for_all_members(
    admin: AsyncClient, member: AsyncClient
) -> None:
    path = "/api/backlogs"
    space = (await admin.post(path, json={"title": "Shared"})).json()
    url = f"{path}/{space['id']}"
    grant = {"username": "guest", "role": "reader", "confirm_share": True}
    await admin.put(url + "/members", json=grant)
    columns = [*space["columns"], {"id": "qa", "name": "QA"}]
    await admin.put(url + "/columns", json={"columns": columns})
    view = {
        "board": True,
        "sort_by": "kind",
        "direction": "desc",
        "kinds": ["task"],
        "kind_mode": "include",
        "tags": ["later"],
        "column_ids": ["qa", "todo"],
    }
    assert (await admin.put(url + "/view", json=view)).status_code == 204
    reader = {**view, "column_ids": ["qa"]}
    assert (await member.put(url + "/view", json=reader)).status_code == 204

    renamed = [{"id": "qa", "name": "Testing"}, *space["columns"]]
    updated = await admin.put(url + "/columns", json={"columns": renamed})
    assert updated.json()["saved_view"] == view
    removed = await admin.put(url + "/columns", json={"columns": space["columns"]})
    assert removed.json()["saved_view"] == {**view, "column_ids": ["todo"]}
    stale = await member.put(url + "/view", json=reader)
    assert stale.status_code == 409
    assert stale.json() == {"detail": "invalid_column"}
    assert (await member.get(path)).json()[0]["saved_view"] == {**reader, "column_ids": []}


async def test_card_position_is_shared_without_editing_or_reviewing_notes(
    admin: AsyncClient, member: AsyncClient
) -> None:
    bid = (await admin.post("/api/backlogs", json={"title": "Board"})).json()["id"]
    grant = {"username": "guest", "role": "editor", "confirm_share": True}
    await admin.put(f"/api/backlogs/{bid}/members", json=grant)
    note = {"backlog_id": bid, "kind": "task", "content": "", "tags": [], "confirm_share": True}
    for title in ["A", "B", "C"]:
        await admin.post("/api/notes", json={**note, "title": title})
    before = (await member.get("/api/notes")).json()
    c, b, a = before
    url = f"/api/notes/{a['id']}/position"
    move = {
        "backlog_id": bid,
        "from_column_id": "todo",
        "column_id": "todo",
        "anchor_id": c["id"],
        "side": "before",
    }
    assert (await member.put(url, json=move)).status_code == 204
    assert (await member.get("/api/notes")).json() == [
        {**c, "board_position": 1},
        {**b, "board_position": 2},
        {**a, "board_position": 0},
    ]
    owner_notes = (await admin.get("/api/notes")).json()
    assert [n["title"] for n in sorted(owner_notes, key=lambda n: n["board_position"])] == [
        "A",
        "C",
        "B",
    ]
    assert (await member.put(url, json={**move, "side": "after"})).status_code == 204
    assert [n["board_position"] for n in (await admin.get("/api/notes")).json()] == [0, 2, 1]

    empty = {**move, "column_id": "doing", "anchor_id": None}
    assert (await member.put(url, json=empty)).status_code == 204
    moved = (await member.get("/api/notes")).json()[-1]
    assert moved["column_id"] == "doing" and moved["board_position"] == 0 and moved["reviewed"]
    back = {**move, "from_column_id": "doing", "anchor_id": b["id"]}
    assert (await member.put(url, json=back)).status_code == 204
    assert [n["board_position"] for n in (await admin.get("/api/notes")).json()] == [0, 2, 1]


async def test_only_staying_in_the_same_active_column_preserves_a_rank(admin: AsyncClient) -> None:
    bid = (await admin.post("/api/backlogs", json={"title": "Board"})).json()["id"]
    note = {"title": "Card", "content": "", "kind": "task", "tags": [], "backlog_id": bid}
    first, second, third = [(await admin.post("/api/notes", json=note)).json() for _ in range(3)]
    url = f"/api/notes/{first['id']}"
    move = {
        "backlog_id": bid,
        "from_column_id": "todo",
        "column_id": "todo",
        "anchor_id": third["id"],
        "side": "before",
    }
    assert (await admin.put(url + "/position", json=move)).status_code == 204
    edited = (await admin.put(url, json={**note, "title": "Edited"})).json()
    assert edited["board_position"] == 0
    archived = (await admin.put(url, json={**edited, "archived": True})).json()
    assert archived["board_position"] is None
    changed = await admin.put(f"/api/notes/{second['id']}", json={**note, "column_id": "done"})
    assert changed.json()["board_position"] is None
    board = {"columns": [{"id": "done", "name": ""}], "move_to": "done"}
    assert (await admin.put(f"/api/backlogs/{bid}/columns", json=board)).status_code == 200
    assert all(n["board_position"] is None for n in (await admin.get("/api/notes")).json())


async def test_invalid_or_stale_moves_leave_the_board_intact(
    admin: AsyncClient, member: AsyncClient
) -> None:
    bid = (await admin.post("/api/backlogs", json={"title": "Board"})).json()["id"]
    grant = {"username": "guest", "role": "reader", "confirm_share": True}
    await admin.put(f"/api/backlogs/{bid}/members", json=grant)
    note = {
        "title": "Card",
        "content": "",
        "kind": "idea",
        "tags": [],
        "backlog_id": bid,
        "confirm_share": True,
    }
    for change in [{}, {"column_id": "doing"}, {"archived": True}, {"backlog_id": None}]:
        await admin.post("/api/notes", json={**note, **change})
    before = (await admin.get("/api/notes")).json()
    private, archived, target, card = before
    url = f"/api/notes/{card['id']}/position"
    move = {
        "backlog_id": bid,
        "from_column_id": "todo",
        "column_id": "doing",
        "anchor_id": target["id"],
        "side": "after",
    }
    assert (await member.put(url, json=move)).status_code == 404
    for changes in [
        {"column_id": "missing"},
        {"from_column_id": "doing"},
        {"anchor_id": private["id"]},
        {"column_id": "todo", "anchor_id": archived["id"]},
        {"column_id": "todo", "anchor_id": card["id"]},
    ]:
        assert (await admin.put(url, json={**move, **changes})).status_code == 409
    assert (await admin.get("/api/notes")).json() == before


@pytest.mark.parametrize(
    ("locale", "subject", "expiry"),
    [
        ("de", "Deine Einladung zu Cavilia", "7 Tage"),
        ("fr", "Votre invitation à Cavilia", "7 jours"),
    ],
)
async def test_invitation_and_resend_use_the_requested_language(
    admin: AsyncClient, monkeypatch: pytest.MonkeyPatch, locale: str, subject: str, expiry: str
) -> None:
    monkeypatch.setattr(settings, "smtp_host", "mail.test")
    monkeypatch.setattr(settings, "smtp_from", "admin@example.org")
    send = AsyncMock()
    monkeypatch.setattr(invitations.aiosmtplib, "send", send)
    path = "/api/admin/invitations"
    response = await admin.post(path, json={"email": "person@example.org", "locale": locale})
    assert response.status_code == 201
    invite = response.json()
    assert invite["locale"] == locale
    assert (await admin.post(f"{path}/{invite['id']}/resend")).status_code == 200
    assert send.await_count == 2
    for call in send.await_args_list:
        message = call.args[0]
        assert message["Subject"] == subject
        body = message.get_content()
        assert expiry in body
        assert body.count(f"{settings.public_url}/invite#") == 1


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
        data = {**credentials("new-user"), "token": sender.call_args.args[1], "locale": "de"}
        async with sessions.begin() as db:
            await db.execute(update(Invitation).values(expires_at=now() - timedelta(hours=1)))
        assert (await client.post("/api/auth/accept", json=data)).status_code == 400
        await admin.post(resend)
        data["token"] = sender.call_args.args[1]
        await admin.delete(path + f"/{failed['id']}")
        assert (await client.post("/api/auth/accept", json=data)).status_code == 400
        await admin.post(path, json=payload)
        data["token"] = sender.call_args.args[1]
        accepted = await client.post("/api/auth/accept", json=data)
        assert accepted.status_code == 201
        assert accepted.json()["locale"] == "de"
        assert (await client.get("/api/auth/status")).json()["onboarding_pending"]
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
        invite = {
            "intent": "invite",
            "token": sender.call_args.args[1],
            "username": "new",
            "locale": "fr",
        }
        mock_identity.return_value = identity.model_copy(update={"email": "other@example.org"})
        assert "email_mismatch" in await sign_in(**invite)
        mock_identity.return_value = identity
        assert await sign_in(**invite) == "/"
        assert (await client.get("/api/auth/status")).json()["onboarding_pending"]
        await client.post("/api/auth/logout")
        assert await sign_in(intent="login") == "/"
        user = (await client.get("/api/auth/status")).json()["user"]
        assert user["username"] == "new"
        assert user["locale"] == "fr"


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
