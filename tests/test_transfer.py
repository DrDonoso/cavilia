import asyncio
import io
import json
from pathlib import Path
from uuid import uuid4
from zipfile import ZIP_DEFLATED, ZipFile

import pytest
from conftest import browser, recording, stored_files
from httpx import AsyncClient
from sqlalchemy import update
from sqlalchemy.ext.asyncio import AsyncSession

from cavilia.config import settings
from cavilia.db import sessions
from cavilia.models import Capture
from cavilia.processing import options

EXPORT = "/api/data/export"
IMPORT = "/api/data/import"
V1 = Path(__file__).with_name("fixtures") / "transfer-v1.json"


def package(manifest: dict, extra: dict[str, bytes] | None = None) -> bytes:
    data = io.BytesIO()
    with ZipFile(data, "w", ZIP_DEFLATED) as archive:
        archive.writestr("manifest.json", json.dumps(manifest))
        for name, content in (extra or {}).items():
            archive.writestr(name, content)
    return data.getvalue()


async def create_note(client: AsyncClient, title: str, backlog_id: int | None, **fields) -> dict:
    data = {
        "title": title,
        "backlog_id": backlog_id,
        "kind": "task",
        "content": "More details",
        "tags": ["art"],
        "confirm_share": True,
        **fields,
    }
    result = await client.post("/api/notes", json=data)
    assert result.status_code == 201
    return result.json()


async def test_v1_import_is_atomic_per_account_and_remaps_all_links(
    admin: AsyncClient, member: AsyncClient
) -> None:
    data = package(json.loads(V1.read_bytes()))
    existing = (await member.post("/api/backlogs", json={"title": "Studio"})).json()
    results = await asyncio.gather(
        member.post(IMPORT, content=data), member.post(IMPORT, content=data)
    )
    assert sorted(r.status_code for r in results) == [200, 409]
    assert (await member.post(IMPORT, content=data)).json() == {"detail": "already_imported"}
    assert (await admin.post(IMPORT, content=data)).status_code == 200
    old, space = (await member.get("/api/backlogs")).json()
    assert old == existing
    assert space["role"] == "owner" and not space["shared"]
    assert space["saved_view"]["column_ids"] == ["draw"]
    assert space["columns"] == [{"id": "draw", "name": "Draw"}]
    (original,) = (await member.get("/api/captures")).json()
    notes = {n["title"]: n for n in (await member.get("/api/notes")).json()}
    assert notes.keys() == {"Bridge", "Water"}
    assert all(n["capture_id"] == original["id"] for n in notes.values())
    assert notes["Bridge"]["backlog_id"] == space["id"]
    assert notes["Bridge"]["board_position"] == 2 and notes["Bridge"]["reviewed"]
    assert notes["Bridge"]["updated_at"] == "2026-12-27T12:05:00Z"
    assert notes["Water"]["suggested_backlog_id"] == space["id"]
    assert notes["Water"]["archived"] and not notes["Water"]["reviewed"]
    # Sharing requires a new confirmation; collaborative tags stay out of classification.
    uid = (await member.get("/api/auth/status")).json()["user"]["id"]
    assert next(b for b in await options(uid) if b.id == space["id"]).tags == []
    url = f"/api/backlogs/{space['id']}/members"
    assert (await member.get(url)).json() == []
    assert (await member.put(url, json={"username": "owner", "role": "reader"})).status_code == 409


