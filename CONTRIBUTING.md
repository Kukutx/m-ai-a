# Contributing

1. `npm install -g pnpm@10` (or `corepack enable` on Node.js 24 and older), then `pnpm install`
2. `./scripts/dev.sh` (or start Postgres yourself and run `pnpm -r build && pnpm seed && pnpm --filter @m-ai-a/server dev`; `dev`, `seed` and `migrate` read the root `.env` if there is one, without overriding variables already set)
3. `pnpm -r typecheck && pnpm lint && pnpm test` (and `pnpm test:db` with a Postgres + pgvector database: `TEST_DATABASE_URL`, default `postgres://postgres:postgres@localhost:5432/m_ai_a_test`, whose schema is dropped and recreated)
4. Browser tests of the admin console: `pnpm -r build`, `npx playwright install chromium` once, then `pnpm e2e`. They need the same Postgres (`E2E_DATABASE_URL`, default `postgres://postgres:postgres@localhost:5432/m_ai_a_e2e`; the database is dropped and recreated on each run) and use port 8788 (`E2E_PORT`). With a Chromium already installed, set `PLAYWRIGHT_CHROMIUM_PATH` instead of installing one.

Guidelines:

- The wire protocol lives in `packages/protocol`. Changes to `/v1` must be additive (new optional fields, new event types).
- Every data-access function takes the tenant id. Never query tenant data without it.
- Keep the widget dependency-free and never assign untrusted text to `innerHTML`.
- New dependencies must be widely used and maintained; installs only accept versions older than 7 days (`minimumReleaseAge`).
- Commit messages: imperative mood, explain why.
- Changelog: a pull request never edits `CHANGELOG.md`. It describes its change, for the people who run or use the product, in a note of its own: `changes/<branch>.md`, the branch's name with each `/` as `-` (`fix/inbox-focus` → `changes/fix-inbox-focus.md`), so that open pull requests do not conflict over one file. A note holds one or more of `### Before you upgrade`, `### New`, `### Changed` and `### Fixes`, in that order and no other heading, each with its bullets: `- **What changed.** Details.`, further lines of a bullet indented by two spaces. A migration says under `### Before you upgrade` what going back to the previous version loses. `apps/server/test/changeNotes.test.ts` checks every note's name and headings; `node scripts/fold-changes.mjs --dry-run` shows where its bullets will go.
- Admin console texts are English in the console's ES modules (`apps/server/static/admin/`: `admin.js` is the shell and router, `lib/` the shared code, `views/` one file per page), wrapped in `tx("…")` (`tx("{0} days", n)` for values). Add the translation of each new text to every file in `apps/server/static/admin/i18n/`; `console-i18n.test.ts` fails otherwise. How to write it (one short line, details behind «?», the glossary): `docs/console-texts.md`. A new language is a new `<lang>.json` plus its entry in `LANGS` (`lib/i18n.js`). A new page is a file in `views/` that exports its render function; in `lib/pages.js` import it, add it to `VIEWS` (title, render function, permission) and to a group in `GROUPS` (otherwise it is not in the menu); add it to `e2e/console.spec.js` only if it needs more than opening (every menu page is opened already).

## Releasing

1. Fold the change notes into `CHANGELOG.md`: `node scripts/fold-changes.mjs --dry-run` shows the `## x.y.z (Unreleased)` section they make, then `node scripts/fold-changes.mjs` writes it and deletes the notes (each note's bullets under the same heading, after those already there, notes in the order of their file names; the section is created when there is none, with the newest release's last number raised by one, or `--version`). What concerns the release as a whole (*Rolling back to …*, *Known issues*) is written in `CHANGELOG.md` directly. Then raise the version in every `package.json` (root, `apps/*`, `packages/*`) and in `deploy/helm/m-ai-a/Chart.yaml` (`version` and `appVersion`), and make the section's heading `## x.y.z`.
2. Push to `main` and wait for CI.
3. Run the **Release** workflow by hand on `main` (Actions → Release → Run workflow), or push a tag `v<version>`. It publishes `ghcr.io/kukutx/m-ai-a:<version>` and `:latest` and creates the GitHub release.
4. Servers installed with `deploy/single-server/install.sh` upgrade with `sudo /opt/m-ai-a/upgrade.sh latest` (or a version). It pulls the server's image only; a plain `docker compose pull` would also move the database image ([operations](docs/operations.md#the-database-image)).

Within 1.x, `/v1` and the database stay backward compatible; migrations only add.
