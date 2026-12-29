FROM node:24-bookworm-slim AS web
WORKDIR /web
COPY frontend/package*.json ./
RUN npm ci
COPY frontend/ ./
RUN npm run build

FROM ghcr.io/astral-sh/uv:0.13.13 AS uv
FROM python:3.13-slim-bookworm
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 PATH="/app/.venv/bin:$PATH"
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg \
    && rm -rf /var/lib/apt/lists/* \
    && useradd -m -u 10001 cavilia && mkdir -p /app/data/audio && chown -R cavilia /app/data
COPY --from=uv /uv /usr/local/bin/uv
COPY pyproject.toml uv.lock ./
RUN uv sync --locked --no-dev --no-install-project
COPY src ./src
RUN uv sync --locked --no-dev --no-editable
COPY alembic.ini ./
COPY migrations ./migrations
COPY --from=web /web/dist ./frontend/dist
ARG APP_VERSION=local
ENV APP_VERSION=$APP_VERSION
USER cavilia
EXPOSE 7781
CMD ["sh", "-c", "alembic upgrade head && exec uvicorn cavilia.main:app --host 0.0.0.0 --port 7781 --no-access-log"]
