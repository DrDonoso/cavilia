# Contributing to Cavilia

Thanks for your interest in Cavilia! Bug reports, fixes, translations and ideas are all welcome. It's a personal project maintained in spare time, so replies can take a few days. For anything bigger than a small fix, please [open an issue](https://github.com/DrDonoso/cavilia/issues/new/choose) first so we can agree on the approach before you invest time in it.

## Ground rules

- This project follows the [Code of Conduct](CODE_OF_CONDUCT.md). By taking part, you agree to uphold it.
- **Report security vulnerabilities privately**, as described in [SECURITY.md](SECURITY.md), never in public issues or pull requests.
- **Never share private content.** Real notes, recordings, transcripts, names, backups and addresses of private instances don't belong in issues, pull requests, tests or fixtures. The [demo](https://demo.cavilia.drdonoso.com) has made-up content for screenshots.
- Write code, comments, commit messages and pull requests in English. Other languages belong only in the translations.
- By contributing, you agree that your contributions are licensed under the [MIT License](LICENSE).

## Setting up

You need Python 3.13, [uv](https://docs.astral.sh/uv/), Node.js 26, FFmpeg (including `ffprobe`) and PostgreSQL 18.

```sh
git clone https://github.com/<your-user>/cavilia.git
cd cavilia
uv sync --locked
cd frontend
npm ci
```

The [development guide](docs/development.md) explains how to run the API and the interface with hot reload. To work on the interface alone, run the [static demo](README.md#static-demo), which needs no backend.

## Checks

CI runs the commands in [Checking changes](docs/development.md#checking-changes) on every pull request, and the `application` check, which gathers them, must pass before merging. Run the ones that cover your change before you push.

The backend tests empty the tables of a database named `cavilia_test`. Use a disposable one, never a database with real content.

## Rules for changes

The development guide documents the data flow and the conventions of each area. These are the rules that affect most pull requests:

- **Tests.** New behavior comes with tests, and a fix with one that fails without it.
- **Translations.** The interface is in English, Spanish, German and French. Every new text goes in the four files of `frontend/src/locales/`. If you don't speak one of the languages, say so in the pull request.
- **What's new.** A change people will notice comes with a [note in the four languages](docs/development.md#whats-new-and-releases). Dependency updates, refactoring, CI and documentation need none.
- **API contract.** After changing routes or models, run `uv run python scripts/export_api.py` and then `npm run api` in `frontend/`. Commit both generated files, `docs/openapi.json` and `frontend/src/api/schema.d.ts`, and never edit them by hand.
- **Demo.** Every endpoint the interface calls needs a handler in `frontend/src/demo/worker.ts`.
- **Database.** Schema changes need a new numbered migration in `migrations/versions/`, with a downgrade. Never edit one that has been released.
- **Privacy.** Never log notes, transcripts, prompts, provider responses or credentials.
- **Dependencies.** `uv.lock` must resolve from PyPI and `frontend/package-lock.json` from `https://registry.npmjs.org/`: CI rejects any other registry. It also rejects dependencies under the GPL, LGPL, AGPL or SSPL.

## Pull requests

1. Create a branch from an up-to-date `main` in your fork.
2. Keep each pull request focused on one change, with a title that says what it changes and a description that explains why.
3. Fill in the template: what changed, how you validated it and, for visible changes, screenshots with made-up content.
4. CI on pull requests from forks starts after the maintainer approves it.
