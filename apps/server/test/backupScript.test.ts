/**
 * deploy/single-server/backup.sh: dumps the database the server uses (the one in DATABASE_URL when .env sets it),
 * counts a dump only once pg_restore reads it back with the server's tables in it, writes and uploads a SHA-256
 * checksum beside it, and fails loudly, keeping nothing, when it cannot. Runs the script with bash, a stand-in for
 * docker that runs the container's command here, and the real pg_dump and pg_restore against databases made next to
 * TEST_DATABASE_URL; skipped without them.
 */
import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, copyFileSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createSql, type Sql } from "../src/db/pool.js";

// bash, pg_dump and pg_restore start for every test: a time limit of this file's own.
vi.setConfig({ testTimeout: 60_000 });

const REPO = join(import.meta.dirname, "..", "..", "..");
const SCRIPT = join(REPO, "deploy", "single-server", "backup.sh");
const DB = process.env.TEST_DATABASE_URL;
const found = (cmd: string, arg: string) => spawnSync(cmd, [arg], { encoding: "utf8" }).status === 0;
const ready = !!DB && found("bash", "--version") && found("pg_dump", "--version") && found("pg_restore", "--version") && found("curl", "--version") && found("sha256sum", "--version");

/** A stand-in for `docker compose exec -T db <command>`: runs the command here, and logs how it was called. */
const DOCKER = `#!/usr/bin/env bash
printf '%s\\n' "$*" >> "$BACKUP_CALLS"
[ "$1 $2 $3 $4" = "compose exec -T db" ] || { echo "unexpected: docker $*" >&2; exit 99; }
shift 4
exec "$@"
`;

