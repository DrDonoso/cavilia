"""Cavilia's portable file format, independent of application and database versions."""

from dataclasses import dataclass
from pathlib import Path
from shutil import copyfileobj
from stat import S_ISLNK
from typing import IO, Annotated, Literal
from uuid import uuid4
from zipfile import ZIP_DEFLATED, ZIP_STORED, BadZipFile, ZipFile
from zlib import error as ZlibError

from fastapi import HTTPException
from pydantic import AwareDatetime, BaseModel, ConfigDict, Field, model_validator

from cavilia.backlogs import BacklogInput, BoardInput, ColumnInput, SavedView
from cavilia.captures import audio_formats, inspect_audio
from cavilia.config import settings
from cavilia.notes import Idea

MANIFEST = "manifest.json"
MAX_MANIFEST_BYTES = 32_000_000
MAX_RECORDINGS = 10_000
Key = Annotated[int, Field(gt=0, le=2_147_483_647)]
Original = Annotated[str, Field(min_length=1, max_length=100_000, pattern=r"\S")]


class ExportOptions(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    include_audio: bool = True
    include_collaborators: bool = False


class Record(BaseModel):
    @model_validator(mode="after")
    def valid_text(self) -> "Record":
        # PostgreSQL text cannot store a NUL. Reject it before issuing any writes.
        if any(isinstance(value, str) and "\0" in value for _, value in self):
            raise ValueError("Invalid text")
        return self


class PortableBacklog(BacklogInput, Record):
    id: Key
    columns: list[ColumnInput]
    saved_view: SavedView | None
    was_shared: bool

    @model_validator(mode="after")
    def valid_board(self) -> "PortableBacklog":
        BoardInput(columns=self.columns)
        if self.saved_view and not set(self.saved_view.column_ids).issubset(
            c.id for c in self.columns
        ):
            raise ValueError("Unknown saved column")
        return self


class PortableCapture(Record):
    id: Key
    created_at: AwareDatetime
    text: Original | None
    transcript: Original | None
    audio: str | None
    state: Literal["manual", "ready"]

    @model_validator(mode="after")
    def valid_source(self) -> "PortableCapture":
        has_recording = self.transcript is not None or self.audio is not None
        if (self.text is not None) == has_recording:
            raise ValueError("Expected text or a recording with optional transcript")
        if self.audio is not None and self.audio not in {
            f"audio/{self.id}.{ext}" for ext, _ in audio_formats.values()
        }:
            raise ValueError("Invalid recording name")
        return self


class PortableNote(Idea, Record):
    backlog_id: Key | None
    suggested_backlog_id: Key | None
    column_id: str | None
    board_position: int | None = Field(ge=0, le=2_147_483_647)
    capture_id: Key | None
    archived: bool
    reviewed: bool
    created_at: AwareDatetime
    updated_at: AwareDatetime


class Header(BaseModel):
    format: Literal["cavilia"]
    format_version: int = Field(strict=True, ge=1)


class ManifestV1(BaseModel):
    format: Literal["cavilia"] = "cavilia"
    format_version: Literal[1] = 1
    exported_at: AwareDatetime
    app_version: str
    options: ExportOptions
    backlogs: list[PortableBacklog]
    captures: list[PortableCapture]
    notes: list[PortableNote]

    @model_validator(mode="after")
    def valid_links(self) -> "ManifestV1":
        columns = {b.id: {c.id for c in b.columns} for b in self.backlogs}
        sources = {c.id for c in self.captures}
        if len(columns) != len(self.backlogs) or len(sources) != len(self.captures):
            raise ValueError("Duplicate key")
        if not self.options.include_audio and any(c.audio for c in self.captures):
            raise ValueError("Unexpected recording")
        for note in self.notes:
            if note.capture_id is not None and note.capture_id not in sources:
                raise ValueError("Unknown original")
            if note.backlog_id is None:
                if note.column_id is not None or note.board_position is not None or note.reviewed:
                    raise ValueError("Unassigned note has board state")
                if (
                    note.suggested_backlog_id is not None
                    and note.suggested_backlog_id not in columns
                ):
                    raise ValueError("Unknown suggestion")
            elif (
                note.column_id not in columns.get(note.backlog_id, set())
                or note.suggested_backlog_id is not None
                or (note.archived and note.board_position is not None)
            ):
                raise ValueError("Invalid note placement")
        return self


def decode_manifest(data: bytes) -> ManifestV1:
    # Dispatch before validating the payload: a future version may change every other field.
    header = Header.model_validate_json(data)
    if header.format_version == 1:
        return ManifestV1.model_validate_json(data, strict=True, extra="forbid")
    raise HTTPException(422, "newer_transfer")


def check_size(total: int, manifest: int, recordings: int) -> None:
    if (
        total > settings.transfer_limit
        or manifest > MAX_MANIFEST_BYTES
        or recordings > MAX_RECORDINGS
    ):
        raise HTTPException(413, "transfer_too_large")


def write_archive(
    output: IO[bytes], manifest: ManifestV1, recordings: dict[str, tuple[Path, int | None]]
) -> int:
    data = manifest.model_dump_json().encode()
    total = len(data)
    check_size(total, len(data), len(recordings))
    with ZipFile(output, "w") as archive:
        archive.writestr(MANIFEST, data, compress_type=ZIP_DEFLATED)
        for name, (source, expected) in recordings.items():
            try:
                size = source.stat().st_size
                if not size or (expected is not None and size != expected):
                    raise HTTPException(410, "transfer_missing_audio")
                if size > settings.audio_limit:
                    raise HTTPException(413, "audio_too_large")
                total += size
                check_size(total, len(data), len(recordings))
                archive.write(source, name)
            except FileNotFoundError as exc:
                raise HTTPException(410, "transfer_missing_audio") from exc
    size = output.tell()
    check_size(size, len(data), len(recordings))
    output.seek(0)
    return size


@dataclass
class Recording:
    path: Path
    mime: str
    size: int
    duration_ms: int | None


def read_archive(path: Path) -> tuple[ManifestV1, dict[int, Recording]]:
    try:
        with ZipFile(path) as archive:
            entries = archive.infolist()
            names = set(archive.namelist())
            if MANIFEST not in names or len(names) != len(entries):
                raise ValueError("Invalid ZIP directory")
            if any(
                e.orig_filename != e.filename
                or e.flag_bits & 1
                or e.compress_type not in (ZIP_STORED, ZIP_DEFLATED)
                or S_ISLNK(e.external_attr >> 16)
                for e in entries
            ):
                raise ValueError("Unsupported ZIP entry")
            check_size(
                sum(e.file_size for e in entries),
                archive.getinfo(MANIFEST).file_size,
                len(entries) - 1,
            )
            with archive.open(MANIFEST) as source:
                manifest = decode_manifest(source.read(MAX_MANIFEST_BYTES + 1))
            if names - {MANIFEST} != {c.audio for c in manifest.captures if c.audio}:
                raise ValueError("Missing or unexpected recording")
            recordings = {}
            for capture in manifest.captures:
                if capture.audio is None:
                    continue
                entry = archive.getinfo(capture.audio)
                if entry.file_size > settings.audio_limit:
                    raise HTTPException(413, "audio_too_large")
                # ZIP paths never become filesystem paths. Inspect only our own staged files.
                staged = path.parent / uuid4().hex
                with archive.open(entry) as source, staged.open("xb") as output:
                    copyfileobj(source, output)
                ext, mime, duration = inspect_audio(staged)
                if (
                    not capture.audio.endswith(f".{ext}")
                    or staged.stat().st_size != entry.file_size
                ):
                    raise ValueError("Recording does not match its entry")
                staged = staged.rename(staged.with_suffix(f".{ext}"))
                recordings[capture.id] = Recording(staged, mime, entry.file_size, duration)
            return manifest, recordings
    except (BadZipFile, ValueError, EOFError, NotImplementedError, ZlibError) as exc:
        raise HTTPException(422, "invalid_transfer") from exc
