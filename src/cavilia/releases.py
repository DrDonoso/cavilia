import asyncio
import logging
import re
from datetime import date
from time import monotonic
from typing import Literal

import httpx
from pydantic import BaseModel

from cavilia.config import settings

logger = logging.getLogger(__name__)
_lock = asyncio.Lock()
_cached: tuple[float, str | None] | None = None


class VersionCheck(BaseModel):
    state: Literal["current", "outdated", "local", "unknown"]
    latest: str | None


def release_number(tag: str) -> tuple[date, int] | None:
    match = re.fullmatch(r"v?([0-9]{8})(?:\.([0-9]+))?", tag)
    if not match:
        return None
    try:
        return date.fromisoformat(match[1]), int(match[2] or 1)
    except ValueError:
        return None


async def latest_release() -> str | None:
    global _cached
    async with _lock:
        if _cached and monotonic() < _cached[0]:
            return _cached[1]
        try:
            async with httpx.AsyncClient(timeout=4) as client:
                response = await client.get(
                    "https://api.github.com/repos/DrDonoso/cavilia/releases/latest"
                )
            response.raise_for_status()
            payload = response.json()
            tag = payload.get("tag_name") if isinstance(payload, dict) else None
            if not isinstance(tag, str) or not release_number(tag):
                raise ValueError("Invalid release tag")
        except (httpx.HTTPError, ValueError) as exc:
            logger.warning("Could not check the latest Cavilia release: %s", exc)
            tag = None
        _cached = (monotonic() + (3600 if tag else 300), tag)
        return tag


async def check_version() -> VersionCheck:
    if settings.app_version == "local":
        return VersionCheck(state="local", latest=None)
    installed = release_number(settings.app_version)
    if not installed:
        return VersionCheck(state="unknown", latest=None)
    tag = await latest_release()
    latest = release_number(tag) if tag else None
    if not latest:
        return VersionCheck(state="unknown", latest=None)
    return VersionCheck(state="outdated" if installed < latest else "current", latest=tag)
