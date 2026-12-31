import io
import wave
from collections.abc import AsyncIterator
from pathlib import Path

import pytest
from httpx import ASGITransport, AsyncClient
from sqlalchemy import text

from cavilia.config import settings
from cavilia.db import engine
from cavilia.main import app


@pytest.fixture(autouse=True)
async def isolated_database(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> AsyncIterator[None]:
    if settings.postgres_db != "cavilia_test":
        pytest.fail("Use a dedicated, migrated POSTGRES_DB=cavilia_test")
    monkeypatch.setattr(settings, "audio_dir", tmp_path)
    for key in ("classification", "transcription"):
        monkeypatch.setattr(settings, key + "_base_url", "")
        monkeypatch.setattr(settings, key + "_model", "")
        monkeypatch.setattr(settings, key + "_api_key", "")
    monkeypatch.setattr(settings, "smtp_host", "")
    monkeypatch.setattr(settings, "smtp_from", "")
    async with engine.begin() as conn:
        await conn.execute(text("TRUNCATE users, login_limits RESTART IDENTITY CASCADE"))
    yield
    async with engine.begin() as conn:
        await conn.execute(text("TRUNCATE users, login_limits RESTART IDENTITY CASCADE"))
    await engine.dispose()


def browser() -> AsyncClient:
    return AsyncClient(
        transport=ASGITransport(app=app), base_url="http://test", headers={"X-Cavilia": "1"}
    )


def credentials(username: str) -> dict[str, str]:
    return {"username": username, "password": f"{username}-test-password", "locale": "es"}


def recording(frames: int = 800) -> bytes:
    stream = io.BytesIO()
    with wave.open(stream, "wb") as wav:
        wav.setparams((1, 2, 8000, 0, "NONE", "NONE"))
        wav.writeframes(b"\0\0" * frames)
    return stream.getvalue()


def stored_files(path: Path) -> list[Path]:
    return list(path.iterdir())


@pytest.fixture
async def admin() -> AsyncIterator[AsyncClient]:
    async with browser() as client:
        assert (await client.post("/api/auth/setup", json=credentials("owner"))).status_code == 201
        yield client


@pytest.fixture
async def member(admin: AsyncClient) -> AsyncIterator[AsyncClient]:
    data = credentials("guest")
    assert (await admin.post("/api/admin/users", json=data)).status_code == 201
    async with browser() as client:
        assert (await client.post("/api/auth/login", json=data)).status_code == 200
        yield client
