/**
 * deploy/single-server/backup.sh: dumps the database the server uses (the one in DATABASE_URL when .env sets it, with
 * the tools of a newer PostgreSQL when it runs one), counts a dump only once pg_restore reads it back with the server's
 * tables in it, writes and uploads a SHA-256 checksum beside it, and fails loudly, keeping nothing, when it cannot. Runs
 * the script with bash, a stand-in for docker that runs the container's command here, and the real psql, pg_dump and
 * pg_restore against databases made next to TEST_DATABASE_URL; skipped without them.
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
const ready = !!DB && found("bash", "--version") && found("psql", "--version") && found("pg_dump", "--version") && found("pg_restore", "--version") && found("curl", "--version") && found("sha256sum", "--version");

/**
 * A stand-in for docker: `compose exec -T db <command>` and `run … <image> <command>` run the command here, and every
 * call is logged. DB_TOOLS: a folder of tools the db container has instead of the ones here, OLD_IMAGE: an image that has
 * them too. PULL_FAILS: no image comes. A \`run\` that Docker would log (no --log-driver none) is refused.
 */
const DOCKER = `#!/usr/bin/env bash
printf '%s\\n' "$*" >> "$BACKUP_CALLS"
case "$*" in
  "compose exec -T db "*) shift 4; PATH="\${DB_TOOLS:+$DB_TOOLS:}$PATH"; exec "$@" ;;
  "compose ps -q db") echo db-container ;;
  "image inspect "*) exit 1 ;;
  "pull -q "*) [ -z "\${PULL_FAILS:-}" ] || { echo "Error response from daemon: pull access denied" >&2; exit 1; } ;;
  "run --rm -i --log-driver none --network container:db-container "*) [ "$8" != "\${OLD_IMAGE:-}" ] || PATH="$DB_TOOLS:$PATH"; shift 8; exec "$@" ;;
  *) echo "unexpected: docker $*" >&2; exit 99 ;;
esac
`;
/** The tools of an image older than any server these tests run on, as they answer one: no dump, no newer dump read. */
const OLD_TOOLS = {
  pg_dump: `#!/bin/sh
[ "$1" != --version ] || { echo "pg_dump (PostgreSQL) 9.6.24 (Debian 9.6.24-1.pgdg110+1)"; exit; }
echo "pg_dump: error: aborting because of server version mismatch" >&2
exit 1
`,
  pg_restore: `#!/bin/sh
echo "pg_restore: error: unsupported version (1.16) in file header" >&2
exit 1
`,
};

