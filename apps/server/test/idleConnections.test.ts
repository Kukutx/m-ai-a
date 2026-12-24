/**
 * The server as it runs (src/main.ts), seen by a reverse proxy: a connection idle longer than Node's own 5 seconds
 * still takes a POST, and stopping does not wait for one that is idle. Set TEST_DATABASE_URL (the schema is dropped and
 * recreated). Skipped otherwise.
 */
import { spawn } from "node:child_process";
import { connect } from "node:net";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { createSql } from "../src/db/pool.js";

const DB = process.env.TEST_DATABASE_URL;
const SERVER_PORT = Number(process.env.IDLE_CONNECTIONS_TEST_PORT ?? 8938);

describe.skipIf(!DB)("a connection a proxy keeps (postgres)", () => {
  it("takes a request after 8 idle seconds, and does not hold the server back when it stops", { timeout: 90_000 }, async () => {
    const sql = createSql(DB!, 1);
    await sql.unsafe("DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;");
    await sql.end({ timeout: 5 });
    // One process (tsx's command starts another, which a kill on Windows would leave running).
    const child = spawn(process.execPath, ["--import", "tsx", "src/main.ts"], {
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
    const until = async (what: string, ok: () => boolean | Promise<boolean>, ms: number) => {
      for (const end = Date.now() + ms; !(await ok()); await new Promise((r) => setTimeout(r, 50))) if (Date.now() > end) throw new Error(`not ${what} within ${ms} ms (exit ${stopped}):\n${out.slice(-2000)}`);
    };
    let socket: ReturnType<typeof connect> | undefined;
    try {
      await until("ready", async () => (await fetch(`http://127.0.0.1:${SERVER_PORT}/readyz`, { headers: { connection: "close" } }).then((r) => r.status, () => 0)) === 200, 60_000);
      socket = connect(SERVER_PORT, "127.0.0.1");
      let text = "";
      let closed = false;
      socket.on("data", (d: Buffer) => (text += d.toString()));
      socket.on("close", () => (closed = true));
      socket.on("error", () => {});
      socket.write("GET /healthz HTTP/1.1\r\nHost: localhost\r\n\r\n");
      await until("answered", () => text.startsWith("HTTP/1.1 200"), 5_000);
      await new Promise((r) => setTimeout(r, 8_000));
      expect(closed).toBe(false);
      text = "";
      const body = JSON.stringify({ widgetId: "wgt_nobody", anonymousId: "idle-connection-abcdefghijkl" });
      socket.write(`POST /v1/sessions HTTP/1.1\r\nHost: localhost\r\nContent-Type: application/json\r\nContent-Length: ${body.length}\r\n\r\n${body}`);
      await until("answered on the same connection", () => /^HTTP\/1\.1 4\d\d /.test(text), 5_000);
      // Windows has no SIGTERM: a kill there just ends the process.
      if (process.platform === "win32") return;
      const asked = Date.now();
      child.kill("SIGTERM");
      await until("stopped", () => stopped !== undefined, 15_000);
      expect(stopped).toBe(0);
      expect(closed).toBe(true);
      expect(Date.now() - asked).toBeLessThan(10_000);
    } finally {
      socket?.destroy();
      if (stopped === undefined) child.kill("SIGKILL");
    }
  });
});
