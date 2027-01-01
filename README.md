<div align="center">
  <img src="frontend/public/cavilia.svg" alt="" width="82">
  <h1>Cavilia</h1>
  <p><strong>Catch the idea. Pick up the thread.</strong></p>
  <p>A self-hosted, private inbox for voice and text, with shared backlogs when you need them.</p>

[![CI](https://github.com/DrDonoso/cavilia/actions/workflows/ci.yml/badge.svg)](https://github.com/DrDonoso/cavilia/actions/workflows/ci.yml)
[![Publish](https://github.com/DrDonoso/cavilia/actions/workflows/docker-deploy.yml/badge.svg)](https://github.com/DrDonoso/cavilia/actions/workflows/docker-deploy.yml)
[![Docker Hub](https://img.shields.io/badge/Docker%20Hub-drdonoso%2Fcavilia-2496ed?logo=docker&logoColor=white)](https://hub.docker.com/r/drdonoso/cavilia)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

**[Try the live demo →](https://demo.cavilia.drdonoso.com)** It runs entirely in your browser with sample content.

[Install](#install-with-docker-compose) · [Screenshots](#screenshots) · [Static demo](#static-demo) · [Releases](https://github.com/DrDonoso/cavilia/releases)
</div>

![Private inbox with a voice and text composer and ideas to review](docs/screenshots/inbox.png)

*Screenshots use fictional content from the browser-only demo. Fresh installations start empty.*

## Contents

- [Why Cavilia?](#why-cavilia)
- [Features](#features) and [screenshots](#screenshots)
- [Architecture](#architecture)
- [Install with Docker Compose](#install-with-docker-compose)
- [Optional services](#optional-services) and [local transcription with Speaches](#local-transcription-with-speaches)
- [Install on a phone](#install-on-a-phone)
- [Updates and backups](#updates-and-backups)
- [Static demo](#static-demo)
- [Development](#development) and [contributing](#contributing)
- [Privacy and security](#privacy-and-security) and [license](#license)

## Why Cavilia?

“Buy batteries for the hallway sensor. Ask the studio about a new cover. Find that article about gardens.”

Capture it once instead of deciding where each thought belongs while you're out. With transcription and classification enabled, Cavilia turns that recording into separate, editable ideas. A clear match can go straight into a private backlog. A suggestion for a shared space stays in your inbox until you confirm exactly what to share. You can also do all of this by hand without an AI provider.

## Features

- **Try it in three clicks.** New accounts get a guided practice run in the inbox. Send an example idea, organize it and try saving it to a sample backlog. Nothing is saved or shared, and the guide doesn't use AI or your microphone. Skip it at any step or choose **Settings → Help and version → Replay guide** to start again.
- **Capture now, review later.** Type, record in the foreground or upload audio. Check the recording size against the upload limit and listen before sending. The server saves the original first. Inbox and Originals show its size and label each active stage: queued (gray), transcribing (blue) or processing ideas (violet).
- **Quick capture.** Open **Quick capture** from the sidebar or a [phone shortcut](#install-on-a-phone) to record, write or attach audio without loading the workspace. After sending, stay ready for the next idea or choose **View inbox**. The **+ Capture** button still opens a dialog over your current page.
- **Organize without committing.** Search across permitted notes and originals, and archive or restore notes. Reviewing an idea doesn't change its board status.
- **Put your backlogs in order.** Press and hold a backlog in the sidebar, then drag it up or down with your mouse or finger. Your order follows your account across devices, including backlogs shared with you. It doesn't change anyone else's list. New backlogs appear at the end.
- **Quick actions.** Right-click, press Shift+F10 or touch and hold a capture, note, board card, or backlog you own. In the mobile sidebar, release without dragging to open the actions. They’re also available in search results. On mobile they open in a bottom sheet.
- **Pull to refresh.** At the top of a mobile page, pull down and release when prompted to check for changes. The spinner stays visible while Cavilia updates the data, without reloading the page or clearing drafts and filters. This also works in Settings and Administration.
- **Swipe on touchscreens.** In lists and search results, swipe a note or capture right to mark it reviewed, open the editor or restore it. Swipe left to archive a note, discard a proposal or delete an original. Swipe partway to reveal a button, or keep going and release when prompted. Discarding and deleting still require confirmation.
- **Combine filters.** In Inbox, All notes, Archive and backlogs, include or exclude several note types and select tags to match **any** of them. In a backlog, you can also select multiple statuses. The board shows only those columns, with the same colors as in the list. Notes must match every active group. The badge counts groups, not individual selections.
- **Sort and save your view.** Sort a backlog list either way by title, type, status, first tag, creation date, last modification, review status or content. **Save view** remembers your List or Board tab, sort, statuses, types and tags for that backlog across devices. Searches stay temporary. You can replace or delete the saved view.
- **Arrange cards together.** Owners and editors can drag a card within a column or to a specific spot in another column. On touchscreens, hold before dragging, or release without moving to open the **Move up** and **Move down** actions. The board order is shared and saved on drop, independently of each person's list.
- **Manage a backlog.** Tap **⋯** on a backlog you own to **Edit** its name, color and description, **Share** it with members, or **Delete** it after confirmation. The menu won’t open the keyboard. Under **Edit → Columns** you can customize the board. Deleting a backlog removes access for everyone but keeps each author’s notes private: active notes return to their inbox, archived notes stay in their archive, and originals are untouched.
- **Share deliberately.** Owners manage members and columns. Editors can change notes. Readers can view them. Sharing a backlog includes existing and archived notes, never the private source recording.
- **Take your data with you.** Use **Settings → My data** to [export or import a Cavilia ZIP](#move-your-data-between-accounts). Choose whether to include recordings and collaborators’ notes. Review the contents before adding private copies.
- **Use your own accounts.** Local passwords with sign-in limits and recovery, optional email invitations and optional Google sign-in. No public registration.
- **Manage AI usage.** Set a monthly classification budget in USD and a separate transcription allowance in minutes for each account. Everyone can check their own usage in **Settings → Capture and AI**.
- **Continue on another device.** Install the web app on iOS or Android. Cavilia detects English, Spanish, German or French from your browser before sign-in and defaults to English. Choose **Settings → Account → Language** to change it. Your preference and read release notes follow your account.

## Screenshots

![A board showing the same notes organized into editable status columns](docs/screenshots/board.png)

| Review before sharing | Manage access to a backlog |
| --- | --- |
| ![Suggested note with the publication confirmation unchecked](docs/screenshots/review.png) | ![Member roles and sharing by username](docs/screenshots/sharing.png) |

<p align="center">
  <img src="docs/screenshots/mobile-inbox.png" width="310" alt="Spanish mobile inbox">
  &nbsp;
  <img src="docs/screenshots/mobile-review.png" width="310" alt="Reviewing a suggested note on a phone">
</p>

## Architecture

```mermaid
flowchart LR
  browser["Browser / installed PWA"] --> app["Cavilia · FastAPI + React"]
  app --> db[("PostgreSQL · accounts, notes, jobs")]
  app --> audio[("Private audio volume")]
  app -. optional .-> speech["Transcription"]
  app -. optional .-> model["Classification"]
  app -. optional .-> auth["SMTP / Google"]
```

One application image serves the UI and API. PostgreSQL is internal to the Compose network. A worker in the application claims durable jobs in PostgreSQL; no message broker is required. The two AI services are independent, and neither is contacted by default.

## Install with Docker Compose

You need Docker with Compose v2 or newer. The default configuration uses the published `drdonoso/cavilia:latest` image for amd64 or arm64. You can also [build it from source](#build-from-source).

### 1. Get the configuration

In a **new** directory:

```sh
mkdir cavilia && cd cavilia
curl -fsSLO https://raw.githubusercontent.com/DrDonoso/cavilia/main/docker-compose.yml
curl -fsSL https://raw.githubusercontent.com/DrDonoso/cavilia/main/.env.example -o .env
```

For Dockge, use `compose.yaml` and `.env` in the same stack directory. No additional Compose file is required for the optional transcription service.

### 2. Set two secrets

Edit `.env`. Set **`POSTGRES_PASSWORD`** and **`SECRET_KEY`** to different, long random values. Run `openssl rand -hex 32` separately for each. Keep these values private. The application requires a secret key of at least 32 characters.

| Variable | Default | Purpose |
| --- | --- | --- |
| `PUBLIC_URL` | `http://localhost:7781` | Exact public origin, including scheme and any nonstandard port, without a path. Used for invitation, verification and recovery links, secure cookies and Google. |
| `CAVILIA_PORT` | `7781` | Published port on the host. Update `PUBLIC_URL` if you change it. |
| `MAX_AUDIO_MB` | `25` | Maximum size of each recording in decimal MB, including recordings in a ZIP. |
| `MAX_TRANSFER_MB` | `1000` | Maximum size of a personal ZIP and its unpacked contents in decimal MB. |
| `CAVILIA_TAG` | `latest` | Set a specific release tag to pin the image. |

### 3. Start and create the administrator

```sh
docker compose up -d
docker compose ps
```

Open [http://localhost:7781](http://localhost:7781) or your configured origin. **Keep the instance inaccessible to untrusted visitors until you finish setup.** The first person to complete the wizard creates the administrator. Database migrations run at startup. Check `/health` or `docker compose logs app` if the page isn't ready.

The administrator has a private inbox like everyone else, not automatic access to other people's content. Under **Administration**, create local accounts with a username and password. No email address is required. From a backlog, choose **Share**, enter an existing username, and select a role. On first sharing, review the visibility warning. Backlogs that have been shared are no longer automatic filing destinations, even if all members later leave.

### Build from source

From a checkout, create `.env` from `.env.example` and configure it as above. The local override uses Docker Compose's `!reset` tag. On a host with a recent Compose version, npm, PyPI, Docker registry and Hugging Face access:

```sh
docker compose -f docker-compose.yml -f docker-compose.local.yml up -d --build
```

The local override starts Speaches on CPU and points Cavilia at it instead of using the `TRANSCRIPTION_*` values in `.env`. On first startup, Speaches downloads `Systran/faster-whisper-small` into the `speaches-models` volume. Cavilia waits for Speaches to be ready. Keep both `-f` flags on subsequent Compose commands for this setup.

## Optional services

Configure services **only in the environment**. Leave a complete section empty to disable it. After changes, run `docker compose up -d --force-recreate app`. Administration shows whether each section is configured, not whether a remote provider is reachable.

### Email invitations

Set `SMTP_HOST`, `SMTP_PORT`, `SMTP_FROM` and `SMTP_SECURITY` (`starttls` by default, `tls` for implicit TLS or `plain` for a trusted local relay). Set `SMTP_USERNAME` and `SMTP_PASSWORD` together if the server requires authentication.

Only the administrator can invite a new person. They can grant access to backlogs they own when sending the invitation. Other owners can add the person by username after registration. Links expire after seven days, work once and can be revoked. Resending replaces the previous link. Failed deliveries stay visible for retry. Without SMTP, use **Add user**.

### Passwords and recovery

After five failed password attempts, Cavilia asks you to wait one minute. Further failures increase the wait to 2, 4, 8 and at most 15 minutes. New browsers share the account's limit. A browser where you previously signed in with a password has its own counter. Waiting does not sign you out or prevent Google sign-in.

In **Settings → Account**, use **Change password** with your current password to stay signed in here and sign out other devices. If SMTP is configured, use **Add email** to verify a recovery address for a local account, including the first administrator. An accepted invitation or linked Google account already supplies a verified address.

- **With SMTP:** select **Forgot your password?** at sign-in and enter a username or email. Only local accounts with a verified address receive mail. The confirmation is the same for everyone. Check your spam folder and wait five minutes before requesting another link.
- **Without SMTP, or without a verified address:** ask the administrator to open **Administration → Accounts → Reset password**, confirm their own password and share the link privately after verifying your identity. The sign-in page hides the email option when SMTP is off or incomplete.

Recovery links work once and expire in 30 minutes. A new link replaces the previous one. Requesting a link does not change the password or close any sessions. Completing a reset signs out all devices and clears the wait. Google-only accounts continue to use Google.

If the administrator cannot sign in or receive mail, the server operator can run this from the Compose directory in an interactive terminal:

```sh
docker compose exec app python -m cavilia.reset_admin
```

Enter the new password twice when prompted. The command only resets the local administrator and revokes that account's sessions and recovery links. Never put a password on the command line.

### Google sign-in

In [Google Auth Platform](https://console.cloud.google.com/auth/clients), select your project, configure **Branding** and **Audience** and add test users if the app is in testing. Under **Clients → Create client**, choose **Web application**. Register **`<PUBLIC_URL>/api/auth/google/callback`** as an authorized redirect URI, replacing `<PUBLIC_URL>` with the exact HTTPS origin, without a trailing slash. Save the client ID and client secret as `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` in the server's `.env`. Recreate the `app` service. Cavilia only requests `openid` and `email`.

Sign in locally first and choose **Settings → Account → Link Google**, or use an invitation with the same Google-verified email address. An email match alone never grants access to an existing account. Keep a local administrator login available.

### Voice and text processing

Use local or hosted services with OpenAI-compatible endpoints. Include the API prefix (typically `/v1`) in each base URL, **not** the operation path. Addresses must be reachable from the application container; `localhost` inside it means the container itself.

| Service | Required when enabled | Optional | API |
| --- | --- | --- | --- |
| Speech to text | `TRANSCRIPTION_BASE_URL`, `TRANSCRIPTION_MODEL` | `TRANSCRIPTION_API_KEY` | `POST /audio/transcriptions` |
| Idea classification | `CLASSIFICATION_BASE_URL`, `CLASSIFICATION_MODEL` | `CLASSIFICATION_API_KEY` | `POST /chat/completions`, JSON object response |

Supported audio containers include M4A/MP4, WebM, WAV, MP3, Ogg and FLAC. An upload must contain a single audio stream. Individual providers may support fewer formats. With transcription alone, the transcript is ready for manual review. With classification alone, written captures can be organized automatically. After a provider failure, retry the failed stage or organize the capture manually.

In **Originals**, expand a capture or use quick actions to delete just the recording, just the transcript, or the entire original (including typed text). Deleting a transcript does not automatically transcribe the recording again. During processing only full deletion is available: pending results are discarded, but requests already sent to a provider cannot be recalled. Deletion is permanent and does **not** remove existing notes or proposals, which may contain copies of the text. Removing a capture from the inbox alone keeps its original.

#### Monthly AI quotas

Open **Administration → Accounts → Quotas** to edit an account, including your own. Leave either field blank for unlimited use (the default), or enter `0` to turn that service off for the account. Usage starts when this feature is installed and resets on the first day of each month (UTC). Editing a limit or deleting an original does not erase usage. Administrators see totals, not other people's private content.

- **Classification:** Cavilia uses the USD amount reported for each response, not a request count or a local price list. [OmniRoute](https://github.com/cheaper-inference/OmniRoute/blob/v3.8.56/docs/reference/API_REFERENCE.md#L181-L183) and [LiteLLM](https://docs.litellm.ai/docs/proxy/response_headers) can supply it. The proxy's price may differ from the final invoice. Input and output tokens are informational. The last call can exceed the remaining budget because its cost is known only after it returns.
- **Transcription:** the server measures each recording before sending it and counts its duration, including retries. If the whole recording does not fit, or its duration cannot be measured with a limit in place, Cavilia saves the audio without sending it. A classification retry reuses an existing transcript.

With a classification budget, a missing or invalid cost or an unexplained zero pauses further classifications for that account. An identified OmniRoute cache hit at zero cost is fine. Check the provider's pricing for the actual model, then select **Resume** in Administration. This keeps the known spend marked as partial and does not reset the budget. For providers without cost reporting, leave the USD field blank.

You can still capture and organize manually. Use **Retry** on a saved original when there is enough allowance. A renewal, a budget increase or **Resume** never resends captures automatically.

#### Local transcription with Speaches

[Speaches](https://speaches.ai/usage/speech-to-text/) can transcribe recordings on your server's CPU without a GPU, API key or LLM. The [source build](#build-from-source) starts it automatically. The published-image Compose file includes the same service behind the optional `transcription` profile. Speaches is only available on the Compose network and doesn't publish a host port.

Set these values in your existing `.env`. Leave `CLASSIFICATION_*` empty if you don't want to send transcripts to a classifier.

```dotenv
COMPOSE_PROFILES=transcription
TRANSCRIPTION_BASE_URL=http://speaches:8000/v1
TRANSCRIPTION_MODEL=Systran/faster-whisper-small
TRANSCRIPTION_API_KEY=
```

```sh
docker compose up -d
docker compose logs -f speaches
```

On first start, Speaches downloads the multilingual Whisper model from Hugging Face and caches it in the `speaches-models` volume. Wait for `Application startup complete` before sending a recording. Press Ctrl+C to exit the logs.

To switch back, run `docker compose stop speaches`, remove `COMPOSE_PROFILES=transcription` from `.env`, clear `TRANSCRIPTION_*` or set your hosted provider's values, then run `docker compose up -d` again.

## Install on a phone

Expose the application through a trusted **HTTPS** reverse proxy and set `PUBLIC_URL` accordingly. Forward the entire origin, including `/api`. Allow `MAX_AUDIO_MB` for recordings and `MAX_TRANSFER_MB` for `/api/data/import`. Allow enough time and temporary disk space for the ZIP and its extracted recordings. Do not expose PostgreSQL.

- **iPhone or iPad:** open in Safari, choose **Share → Add to Home Screen** and open as a web app.
- **Android:** open in Chrome and choose **Install app** or **Add to Home screen**.

Grant microphone access when recording. If recording isn't available, select a file or type instead. **Keep Cavilia in the foreground.** While you record, Cavilia asks the device to keep the screen on. If the device can't do this, for example in battery saver mode, you'll see a warning and recording will continue. Locking the screen yourself or switching apps can still interrupt the recording.

If recording stops unexpectedly, you can listen to any audio Cavilia recovers and decide whether to send or discard it. Stopping the recorder never sends the recording.

The installed app opens **Inbox** by default. To go straight to **Quick capture**, open the app from its icon and turn on **Settings → Capture and AI → Start in Quick capture**. This switch applies to your account on this device, not to regular browser tabs. Resuming an already open app leaves you where you were.

**Does an older iPhone or iPad icon ignore the start switch?** Older icons can keep the previous launch URL. Only in that case, save any drafts elsewhere and confirm pending uploads have reached the server before removing Cavilia from the Home Screen. Add it again from Safari using **Share → Add to Home Screen**. Set the switch inside the newly installed app, not in Safari. Offline capture itself doesn't require reinstallation.

On supported Android launchers, touch and hold the app icon for **Quick capture**, **Write an idea** or **Open inbox**. On iPhone or iPad, copy the corresponding link from **Settings → Capture and AI → App shortcuts** and use **Open URLs** in Apple Shortcuts. The link may open in your browser instead of the installed app. You can also bookmark `/capture` or `/capture/write` on your own origin. Opening Quick capture never turns on the microphone: tap to start, then stop and listen, discard or send.

### Capture offline

Open the **installed app** from its icon and sign in while online. The first time offline capture is ready for your account on this device, a brief message confirms it. **Offline** appears only when Cavilia loses its connection. If the server is unreachable, the app opens Quick capture instead of loading your workspace. Notes, backlogs, server originals and AI still need a connection. Regular browser tabs and the static demo keep unsent content in memory only.

1. Turn on airplane mode with Wi-Fi off. Write an idea, wait for **Draft saved on this device** and select **New capture**. Create another idea and select **Send capture**. Record or attach a short audio clip, review it and send it too.
2. Close and reopen the app while still offline. The editor starts empty. Open **On this device** to find one draft and two pending uploads. You can resume a draft, preview text or audio, retry an upload or delete the local copy. Deleting a local copy cannot recall an upload the server already received.
3. Reconnect with the app open, or open it again once online. Check **Originals** for the two uploads. Only captures you chose to send are uploaded, even if you lost the connection during a previous attempt. Your draft stays on the device. Don't rely on uploads while the app is closed.

**Use a trusted device.** The installed app automatically saves drafts in the inbox, the capture dialog and Quick capture, including finished recordings and selected audio files. They stay in this browser's site storage, not in server backups or ZIP exports. While offline, anyone opening the app can access the last active account's local captures. Signing out or detecting an expired session hides them until that account signs back in. A remote sign-out can't be detected offline. This is not password protection for the files on the device.

The normal per-capture limits apply. Cavilia doesn't expire local captures or set an additional storage limit. If saving fails, keep the editor open and free up space or send while online. The browser may reclaim storage, and clearing site data will erase unsent captures.

## Updates and backups

```sh
docker compose pull
docker compose up -d
```

Offline capture needs no new Compose service, volume or environment setting. Update the application image as usual (change `CAVILIA_TAG` if pinned). At the same HTTPS origin the installed app updates without reinstallation. Open it online; if an old version is still running, close all Cavilia windows and reopen it. Don't clear site data. Public app files and the upload queue use device storage. After reconnecting, the app checks the session and sends queued captures one at a time using the normal server storage and configured AI services.

The version at the bottom of the sidebar has a **green** dot when up to date, **orange** when a newer release is available, and **gray** while checking or when a comparison isn't possible. For tagged builds, the server checks the latest public GitHub Release without sending user or workspace data. It caches the result for an hour and retries failed checks after five minutes. Local builds and the static demo don't contact GitHub.

Select the version to open **What’s new** and browse changes by month. New accounts start with earlier release notes marked as read. Returning users see only unread entries, even when skipping releases. **Settings → Help and version** also shows the installed version and opens the same history.

### Move your data between accounts

1. Open **Settings → My data** and select **Download ZIP**. The ZIP includes the backlogs you own, their order, columns and your saved views, your accessible notes (including archived ones), text captures and transcripts. Your notes in someone else’s backlog become unassigned copies. Notes you can no longer access are not exported.
2. Recordings are included by default. Turn them off for a smaller ZIP: audio-only originals are omitted, but notes and transcripts remain. If a requested recording is missing, restore it or export without recordings. You can also opt in to other people’s notes in backlogs you own, **never their private originals**. Keep the ZIP safe: it is not encrypted.
3. Sign in to the destination account, select **Choose ZIP**, review the counts and select **Import copies**. The browser previews the file locally. Importing adds private copies without replacing data, restoring sharing, changing quotas or running AI. Unfinished captures are available for manual processing. The same file can only be imported once per account, even if renamed. Different exports can contain overlapping data.

Both the ZIP and its unpacked contents must fit the destination limits (1 GB by default, up to 10,000 recordings and a 32 MB manifest). Cavilia reads older export formats independently of the app version. If the format is newer than the installed reader, update Cavilia and retry. Invalid or unsupported files leave your workspace unchanged.

### Back up the entire installation

Personal ZIPs do not include accounts, passwords, sessions, invitations or server settings. For disaster recovery, keep a separate installation backup.

Back up `.env` securely, the `pgdata` database and the `audio` volume together. For example, using a POSIX shell in the Compose directory:

```sh
docker compose stop app
docker compose exec -T db pg_dump -U cavilia -d cavilia -Fc > cavilia.dump
docker compose run --rm -T --no-deps app tar -C /app/data -czf - . > audio.tar.gz
docker compose start app
```

To restore, use a **fresh Compose project with empty volumes**, the saved configuration and the same image tag. Wait for `db` to become healthy before restoring. Avoid restoring over a running installation.

```sh
docker compose up -d --wait db
docker compose exec -T db pg_restore --exit-on-error --no-owner -U cavilia -d cavilia < cavilia.dump
docker compose run --rm -T --no-deps app tar -C /app/data -xzf - < audio.tar.gz
docker compose up -d
```

## Static demo

The [live demo](https://demo.cavilia.drdonoso.com) uses the same React UI with MSW and in-memory fixtures. It opens a fictional account, simulates classification, transcription and invitations, and resets on reload. It needs **no backend, database or credentials**. Use sample content, not real personal information.

```sh
cd frontend
npm ci
npm run build:demo
npm run preview:demo
```

Open [http://127.0.0.1:4187](http://127.0.0.1:4187). Enter several ideas separated by semicolons or newlines. Use a backlog name to try a suggested destination.

For Cloudflare Workers static assets, connect the repository with root `frontend`, build `npm run build:demo` and deploy `npx wrangler@4 deploy`. [`wrangler.jsonc`](frontend/wrangler.jsonc) serves `dist-demo` with SPA fallback and turns off the `workers.dev` and preview addresses, so add a custom domain to the Worker. Use a separate origin from the real app. This deployment is independent of the Docker release workflow.

## Development

See [the development guide](docs/development.md) for setup, API generation, screenshots, tests and the release process. The [OpenAPI contract](docs/openapi.json) and the generated TypeScript types are checked together in CI.

## Contributing

Bug reports, fixes, translations and ideas are welcome. Read the [contributing guide](CONTRIBUTING.md) and the [code of conduct](CODE_OF_CONDUCT.md), and open an issue first for larger changes.

## Privacy and security

Originals are private to their author in the app. Anyone with host, database or backup access can still access stored data. Protect the machine, the volumes and your backups. Never commit `.env`, production data or recordings.

If configured, the transcription endpoint receives the recording. The classifier receives text or a transcript, plus names and descriptions of backlogs you own and reusable tags from your private (never-shared) backlogs. Choose providers you trust. SMTP receives recipient addresses and one-time links for invitations, email verification and recovery. Verification and recovery emails include the username, never the password. Google is contacted only during the Google flow. The static demo does not use these services.

Report vulnerabilities privately, as described in the [security policy](SECURITY.md), which also explains how to harden a deployment.

## License

[MIT](LICENSE) © 2026 DrDonoso.
