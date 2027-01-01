# Developing Cavilia

The backend lives in `src/cavilia`, migrations in `migrations`, and the React client in `frontend`. Use Python 3.15, uv, Node.js 26, FFmpeg (including `ffprobe`) and PostgreSQL 18. Start with a local copy of `.env.example` named `.env` and fill in the two secrets described in the [README](../README.md).

## Local development

Use a dedicated database, with `POSTGRES_HOST`, `POSTGRES_PORT`, `POSTGRES_USER`, `POSTGRES_PASSWORD` and `POSTGRES_DB` matching the local server. The defaults outside Compose are `127.0.0.1`, `5432`, `cavilia` and `cavilia` for host, port, user and database. The database inside the production Compose stack is deliberately not published to the host.

```sh
uv sync --locked
uv run alembic upgrade head
uv run uvicorn cavilia.main:app --port 7781 --reload --no-access-log
```

In another terminal:

```sh
cd frontend
npm ci
npm run dev
```

Vite proxies `/api` and `/health` to the local API. For Google and invitation testing set `PUBLIC_URL` to the browser origin. To use a single origin without Vite, run `npm run build` in `frontend` and open the backend port. The backend serves `frontend/dist` from the repository root.

## Data flow

The browser sends a UUID with each text or binary audio capture. Retrying a request with that UUID returns the original row for that user. Authenticated writes use the session cookie and the `X-Cavilia: 1` header. The API does not enable cross-origin access. Original files are stored under `AUDIO_DIR` (default `data/audio`), never in the static tree.

### Local authentication

Migration `0009` adds `login_limits`, `account_links` and `users.password_version`. `POST /api/auth/login` normalizes the username, locks the account through session creation and checks the current wait before using Argon2. Failures five and up return `429 login_limited` with `Retry-After` in seconds (60, 120, 240, 480, then 900). Attempts during a wait do not extend it. A success clears the matching counter; failures expire after an idle hour. Unknown names use bounded, keyed buckets separate from accounts. Unknown names and Google-only accounts still perform a dummy password check. Each process admits six login checks and runs at most two Argon2 operations at once.

The signed `cavilia_device` cookie lasts 30 days and survives logout. It selects an independent failure counter for that account and password version; it is **not** a session. `PUT /api/auth/password`, `POST /api/auth/email` and `POST /api/admin/users/{id}/password-reset` require the acting user's current password with the same limits. A password change rotates the current session. A reset, including `python -m cavilia.reset_admin`, creates no session. Both revoke prior sessions, device recognition, limits and account links for that user.

`User.email` contains only verified addresses. A new address stays on the pending verification link until `POST /api/auth/email/verify`. `POST /api/auth/password/forgot` requires ready SMTP and returns 204 before looking up the username or email and delivering in the background. Resends are limited per account (five minutes for recovery, one for verification). SMTP failures leave the link inactive. Administrators can generate a manual link only if SMTP isn't ready or the local account has no address. Accounts without a local password have `has_password: false` and cannot acquire one through recovery.

Use `PUBLIC_URL` for `/reset-password#…` and `/verify-email#…`. The client removes the fragment from history and only submits the token after explicit confirmation. Store the digest, not the token. A new link replaces the previous one for that purpose. Both expire after 30 minutes; consumption rechecks the link under the user lock and commits with the change. Email and manual recovery use the same `POST /api/auth/password/reset` endpoint.

### Quick capture and PWA launch

After `GET /api/auth/status`, `main.tsx` renders `/capture` and `/capture/write` without loading the workspace bundle or fetching its lists. Older `/capture/record` shortcuts redirect to `/capture`, including offline. These routes share the inbox composer's recorder, upload limit and request ID handling. On success they evict the account's inactive workspace query; the next visit to the workspace fetches fresh data. Opening Quick capture is not a microphone gesture. Regular tabs and the MSW demo keep drafts and recordings in memory only.

`/?launch=pwa` is the manifest entry point. Online, only standalone launches consult the account's local **Start in Quick capture** switch; `/` always means Inbox. Replace the launch entry rather than adding a history step. Existing Quick capture and recorder preferences count as enabled. All other values open Inbox. The client clears the old last-screen preference and saved path for the signed-in account and no longer tracks navigation. Google sign-in can carry a single allowed capture or launch destination through the redirect in tab storage; account links and authentication errors take precedence.

### Offline capture

