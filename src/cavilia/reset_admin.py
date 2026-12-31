"""Recover the local administrator from an interactive server terminal."""

import asyncio
import sys
from getpass import getpass

from pydantic import TypeAdapter, ValidationError
from sqlalchemy import select

from cavilia.db import engine, sessions
from cavilia.models import User
from cavilia.passwords import Password, replace_password


def read_password() -> str:
    if not sys.stdin.isatty():
        raise SystemExit("Run this command in an interactive terminal.")
    password = getpass("New administrator password: ")
    try:
        TypeAdapter(Password).validate_python(password)
    except ValidationError:
        raise SystemExit("Use a password with 10 to 256 characters.") from None
    if password != getpass("Confirm new password: "):
        raise SystemExit("Passwords do not match.")
    return password


async def reset_admin(password: str) -> None:
    async with sessions.begin() as db:
        admins = (await db.scalars(select(User).where(User.is_admin).with_for_update())).all()
        if len(admins) != 1 or not admins[0].password_hash:
            raise SystemExit("Expected a single administrator with a local password.")
        await replace_password(db, admins[0], password)


async def main() -> None:
    try:
        await reset_admin(read_password())
    finally:
        await engine.dispose()
    print("Administrator password changed. Sign in again on all devices.")


if __name__ == "__main__":
    asyncio.run(main())
