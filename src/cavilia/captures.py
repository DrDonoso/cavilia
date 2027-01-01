import json
import logging
import subprocess
from datetime import datetime
from pathlib import Path
from tempfile import TemporaryFile
from typing import Annotated, Literal
from uuid import UUID, uuid4

import anyio
from fastapi import APIRouter, Depends, Header, HTTPException, Request
from fastapi.responses import FileResponse
from pydantic import BaseModel, StringConstraints
from sqlalchemy import update
from sqlalchemy.dialects.postgresql import insert
from starlette.concurrency import run_in_threadpool

from cavilia.accounts import Current
from cavilia.config import settings
from cavilia.db import DB
from cavilia.models import AIUsage, Capture, CaptureState, Note, User
from cavilia.notes import private_capture, private_captures
from cavilia.quotas import current_month, quota_error

router = APIRouter(prefix="/captures")
logger = logging.getLogger(__name__)


class CaptureView(BaseModel):
    id: int
    created_at: datetime
    text: str | None
    transcript: str | None
    has_audio: bool
    audio_bytes: int | None
    audio_duration_ms: int | None
    state: CaptureState
    error: str | None


class TextCapture(BaseModel):
    request_id: UUID
    text: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=100_000)]


def capture_author(
    user: Current, x_cavilia_account: Annotated[int | None, Header()] = None
) -> User:
    # Another window can change the session between an outbox check and the upload.
    if x_cavilia_account is not None and x_cavilia_account != user.id:
        raise HTTPException(409, "account_changed")
    return user


CaptureAuthor = Annotated[User, Depends(capture_author)]


def view(source: Capture) -> CaptureView:
    return CaptureView(
        id=source.id,
        created_at=source.created_at,
        text=source.text,
        transcript=source.transcript,
        has_audio=bool(source.audio_file),
        audio_bytes=source.audio_bytes,
        audio_duration_ms=source.audio_duration_ms,
        state=source.state,
        error=source.error,
    )


def initial_state(has_text: bool) -> CaptureState:
    service = settings.classification if has_text else settings.transcription
    return "queued" if service == "ready" else "manual"


async def save(
    db: DB,
    user_id: int,
    request_id: UUID,
    *,
    text: str | None = None,
    audio_file: str | None = None,
    audio_type: str | None = None,
    audio_bytes: int | None = None,
    audio_duration_ms: int | None = None,
) -> Capture:
    inserted = await db.scalar(
        insert(Capture)
        .values(
            owner_id=user_id,
            request_id=request_id,
            text=text,
            audio_file=audio_file,
            audio_type=audio_type,
            audio_bytes=audio_bytes,
            audio_duration_ms=audio_duration_ms,
            state=initial_state(text is not None),
        )
        .on_conflict_do_nothing(index_elements=["owner_id", "request_id"])
        .returning(Capture)
    )
    if inserted is None:
        inserted = await db.scalar(
            private_captures(user_id).where(Capture.request_id == request_id)
        )
        if inserted is None:
            raise HTTPException(410, "capture_deleted")
    await db.commit()
    return inserted


@router.get("")
async def list_captures(db: DB, user: Current) -> list[CaptureView]:
    sources = await db.scalars(private_captures(user.id).order_by(Capture.id.desc()))
    return [view(source) for source in sources]


@router.post("/text", status_code=201)
async def capture_text(data: TextCapture, db: DB, user: CaptureAuthor) -> CaptureView:
    return view(await save(db, user.id, data.request_id, text=data.text))


audio_formats = {
    "mov": ("m4a", "audio/mp4"),
    "matroska": ("webm", "audio/webm"),
    "wav": ("wav", "audio/wav"),
    "mp3": ("mp3", "audio/mpeg"),
    "ogg": ("ogg", "audio/ogg"),
    "flac": ("flac", "audio/flac"),
}


probe = [
    "ffprobe",
    "-v",
    "error",
    "-protocol_whitelist",
    "file",
    "-format_whitelist",
    "mov,mp4,m4a,3gp,3g2,mj2,matroska,webm,wav,mp3,ogg,flac",
    "-show_entries",
]


def audio_duration(path: Path, duration: str | None) -> int | None:
    try:
        seconds = float(duration or 0)
        if seconds <= 0:
            # MediaRecorder WebM streams often omit duration. Keep packet output out of RAM.
            with TemporaryFile() as packets:
                subprocess.run(
                    [
                        *probe,
                        "packet=pts_time,duration_time",
                        "-of",
                        "csv=p=0",
                        str(path.absolute()),
                    ],
                    stdout=packets,
                    stderr=subprocess.DEVNULL,
                    timeout=12,
                    check=True,
                )
                packets.seek(0)
                start, end = float("inf"), float("-inf")
                for line in packets:
                    if line.strip():
                        pts, length, *_ = line.split(b",")
                        start = min(start, float(pts))
                        end = max(end, float(pts) + float(length))
                seconds = end - start
        if 0 < seconds < 2**53 / 1000:
            return max(1, round(seconds * 1000))
    except (subprocess.SubprocessError, OSError, ValueError) as exc:
        logger.warning("Cannot measure audio duration (%s)", type(exc).__name__)
        return None
    logger.warning("No usable audio duration")
    return None


