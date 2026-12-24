/**
 * The first installation, run with bash and stand-ins for docker, pnpm and the system's own commands (skipped without
 * bash): scripts/dev.sh opens the database Docker Compose publishes, scripts/quickstart.sh and
 * deploy/single-server/install.sh stop with the server's log when it is not ready and set it up on a second run, and
 * install.sh never leaves the secrets in .env readable by other users of the machine.
 */
import { spawnSync } from "node:child_process";
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { describe, expect, it, vi } from "vitest";

// Every test starts bash and many stand-in programs: a time limit of this file's own.
vi.setConfig({ testTimeout: 60_000 });

const REPO = join(import.meta.dirname, "..", "..", "..");
const canRun = process.platform !== "win32" && spawnSync("bash", ["-c", "exit 0"]).status === 0;

/** A folder with these repository files at the same paths, and bin/ with the stand-ins, each logging its call. */
function sandbox(files: string[], stubs: Record<string, string>) {
  const dir = mkdtempSync(join(tmpdir(), "m-ai-a-install-"));
  for (const file of files) {
    mkdirSync(dirname(join(dir, file)), { recursive: true });
    copyFileSync(join(REPO, file), join(dir, file));
  }
  const bin = join(dir, "bin");
  mkdirSync(bin);
  for (const [name, body] of Object.entries(stubs)) {
    writeFileSync(join(bin, name), `#!/usr/bin/env bash\nprintf '%s\\n' "${name} $*" >> "$CALLS"\n${body}\n`);
    chmodSync(join(bin, name), 0o755);
  }
  const calls = join(dir, "calls.log");
  return {
    dir,
    run(script: string, env: Record<string, string> = {}, args: string[] = []) {
      writeFileSync(calls, "");
      // Only what the scripts need from here: a DATABASE_URL or POSTGRES_PASSWORD of this machine must not reach them.
      const base = { HOME: dir, TMPDIR: tmpdir(), CALLS: calls, PATH: `${bin}${delimiter}${process.env.PATH}` };
      const r = spawnSync("bash", [join(dir, script), ...args], { encoding: "utf8", env: { ...base, ...env } });
      return { status: r.status, out: r.stdout, err: r.stderr, calls: readFileSync(calls, "utf8") };
    },
  };
}

describe.skipIf(!canRun)("scripts/dev.sh", () => {
  /** The DATABASE_URL that `pnpm seed` gets with these lines in .env. */
  const seededWith = (env: string, given: Record<string, string> = {}) => {
    const box = sandbox(["scripts/dev.sh", ".env.example"], { docker: "", pnpm: '[ "$1" != seed ] || printf "url=%s\\n" "$DATABASE_URL"' });
    writeFileSync(join(box.dir, ".env"), env);
    const r = box.run("scripts/dev.sh", given);
    expect(r.status, r.err).toBe(0);
    return /^url=(.*)$/m.exec(r.out)?.[1];
  };

  it("opens the database at the port and with the password docker-compose.yml gives it", () => {
    expect(seededWith("POSTGRES_DB=m_ai_a\n")).toBe("postgres://postgres:postgres@localhost:5432/m_ai_a");
    expect(seededWith("POSTGRES_DB=m_ai_a\nDB_PORT=5433\nPOSTGRES_PASSWORD=other\n")).toBe("postgres://postgres:other@localhost:5433/m_ai_a");
    // The names it reads are the ones the compose file reads.
    const compose = readFileSync(join(REPO, "docker-compose.yml"), "utf8");
    expect(compose).toContain('"127.0.0.1:${DB_PORT:-5432}:5432"');
    expect(compose).toContain("POSTGRES_PASSWORD: ${POSTGRES_PASSWORD:-postgres}");
  });

  it("leaves a DATABASE_URL of yours as it is", () => {
    expect(seededWith("DB_PORT=5433\n", { DATABASE_URL: "postgres://me@db.example.com/mine" })).toBe("postgres://me@db.example.com/mine");
  });
});

/** docker, with a server that is ready while the file `ready` is there; the seed fails without it, as in a container that restarts. */
const DOCKER = `
case "$*" in
  "volume inspect "*) exit 1 ;;
  *readyz*) [ -f "$READY" ] ;;
  *"logs --tail"*) echo "the server's last words" ;;
  *dist/cli/seed.js*) [ -f "$READY" ] || { echo "container is restarting" >&2; exit 1; }; echo "Admin key: ga_first" ;;
esac`;

