from typing import Annotated, Literal

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, ConfigDict, Field, StringConstraints, model_validator
from sqlalchemy import Select, and_, cast, delete, exists, or_, select, update
from sqlalchemy.dialects.postgresql import JSONB, insert
from sqlalchemy.ext.asyncio import AsyncSession

from cavilia.accounts import Current, Username
from cavilia.db import DB
from cavilia.models import (
    Backlog,
    BacklogPreference,
    Column,
    Invitation,
    Kind,
    KindMode,
    Member,
    MemberRole,
    Note,
    Review,
    Role,
    SortDirection,
    SortField,
    User,
)

router = APIRouter(prefix="/backlogs")
Color = Literal["iris", "fern", "ochre", "rose", "blue", "stone"]
ColumnId = Annotated[str, Field(pattern=r"^[a-zA-Z0-9_-]{1,64}$")]


class BacklogInput(BaseModel):
    title: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=80)]
    description: str = Field(default="", max_length=1000)
    color: Color = "iris"


class BacklogOrder(BaseModel):
    ids: list[Annotated[int, Field(strict=True, gt=0)]]


class SavedView(BaseModel):
    model_config = ConfigDict(from_attributes=True, extra="forbid")
    board: bool
    sort_by: SortField
    direction: SortDirection
    kinds: list[Kind]
    kind_mode: KindMode
    tags: list[
        Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=60)]
    ]
    column_ids: list[ColumnId] = Field(max_length=50)

    @model_validator(mode="after")
    def distinct_filters(self) -> "SavedView":
        for values in (self.kinds, self.tags, self.column_ids):
            if len(set(values)) != len(values):
                raise ValueError("Duplicate filter value")
        return self


class BacklogView(BaseModel):
    id: int
    title: str
    description: str
    color: str
    shared: bool
    columns: list[Column]
    role: Role
    saved_view: SavedView | None


class MemberInput(BaseModel):
    username: Username
    role: MemberRole
    confirm_share: bool = False


class Collaborator(BaseModel):
    id: int
    username: str
    name: str
    role: Role


class ColumnInput(BaseModel):
    id: ColumnId
    name: Annotated[str, StringConstraints(strip_whitespace=True, max_length=64)]


class BoardInput(BaseModel):
    columns: list[ColumnInput] = Field(min_length=1, max_length=50)
    move_to: str | None = None

    @model_validator(mode="after")
    def valid_columns(self) -> "BoardInput":
        ids = {column.id for column in self.columns}
        if len(ids) != len(self.columns) or (self.move_to and self.move_to not in ids):
            raise ValueError("Invalid column IDs")
        if any(not c.name and c.id not in {"todo", "doing", "done"} for c in self.columns):
            raise ValueError("Custom columns must have a name")
        return self


def view(backlog: Backlog, role: Role, preference: BacklogPreference | None = None) -> BacklogView:
    return BacklogView(
        id=backlog.id,
        title=backlog.title,
        description=backlog.description,
        color=backlog.color,
        shared=backlog.shared,
        columns=backlog.columns,
        role=role,
        saved_view=SavedView.model_validate(preference) if preference else None,
    )


def accessible(user_id: int, *, writable: bool = False) -> Select[Backlog]:
    memberships = select(Member.backlog_id).where(Member.user_id == user_id)
    if writable:
        memberships = memberships.where(Member.role == "editor")
    return select(Backlog).where(or_(Backlog.owner_id == user_id, Backlog.id.in_(memberships)))


async def owned(db: AsyncSession, user_id: int, backlog_id: int, *, lock: bool = True) -> Backlog:
    query = select(Backlog).where(Backlog.id == backlog_id, Backlog.owner_id == user_id)
    backlog = await db.scalar(query.with_for_update() if lock else query)
    if not backlog:
        raise HTTPException(404, "not_found")
    return backlog


def confirm_sharing(backlog: Backlog, confirmed: bool) -> None:
    if not backlog.shared and not confirmed:
        raise HTTPException(409, "confirm_share")
    # Never auto-file in a previously shared backlog, even after a member leaves.
    backlog.shared = True


