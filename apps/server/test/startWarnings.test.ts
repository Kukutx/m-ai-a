/**
 * What the server says at start for whoever runs it (src/main.ts, as it runs): the API keys it no longer accepts and the
 * stored secrets it cannot read, by name, with what to do. Set TEST_DATABASE_URL (the schema is dropped and recreated).
 * Skipped otherwise.
 */
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { hashAdminKey } from "../src/auth/adminKey.js";
import { migrate } from "../src/db/migrate.js";
import { createSql } from "../src/db/pool.js";
import { createTenant, insertAdminKey } from "../src/db/store.js";
import { deriveKey, encrypt } from "../src/lib/crypto.js";

const DB = process.env.TEST_DATABASE_URL;
const SERVER_PORT = Number(process.env.START_WARNINGS_TEST_PORT ?? 8939);

describe.skipIf(!DB)("what the server says at start (postgres)", () => {
  it("names the API keys made before 1.0.45 and the secrets it cannot read, with what to do", { timeout: 90_000 }, async () => {
    const sql = createSql(DB!, 1);
    await sql.unsafe("DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;");
    await migrate(sql);
    const tenantId = await createTenant(sql, "Acme");
    const keyId = await insertAdminKey(sql, tenantId, "First key", hashAdminKey("xx_admin_0123456789"), "xx_admin_012345");
    const sealed = encrypt(deriveKey("another-secret-key-0123456789abcdefghij", "widget-secret-encryption"), "whsec_0123456789");
    await sql`INSERT INTO webhooks (id, tenant_id, url, secret, events, description) VALUES ('whk_1', ${tenantId}, 'https://hooks.example.com/in', ${sealed}, ${["conversation.created"]}, 'Our hook')`;
    await sql.end({ timeout: 5 });
    const child = spawn(process.execPath, ["--import", "tsx", "src/main.ts"], {
      cwd: fileURLToPath(new URL("..", import.meta.url)),
      // Only what the server needs: no keys of this machine reach it.
      env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, DATABASE_URL: DB, SECRET_KEY: "test-secret-key-0123456789abcdefghijkl", HOST: "127.0.0.1", PORT: String(SERVER_PORT), NODE_ENV: "production", LOG_LEVEL: "warn", RUN_WORKER: "false", SERVE_WIDGET: "false", SERVE_CONSOLE: "false" },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let out = "";
    child.stdout.on("data", (d: Buffer) => (out += d.toString()));
    child.stderr.on("data", (d: Buffer) => (out += d.toString()));
    const ended = new Promise((done) => child.on("exit", done));
    const lines = () => out.split("\n").flatMap((l): Record<string, unknown>[] => (l.startsWith("{") && l.endsWith("}") ? [JSON.parse(l)] : []));
    const said = (id: string) => lines().filter((l) => l.id === id);
    try {
      for (const end = Date.now() + 60_000; !(said(keyId).length && said("whk_1").length) && Date.now() < end && child.exitCode === null; ) await new Promise((r) => setTimeout(r, 100));
      expect(said(keyId), out.slice(-2000)).toEqual([expect.objectContaining({ level: 40, name: "First key", prefix: "xx_admin_012345", msg: expect.stringMatching(/no longer accepted.*--new-admin-key/) })]);
      expect(said("whk_1"), out.slice(-2000)).toEqual([expect.objectContaining({ level: 40, secret: "webhook", name: "Our hook", msg: expect.stringMatching(/^a saved secret cannot be read\. If it was last saved before 1\.0\.45, go back to 1\.0\.58, run rotate-secrets/) })]);
    } finally {
      child.kill("SIGKILL");
      await ended;
    }
  });
});