describe.skipIf(!canRun)("scripts/quickstart.sh", () => {
  const box = () => sandbox(["scripts/quickstart.sh", ".env.example"], { docker: DOCKER, sleep: "" });

  it("creates .env with a secret, waits for the server and passes its options to the seed", () => {
    const b = box();
    writeFileSync(join(b.dir, "ready"), "");
    const r = b.run("scripts/quickstart.sh", { READY: join(b.dir, "ready") }, ["--no-demo-gallery"]);
    expect(r.status, r.err).toBe(0);
    expect(r.calls).toContain("dist/cli/seed.js --no-demo-gallery");
    expect(/^SECRET_KEY=(.*)$/m.exec(readFileSync(join(b.dir, ".env"), "utf8"))?.[1]).toMatch(/^[A-Za-z0-9]{32,48}$/);
  });

  it("stops with the server's log, before the seed, when the server is not ready", () => {
    const b = box();
    const r = b.run("scripts/quickstart.sh", { READY: join(b.dir, "ready") });
    expect(r.status).toBe(1);
    expect(r.out).toContain("the server's last words");
    expect(r.err).toContain("not ready after 2 minutes");
    expect(r.calls).not.toContain("seed.js");
  });
});

describe.skipIf(!canRun)("deploy/single-server/install.sh", () => {
  const SERVER = "deploy/single-server";
  const files = ["docker-compose.yml", "backup.sh", "status.sh", "upgrade.sh", "night-upgrade.sh", "Caddyfile"].map((f) => `${SERVER}/${f}`);

  /** install.sh as it is, but for the system folders it writes to, which are in the sandbox. */
  function box() {
    const b = sandbox([...files, `${SERVER}/install.sh`], {
      docker: DOCKER,
      sleep: "",
      id: "echo 0",
      systemctl: "",
      "firewall-cmd": "",
      iptables: "exit 1",
      // Who may read the copy of .env, at the moment it takes its place.
      mv: '[ "${1:-}" != .env.tmp ] || stat -c "copy mode %a" .env.tmp >> "$CALLS"\nexec /bin/mv "$@"',
    });
    const script = join(b.dir, SERVER, "install.sh");
    for (const folder of ["cron.d", "deploy-gate"]) mkdirSync(join(b.dir, "etc", folder), { recursive: true });
    writeFileSync(script, readFileSync(script, "utf8").replaceAll("/etc/", `${b.dir}/etc/`));
    const target = join(b.dir, "opt");
    const env = { DIR: target, DOMAIN: "assistant.example.com", VERSION: "1.2.3", READY: join(b.dir, "ready") };
    return { ...b, target, install: (more: Record<string, string> = {}) => b.run(`${SERVER}/install.sh`, { ...env, ...more }) };
  }

  it("not ready the first time: stops with the log, and a second run does the first setup", () => {
    const b = box();
    const first = b.install();
    expect(first.status).toBe(1);
    expect(first.out).toContain("the server's last words");
    expect(first.err).toContain("not ready after 2 minutes");
    expect(existsSync(join(b.target, "first-run.txt"))).toBe(false);

    writeFileSync(join(b.dir, "ready"), "");
    const second = b.install();
    expect(second.status, second.err).toBe(0);
    expect(readFileSync(join(b.target, "first-run.txt"), "utf8")).toContain("Admin key: ga_first");
    expect(readFileSync(join(b.dir, "etc", "cron.d", "m-ai-a-backup"), "utf8")).toContain(`root ${b.target}/backup.sh`);
  });

  it("run again, keeps the secrets, the database and the first key", () => {
    const b = box();
    writeFileSync(join(b.dir, "ready"), "");
    expect(b.install().status).toBe(0);
    const env = readFileSync(join(b.target, ".env"), "utf8");
    expect(env).toMatch(/^SECRET_KEY=[A-Za-z0-9]{48}$/m);
    expect(env).toMatch(/^POSTGRES_DB=m_ai_a$/m);
    const again = b.install({ VERSION: "1.2.4" });
    expect(again.status, again.err).toBe(0);
    expect(again.calls).not.toContain("seed.js");
    expect(readFileSync(join(b.target, ".env"), "utf8")).toBe(env);
  });

  it("merges KEYS_FILE into .env, which only its owner can read at every moment", () => {
    const b = box();
    writeFileSync(join(b.dir, "ready"), "");
    const keys = join(b.dir, "keys.env");
    writeFileSync(keys, "# my keys\r\nOPENAI_API_KEY=sk-or-one\r\nDOMAIN=other.example.com\nnot a setting\nLOG_LEVEL=debug\nLOG_LEVEL=warn\n");
    const r = b.install({ KEYS_FILE: keys });
    expect(r.status, r.err).toBe(0);
    const lines = readFileSync(join(b.target, ".env"), "utf8").split("\n");
    for (const line of ["OPENAI_API_KEY=sk-or-one", "DOMAIN=other.example.com", "LOG_LEVEL=warn", "OPENAI_BASE_URL=https://openrouter.ai/api/v1"]) expect(lines).toContain(line);
    expect(lines.filter((l) => /^(DOMAIN|LOG_LEVEL)=/.test(l))).toHaveLength(2);
    expect(lines).not.toContain("not a setting");
    // One copy for each line of the file; none of the values in what the script prints.
    expect(r.calls.match(/^copy mode .*$/gm)).toEqual(Array(4).fill("copy mode 600"));
    expect(r.out + r.err).not.toContain("sk-or-one");
  });
});
