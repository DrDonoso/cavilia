import asyncio
import logging
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager, suppress
from pathlib import Path

from fastapi import FastAPI, HTTPException, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import FileResponse, JSONResponse
from pydantic import BaseModel
from sqlalchemy import text
from starlette.middleware.base import RequestResponseEndpoint
from starlette.middleware.sessions import SessionMiddleware
from starlette.responses import Response

from cavilia import accounts, backlogs, captures, invitations, notes, recovery, transfer
from cavilia.config import settings
from cavilia.db import DB, engine
from cavilia.processing import worker

web_root = Path("frontend/dist").resolve()


@asynccontextmanager
async def lifespan(app: FastAPI) -> AsyncIterator[None]:
    if len(settings.secret_key) < 32 or not settings.postgres_password:
        raise RuntimeError("Set SECRET_KEY (at least 32 characters) and POSTGRES_PASSWORD")
    settings.audio_dir.mkdir(mode=0o700, parents=True, exist_ok=True)
    for name in ("google", "smtp", "transcription", "classification"):
        if getattr(settings, name) == "incomplete":
            logging.warning("%s configuration incomplete; service disabled", name)
    task = asyncio.create_task(worker())
    try:
        yield
    finally:
        task.cancel()
        with suppress(asyncio.CancelledError):
            await task
        await engine.dispose()


class ErrorMessage(BaseModel):
    detail: str


app = FastAPI(
    title="Cavilia",
    lifespan=lifespan,
    docs_url=None,
    redoc_url=None,
    responses={422: {"model": ErrorMessage}},
)
app.add_middleware(
    SessionMiddleware,
    secret_key=settings.secret_key,
    session_cookie="cavilia_oauth",
    max_age=600,
    https_only=settings.secure,
    same_site="lax",
)
for module in (accounts, backlogs, captures, invitations, notes, recovery, transfer):
    app.include_router(module.router, prefix="/api")


@app.exception_handler(RequestValidationError)
async def invalid_input(request: Request, exc: RequestValidationError) -> JSONResponse:
    # Validation errors can contain passwords or the text of a private capture.
    return JSONResponse({"detail": "invalid_input"}, status_code=422)


@app.middleware("http")
async def protect(request: Request, call_next: RequestResponseEndpoint) -> Response:
    if request.method not in ("GET", "HEAD", "OPTIONS"):
        if request.headers.get("x-cavilia") != "1":
            return JSONResponse({"detail": "forbidden"}, status_code=403)
    response = await call_next(request)
    response.headers["X-Content-Type-Options"] = "nosniff"
    response.headers["Referrer-Policy"] = "no-referrer"
    response.headers["X-Frame-Options"] = "DENY"
    if request.url.path.startswith("/api/"):
        response.headers["Cache-Control"] = "no-store"
    return response


@app.get("/health")
async def health(db: DB) -> dict[str, str]:
    await db.execute(text("SELECT 1"))
    return {"status": "ok"}


@app.get("/{path:path}", include_in_schema=False)
async def spa(path: str) -> FileResponse:
    if path == "api" or path.startswith("api/"):
        raise HTTPException(404, "not_found")
    file = (web_root / path).resolve()
    if not file.is_relative_to(web_root):
        raise HTTPException(404, "not_found")
    if not file.is_file():
        if file.suffix:
            raise HTTPException(404, "not_found")
        file = web_root / "index.html"
    if not file.is_file():
        raise HTTPException(503, "Build the web client before starting Cavilia")
    return FileResponse(file, headers={"Cache-Control": "no-cache"})