/** The bundled image's psql with sslmode=verify-full: it has no certificate authorities (libpq's own words). */
const NO_AUTHORITIES = {
  psql: `#!/bin/sh
echo 'psql: error: connection to server at "db.example.com" (192.0.2.1), port 5432 failed: SSL error: certificate verify failed: unable to get local issuer certificate' >&2
exit 2
`,
};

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
  async function run(env: string, opts: { oldTools?: boolean; oldImage?: string; pullFails?: boolean; noAuthorities?: boolean } = {}) {
    const dir = mkdtempSync(join(tmpdir(), "m-ai-a-backup-"));
    const bin = join(dir, "bin");
    mkdirSync(bin);
    copyFileSync(SCRIPT, join(dir, "backup.sh"));
    writeFileSync(join(dir, ".env"), env);
    writeFileSync(join(bin, "docker"), DOCKER);
    chmodSync(join(bin, "docker"), 0o755);
    const old = join(dir, "old");
    mkdirSync(old);
    for (const [name, code] of Object.entries(opts.noAuthorities ? NO_AUTHORITIES : OLD_TOOLS)) {
      writeFileSync(join(old, name), code);
      chmodSync(join(old, name), 0o755);
    }
    const r = await new Promise<{ status: number | null; stdout: string; stderr: string }>((resolve, reject) => {
      const p = spawn("bash", [join(dir, "backup.sh")], {
        env: { ...process.env, ...bundled, BACKUP_CALLS: join(dir, "calls.log"), DB_TOOLS: opts.oldTools || opts.oldImage || opts.noAuthorities ? old : "", OLD_IMAGE: opts.oldImage ?? "", PULL_FAILS: opts.pullFails ? "1" : "", PATH: `${bin}${delimiter}${process.env.PATH}` },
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
    // The db container's own tools are new enough: no other image.
    expect(r.calls).not.toMatch(/^(run|pull|image) /m);
  });

  it("dumps a database on a newer PostgreSQL than the bundled image's with the tools of that version", async () => {
    const [v] = await admin<{ server_version_num: string }[]>`SHOW server_version_num`;
    const image = `postgres:${Math.floor(Number(v!.server_version_num) / 10_000)}-alpine`;
    const r = await run(`POSTGRES_PASSWORD=x\nPOSTGRES_DB=${names.old}\nDATABASE_URL="${address(names.app)}"\n`, { oldTools: true });
    expect(r.status, r.stderr).toBe(0);
    const dump = r.files.find((f) => f.endsWith(".dump"))!;
    expect(r.files).toEqual([dump, `${dump}.sha256`]);
    expect(tablesOf(join(r.dir, "backups", dump))).toContain("marker_external");
    // The dump and its check, in containers of that image that reach the database as the db container does.
    const asked = r.calls.split("\n");
    expect(asked).toContain(`pull -q ${image}`);
    const runs = asked.filter((c) => c.startsWith("run "));
    expect(runs).toHaveLength(2);
    // Never in Docker's own log, where the whole database would stay: pg_dump prints it.
    for (const c of runs) expect(c.startsWith(`run --rm -i --log-driver none --network container:db-container ${image} `), c).toBe(true);
    expect(runs[1]).toMatch(/ pg_restore --list$/);
    expect(r.calls).not.toContain(password);
    expect(r.calls).not.toContain(encodeURIComponent(password));
  });

  it("runs every tool in the image BACKUP_CLIENT_IMAGE names, the first question to the database included", async () => {
    const own = "registry.example.com/postgres:99";
    const env = `POSTGRES_PASSWORD=x\nPOSTGRES_DB=${names.old}\nDATABASE_URL="${address(names.app)}"\nBACKUP_CLIENT_IMAGE=${own}\n`;
    // The bundled image cannot open this database at all.
    const r = await run(env, { noAuthorities: true });
    expect(r.status, r.stderr).toBe(0);
    expect(tablesOf(join(r.dir, "backups", r.files.find((f) => f.endsWith(".dump"))!))).toContain("marker_external");
    const asked = r.calls.trim().split("\n");
    expect(asked.filter((c) => c.startsWith("pull "))).toEqual([`pull -q ${own}`]);
    expect(asked.filter((c) => c.startsWith("compose exec "))).toEqual([]);
    const runs = asked.filter((c) => c.startsWith("run "));
    for (const c of runs) expect(c.startsWith(`run --rm -i --log-driver none --network container:db-container ${own} `), c).toBe(true);
    expect(runs.map((c) => /psql|pg_dump|pg_restore/.exec(c)?.[0])).toEqual(["psql", "pg_dump", "pg_dump", "pg_restore"]);
    expect(r.calls).not.toContain(password);
    expect(r.calls).not.toContain(encodeURIComponent(password));

    // Too old for the database, or not to be had: said, with the image's name.
    const old = await run(env, { oldImage: own });
    expect(old.status).toBe(1);
    expect(old.lastError).toMatch(/^backup FAILED: the database in DATABASE_URL runs PostgreSQL (\d+) and the pg_dump of registry\.example\.com\/postgres:99 \(BACKUP_CLIENT_IMAGE in \.env\) is 9: name an image with pg_dump \1$/);
    expect(old.files).toEqual([]);
    const none = await run(env, { pullFails: true });
    expect(none.status).toBe(1);
    expect(none.lastError).toMatch(/^backup FAILED: registry\.example\.com\/postgres:99 \(BACKUP_CLIENT_IMAGE in \.env\) could not be pulled/);
    expect(none.files).toEqual([]);
  });

  it("says what to set when the bundled image cannot check the database's certificate", async () => {
    const r = await run(`POSTGRES_PASSWORD=x\nPOSTGRES_DB=${names.old}\nDATABASE_URL="${address(names.app)}"\n`, { noAuthorities: true });
    expect(r.status).toBe(1);
    expect(r.lastError).toMatch(/^backup FAILED: .+ its certificate could not be checked .+ set BACKUP_CLIENT_IMAGE in \.env to an image that has its certificate authority/);
    expect(r.files).toEqual([]);
  });

  it("says which versions do not go together, and what to set, when the newer tools cannot be had", async () => {
    const r = await run(`POSTGRES_PASSWORD=x\nPOSTGRES_DB=${names.old}\nDATABASE_URL="${address(names.app)}"\n`, { oldTools: true, pullFails: true });
    expect(r.status).toBe(1);
    expect(r.lastError).toMatch(/^backup FAILED: the database in DATABASE_URL runs PostgreSQL \d+ and the bundled pg_dump is 9; postgres:\d+-alpine, .+ could not be pulled .+ set BACKUP_CLIENT_IMAGE in \.env/);
    expect(r.files).toEqual([]);
  });

  it("names the parameter of DATABASE_URL that PostgreSQL's tools do not know", async () => {
    // The server's driver takes ssl=false; pg_dump refuses the whole address for it.
    const env = (query: string) => `POSTGRES_PASSWORD=x\nPOSTGRES_DB=${names.old}\nDATABASE_URL="${address(names.app).replace("sslmode=disable", query)}"\n`;
    const r = await run(env("ssl=false"));
    expect(r.status).toBe(1);
    expect(r.lastError).toMatch(/^backup FAILED: DATABASE_URL in \.env has the parameter "ssl", which pg_dump does not know: .*sslmode=/);
    expect(r.files).toEqual([]);
    // ssl=true it knows, as sslmode=require: a dump where this PostgreSQL has SSL, else that is the reason given.
    const [has] = await admin<{ ssl: string }[]>`SHOW ssl`;
    const on = await run(env("ssl=true"));
    if (has!.ssl === "on") expect(on.status, on.stderr).toBe(0);
    else expect(on.stderr).toMatch(/server does not support SSL, but SSL was required/);
    expect(on.stderr).not.toContain("has the parameter");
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
    expect(r.stderr).toMatch(/password authentication failed/);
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
