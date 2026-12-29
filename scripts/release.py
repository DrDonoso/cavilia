"""Select a CalVer tag and collect user-facing entries added since the last release."""

import json
import re
import subprocess
import sys
from datetime import UTC, datetime
from pathlib import Path

NOTES = Path("frontend/src/whatsNew/notes")


def git(*args: str) -> list[str]:
    return subprocess.check_output(["git", "--no-pager", *args], text=True).splitlines()


def next_tag(day: str, tags: set[str]) -> str:
    if day not in tags:
        return day
    suffix = 2
    while f"{day}.{suffix:02d}" in tags:
        suffix += 1
    return f"{day}.{suffix:02d}"


def prepare(destination: Path) -> str:
    tag = next_tag(datetime.now(UTC).strftime("%Y%m%d"), set(git("tag", "--list")))
    previous = next(
        (
            t
            for t in git("tag", "--merged", "HEAD", "--sort=-v:refname")
            if re.fullmatch(r"\d{8}(\.\d+)?", t)
        ),
        None,
    )
    notes = sorted(NOTES.glob("*.json"))
    if previous:
        added = git(
            "diff", "--diff-filter=A", "--name-only", previous, "HEAD", "--", NOTES.as_posix()
        )
        notes = [note for note in notes if note.as_posix() in added]
    lines = [f"Image: `drdonoso/cavilia:{tag}`"]
    if notes:
        lines.extend(["", "## What’s new", ""])
    for path in notes:
        english = json.loads(path.read_text(encoding="utf-8"))["en"]
        lines.append(f"- **{english['title']}** — {english['body']}")
    destination.write_text("\n".join(lines) + "\n", encoding="utf-8")
    return tag


if __name__ == "__main__":
    print(prepare(Path(sys.argv[1])))
