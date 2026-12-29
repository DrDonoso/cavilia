"""Generate the API contract for the web client."""

import json
from pathlib import Path

from cavilia.main import app

target = Path("docs/openapi.json")
target.parent.mkdir(exist_ok=True)
target.write_text(
    json.dumps(app.openapi(), indent=2, sort_keys=True) + "\n", encoding="utf-8", newline="\n"
)