The production build injects a versioned list of public entry files into `/sw.js`. Precache only that list, without credentials. Never cache authenticated responses, request bodies, API routes, visited URLs or account links. Navigation prefers the network. If the server cannot be reached, eligible pages can load the public shell. Only the installed app may use the minimal local profile (account ID, language and last verified audio limit) to show Quick capture without a session response. It is not an authenticated session. An explicit anonymous response, sign-out or change of account revokes the previous local access, including across windows sharing the session.

`captureStore.ts` stores metadata and content separately in IndexedDB by account and UUID. Read audio into an `ArrayBuffer` before starting the transaction and keep its MIME type; WebKit can reject direct `Blob` writes. Wait for the transaction to commit before acknowledging a local save. Only explicit submission promotes a draft to the upload queue.

Retrying an unchanged upload must keep its UUID, including after an interrupted response. Revalidate the session before draining; send the original owner's numeric ID in `X-Cavilia-Account` on text and audio POSTs. The optional header never grants access: an account mismatch returns `409 account_changed` before saving. Retry temporary failures with backoff, not a deleted original (`410`) or invalid audio. Delete the local copy only on confirmation or explicit discard.

Exercise offline startup with the **production build** and the isolated `local` Playwright project described below. The demo worker is not a substitute. Simulate standalone display, disconnect the browser context, reload from the icon URL, then reconnect. Check both an unsent draft and an explicitly queued upload, and verify that no authenticated URLs appear in the shell cache. See [Capture offline](../README.md#capture-offline) for the device walkthrough.

### Workspace

Migration `0006` leaves existing accounts out of automatic onboarding. For new accounts, `GET /api/auth/status` returns `onboarding_pending` until the inbox calls `POST /api/onboarding/start`. Only the first caller receives `true`, even across devices. The practice content stays in the dialog, separate from workspace data. Replaying the guide from Settings doesn't reset the flag or the account's release notes.

`GET /api/backlogs` applies the account's saved order only to currently visible backlogs, then appends unranked ones by ID. `PUT /api/backlogs/order` takes `{"ids": [...]}` with every visible backlog exactly once, including read-only memberships. If the set has changed, the client refreshes the list after a 409. Reordering never edits a backlog or its members.

`DELETE /api/backlogs/{id}` returns 204 for the owner and 404 for other accounts or missing backlogs. In one transaction it removes memberships, saved views and only the deleted grant from pending invitations. Assigned notes become private to their respective authors, without column, board position or reviews. Active notes reappear in each author's inbox; archived notes remain archived. Suggestions for the deleted backlog are cleared. Original captures and their links are unchanged. Invitation acceptance locks the affected backlogs in ID order before locking the invitation, so deletion can safely prune grants.

Pulling down from the top of a mobile page refetches the active workspace, session and administration queries. It doesn't reload the document, reset draft filters, or replace background polling. The gesture's loading indicator is independent of periodic refreshes.

Each backlog's `saved_view` belongs to the current account, including readers. `PUT /api/backlogs/{id}/view` replaces it; `DELETE` removes it. Migration `0007` converts an earlier `kind` or `tag` to a single selection and nulls to empty lists, with `kind_mode` set to `include` and no status restriction. Example request:

```json
{
  "board": true,
  "sort_by": "title",
  "direction": "asc",
  "column_ids": ["todo", "doing"],
  "kinds": ["bug", "reminder"],
  "kind_mode": "exclude",
  "tags": ["paper", "design"]
}
```

Selections must be unique within a group. Empty groups have no effect. The example shows notes in either selected column, of neither excluded type, with at least one selected tag. `include` accepts any selected type. Column IDs are local to the backlog; saving a stale ID returns `409 invalid_column`. Removing a column also removes its ID from each affected preference. Renaming a column preserves its ID.

The client combines active groups with AND, counts each group once, and filters before sorting without changing the chronological order of `GET /api/notes`. Search text is never saved. Inbox, All notes and Archive have temporary type and tag filters but no column filter. In Inbox, applying either group hides captures without a classified note.

Board positions are shared. `PUT /api/notes/{id}/position` takes `backlog_id`, `from_column_id`, `column_id`, `anchor_id` and `side` (`before` or `after`). A null anchor means the start or end of the destination column. The server locks the backlog and ranks the whole active column, including cards hidden by filters. A stale source or anchor returns 409. Unranked cards come first, newest first, followed by `board_position` ascending. Reordering alone changes neither `updated_at` nor review state. Editing a card's destination or archiving it clears its old rank.

Mount the existing audio volume at `AUDIO_DIR` before upgrading to migration `0002`. It reads file metadata once to fill `audio_bytes` for existing originals. Unavailable files produce a warning and keep a null size. New uploads store the byte count from the request stream, and deleting the original clears it. Listing captures never needs to read the files.

The worker claims rows with `FOR UPDATE SKIP LOCKED`. It releases the transaction before contacting any provider. An expiring lease and an attempt ID allow recovery after interruption and prevent stale jobs from applying results. Transcription commits independently of classification. Suggestions are validated against current access and visibility before saving. A note without a backlog is a private proposal; marking a note reviewed is per user, not a board transition.

`GET /api/admin/users` and the signed-in account in `GET /api/auth/status` include `ai_quota`. Administrators set both limits with `PUT /api/admin/users/{id}/ai-quota`, for example `{"classification_limit_usd":"1.50","transcription_limit_minutes":60}`. `null` is unlimited and `0` disables the service. Only `POST /api/admin/users/{id}/ai-quota/resume` clears a classification pause. It does not change the limits, the partial-usage indicators or the queue.

Migration `0005` starts monthly `ai_usage` totals without estimating past usage. The worker locks the account briefly before dispatch. It charges the entire audio duration in milliseconds, measured by `ffprobe` (packet timestamps when browser recordings have no duration metadata). Old recordings are measured on demand. A classification reserves one in-flight slot per owner. Its attempt ID identifies the UTC month to charge even if the original is deleted or the response crosses a month boundary. No transaction stays open during the network call.

Classification uses non-streaming Chat Completions. Read `X-OmniRoute-Response-Cost` or `X-LiteLLM-Response-Cost` as decimal USD, never the saved cache cost. A zero needs `X-OmniRoute-Cache-Hit: true`. Token counts come from `usage.prompt_tokens` and `usage.completion_tokens` or `X-OmniRoute-Tokens-In` and `X-OmniRoute-Tokens-Out`. Charge reported spend even if the suggestions fail validation. Missing charges, including lost responses and expired reservations, mark the month partial and pause accounts with an active budget. No prompts, provider responses or credentials belong in usage records.

`DELETE /api/captures/{id}` removes the private original. The `/audio` and `/transcript` suffixes remove just one part and return 409 while work is queued or running. Removing the last part clears the attempt ID, detaches notes and leaves a content-free row reserving the request UUID. Such rows are unavailable to private capture operations; replaying an upload against one returns 410 instead of recreating the original.

## Personal ZIP transfers

`POST /api/data/export` takes `{"include_audio":true,"include_collaborators":false}` (the defaults) and returns `application/zip`. It reads a consistent snapshot of the signed-in account. Only owned backlogs are exported, in sidebar order. A note must be visible and either authored by the account or explicitly included from one of its own backlogs. Only the account's originals, reviews and saved views travel with the notes. Removing a reference to a foreign backlog also clears its board and review state.

`manifest.json` contains `format: "cavilia"`, `format_version: 1`, informational `app_version` and `exported_at`, export `options`, and arrays of `backlogs`, `captures` and `notes`. IDs are local to the file. Each optional recording is an `audio/<capture id>.<extension>` entry. Both the ZIP and the sum of unpacked entries must fit `MAX_TRANSFER_MB`; the manifest is limited to 32 MB and the archive to 10,000 recordings, each within `MAX_AUDIO_MB`.

`POST /api/data/import` takes the raw ZIP, not multipart data. The browser reads only the directory and manifest before confirmation. The server independently validates the complete file, checks each recording with `ffprobe`, and maps references only to new rows. Migration `0008` records `(user_id, digest)` in the import transaction; even concurrent retries of identical bytes return `409 already_imported` after the first commit. Imports create no grants or AI jobs. `imported_from_shared` keeps collaborative content out of automatic filing and tag reuse without skipping the new owner's first-share warning.

**Evolving the format:** the ZIP version is not the release tag or Alembic revision. Keep `tests/fixtures/transfer-v1.json` unchanged. For a format change, add a reader and fixture for the new version in `transfer_format.py` and the browser reader in `frontend/src/transfer.ts`. Normalize older versions to the current import model before writing, update the demo writer, and test all previous fixtures. Only emit the latest version. Check the header before interpreting version-specific fields: newer files return `422 newer_transfer`, malformed or unknown files `422 invalid_transfer`, and size violations `413`.

## Checking changes

Use a dedicated disposable database named **`cavilia_test`**. Tests truncate the tables in this database. Set `POSTGRES_DB=cavilia_test` and the matching database connection variables before running:

```sh
uv run alembic upgrade head
uv run alembic check
uv run ruff check src tests scripts migrations
uv run ruff format --check src tests scripts migrations
uv run mypy src scripts
uv run pytest
uv run python scripts/export_api.py
```

After model changes create and review a migration with `uv run alembic revision --autogenerate -m "description"`. Regenerate and commit both API artifacts after API changes.

```sh
cd frontend
npm run api
npm run lint
npm test
npm run build
npm run build:demo
npx playwright install chromium webkit
npm run test:e2e
npm run screenshots
```

The default browser suite uses the static demo. For the real first-run and recording test, serve the production build on `127.0.0.1:7782` with an empty **test-only** database, optional services disabled and no real data. Set `CAVILIA_E2E=1` and run `npm run test:e2e -- --project=local`. This creates a test administrator, backlog and recording using a simulated microphone, then uploads a sample of every supported audio format. Never point it at the review or production installation.

The Docker image doesn't include the `ffmpeg` command. It has only `ffprobe`, compiled in the `Dockerfile` from Debian's source with the parts needed to identify audio. The backend tests use the full FFmpeg installed on your machine or CI runner, so run the browser test above against the image after changing how audio is inspected.

`npm run icons` rasterizes the original `public/cavilia.svg`. `npm run screenshots` starts its own loopback preview of `dist-demo` and updates `docs/screenshots` using only synthetic data.

## Languages

`Locale` in `src/cavilia/models.py` is shared by accounts, profiles and invitations. The client takes the type from the generated API. Before sign-in it uses the browser's primary language (English if unsupported); the account preference takes precedence after sign-in.

Add UI messages to all four catalogs in `frontend/src/locales`. `en.ts` defines the keys and function signatures. Use `useLocale()` in components and `messages[locale]` elsewhere. Translate whole phrases, including action prompts, and pass variables as arguments. Use *du* in German and *vous* in French. Keep sample content in `frontend/src/demo/examples.ts` and invitation email copy in `src/cavilia/invitations.py`. Never translate user content or custom column names.

## What's new and releases

For a user-visible change add `frontend/src/whatsNew/notes/YYYY-MM-DD-short-slug.json`:

```json
{
  "type": "improved",
  "audience": "all",
  "en": { "title": "Short title", "body": "What changed for the user." },
  "es": { "title": "Título breve", "body": "Qué ha cambiado para el usuario." },
  "de": { "title": "Kurzer Titel", "body": "Was sich für dich geändert hat." },
  "fr": { "title": "Titre court", "body": "Ce qui a changé pour vous." }
}
```

Types are `new`, `improved` and `fixed`. Audiences are `all` and `admin`. The filename is the stable read identifier. Don't rename published entries. On first use, visible identifiers are recorded silently. Closing the updates dialog unions the displayed identifiers with those already read across devices.

CI runs for pull requests to `main`, on demand and as a reusable workflow. Its `application` job fails unless every other job succeeds, and it's the only check that `main` requires. Configure `DOCKER_USERNAME` and `DOCKER_PASSWORD` as repository Actions secrets. Use a Docker Hub access token with push access to `drdonoso/cavilia` for `DOCKER_PASSWORD`. A qualifying push to `main` or manual run on `main` runs CI before publishing `linux/amd64` and `linux/arm64` images. The publishing job is restricted to the upstream repository.

Pull requests build and test only the amd64 image. Releases and manual CI runs also build and test arm64 on a native runner. Each architecture has its own GitHub Actions cache scope. The publishing job assembles both images from those tested layers instead of building them again.

Tags are UTC `YYYYMMDD`, then `.02`, `.03` and so on. The identical tag is embedded in the image and used for the GitHub Release. `scripts/release.py` collects new English entries since the previous tag; GitHub adds generated change notes. Publishing does not update a server or deploy the Cloudflare demo.

## Dependencies and security checks

- **Dependabot** proposes updates every Monday, once a release is ten days old (the `node` and `python` images don't wait). Minor and patch updates are grouped, and each major update gets its own pull request. It doesn't track the versions in the workflows: when the `node`, `python` or `uv` image changes in the `Dockerfile`, update them in `ci.yml`, `docker-deploy.yml` and this guide. Upgrade PostgreSQL by hand, because a new major version can't open the existing data.
- **Dependency review** fails a pull request that adds a dependency with a known vulnerability, moderate or worse, or under the GPL, LGPL, AGPL or SSPL.
- **CodeQL** analyzes the Python code, the TypeScript code and the workflows on every pull request, on `main` and once a week. Results appear under **Security → Code scanning**.
- **Lockfiles** must resolve from PyPI and `registry.npmjs.org`. CI rejects any other registry, such as a company mirror.
- **Actions** are pinned to a commit, with the version in a comment. Dependabot updates both.
