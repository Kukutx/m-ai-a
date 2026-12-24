// Starts a fresh m-ai-a for the browser tests: recreates the test database, seeds it with
// the first-run data, saves the admin key for the tests, then runs the built server in the foreground.
// Needs PostgreSQL with pgvector and `pnpm -r build`. Uses no model provider: answers come from the
// built-in extractive mode, so the tests are free and deterministic.
import { execFileSync, spawn } from "node:child_process";
import { cpSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { createRequire } from "node:module";
import { dirname, join, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { startMailSink } from "./mail-sink.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const server = join(root, "apps", "server");
const url = new URL(process.env.E2E_DATABASE_URL ?? "postgres://postgres:postgres@localhost:5432/m_ai_a_e2e");
const database = url.pathname.slice(1);
// The database is dropped and recreated, so refuse any name that does not mark it as a test database.
if (!/^[a-z0-9_]*e2e[a-z0-9_]*$/.test(database)) throw new Error(`E2E_DATABASE_URL must name a throwaway database with "e2e" in its name, not ${database}`);

const postgres = (await import(pathToFileURL(createRequire(join(server, "package.json")).resolve("postgres")).href)).default;
const admin = postgres({ ...Object.fromEntries(["host", "port", "username", "password"].map((k) => [k, decodeURIComponent(url[k])])), database: "postgres", max: 1, onnotice: () => {} });
await admin.unsafe(`DROP DATABASE IF EXISTS ${database} WITH (FORCE)`);
await admin.unsafe(`CREATE DATABASE ${database}`);
await admin.end();

const port = process.env.E2E_PORT ?? "8788";
// A second server (e2e/preview.js) keeps its own files: .seed-<state>.json, .mail-<state>.jsonl.
const suffix = process.env.E2E_STATE ? `-${process.env.E2E_STATE}` : "";
// PUBLIC_BASE_URL makes the seeded widget accept this origin, so the demo page can embed it.
// API sources read a test API that the tests start on this machine (a private address).
const env = { ...process.env, NODE_ENV: "production", DATABASE_URL: url.href, PORT: port, PUBLIC_BASE_URL: `http://localhost:${port}`, LOG_LEVEL: "warn", INGEST_ALLOW_PRIVATE_NETWORKS: "true", WEB_PUSH_HOSTS: "push.invalid" };
// A fixed key for a throwaway database; never used outside these tests.
env.SECRET_KEY = "e2e-only-secret-key-not-for-real-use-0123456789";
// E-mail goes to a sink; tests read e2e/.mail.jsonl (set-password links, notices). Its port is E2E_MAIL_PORT (the
// second server's E2E_PREVIEW_MAIL_PORT), which a runner sharing the machine sets inside its own block of ports (m2
// sets every process.env.*_PORT the tests read); unset, any free port.
const mailPort = Number((suffix ? process.env.E2E_PREVIEW_MAIL_PORT : process.env.E2E_MAIL_PORT) ?? 0);
const sink = await startMailSink(join(root, "e2e", `.mail${suffix}.jsonl`), mailPort);
env.SMTP_URL = `smtp://127.0.0.1:${sink.port}`;
env.MAIL_FROM = "Console <console@example.com>";
// No question to the product's public releases from a test server (1.0.55): the specs give the answer they need.
env.UPDATE_CHECK = "false";
// The host allows the nightly update, so the spec of its Settings card can turn it on (and off again).
env.NIGHT_UPDATE = "true";
// The user guide without its notes for customers: once a release writes this version's, the notice of what changed
// would show above every page for every new user. The specs of the notice (console-help.spec.js) give their own notes.
const guide = mkdtempSync(join(tmpdir(), "m-ai-a-e2e-guide-"));
cpSync(join(root, "docs", "guide"), guide, { recursive: true, filter: (src) => !src.endsWith(`${sep}novita.md`) });
env.GUIDE_DIR = guide;
// The Mascot style's pictures of this installation (mascot-look.spec.js serves them with page.route).
for (const [k, file] of [["BUTTON", "button.svg"], ["BUTTON_MOVING", "button-moving.svg"], ["HEADER", "mark.svg"], ["MESSAGE", "mark-small.svg"], ["WELCOME", "welcome.svg"]])
  env[`WIDGET_MASCOT_${k}`] = `https://images.example.test/mascot-${file}`;
// The address of a server set up as install.sh does it (e2e/preview.js, `installed`): behind https, with the guide and
// its notes as they are, the seed as it runs there, and the first run still to do.
const asInstalled = process.env.E2E_AS_INSTALLED;
if (asInstalled) {
  Object.assign(env, { PUBLIC_BASE_URL: asInstalled, TRUST_PROXY: "true" });
  delete env.GUIDE_DIR;
}
for (const k of ["ANTHROPIC_API_KEY", "OPENAI_API_KEY", "OPENAI_BASE_URL", "OLLAMA_BASE_URL", "EMBEDDINGS_BASE_URL", "RERANK_BASE_URL", "LOCAL_EMBEDDINGS", "MODELS_CONFIG"]) delete env[k];

// Never the example sites: the tests keep one assistant and widget (demo.spec.js gives the page its sites).
const seeded = execFileSync(process.execPath, [join(server, "dist", "cli", "seed.js"), ...(asInstalled ? [] : ["--no-demo-gallery"])], { env, encoding: "utf8" });
const adminKey = /\bga_admin_\S+/.exec(seeded)?.[0];
const widgetId = /\/demo\?widget=(wgt_\w+)/.exec(seeded)?.[1];
// The output holds the admin key and widget secrets, so it is not repeated in the error.
if (!adminKey || !widgetId) throw new Error(`the seed output has no ${adminKey ? "demo widget link" : "admin key"}; check apps/server/src/cli/seed.ts`);
writeFileSync(join(root, "e2e", `.seed${suffix}.json`), JSON.stringify({ adminKey, widgetId }), { mode: 0o600 });
// The other tests start past the first day (first-day.spec.js): the first run done, whose card asks the language and the
// organization's name, and the first setup's assistant, widget and source the organization's own, no longer examples.
if (!asInstalled) {
  const db = postgres(url.href, { max: 1, onnotice: () => {} });
  await db`INSERT INTO instance_settings (key, value) VALUES ('installation', '{"setUp": true}') ON CONFLICT (key) DO NOTHING`;
  await db`UPDATE instance_settings SET value = value || '{"items": {}}' WHERE key = 'examples'`;
  await db.end();
}

const child = spawn(process.execPath, [join(server, "dist", "main.js")], { env, stdio: "inherit" });
for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => child.kill(signal));
child.on("exit", (code) => process.exit(code ?? 0));
