import hashlib
from collections.abc import Iterator
from contextlib import ExitStack
from pathlib import Path
from tempfile import TemporaryFile
from typing import IO, Annotated
from uuid import uuid4

import anyio
from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.responses import StreamingResponse
from pydantic import BaseModel
from sqlalchemy import and_, select, text
from sqlalchemy.dialects.postgresql import insert
from starlette.concurrency import run_in_threadpool

from cavilia.accounts import Current
from cavilia.backlogs import ColumnInput, SavedView
from cavilia.config import settings
from cavilia.db import DB
from cavilia.models import Backlog, BacklogPreference, Capture, DataImport, Note, Review, now
from cavilia.notes import list_notes, private_captures
from cavilia.transfer_format import (
    ExportOptions,
    ManifestV1,
    PortableBacklog,
    PortableCapture,
    PortableNote,
    Recording,
    read_archive,
    write_archive,
)

router = APIRouter(prefix="/data")
binary_zip = {"application/zip": {"schema": {"type": "string", "format": "binary"}}}


class ImportSummary(BaseModel):
    backlogs: int
    notes: int
    captures: int
    recordings: int


async def snapshot(
    db: DB, user: Current, options: ExportOptions
) -> tuple[ManifestV1, dict[str, tuple[Path, int | None]]]:
    # Authentication has already run a query. Start a consistent snapshot for all three lists.
    await db.commit()
    await db.execute(text("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY"))
    await db.refresh(user, ["backlog_order"])
    rows = await db.execute(
        select(Backlog, BacklogPreference)
        .outerjoin(
            BacklogPreference,
            and_(BacklogPreference.backlog_id == Backlog.id, BacklogPreference.user_id == user.id),
        )
        .where(Backlog.owner_id == user.id)
        .order_by(Backlog.id)
    )
    owned = {
        b.id: PortableBacklog(
            id=b.id,
            title=b.title,
            description=b.description,
            color=b.color,
            columns=[ColumnInput.model_validate(c) for c in b.columns],
            saved_view=SavedView.model_validate(view) if view else None,
            was_shared=b.has_shared_history,
        )
        for b, view in rows
    }
    recordings: dict[str, tuple[Path, int | None]] = {}
    captures: dict[int, PortableCapture] = {}
    for source in await db.scalars(private_captures(user.id).order_by(Capture.id)):
        name = None
        if options.include_audio and source.audio_file:
            original = settings.audio_dir / source.audio_file
            name = f"audio/{source.id}{original.suffix}"
            recordings[name] = (original, source.audio_bytes)
        if source.text or source.transcript or name:
            captures[source.id] = PortableCapture(
                id=source.id,
                created_at=source.created_at,
                text=source.text,
                transcript=source.transcript,
                audio=name,
                state="ready" if source.state == "ready" else "manual",
            )

    notes = []
    for n in reversed(await list_notes(db, user)):
        assigned = n.backlog_id in owned
        if not n.author and not (options.include_collaborators and assigned):
            continue
        notes.append(
            PortableNote(
                title=n.title,
                content=n.content,
                kind=n.kind,
                tags=n.tags,
                created_at=n.created_at,
                updated_at=n.updated_at,
                archived=n.archived,
                reviewed=n.reviewed and assigned,
                backlog_id=n.backlog_id if assigned else None,
                suggested_backlog_id=n.suggested_backlog_id
                if n.suggested_backlog_id in owned
                else None,
                column_id=n.column_id if assigned else None,
                board_position=n.board_position if assigned else None,
                capture_id=n.capture_id if n.capture_id in captures else None,
            )
        )
    ordered = [owned.pop(bid) for bid in user.backlog_order or [] if bid in owned]
    await db.commit()
    return ManifestV1(
        exported_at=now(),
        app_version=settings.app_version,
        options=options,
        backlogs=[*ordered, *owned.values()],
        captures=list(captures.values()),
        notes=notes,
    ), recordings


def download_file() -> Iterator[IO[bytes]]:
    # Keep the same private handle through the last response chunk, including on disconnect.
    with TemporaryFile() as output:
        yield output


