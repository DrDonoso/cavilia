from datetime import datetime
from typing import Annotated, Literal

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, ConfigDict, Field, StringConstraints, field_validator
from sqlalchemy import Select, and_, delete, or_, select, update
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.sql.elements import ColumnElement

from cavilia.accounts import Current
from cavilia.backlogs import accessible
from cavilia.db import DB
from cavilia.models import Backlog, Capture, Kind, Note, Review

router = APIRouter(prefix="/notes")


class Idea(BaseModel):
    title: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=200)]
    content: str = Field(max_length=100_000)
    kind: Kind
    tags: list[Annotated[str, StringConstraints(max_length=60)]] = Field(max_length=30)

    @field_validator("tags")
    @classmethod
    def normalize_tags(cls, tags: list[str]) -> list[str]:
        clean = (
            " ".join("".join(c if c.isprintable() else " " for c in t).split())
            .lstrip("#")
            .strip()
            .lower()
            for t in tags
        )
        return list(dict.fromkeys(t for t in clean if t))


class NoteInput(Idea):
    backlog_id: int | None
    column_id: str | None = None
    confirm_share: bool = False
    archived: bool = False


class NewNote(NoteInput):
    capture_id: int | None = None


class CardMove(BaseModel):
    backlog_id: int
    from_column_id: str
    column_id: str
    anchor_id: int | None
    side: Literal["before", "after"]


class NoteView(Idea):
    model_config = ConfigDict(from_attributes=True)
    id: int
    backlog_id: int | None
    column_id: str | None
    board_position: int | None
    archived: bool
    created_at: datetime
    updated_at: datetime
    capture_id: int | None
    suggested_backlog_id: int | None
    reviewed: bool
    author: bool


def note_access(user_id: int, *, writable: bool = False) -> ColumnElement[bool]:
    ids = accessible(user_id, writable=writable).with_only_columns(Backlog.id)
    return or_(
        and_(Note.author_id == user_id, Note.backlog_id.is_(None)),
        Note.backlog_id.in_(ids),
    )


def as_view(note: Note, user_id: int, reviewed: bool = False) -> NoteView:
    own = note.author_id == user_id
    return NoteView(
        id=note.id,
        title=note.title,
        content=note.content,
        kind=note.kind,
        tags=note.tags,
        backlog_id=note.backlog_id,
        column_id=note.column_id,
        board_position=note.board_position,
        archived=note.archived,
        created_at=note.created_at,
        updated_at=note.updated_at,
        capture_id=note.capture_id if own else None,
        suggested_backlog_id=note.suggested_backlog_id if own else None,
        reviewed=reviewed,
        author=own,
    )


def private_captures(user_id: int) -> Select[Capture]:
    # Empty rows only reserve request IDs against delayed upload retries.
    return select(Capture).where(
        Capture.owner_id == user_id,
        or_(
            Capture.text.is_not(None),
            Capture.transcript.is_not(None),
            Capture.audio_file.is_not(None),
        ),
    )


async def private_capture(
    db: AsyncSession, user_id: int, capture_id: int, *, lock: bool = False
) -> Capture:
    query = private_captures(user_id).where(Capture.id == capture_id)
    capture = await db.scalar(query.with_for_update() if lock else query)
    if not capture:
        raise HTTPException(404, "not_found")
    return capture


async def lock_backlogs(
    db: AsyncSession, user_id: int, *backlog_ids: int | None
) -> dict[int, Backlog]:
    ids = {i for i in backlog_ids if i is not None}
    if not ids:
        return {}
    locked = await db.scalars(
        select(Backlog).where(Backlog.id.in_(ids)).order_by(Backlog.id).with_for_update()
    )
    backlogs = {b.id: b for b in locked}
    writable = await db.scalars(
        accessible(user_id, writable=True).where(Backlog.id.in_(ids)).with_only_columns(Backlog.id)
    )
    if set(writable) != ids:
        raise HTTPException(404, "not_found")
    return backlogs


def apply_note(user_id: int, note: Note, data: NoteInput, backlogs: dict[int, Backlog]) -> None:
    source_id = note.backlog_id
    if data.backlog_id is None and user_id != note.author_id:
        raise HTTPException(403, "forbidden")
    column_id = None
    if data.backlog_id is not None:
        target = backlogs[data.backlog_id]
        if target.id != source_id and target.shared and not data.confirm_share:
            raise HTTPException(409, "confirm_share")
        column_id = data.column_id or target.columns[0]["id"]
        if column_id not in {c["id"] for c in target.columns}:
            raise HTTPException(409, "invalid_column")
    if (
        source_id != data.backlog_id
        or note.column_id != column_id
        or note.archived != data.archived
    ):
        note.board_position = None
    note.backlog_id = data.backlog_id
    note.column_id = column_id
    note.suggested_backlog_id = None
    note.title, note.content, note.kind = data.title, data.content, data.kind
    note.tags = data.tags
    note.archived = data.archived


