# Notes for coding agents

Read [CONTRIBUTING.md](CONTRIBUTING.md) first: setup, checks and the rules for changes. This file adds where things are and the traps that cost time.

## Where things are

| What | Where |
|---|---|
| Wire schemas and types, the single source of truth | `packages/protocol/src` (`index.ts` public API, `admin.ts` admin API) |
| Chat widget | `packages/widget/src`: `loader.ts` runs on every page view; `app.ts`, `chat/`, `views/` are the lazy chunk; `i18n/` holds the visitor texts, one file per language (English in the chat UI, the others fetched as `dist/i18n/<code>.json`) |
| Server | `apps/server/src`: `http/routes/` one file per area, `runs/` agent loop and handoff, `models/` providers and failover, `knowledge/` sources and search, `insights/` overview and capacity, `db/store.ts` SQL, `i18n/languages/` server texts for visitors (one file per language), `i18n/messages.ts` language detection and choice |
| Database changes | `apps/server/migrations/NNN_name.sql` |
| Admin console | `apps/server/static/admin` (layout in CONTRIBUTING) |
| Manuals for people who use the product (English, Italian) | `docs/guide/` |
| Docs for developers and operators | `docs/*.md`; design decisions in `docs/adr/` |

## Rules that are easy to miss

- Migrations: a new numbered file, additive only (new nullable or defaulted columns, no renames or drops), so the previous version still runs on the new schema. Each one runs by itself, and the ones after it may come hours later: the previous version has to work after every single file, and no file counts on a later one. Say in the change note, under `### Before you upgrade`, what a rollback loses.
- Every change gets a change note, `changes/<branch>.md` with each `/` of the branch as `-`, with its part for customers in Italian under `## Per i clienti` (empty when nothing changes for them; format in CONTRIBUTING, «Changelog»). Never edit `CHANGELOG.md` or `docs/guide/it/novita.md` in a pull request: `scripts/fold-changes.mjs` writes the notes into them at release.
- Console texts follow `docs/console-texts.md` (short labels, one hint, details behind «?», the glossary's words).
- A changed visible text is changed everywhere it lives: console catalogs, widget `i18n/<code>.ts` (all languages), server `i18n/languages/<code>.ts` (all languages), and where `docs/guide/` quotes it. A new language is one file in each of those two folders plus a line in each `index.ts` (`apps/server/test/languageLists.test.ts` names what is missing).
- Errors sent to the console or the widget carry a stable code (and details) that the client translates. Never pass raw upstream or library text to people.
- A compatibility reading kept for a while says «to be removed in X.Y.Z» beside it; CI fails when X.Y.Z is the version being built and the line is still there (`node scripts/old-names.mjs --check`, CONTRIBUTING).
- Nothing tied to one customer, site, model or provider; examples use `example.com`.
- No secrets in code, logs, errors or the audit log.

## Traps

- The server and the widget import the protocol's `dist/`: after changing `packages/protocol`, run `pnpm --filter @m-ai-a/protocol build` before typechecking them.
- `packages/widget/build.mjs` enforces bundle budgets (the numbers are there). The loader runs on every page view: keep libraries and anything not needed before the chat opens out of it.
- Database tests drop and recreate the schema of `TEST_DATABASE_URL`: never point it at a real database. One file: `node scripts/test-db.mjs inbox`. Two suites at once on one machine (agents working in parallel) need a test database each and `*_TEST_PORT` numbers of their own, or run one after the other.
- CI runs three server test files at a time, each on its own database but on the same PostgreSQL (`TEST_DATABASES`): a test that reads `pg_locks` or `pg_stat_activity` names its database, a role or a database it creates is named after its own, and none changes a setting of the whole server.
- A server test listens on port 0 and keeps that server. One that must know its port before it listens, or listens on it again, takes a number of its own below 32768 (`process.env.<FILE>_TEST_PORT ?? 89xx`), used by no other file: a port freed for a moment may go to another file's `listen(0)`. The address where nothing listens is in `test/fixtures/nobody.ts`.
- A test that waits for a moment (a lock held, a job started) fails when it never comes: a loop that just ends lets the test pass without what it is for. One that holds a lock against a request sends the request when the lock is held (`await isLocked`), not when it was only asked for.
- On Windows use the Node scripts (`scripts/test-db.mjs`); `scripts/*.sh` need a POSIX shell.
