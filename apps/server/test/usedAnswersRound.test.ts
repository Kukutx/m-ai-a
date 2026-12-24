/**
 * The hourly rounds of the server as it runs (src/main.ts): the answers no run needs any more are emptied, and a round
 * that fails does not hold back the next one's work. Set TEST_DATABASE_URL (the schema is dropped and recreated).
 * Skipped otherwise.
 */
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { migrate } from "../src/db/migrate.js";
import { createSql } from "../src/db/pool.js";
import { createTenant } from "../src/db/store.js";

const DB = process.env.TEST_DATABASE_URL;
const SERVER_PORT = Number(process.env.USED_ANSWERS_TEST_PORT ?? 8939);

/** Loaded before the server: what it does every hour, it does every half second. */
const HOURS_AS_MOMENTS = `data:text/javascript,${encodeURIComponent("const every = globalThis.setInterval; globalThis.setInterval = (f, ms, ...rest) => every(f, ms === 3600000 ? 500 : ms, ...rest);")}`;

describe.skipIf(!DB)("the hourly rounds (postgres)", () => {
  it("empty the answers no run needs, and one that fails does not stop the others", { timeout: 90_000 }, async () => {
    const sql = createSql(DB!, 1);
    await sql.unsafe("DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;");
    await migrate(sql);
    const tenantId = await createTenant(sql, "Rounds");
    await sql`INSERT INTO assistants (id, tenant_id, name, greeting) VALUES ('ast_r', ${tenantId}, 'A', 'Hi')`;
    await sql`INSERT INTO widgets (id, tenant_id, assistant_id, name, identity_secret, features, theme) VALUES ('wgt_r', ${tenantId}, 'ast_r', 'W', 'x', '{}', '{}')`;
    await sql`INSERT INTO conversations (id, tenant_id, assistant_id, widget_id, subject_id, subject_kind) VALUES ('cnv_r', ${tenantId}, 'ast_r', 'wgt_r', 'anon', 'anonymous')`;
    await sql`INSERT INTO messages (id, tenant_id, conversation_id, role, content, status) VALUES ('msg_r', ${tenantId}, 'cnv_r', 'user', 'Hi', 'complete')`;
    /** A run that ended two hours ago with one piece of streamed text and an answer it left. */
    const ended = (id: string) =>
      sql.begin(async (tx) => {
        await tx`INSERT INTO runs (id, tenant_id, conversation_id, widget_id, user_message_id, status, model_alias, assistant_version, finished_at) VALUES (${id}, ${tenantId}, 'cnv_r', 'wgt_r', 'msg_r', 'cancelled', 'standard', 1, now() - interval '2 hours')`;
        await tx`INSERT INTO run_events (run_id, seq, type, data) VALUES (${id}, 1, 'message.delta', '{}')`;
        await tx`INSERT INTO run_inputs (run_id, call_id, data) VALUES (${id}, 'call_1', '{"output":"x"}')`;
      });
    const left = async (id: string) => (await sql<{ answer: unknown; pieces: number }[]>`SELECT (SELECT data FROM run_inputs WHERE run_id = ${id}) AS answer, (SELECT count(*)::int FROM run_events WHERE run_id = ${id}) AS pieces`)[0]!;
    await ended("run_first");

    // One process (tsx's command starts another, which a kill on Windows would leave running).
    const child = spawn(process.execPath, ["--import", HOURS_AS_MOMENTS, "--import", "tsx", "src/main.ts"], {
      cwd: fileURLToPath(new URL("..", import.meta.url)),
      // Only what the server needs: no keys of this machine reach it.
      env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, DATABASE_URL: DB, SECRET_KEY: "test-secret-key-0123456789abcdefghijkl", HOST: "127.0.0.1", PORT: String(SERVER_PORT), LOG_LEVEL: "warn", RUN_WORKER: "false", SERVE_WIDGET: "false", SERVE_CONSOLE: "false" },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let out = "";
    child.stdout.on("data", (d: Buffer) => (out += d.toString()));
    child.stderr.on("data", (d: Buffer) => (out += d.toString()));
    let stopped: number | string | null | undefined;
    child.on("exit", (code, signal) => (stopped = code ?? signal));
    const until = async (what: string, ok: () => Promise<boolean>, ms: number) => {
      for (const end = Date.now() + ms; !(await ok()); await new Promise((r) => setTimeout(r, 100))) if (Date.now() > end) throw new Error(`not ${what} within ${ms} ms (exit ${stopped}):\n${out.slice(-2000)}`);
    };
    try {
      await until("emptied", async () => JSON.stringify((await left("run_first")).answer) === "{}", 60_000);
      // The emptying fails from here on: the pieces of streamed text go all the same, and the answer goes once it can.
      await sql.unsafe(`CREATE FUNCTION refuse() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'not now'; END $$;
        CREATE TRIGGER refuse BEFORE UPDATE ON run_inputs FOR EACH ROW EXECUTE FUNCTION refuse()`);
      await ended("run_second");
      await until("without its pieces", async () => (await left("run_second")).pieces === 0, 15_000);
      expect((await left("run_second")).answer).toEqual({ output: "x" });
      await until("in the log", async () => out.includes("used-answers"), 5_000);
      await sql`DROP TRIGGER refuse ON run_inputs`;
      await until("emptied later", async () => JSON.stringify((await left("run_second")).answer) === "{}", 15_000);
    } finally {
      if (stopped === undefined) child.kill("SIGKILL");
      await sql.end({ timeout: 5 });
    }
  });
});