async def review(db: AsyncSession, user_id: int, note_id: int) -> None:
    await db.execute(
        insert(Review).values(user_id=user_id, note_id=note_id).on_conflict_do_nothing()
    )


@router.get("")
async def list_notes(db: DB, user: Current) -> list[NoteView]:
    rows = await db.execute(
        select(Note, Review.user_id.is_not(None))
        .outerjoin(Review, and_(Review.note_id == Note.id, Review.user_id == user.id))
        .where(note_access(user.id))
        .order_by(Note.created_at.desc(), Note.id.desc())
    )
    return [as_view(note, user.id, reviewed) for note, reviewed in rows]


@router.post("", status_code=201)
async def create_note(data: NewNote, db: DB, user: Current) -> NoteView:
    if data.capture_id is not None:
        source = await private_capture(db, user.id, data.capture_id, lock=True)
        if source.state in ("queued", "processing"):
            raise HTTPException(409, "processing")
        source.state = "ready"
        source.error = None
    note = Note(author_id=user.id, capture_id=data.capture_id)
    backlogs = await lock_backlogs(db, user.id, data.backlog_id)
    apply_note(user.id, note, data, backlogs)
    db.add(note)
    await db.flush()
    if data.backlog_id is not None:
        await review(db, user.id, note.id)
    await db.commit()
    return as_view(note, user.id, data.backlog_id is not None)


@router.put("/{note_id}")
async def edit_note(note_id: int, data: NoteInput, db: DB, user: Current) -> NoteView:
    # Lock backlogs before notes, in the same order as card moves and column edits.
    source = await db.execute(
        select(Note.backlog_id).where(Note.id == note_id, note_access(user.id, writable=True))
    )
    row = source.one_or_none()
    if row is None:
        raise HTTPException(404, "not_found")
    (source_id,) = row
    backlogs = await lock_backlogs(db, user.id, source_id, data.backlog_id)
    note = await db.scalar(
        select(Note).where(Note.id == note_id, Note.backlog_id == source_id).with_for_update()
    )
    if not note:
        raise HTTPException(409, "board_changed")
    apply_note(user.id, note, data, backlogs)
    if data.backlog_id is not None:
        await review(db, user.id, note.id)
    else:
        await db.execute(delete(Review).where(Review.note_id == note.id))
    await db.commit()
    return as_view(note, user.id, data.backlog_id is not None)


@router.put("/{note_id}/position", status_code=204)
async def move_card(note_id: int, data: CardMove, db: DB, user: Current) -> None:
    backlogs = await lock_backlogs(db, user.id, data.backlog_id)
    if data.column_id not in {c["id"] for c in backlogs[data.backlog_id].columns}:
        raise HTTPException(409, "invalid_column")
    active = and_(Note.backlog_id == data.backlog_id, ~Note.archived)
    source = await db.scalar(select(Note.column_id).where(active, Note.id == note_id))
    if source != data.from_column_id:
        raise HTTPException(409, "board_changed")

    # An anchor, unlike a visible row index, also works when the board is filtered.
    rows = await db.execute(
        select(Note.id, Note.board_position)
        .where(active, Note.column_id == data.column_id)
        .order_by(Note.board_position.asc().nulls_first(), Note.created_at.desc(), Note.id.desc())
    )
    positions = {nid: position for nid, position in rows}
    order = [nid for nid in positions if nid != note_id]
    if data.anchor_id is None:
        index = 0 if data.side == "before" else len(order)
    elif data.anchor_id in order:
        index = order.index(data.anchor_id) + (data.side == "after")
    else:
        raise HTTPException(409, "board_changed")
    order.insert(index, note_id)
    if order == list(positions):
        return

    if source != data.column_id:
        await db.execute(update(Note).where(Note.id == note_id).values(column_id=data.column_id))
        await review(db, user.id, note_id)
    # A new rank is not a content edit. Keep updated_at even on the rows we shift.
    await db.execute(
        update(Note).values(updated_at=Note.updated_at),
        [
            {"id": nid, "board_position": index}
            for index, nid in enumerate(order)
            if positions.get(nid) != index
        ],
    )
    await db.commit()


@router.post("/{note_id}/review", status_code=204)
async def mark_reviewed(note_id: int, db: DB, user: Current) -> None:
    note = await db.scalar(
        select(Note).where(Note.id == note_id, note_access(user.id)).with_for_update(of=Note)
    )
    if not note:
        raise HTTPException(404, "not_found")
    if not note.backlog_id:
        raise HTTPException(409, "choose_backlog")
    await review(db, user.id, note.id)
    await db.commit()


@router.delete("/{note_id}", status_code=204)
async def discard_proposal(note_id: int, db: DB, user: Current) -> None:
    deleted = await db.scalar(
        delete(Note)
        .where(Note.id == note_id, Note.author_id == user.id, Note.backlog_id.is_(None))
        .returning(Note.id)
    )
    if deleted is None:
        raise HTTPException(404, "not_found")
    await db.commit()