def inspect_audio(path: Path) -> tuple[str, str, int | None]:
    try:
        result = subprocess.run(
            [
                *probe,
                "format=format_name,duration:stream=codec_type,codec_name,duration",
                "-of",
                "json",
                str(path.absolute()),
            ],
            capture_output=True,
            timeout=12,
            check=True,
        )
        info = json.loads(result.stdout)
        streams = info.get("streams", [])
        if (
            len(streams) != 1
            or streams[0].get("codec_type") != "audio"
            or not streams[0].get("codec_name")
        ):
            raise HTTPException(415, "invalid_audio")
        ext, mime = audio_formats[info["format"]["format_name"].split(",")[0]]
        duration = streams[0].get("duration") or info["format"].get("duration")
        return ext, mime, audio_duration(path, duration)
    except (subprocess.SubprocessError, ValueError, KeyError) as exc:
        raise HTTPException(415, "invalid_audio") from exc
    except FileNotFoundError as exc:
        logger.error("ffprobe is required to validate audio")
        raise HTTPException(503, "audio_unavailable") from exc


binary_audio = {"audio/*": {"schema": {"type": "string", "format": "binary"}}}


@router.post(
    "/audio/{request_id}",
    status_code=201,
    openapi_extra={"requestBody": {"required": True, "content": binary_audio}},
)
async def capture_audio(
    request_id: UUID, request: Request, db: DB, user: CaptureAuthor
) -> CaptureView:
    length = request.headers.get("content-length")
    if length and length.isdigit() and int(length) > settings.audio_limit:
        raise HTTPException(413, "audio_too_large")
    path = settings.audio_dir / uuid4().hex
    keep = False
    try:
        size = 0
        async with await anyio.open_file(path, "xb") as output:
            async for chunk in request.stream():
                size += len(chunk)
                if size > settings.audio_limit:
                    raise HTTPException(413, "audio_too_large")
                await output.write(chunk)
        if not size:
            raise HTTPException(415, "invalid_audio")
        ext, mime, duration = await run_in_threadpool(inspect_audio, path)
        path = path.rename(path.with_suffix(f".{ext}"))
        source = await save(
            db,
            user.id,
            request_id,
            audio_file=path.name,
            audio_type=mime,
            audio_bytes=size,
            audio_duration_ms=duration,
        )
        keep = source.audio_file == path.name
        return view(source)
    finally:
        if not keep:
            path.unlink(missing_ok=True)


@router.get(
    "/{capture_id}/audio", response_class=FileResponse, responses={200: {"content": binary_audio}}
)
async def play(capture_id: int, db: DB, user: Current) -> FileResponse:
    source = await private_capture(db, user.id, capture_id)
    if not source.audio_file:
        raise HTTPException(404, "not_found")
    path = settings.audio_dir / source.audio_file
    if not path.is_file():
        raise HTTPException(410, "missing_audio")
    return FileResponse(path, media_type=source.audio_type)


async def remove_content(
    db: DB, user_id: int, capture_id: int, part: Literal["audio", "transcript", "original"]
) -> None:
    source = await private_capture(db, user_id, capture_id, lock=True)
    if part != "original" and source.state in ("queued", "processing"):
        raise HTTPException(409, "processing")
    if part == "audio" and not source.audio_file:
        raise HTTPException(404, "not_found")
    if part == "transcript" and not source.transcript:
        raise HTTPException(404, "not_found")
    if part in ("audio", "original"):
        if source.audio_file:
            (settings.audio_dir / source.audio_file).unlink(missing_ok=True)
        source.audio_file = None
        source.audio_type = None
        source.audio_bytes = None
        source.audio_duration_ms = None
    if part in ("transcript", "original"):
        source.transcript = None
        if source.state in ("manual", "failed"):
            source.error = None
            source.state = "manual"
    if part == "original":
        source.text = None
    if not (source.text or source.transcript or source.audio_file):
        source.state = "ready"
        source.job_key = source.lease_until = source.error = None
        await db.execute(
            update(Note)
            .where(Note.capture_id == source.id)
            .values(capture_id=None, updated_at=Note.updated_at)
        )
    await db.commit()


@router.delete("/{capture_id}/audio", status_code=204)
async def delete_audio(capture_id: int, db: DB, user: Current) -> None:
    await remove_content(db, user.id, capture_id, "audio")


@router.delete("/{capture_id}/transcript", status_code=204)
async def delete_transcript(capture_id: int, db: DB, user: Current) -> None:
    await remove_content(db, user.id, capture_id, "transcript")


@router.delete("/{capture_id}", status_code=204)
async def delete_original(capture_id: int, db: DB, user: Current) -> None:
    await remove_content(db, user.id, capture_id, "original")


@router.post("/{capture_id}/retry")
async def retry(capture_id: int, db: DB, user: Current) -> CaptureView:
    source = await private_capture(db, user.id, capture_id, lock=True)
    if source.state not in ("manual", "failed"):
        raise HTTPException(409, "processing")
    source.state = initial_state(bool(source.text or source.transcript))
    if source.state == "manual":
        raise HTTPException(409, "provider_unavailable")
    reason = quota_error(user, await db.get(AIUsage, (user.id, current_month())), source)
    if reason:
        raise HTTPException(409, reason)
    source.error = None
    await db.commit()
    return view(source)


@router.post("/{capture_id}/dismiss", status_code=204)
async def dismiss(capture_id: int, db: DB, user: Current) -> None:
    source = await private_capture(db, user.id, capture_id, lock=True)
    if source.state not in ("manual", "failed"):
        raise HTTPException(409, "processing")
    source.state = "ready"
    source.error = None
    await db.commit()