@pytest.mark.parametrize("audio", [False, True])
@pytest.mark.parametrize("collaborators", [False, True])
async def test_export_options_preserve_only_authorized_content(
    admin: AsyncClient, member: AsyncClient, audio: bool, collaborators: bool
) -> None:
    board = (await admin.post("/api/backlogs", json={"title": "Owned"})).json()["id"]
    second = (await admin.post("/api/backlogs", json={"title": "Second"})).json()["id"]
    await admin.put("/api/backlogs/order", json={"ids": [second, board]})
    grant = {"username": "guest", "role": "editor", "confirm_share": True}
    await admin.put(f"/api/backlogs/{board}/members", json=grant)
    secret = await member.post(
        "/api/captures/text", json={"request_id": str(uuid4()), "text": "Private text"}
    )
    await create_note(member, "Visible", board, archived=True, capture_id=secret.json()["id"])
    await create_note(member, "Private idea", None)
    await member.post(f"/api/captures/audio/{uuid4()}", content=recording(1600))
    other = (await member.post("/api/backlogs", json={"title": "Foreign"})).json()["id"]
    await member.put(f"/api/backlogs/{other}/members", json={**grant, "username": "owner"})
    await create_note(member, "Not mine", other)
    await create_note(admin, "Detached", other)
    voice = (await admin.post(f"/api/captures/audio/{uuid4()}", content=recording())).json()
    own = await create_note(admin, "Mine", board, capture_id=voice["id"])
    second_voice = await admin.post(f"/api/captures/audio/{uuid4()}", content=recording())
    async with sessions.begin() as db:
        await db.execute(
            update(Capture)
            .where(Capture.id == second_voice.json()["id"])
            .values(transcript="Still readable", state="processing")
        )

    response = await admin.post(
        EXPORT, json={"include_audio": audio, "include_collaborators": collaborators}
    )
    assert response.status_code == 200
    assert response.headers["content-type"] == "application/zip"
    assert response.headers["content-disposition"].startswith("attachment;")
    assert response.headers["cache-control"] == "no-store"
    with ZipFile(io.BytesIO(response.content)) as archive:
        raw = archive.read("manifest.json")
        for excluded in (
            b"Private text",
            b"Private idea",
            b"Foreign",
            b"Not mine",
            b"guest",
            b"request_id",
            b"author_id",
            b"password",
        ):
            assert excluded not in raw
        data = json.loads(raw)
        assert [b["title"] for b in data["backlogs"]] == ["Second", "Owned"]
        notes = {n["title"]: n for n in data["notes"]}
        assert notes.keys() == (
            {"Mine", "Detached", "Visible"} if collaborators else {"Mine", "Detached"}
        )
        if collaborators:
            assert notes["Visible"]["archived"] and notes["Visible"]["capture_id"] is None
            assert not notes["Visible"]["reviewed"]
        assert notes["Detached"]["backlog_id"] is None and notes["Detached"]["column_id"] is None
        assert not notes["Detached"]["reviewed"]
        assert len(archive.namelist()) == (3 if audio else 1)
        assert notes["Mine"]["capture_id"] == (voice["id"] if audio else None)

    imported = await member.post(IMPORT, content=response.content)
    assert imported.status_code == 200
    assert imported.json()["recordings"] == (2 if audio else 0)
    spaces = (await member.get("/api/backlogs")).json()
    assert [s["title"] for s in spaces[-2:]] == ["Second", "Owned"]
    assert not spaces[-1]["shared"]
    copies = (await member.get("/api/notes")).json()
    copy = next(n for n in copies if n["title"] == "Mine" and n["author"])
    assert copy["backlog_id"] == spaces[-1]["id"] != board
    assert copy["created_at"] == own["created_at"] and copy["reviewed"]
    originals = (await member.get("/api/captures")).json()
    text = next(c for c in originals if c["transcript"] == "Still readable")
    assert text["state"] == "manual" and text["has_audio"] == audio
    if audio:
        assert copy["capture_id"] != voice["id"]
        assert (
            await member.get(f"/api/captures/{copy['capture_id']}/audio")
        ).content == recording()
    else:
        assert copy["capture_id"] is None


async def test_export_respects_revocation_and_defaults(
    admin: AsyncClient, member: AsyncClient
) -> None:
    bid = (await admin.post("/api/backlogs", json={"title": "Workspace"})).json()["id"]
    url = f"/api/backlogs/{bid}/members"
    grant = {"username": "guest", "role": "editor", "confirm_share": True}
    uid = (await admin.put(url, json=grant)).json()["id"]
    await create_note(member, "Revoked", bid)
    await admin.delete(f"{url}/{uid}")
    for client in (admin, member):
        result = await client.post(EXPORT, json={})
        with ZipFile(io.BytesIO(result.content)) as archive:
            data = json.loads(archive.read("manifest.json"))
            assert data["options"] == {"include_audio": True, "include_collaborators": False}
            assert not data["notes"]
    async with browser() as guest:
        assert (await guest.post(EXPORT, json={})).status_code == 401
        assert (await guest.post(IMPORT, content=result.content)).status_code == 401


