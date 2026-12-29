FROM --platform=$BUILDPLATFORM node:24-bookworm-slim AS web
WORKDIR /web
COPY frontend/package*.json ./
RUN --mount=type=cache,target=/root/.npm npm ci
COPY frontend/ ./
RUN npm run build

FROM ghcr.io/astral-sh/uv:0.13.13 AS uv

# Cavilia only runs ffprobe, but Debian's ffmpeg package adds over 450 MB of codecs and graphics
# libraries. Build that tool alone from the same source. All demuxers stay in: without them, some
# unsupported files are mistaken for audio instead of being rejected. Opus needs swresample, or
# configure silently drops its decoder. ffprobe only decodes the start of a file, so skipping
# optimizations saves build time without slowing down uploads.
FROM python:3.13-slim-bookworm AS ffprobe
WORKDIR /build
RUN sed -i 's/^Types: deb$/& deb-src/' /etc/apt/sources.list.d/debian.sources \
    && apt-get update \
    && apt-get install -y --no-install-recommends dpkg-dev gcc libbz2-dev libc6-dev make zlib1g-dev \
    && apt-get source ffmpeg \
    && cd ffmpeg-*/ \
    && ./configure --toolchain=hardened --disable-asm --disable-debug --disable-optimizations \
        --disable-autodetect --enable-bzlib --enable-zlib --disable-network \
        --disable-all --enable-ffprobe --enable-avcodec --enable-avformat --enable-swresample \
        --enable-protocol=file --enable-demuxers --enable-parsers \
        --enable-decoder='aac*,ac3*,adpcm_*,alac,als,amr*,atrac*,cook,dca,eac3,flac,g72*,gsm*,ilbc,mace*,mlp,mp1*,mp2*,mp3*,opus,pcm_*,qcelp,qdm*,ra_*,sipr,sonic,speex,truehd,truespeech,tta,vorbis,wavpack,wma*' \
    && make -j"$(nproc)" ffprobe \
    && install -D -t /out/usr/local/bin ffprobe \
    && install -D -m 644 -t /out/usr/share/doc/ffmpeg debian/copyright \
    && rm -rf /build/* /var/lib/apt/lists/*

FROM ffprobe AS dependencies
WORKDIR /app
COPY pyproject.toml uv.lock ./
# Some wheels include debug symbols, which are never loaded but take up 40% of the environment.
RUN --mount=from=uv,source=/uv,target=/usr/local/bin/uv \
    uv sync --locked --no-dev --no-install-project --no-cache \
    && find .venv -name '*.so' -exec strip --strip-debug {} +

FROM python:3.13-slim-bookworm
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 PATH="/app/.venv/bin:$PATH"
WORKDIR /app
RUN useradd -m -u 10001 cavilia && mkdir -p /app/data/audio && chown -R cavilia /app/data
COPY --from=ffprobe /out /
COPY --from=dependencies /app/.venv ./.venv
COPY pyproject.toml uv.lock ./
COPY src ./src
RUN --mount=from=uv,source=/uv,target=/usr/local/bin/uv \
    uv sync --locked --no-dev --no-editable --no-cache
COPY alembic.ini ./
COPY migrations ./migrations
COPY --from=web /web/dist ./frontend/dist
ARG APP_VERSION=local
ENV APP_VERSION=$APP_VERSION
USER cavilia
EXPOSE 7781
CMD ["sh", "-c", "alembic upgrade head && exec uvicorn cavilia.main:app --host 0.0.0.0 --port 7781 --no-access-log"]