async def set_member(db: AsyncSession, backlog_id: int, user_id: int, role: MemberRole) -> None:
    stmt = insert(Member).values(backlog_id=backlog_id, user_id=user_id, role=role)
    await db.execute(
        stmt.on_conflict_do_update(index_elements=["backlog_id", "user_id"], set_={"role": role})
    )


@router.get("")
async def list_backlogs(db: DB, user: Current) -> list[BacklogView]:
    rows = await db.execute(
        select(Backlog, Member.role, BacklogPreference)
        .outerjoin(Member, and_(Member.backlog_id == Backlog.id, Member.user_id == user.id))
        .outerjoin(
            BacklogPreference,
            and_(BacklogPreference.backlog_id == Backlog.id, BacklogPreference.user_id == user.id),
        )
        .where(or_(Backlog.owner_id == user.id, Member.role.is_not(None)))
        .order_by(Backlog.id)
    )
    visible = {b.id: view(b, role or "owner", preference) for b, role, preference in rows}
    ordered = [visible.pop(bid) for bid in user.backlog_order or [] if bid in visible]
    return [*ordered, *visible.values()]


@router.post("", status_code=201)
async def create_backlog(data: BacklogInput, db: DB, user: Current) -> BacklogView:
    backlog = Backlog(owner_id=user.id, **data.model_dump())
    db.add(backlog)
    await db.commit()
    return view(backlog, "owner")


@router.put("/order", status_code=204)
async def order_backlogs(data: BacklogOrder, db: DB, user: Current) -> None:
    ids = set(data.ids)
    if len(ids) != len(data.ids):
        raise HTTPException(422, "invalid_input")
    visible = await db.scalars(accessible(user.id).with_only_columns(Backlog.id))
    if ids != set(visible):
        raise HTTPException(409, "backlogs_changed")
    user.backlog_order = data.ids
    await db.commit()


async def require_visible(db: AsyncSession, user_id: int, backlog_id: int) -> Backlog:
    # Serialize preference changes with column removal, including views saved by readers.
    query = accessible(user_id).where(Backlog.id == backlog_id).with_for_update(of=Backlog)
    backlog = await db.scalar(query)
    if backlog is None:
        raise HTTPException(404, "not_found")
    return backlog


@router.put("/{backlog_id}/view", status_code=204)
async def save_view(backlog_id: int, data: SavedView, db: DB, user: Current) -> None:
    backlog = await require_visible(db, user.id, backlog_id)
    if not set(data.column_ids).issubset(c["id"] for c in backlog.columns):
        raise HTTPException(409, "invalid_column")
    values = data.model_dump()
    stmt = insert(BacklogPreference).values(user_id=user.id, backlog_id=backlog_id, **values)
    await db.execute(
        stmt.on_conflict_do_update(index_elements=["user_id", "backlog_id"], set_=values)
    )
    await db.commit()


@router.delete("/{backlog_id}/view", status_code=204)
async def delete_view(backlog_id: int, db: DB, user: Current) -> None:
    await require_visible(db, user.id, backlog_id)
    await db.execute(
        delete(BacklogPreference).where(
            BacklogPreference.user_id == user.id, BacklogPreference.backlog_id == backlog_id
        )
    )
    await db.commit()


@router.put("/{backlog_id}")
async def edit_backlog(backlog_id: int, data: BacklogInput, db: DB, user: Current) -> BacklogView:
    backlog = await owned(db, user.id, backlog_id)
    backlog.title = data.title
    backlog.description = data.description
    backlog.color = data.color
    await db.commit()
    return view(backlog, "owner", await db.get(BacklogPreference, (user.id, backlog_id)))