async def test_rejects_newer_broken_and_inconsistent_archives(
    admin: AsyncClient, tmp_path: Path
) -> None:
    data = json.loads(V1.read_bytes())
    future = package({"format": "cavilia", "format_version": 2, "new_data": []})
    result = await admin.post(IMPORT, content=future)
    assert result.status_code == 422 and result.json() == {"detail": "newer_transfer"}
    backlog = data["backlogs"][0]
    note = data["notes"][0]
    for invalid in [
        b"not a zip",
        package({**data, "format_version": 0}),
        package({**data, "format": "unrelated"}),
        package({**data, "backlogs": [backlog, backlog]}),
        package({**data, "backlogs": [{**backlog, "columns": [{"id": "todo", "name": ""}]}]}),
        package({**data, "notes": [{**note, "column_id": "unknown"}]}),
        package({**data, "notes": [{**note, "capture_id": 123}]}),
        package({**data, "notes": [{**note, "author_id": 1}]}),
        package({**data, "notes": [{**note, "content": "bad\0text"}]}),
        package(data, {"../unexpected": b"unexpected"}),
    ]:
        result = await admin.post(IMPORT, content=invalid)
        assert result.status_code == 422 and result.json() == {"detail": "invalid_transfer"}
    assert not (await admin.get("/api/backlogs")).json()
    assert not stored_files(tmp_path)


async def test_invalid_recordings_leave_no_data(
    admin: AsyncClient, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(settings, "max_audio_mb", 1)
    data = json.loads(V1.read_bytes())
    data["options"]["include_audio"] = True
    data["captures"][0].update(text=None, audio="audio/8.wav")
    for entries, status in [
        ({}, 422),
        ({"audio/8.wav": b"not audio"}, 415),
        ({"audio/8.wav": recording(500_000)}, 413),
    ]:
        result = await admin.post(IMPORT, content=package(data, entries))
        assert result.status_code == status
        assert not stored_files(tmp_path)
    assert not (await admin.get("/api/notes")).json()
    assert not (await admin.get("/api/captures")).json()


async def test_transfer_limits_and_missing_recordings(
    admin: AsyncClient, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(settings, "max_transfer_mb", 1)
    assert (await admin.get("/api/auth/status")).json()["max_transfer_bytes"] == 1_000_000
    oversized = b"a" * 1_000_001

    async def chunks():
        yield oversized[:-1]
        yield oversized[-1:]

    assert (await admin.post(IMPORT, content=chunks())).status_code == 413
    packed = package({"padding": "a" * 1_000_000})
    assert len(packed) < 1_000_000 and (await admin.post(IMPORT, content=packed)).status_code == 413
    audio = recording(600_000)
    voice = await admin.post(f"/api/captures/audio/{uuid4()}", content=audio)
    assert voice.status_code == 201
    assert (await admin.post(EXPORT, json={})).status_code == 413
    monkeypatch.setattr(settings, "max_transfer_mb", 2)
    exported = await admin.post(EXPORT, json={})
    assert int(exported.headers["content-length"]) == len(exported.content)
    with ZipFile(io.BytesIO(exported.content)) as archive:
        assert archive.read(f"audio/{voice.json()['id']}.wav") == audio
    stored_files(tmp_path)[0].unlink()
    assert (await admin.post(EXPORT, json={})).json() == {"detail": "transfer_missing_audio"}
    assert (await admin.post(EXPORT, json={"include_audio": False})).status_code == 200


async def test_failed_import_removes_staged_and_published_audio_and_allows_retry(
    admin: AsyncClient, member: AsyncClient, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    await admin.post(f"/api/captures/audio/{uuid4()}", content=recording())
    data = (await admin.post(EXPORT, json={})).content
    files = stored_files(tmp_path)
    original_commit = AsyncSession.commit

    async def fail_commit(db: AsyncSession) -> None:
        if len([p for p in stored_files(tmp_path) if p.suffix == ".wav"]) > 1:
            raise RuntimeError("Interrupted commit")
        await original_commit(db)

    with monkeypatch.context() as patch:
        patch.setattr(AsyncSession, "commit", fail_commit)
        with pytest.raises(RuntimeError, match="Interrupted commit"):
            await member.post(IMPORT, content=data)
    assert stored_files(tmp_path) == files
    assert not (await member.get("/api/captures")).json()
    assert (await member.post(IMPORT, content=data)).status_code == 200