describe.skipIf(!ready)("backup.sh (postgres)", () => {
  let admin: Sql;
  let site: Server;
  let uploadBase: string;
  const uploads = new Map<string, Buffer>();
  const url = new URL(DB ?? "postgres://x@localhost/x");
  const base = decodeURIComponent(url.pathname.slice(1));
  const names = { app: `${base}_bk_app`, old: `${base}_bk_old`, empty: `${base}_bk_empty`, role: `${base}_bk_role` };
  // Characters an address must percent-encode, and one that is a printf escape once decoded.
  const password = "Pa@ss:w/rd%5x\\n?";
  const address = (database: string, pw = password) => `postgres://${names.role}:${encodeURIComponent(pw)}@${url.hostname}:${url.port || "5432"}/${database}?sslmode=disable`;
  /** The bundled database as the db container reaches it (its own socket and superuser): here, the test server. */
  const bundled = { PGHOST: url.hostname, PGPORT: url.port || "5432", PGPASSWORD: decodeURIComponent(url.password) };

  /** Runs backup.sh in a folder of its own with this .env; not synchronously, since the upload site answers from this process. */
  async function run(env: string) {
    const dir = mkdtempSync(join(tmpdir(), "m-ai-a-backup-"));
    const bin = join(dir, "bin");
    mkdirSync(bin);
    copyFileSync(SCRIPT, join(dir, "backup.sh"));
    writeFileSync(join(dir, ".env"), env);
    writeFileSync(join(bin, "docker"), DOCKER);
    chmodSync(join(bin, "docker"), 0o755);
    const r = await new Promise<{ status: number | null; stdout: string; stderr: string }>((resolve, reject) => {
      const p = spawn("bash", [join(dir, "backup.sh")], {
        env: { ...process.env, ...bundled, BACKUP_CALLS: join(dir, "calls.log"), PATH: `${bin}${delimiter}${process.env.PATH}` },
        stdio: ["ignore", "pipe", "pipe"],
      });
      let stdout = "";
      let stderr = "";
      p.stdout.setEncoding("utf8").on("data", (d: string) => (stdout += d));
      p.stderr.setEncoding("utf8").on("data", (d: string) => (stderr += d));
      const stop = setTimeout(() => p.kill("SIGKILL"), 50_000);
      p.on("error", reject);
      p.on("close", (status) => {
        clearTimeout(stop);
        resolve({ status, stdout, stderr });
      });
    });
    const files = readdirSync(join(dir, "backups")).sort();
    let calls = "";
    try {
      calls = readFileSync(join(dir, "calls.log"), "utf8");
    } catch {}
    return { ...r, dir, files, calls, lastError: r.stderr.trim().split("\n").at(-1) };
  }
  const tablesOf = (file: string) => spawnSync("pg_restore", ["--list", file], { encoding: "utf8" }).stdout;
  const sha256 = (data: Buffer) => createHash("sha256").update(data).digest("hex");

  beforeAll(async () => {
    admin = createSql(DB!, 1);
    await admin.unsafe(`DROP ROLE IF EXISTS "${names.role}"`).catch(() => {});
    await admin.unsafe(`CREATE ROLE "${names.role}" LOGIN PASSWORD '${password.replace(/'/g, "''")}'`);
    for (const [db, marker] of [[names.app, "marker_external"], [names.old, "marker_bundled"], [names.empty, null]] as const) {
      await admin.unsafe(`DROP DATABASE IF EXISTS "${db}" WITH (FORCE)`);
      await admin.unsafe(`CREATE DATABASE "${db}" OWNER "${names.role}"`);
      if (!marker) continue;
      const at = new URL(DB!);
      at.pathname = `/${db}`;
      const one = createSql(at.toString(), 1);
      await one.unsafe(`CREATE TABLE schema_migrations (version text PRIMARY KEY); CREATE TABLE ${marker} (id int)`);
      await one.unsafe(`ALTER TABLE schema_migrations OWNER TO "${names.role}"; ALTER TABLE ${marker} OWNER TO "${names.role}"`);
      await one.end({ timeout: 5 });
    }
    site = createServer((rq, rs) => {
      const parts: Buffer[] = [];
      rq.on("data", (c: Buffer) => parts.push(c));
      rq.on("end", () => {
        if (rq.method === "PUT") uploads.set(rq.url!, Buffer.concat(parts));
        rs.writeHead(rq.method === "PUT" ? 200 : 405).end();
      });
    });
    await new Promise<void>((r) => site.listen(0, "127.0.0.1", r));
    uploadBase = `http://127.0.0.1:${(site.address() as AddressInfo).port}/o/`;
  });

  afterAll(async () => {
    site?.close();
    if (!admin) return;
    for (const db of [names.app, names.old, names.empty]) await admin.unsafe(`DROP DATABASE IF EXISTS "${db}" WITH (FORCE)`).catch(() => {});
    await admin.unsafe(`DROP ROLE IF EXISTS "${names.role}"`).catch(() => {});
    await admin.end({ timeout: 5 });
  });

  it("dumps the database in DATABASE_URL, not the bundled one, checks it and writes its checksum", async () => {
    const r = await run(`POSTGRES_PASSWORD=x\nPOSTGRES_DB=${names.old}\nDATABASE_URL="${address(names.app)}"\n`);
    expect(r.status, r.stderr).toBe(0);
    const dump = r.files.find((f) => f.endsWith(".dump"))!;
    expect(r.files).toEqual([dump, `${dump}.sha256`]);
    expect(r.stdout.trim().split("\n").at(-1)).toMatch(new RegExp(`^backup ok: ${dump} \\(.+, checked\\)$`));
    const tables = tablesOf(join(r.dir, "backups", dump));
    expect(tables).toContain("marker_external");
    expect(tables).not.toContain("marker_bundled");
    const bytes = readFileSync(join(r.dir, "backups", dump));
    expect(readFileSync(join(r.dir, "backups", `${dump}.sha256`), "utf8")).toBe(`${sha256(bytes)}  ${dump}\n`);
    // The password went in on standard input: on no command line, neither as written nor as encoded.
    expect(r.calls).toContain(`--dbname="$1" sh postgres://${names.role}@`);
    expect(r.calls).not.toContain(password);
    expect(r.calls).not.toContain(encodeURIComponent(password));
  });

  it("still dumps the bundled database when DATABASE_URL is not set", async () => {
    const r = await run(`POSTGRES_PASSWORD=x\nPOSTGRES_DB=${names.old}\n`);
    expect(r.status, r.stderr).toBe(0);
    const dump = r.files.find((f) => f.endsWith(".dump"))!;
    expect(r.files).toEqual([dump, `${dump}.sha256`]);
    expect(tablesOf(join(r.dir, "backups", dump))).toContain("marker_bundled");
  });

  it("fails loudly and keeps nothing when the database in DATABASE_URL cannot be dumped", async () => {
    const r = await run(`POSTGRES_PASSWORD=x\nPOSTGRES_DB=${names.old}\nDATABASE_URL="${address(names.app, "wrong password")}"\n`);
    expect(r.status).toBe(1);
    expect(r.lastError).toMatch(/^backup FAILED: the database in DATABASE_URL could not be dumped/);
    expect(r.stdout).not.toContain("backup ok");
    expect(r.files).toEqual([]);
  });

  it("does not count a dump that holds no m-ai-a database", async () => {
    const r = await run(`POSTGRES_PASSWORD=x\nPOSTGRES_DB=${names.old}\nDATABASE_URL="${address(names.empty)}"\n`);
    expect(r.status).toBe(1);
    expect(r.lastError).toBe("backup FAILED: the dump holds no m-ai-a database (no schema_migrations table): check DATABASE_URL in .env");
    expect(r.stdout).not.toContain("backup ok");
    expect(r.files).toEqual([]);
  });

  it("uploads the dump with its checksum beside it", async () => {
    const r = await run(`POSTGRES_PASSWORD=x\nPOSTGRES_DB=${names.old}\nDATABASE_URL="${address(names.app)}"\nBACKUP_UPLOAD_URL=${uploadBase}\n`);
    expect(r.status, r.stderr).toBe(0);
    const dump = r.files.find((f) => f.endsWith(".dump"))!;
    expect(r.stdout).toContain(", checked, uploaded with its checksum)");
    const bytes = readFileSync(join(r.dir, "backups", dump));
    expect(uploads.get(`/o/${dump}`)?.equals(bytes)).toBe(true);
    expect(uploads.get(`/o/${dump}.sha256`)?.toString("utf8")).toBe(`${sha256(bytes)}  ${dump}\n`);
  });
});