@router.delete("/{backlog_id}", status_code=204)
async def delete_backlog(backlog_id: int, db: DB, user: Current) -> None:
    backlog = await owned(db, user.id, backlog_id)
    if backlog.shared:
        invitations = await db.scalars(
            select(Invitation)
            .where(
                Invitation.creator_id == user.id,
                cast(Invitation.grants, JSONB).contains([{"backlog_id": backlog_id}]),
            )
            .order_by(Invitation.id)
            .with_for_update()
        )
        for invite in invitations:
            invite.grants = [g for g in invite.grants if g["backlog_id"] != backlog_id]
        await db.execute(delete(Member).where(Member.backlog_id == backlog_id))

    # Finish any concurrent review before clearing reviews for the authors' private inboxes.
    assigned = select(Note.id).where(Note.backlog_id == backlog_id)
    await db.execute(assigned.with_for_update())
    await db.execute(delete(Review).where(Review.note_id.in_(assigned)))
    await db.execute(
        update(Note)
        .where(Note.backlog_id == backlog_id)
        .values(backlog_id=None, column_id=None, board_position=None, updated_at=Note.updated_at)
    )
    await db.execute(
        update(Note)
        .where(Note.suggested_backlog_id == backlog_id)
        .values(suggested_backlog_id=None, updated_at=Note.updated_at)
    )
    await db.delete(backlog)
    await db.commit()


@router.put("/{backlog_id}/columns")
async def edit_columns(backlog_id: int, data: BoardInput, db: DB, user: Current) -> BacklogView:
    backlog = await owned(db, user.id, backlog_id)
    removed = {c["id"] for c in backlog.columns} - {c.id for c in data.columns}
    if removed:
        affected = and_(Note.backlog_id == backlog_id, Note.column_id.in_(removed))
        if data.move_to:
            await db.execute(
                update(Note).where(affected).values(column_id=data.move_to, board_position=None)
            )
        elif await db.scalar(select(exists().where(affected))):
            raise HTTPException(409, "column_in_use")
        preferences = await db.scalars(
            select(BacklogPreference).where(BacklogPreference.backlog_id == backlog_id)
        )
        for preference in preferences:
            preference.column_ids = [cid for cid in preference.column_ids if cid not in removed]
    backlog.columns = [{"id": c.id, "name": c.name} for c in data.columns]
    await db.commit()
    return view(backlog, "owner", await db.get(BacklogPreference, (user.id, backlog_id)))


@router.get("/{backlog_id}/members")
async def members(backlog_id: int, db: DB, user: Current) -> list[Collaborator]:
    await owned(db, user.id, backlog_id, lock=False)
    rows = await db.execute(
        select(User, Member.role)
        .join(Member)
        .where(Member.backlog_id == backlog_id)
        .order_by(User.username)
    )
    return [Collaborator(id=u.id, name=u.name, username=u.username, role=role) for u, role in rows]


@router.put("/{backlog_id}/members")
async def share(backlog_id: int, data: MemberInput, db: DB, user: Current) -> Collaborator:
    backlog = await owned(db, user.id, backlog_id)
    target = await db.scalar(select(User).where(User.username == data.username.lower()))
    if not target:
        raise HTTPException(404, "user_unknown")
    if target.id == user.id:
        raise HTTPException(409, "already_owner")
    confirm_sharing(backlog, data.confirm_share)
    await set_member(db, backlog.id, target.id, data.role)
    await db.commit()
    return Collaborator(id=target.id, username=target.username, name=target.name, role=data.role)


@router.delete("/{backlog_id}/members/{member_id}", status_code=204)
async def remove_member(backlog_id: int, member_id: int, db: DB, user: Current) -> None:
    if member_id == user.id:
        joined = await db.scalar(
            select(Backlog.id)
            .join(Member, Member.backlog_id == Backlog.id)
            .where(Backlog.id == backlog_id, Member.user_id == user.id)
            .with_for_update(of=Backlog)
        )
        if joined is None:
            raise HTTPException(404, "not_found")
    else:
        await owned(db, user.id, backlog_id)
    member = await db.get(Member, (backlog_id, member_id))
    if not member:
        raise HTTPException(404, "not_found")
    await db.delete(member)
    await db.commit()