@router.post("/export", response_class=StreamingResponse, responses={200: {"content": binary_zip}})
async def export_data(
    options: ExportOptions,
    db: DB,
    user: Current,
    output: Annotated[IO[bytes], Depends(download_file)],
) -> StreamingResponse:
    manifest, recordings = await snapshot(db, user, options)
    size = await run_in_threadpool(write_archive, output, manifest, recordings)
    filename = f"cavilia-{manifest.exported_at.date()}.zip"
    return StreamingResponse(
        iter(lambda: output.read(1024 * 1024), b""),
        media_type="application/zip",
        headers={
            "Content-Disposition": f'attachment; filename="{filename}"',
            "Content-Length": str(size),
        },
    )


async def receive(request: Request, path: Path) -> str:
    length = request.headers.get("content-length")
    if length and length.isdigit() and int(length) > settings.transfer_limit:
        raise HTTPException(413, "transfer_too_large")
    digest = hashlib.sha256()
    size = 0
    async with await anyio.open_file(path, "xb") as output:
        async for chunk in request.stream():
            size += len(chunk)
            if size > settings.transfer_limit:
                raise HTTPException(413, "transfer_too_large")
            digest.update(chunk)
            await output.write(chunk)
    return digest.hexdigest()


async def restore(
    db: DB, user_id: int, manifest: ManifestV1, recordings: dict[int, Recording]
) -> None:
    # New IDs in manifest order append to the user's list without changing an existing order.
    backlogs = {
        b.id: Backlog(
            owner_id=user_id,
            title=b.title,
            description=b.description,
            color=b.color,
            columns=[{"id": c.id, "name": c.name} for c in b.columns],
            imported_from_shared=b.was_shared,
        )
        for b in manifest.backlogs
    }
    captures = {}
    for c in manifest.captures:
        audio = recordings.get(c.id)
        captures[c.id] = Capture(
            owner_id=user_id,
            request_id=uuid4(),
            text=c.text,
            transcript=c.transcript,
            state=c.state,
            created_at=c.created_at,
            audio_file=audio.path.name if audio else None,
            audio_type=audio.mime if audio else None,
            audio_bytes=audio.size if audio else None,
            audio_duration_ms=audio.duration_ms if audio else None,
        )
    db.add_all(backlogs.values())
    db.add_all(captures.values())
    await db.flush()
    for b in manifest.backlogs:
        if b.saved_view:
            db.add(
                BacklogPreference(
                    user_id=user_id, backlog_id=backlogs[b.id].id, **b.saved_view.model_dump()
                )
            )
    reviewed = []
    for n in manifest.notes:
        note = Note(
            author_id=user_id,
            title=n.title,
            content=n.content,
            kind=n.kind,
            tags=n.tags,
            archived=n.archived,
            created_at=n.created_at,
            updated_at=n.updated_at,
            capture_id=captures[n.capture_id].id if n.capture_id else None,
            backlog_id=backlogs[n.backlog_id].id if n.backlog_id else None,
            suggested_backlog_id=backlogs[n.suggested_backlog_id].id
            if n.suggested_backlog_id
            else None,
            column_id=n.column_id,
            board_position=n.board_position,
        )
        db.add(note)
        if n.reviewed:
            reviewed.append(note)
    await db.flush()
    db.add_all(Review(note_id=n.id, user_id=user_id) for n in reviewed)


@router.post("/import", openapi_extra={"requestBody": {"required": True, "content": binary_zip}})
async def import_data(request: Request, db: DB, user: Current) -> ImportSummary:
    user_id = user.id
    await db.commit()
    async with anyio.TemporaryDirectory(dir=str(settings.audio_dir)) as folder:
        path = Path(folder) / "import.zip"
        digest = await receive(request, path)
        # Skip media inspection on retries. The unique insert below also covers concurrent requests.
        if await db.get(DataImport, (user_id, digest)):
            raise HTTPException(409, "already_imported")
        await db.commit()
        manifest, recordings = await run_in_threadpool(read_archive, path)
        claimed = await db.scalar(
            insert(DataImport)
            .values(user_id=user_id, digest=digest)
            .on_conflict_do_nothing()
            .returning(DataImport.digest)
        )
        if not claimed:
            raise HTTPException(409, "already_imported")
        await restore(db, user_id, manifest, recordings)
        with ExitStack() as rollback:
            for audio in recordings.values():
                target = audio.path.rename(settings.audio_dir / audio.path.name)
                rollback.callback(target.unlink, missing_ok=True)
            await db.commit()
            rollback.pop_all()
        return ImportSummary(
            backlogs=len(manifest.backlogs),
            notes=len(manifest.notes),
            captures=len(manifest.captures),
            recordings=len(recordings),
        )
