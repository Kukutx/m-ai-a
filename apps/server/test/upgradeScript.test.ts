/**
 * deploy/single-server/upgrade.sh: an install that no script of 1.0.45 or later has prepared (its .env names no
 * database, or its compose file reads no M_AI_A_VERSION) is refused before anything changes, since its stored secrets
 * are under the key of before 1.0.45; one of 1.0.45 to 1.0.58 while it counts such a secret; and none goes back below
 * 1.0.45. install.sh, run again on an install of before 1.0.45, refuses it too. Runs the scripts with bash and stand-ins
 * for docker and the commands that change a machine (skipped without bash and flock).
 */
import { spawnSync } from "node:child_process";
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { describe, expect, it, vi } from "vitest";

vi.setConfig({ testTimeout: 60_000 });

const KIT = join(import.meta.dirname, "..", "..", "..", "deploy", "single-server");
const COMPOSE = readFileSync(join(KIT, "docker-compose.yml"), "utf8");
const hasBash = spawnSync("bash", ["-c", "command -v flock >/dev/null"]).status === 0;
const slash = (path: string) => path.replace(/\\/g, "/");

/** Runs `upgrade.sh <to>` in a folder of its own with this .env and compose file. */
function upgrade(env: string, compose = COMPOSE, to = "1.0.54"): { status: number | null; err: string; env: string; calls: string } {
  const dir = mkdtempSync(join(tmpdir(), "ga-upgrade-"));
  const bin = join(dir, "bin");
  mkdirSync(bin);
  copyFileSync(join(KIT, "upgrade.sh"), join(dir, "upgrade.sh"));
  writeFileSync(join(dir, ".env"), env);
  writeFileSync(join(dir, "docker-compose.yml"), compose);
  const stub = (name: string, body: string) => {
    writeFileSync(join(bin, name), body);
    chmodSync(join(bin, name), 0o755);
  };
  // docker logs its calls; no server runs, and nothing can be pulled or started, so an upgrade goes back at once.
  stub("docker", `#!/usr/bin/env bash\necho "$*" >> "${slash(join(dir, "calls.log"))}"\ncase "$*" in "compose ps"*) exit 0 ;; esac\nexit 1\n`);
  stub("sleep", "#!/usr/bin/env bash\nexit 0\n");
  const r = spawnSync("bash", [join(dir, "upgrade.sh"), to], { encoding: "utf8", env: { ...process.env, PATH: `${bin}${delimiter}${process.env.PATH}` } });
  let calls = "";
  try {
    calls = readFileSync(join(dir, "calls.log"), "utf8");
  } catch {}
  return { status: r.status, err: r.stderr, env: readFileSync(join(dir, ".env"), "utf8"), calls };
}

const REFUSED = /^this install was made before 1\.0\.45: it goes through 1\.0\.58 first \(the install\.sh of 1\.0\.58, \.\/upgrade\.sh 1\.0\.58, then rotate-secrets\), .* Nothing was changed$/m;

describe.skipIf(!hasBash)("upgrade.sh: installs made before 1.0.45", () => {
  it("refuses an install whose .env names no database, before anything changes", () => {
    const env = "DOMAIN=assistant.example.org\nM_AI_A_VERSION=1.0.44\n";
    const r = upgrade(env);
    expect(r.status).toBe(2);
    expect(r.err).toMatch(REFUSED);
    expect(r.env).toBe(env);
    expect(r.calls).toBe("");
  });

  it("refuses one whose compose file reads no M_AI_A_VERSION", () => {
    const env = "POSTGRES_DB=m_ai_a\nCOMPOSE_PROJECT_NAME=m-ai-a\nM_AI_A_VERSION=1.0.44\n";
    const r = upgrade(env, COMPOSE.replaceAll("M_AI_A_VERSION", "OTHER_VERSION"));
    expect(r.status).toBe(2);
    expect(r.err).toMatch(REFUSED);
    expect(r.env).toBe(env);
    expect(r.calls).toBe("");
  });

  it("lets an install of 1.0.45 or later through: it pulls, and goes back to its version when that fails", () => {
    const env = "POSTGRES_DB=m_ai_a\nCOMPOSE_PROJECT_NAME=m-ai-a\nM_AI_A_VERSION=1.0.53\n";
    const r = upgrade(env);
    expect(r.err).not.toMatch(REFUSED);
    expect(r.calls).toContain("compose pull -q server");
    expect(r.err).toContain("the image for 1.0.54 could not be pulled");
    expect(r.status).toBe(1);
    // Its version line as it was; the command the console shows (1.0.55) is written on the way.
    expect(r.env.replace(/^UPDATE_COMMAND='.*'\n/m, "")).toBe(env);
  });
});

/** What the running server's rotateSecrets.js --dry-run prints when `n` action headers are still to re-encrypt. */
const counted = (n: number, unreadable = 0) =>
  ["widgets.identity_secret: 2 stored, 0 to re-encrypt", `actions.headers: 4 stored, ${n} to re-encrypt${unreadable ? `, ${unreadable} UNREADABLE with the configured keys` : ""}`, "operator_push_keys.private_key_enc: 1 stored, 0 to re-encrypt"].join("\n");

interface Server {
  /** The version of the container that runs; null: none does. */
  runs: string | null;
  /** What its image's label says (a build of one's own has none). */
  label?: string;
  /** What the dry run prints, and its exit code. */
  dryRun?: string;
  exit?: number;
  /** Whether the new version becomes ready. */
  ready?: boolean;
}
/** Runs `upgrade.sh <to>` on an install of today's kit whose docker is a stand-in for this server. */
function upgradeFrom(server: Server, to = "1.0.59", more: { env?: string; vars?: Record<string, string>; dir?: string } = {}) {
  const dir = more.dir ?? mkdtempSync(join(tmpdir(), "ga-upgrade-"));
  const bin = join(dir, "bin");
  mkdirSync(bin, { recursive: true });
  copyFileSync(join(KIT, "upgrade.sh"), join(dir, "upgrade.sh"));
  const env = more.env ?? `POSTGRES_DB=m_ai_a\nM_AI_A_VERSION=${server.runs ?? "1.0.58"}\nUPDATE_COMMAND=x\n`;
  writeFileSync(join(dir, ".env"), env);
  writeFileSync(join(dir, "docker-compose.yml"), COMPOSE);
  writeFileSync(join(dir, "calls.log"), "");
  writeFileSync(join(dir, "runs"), server.runs ?? "");
  writeFileSync(join(dir, "dry-run"), server.dryRun ?? counted(0));
  const stub = (name: string, body: string) => {
    writeFileSync(join(bin, name), `#!/usr/bin/env bash\n${body}\n`);
    chmodSync(join(bin, name), 0o755);
  };
  stub("sleep", "exit 0");
  stub("docker", `cd "${slash(dir)}"; echo "$*" >> calls.log; new=$(sed -n 's/^M_AI_A_VERSION=//p' .env)
case "$*" in
  "compose ps -q server") [ ! -s runs ] || echo cid ;;
  *image.version*) echo "${server.label ?? server.runs ?? ""}" ;;
  "inspect -f "*) echo "image-of-$(cat runs)" ;;
  "compose config --images server") echo "image:$new" ;;
  "compose up -d"*) printf %s "$new" > runs ;;
  *rotateSecrets.js*) cat dry-run; exit ${server.exit ?? 0} ;;
  *readyz*) [ "$(cat runs)" = "${server.runs ?? "none"}" ] || exit ${server.ready === false ? 1 : 0} ;;
  *healthz*) echo "{\\"status\\":\\"ok\\",\\"version\\":\\"$(cat runs)\\"}" ;;
  "compose logs "*) echo "This database cannot be used: the server's own words" ;;
esac`);
  const r = spawnSync("bash", [join(dir, "upgrade.sh"), to], { encoding: "utf8", env: { ...process.env, SKIP_SECRETS_CHECK: "", ...more.vars, PATH: `${bin}${delimiter}${process.env.PATH}` } });
  const read = (name: string) => readFileSync(join(dir, name), "utf8");
  const calls = read("calls.log");
  const failed = join(dir, ".upgrade-failed.log");
  return { dir, status: r.status, err: r.stderr, out: r.stdout, runs: read("runs"), unchanged: read(".env") === env && !/compose (pull|up)|^tag /m.test(calls), calls, log: existsSync(failed) ? readFileSync(failed, "utf8") : null };
}

describe.skipIf(!hasBash)("upgrade.sh: the way back", () => {
  it("never goes below 1.0.45, and changes nothing", () => {
    for (const to of ["1.0.44", "1.0.9", "0.9.0"]) {
      const env = "POSTGRES_DB=m_ai_a\nM_AI_A_VERSION=1.0.58\n";
      const r = upgrade(env, COMPOSE, to);
      expect(r.status, to).toBe(2);
      expect(r.err).toBe("versions before 1.0.45 cannot read this server's stored secrets: nothing was changed\n");
      expect(r.env).toBe(env);
      expect(r.calls).toBe("");
    }
  });
});

describe.skipIf(!hasBash)("upgrade.sh: stored secrets a version after 1.0.58 cannot read", () => {
  it("goes on once the running version counts none", () => {
    for (const runs of ["1.0.45", "1.0.58"]) {
      const r = upgradeFrom({ runs });
      expect(r.status, r.err).toBe(0);
      expect(r.calls).toContain("rotateSecrets.js --dry-run");
      expect(r.runs).toBe("1.0.59");
    }
    // Also when asked for "latest", and where some are readable with no key, which an upgrade does not change.
    expect(upgradeFrom({ runs: "1.0.58" }, "latest").calls).toContain("rotateSecrets.js --dry-run");
    expect(upgradeFrom({ runs: "1.0.58", dryRun: counted(0, 1), exit: 2 }).runs).toBe("1.0.59");
  });

  it("stops while it counts any, with the command to run, and changes nothing", () => {
    for (const server of [{ runs: "1.0.58", dryRun: counted(3) }, { runs: "1.0.45", label: "", dryRun: counted(3) }, { runs: "1.0.58", dryRun: counted(3, 1), exit: 2 }]) {
      for (const to of ["1.0.59", "latest"]) {
        const r = upgradeFrom(server, to);
        expect(r.status).toBe(2);
        expect(r.err).toMatch(/^3 stored secrets are still to re-encrypt, .*: run docker compose exec server node dist\/cli\/rotateSecrets\.js, then this again: nothing was changed\n$/);
        expect(r.unchanged, r.calls).toBe(true);
      }
    }
  });

  it("stops when they cannot be counted, and names the way to go on all the same", () => {
    const silent: [Server, RegExp][] = [
      [{ runs: "1.0.58", dryRun: "", exit: 1 }, /could not be counted: docker compose exec server node dist\/cli\/rotateSecrets\.js --dry-run says why/],
      [{ runs: "1.0.58", dryRun: counted(0), exit: 1 }, /could not be counted/],
      [{ runs: "1.0.58", dryRun: "Invalid configuration", exit: 0 }, /could not be counted/],
      [{ runs: null }, /no server is running to count/],
    ];
    for (const [server, why] of silent) {
      const r = upgradeFrom(server);
      expect(r.status).toBe(2);
      expect(r.err).toMatch(why);
      expect(r.err).toMatch(/SKIP_SECRETS_CHECK=1 \.\/upgrade\.sh 1\.0\.59 goes on without counting.*: nothing was changed\n$/);
      expect(r.unchanged, r.calls).toBe(true);
      const on = upgradeFrom(server, "1.0.59", { vars: { SKIP_SECRETS_CHECK: "1" } });
      expect(on.runs, on.err).toBe("1.0.59");
      expect(on.calls).not.toContain("rotateSecrets.js");
    }
  });

  it("sends a server the install.sh of 1.0.58 left on 1.0.44 to 1.0.58 first, whatever it counts, and lets it go there", () => {
    for (const server of [{ runs: "1.0.44" }, { runs: "1.0.44", label: "" }]) {
      const r = upgradeFrom(server);
      expect(r.status).toBe(2);
      expect(r.err).toMatch(/^this server is still on 1\.0\.44: run \.\/upgrade\.sh 1\.0\.58 first, then .*rotateSecrets\.js, then this again: nothing was changed\n$/);
      expect(r.unchanged, r.calls).toBe(true);
      expect(upgradeFrom(server, "1.0.58").runs).toBe("1.0.58");
    }
  });

  it("asks nothing of a later version, nor on the way to one that still reads them", () => {
    for (const [runs, to] of [["1.0.59", "1.0.60"], ["1.0.100", "latest"], ["1.0.57", "1.0.58"], ["1.0.59", "1.0.58"]] as const) {
      const r = upgradeFrom({ runs, dryRun: counted(3) }, to);
      expect(r.status, r.err).toBe(0);
      expect(r.calls).not.toContain("rotateSecrets.js");
    }
    // Stopped, with a later version in .env.
    expect(upgradeFrom({ runs: null }, "1.0.60", { env: "POSTGRES_DB=m_ai_a\nM_AI_A_VERSION=1.0.59\n" }).runs).toBe("1.0.60");
    expect(upgradeFrom({ runs: null }, "1.0.60", { env: "POSTGRES_DB=m_ai_a\nM_AI_A_VERSION=1.0.59  # kept\n" }).runs).toBe("1.0.60");
  });
});

describe.skipIf(!hasBash)("upgrade.sh: a version that does not become ready", () => {
  it("goes back, and keeps the last lines of its log in a file only its owner reads, without printing them where others may look", () => {
    const r = upgradeFrom({ runs: "1.0.59", ready: false }, "1.0.60");
    expect(r.status).toBe(1);
    expect(r.err).toContain("the last lines of the server's log are in ");
    expect(r.err).toContain("1.0.60 did not become ready: going back to ");
    expect(r.err + r.out).not.toContain("the server's own words");
    expect(r.log).toBe("This database cannot be used: the server's own words\n");
    if (process.platform !== "win32") expect(statSync(join(r.dir, ".upgrade-failed.log")).mode & 0o777).toBe(0o600);
    // Read before the container goes.
    expect(r.calls.indexOf("compose logs ")).toBeGreaterThan(r.calls.indexOf("compose up "));
    expect(r.calls.indexOf("compose logs ")).toBeLessThan(r.calls.lastIndexOf("compose up "));
    expect(r.runs).toBe("1.0.59");
    // The next upgrade that succeeds takes the file away.
    expect(upgradeFrom({ runs: "1.0.59" }, "1.0.60", { dir: r.dir }).log).toBeNull();
  });
});

/** Runs `install.sh` on a folder that holds this .env; `volume`: whether its database volume exists; `runs`: its server's version, `stopped` or not. */
function install(env: string, volume: boolean, runs = "", stopped = false): { status: number | null; out: string; env: string; files: string[]; calls: string } {
  const dir = mkdtempSync(join(tmpdir(), "ga-install-"));
  const [bin, at] = [join(dir, "bin"), join(dir, "Assistant")];
  mkdirSync(bin);
  mkdirSync(at);
  writeFileSync(join(at, ".env"), env);
  const stub = (name: string, body: string) => {
    writeFileSync(join(bin, name), `#!/usr/bin/env bash\n${body}\n`);
    chmodSync(join(bin, name), 0o755);
  };
  stub("id", "echo 0");
  for (const name of ["systemctl", "firewall-cmd", "iptables", "netfilter-persistent", "curl", "apt-get", "dnf"]) stub(name, "exit 1");
  // docker logs its calls; nothing can be pulled, so an install that goes on ends there.
  stub("docker", `echo "$*" >> "${slash(join(dir, "calls.log"))}"\ncase "$*" in "compose version") exit 0 ;; "volume inspect assistant_db-data") exit ${volume ? 0 : 1} ;; "compose ps -q server") ${stopped ? "" : "echo cid; "}exit 0 ;; "compose ps -aq server") echo cid; exit 0 ;; inspect*) echo "${runs}"; exit 0 ;; esac\nexit 1`);
  const r = spawnSync("bash", [slash(join(KIT, "install.sh"))], {
    encoding: "utf8",
    env: { ...process.env, PATH: `${bin}${delimiter}${process.env.PATH}`, DIR: slash(at), DOMAIN: "assistant.example.com", VERSION: "1.0.59" },
  });
  return { status: r.status, out: r.stdout + r.stderr, env: readFileSync(join(at, ".env"), "utf8"), files: readdirSync(at).sort(), calls: readFileSync(join(dir, "calls.log"), "utf8") };
}

describe.skipIf(!hasBash)("install.sh on an install made before 1.0.45", () => {
  const SENT_BACK = /^This install was made before 1\.0\.45: it goes through 1\.0\.58 first \(the install\.sh of 1\.0\.58, \.\/upgrade\.sh 1\.0\.58, then rotate-secrets\), .* Nothing was changed in \S+$/m;

  it("refuses it before anything in its folder changes, and starts nothing", () => {
    const env = "SECRET_KEY=x\nDOMAIN=assistant.example.com\n";
    const r = install(env, true);
    expect(r.out).toMatch(SENT_BACK);
    expect(r.status).toBe(1);
    expect(r.env).toBe(env);
    expect(r.files).toEqual([".env"]);
    expect(r.calls.trim().split("\n")).toEqual(["compose version", "volume inspect assistant_db-data"]);
  });

  it("goes on with one of 1.0.45 or later, and with a folder that has only its settings yet", () => {
    for (const [env, volume] of [["POSTGRES_DB=m_ai_a\nSECRET_KEY=x\n", true], ["SECRET_KEY=x\n", false]] as const) {
      const r = install(env, volume);
      expect(r.out).not.toMatch(SENT_BACK);
      expect(r.files).toContain("docker-compose.yml");
      expect(r.env).toMatch(/^POSTGRES_DB=m_ai_a$/m);
      expect(r.calls).toContain("compose pull");
    }
  });
});

describe.skipIf(!hasBash)("install.sh on an install whose .env says latest", () => {
  it("keeps the version that runs, which upgrade.sh moves", () => {
    const env = (version: string) => `POSTGRES_DB=m_ai_a\nSECRET_KEY=x\nM_AI_A_VERSION=${version}\n`;
    const r = install(env("latest"), true, "1.0.58");
    expect(r.env).toMatch(/^M_AI_A_VERSION=1\.0\.58$/m);
    expect(install(env("latest"), true, "1.0.58", true).env, "a stopped server").toMatch(/^M_AI_A_VERSION=1\.0\.58$/m);
    // Written before the images are pulled.
    expect(r.calls.indexOf("inspect --format")).toBeLessThan(r.calls.indexOf("compose pull"));
    expect(install(env("1.0.57"), true, "1.0.58").env).toMatch(/^M_AI_A_VERSION=1\.0\.57$/m);
    // A new one, with nothing that runs yet, takes the version it is given.
    expect(install("SECRET_KEY=x\n", false).env).toMatch(/^M_AI_A_VERSION=1\.0\.59$/m);
  });
});

/** Runs deploy/oracle-cloud/offsite-backup.sh with a stand-in for oci, whose bucket holds these objects. */
function offsite(objects: string[], vars: Record<string, string> = {}) {
  const dir = mkdtempSync(join(tmpdir(), "ga-offsite-"));
  writeFileSync(join(dir, "objects.json"), JSON.stringify(objects, null, 2));
  writeFileSync(join(dir, "oci"), `#!/usr/bin/env bash
cd "${slash(dir)}"
case "$*" in
  "os object list "*) cat objects.json ;;
  "os object-lifecycle-policy put "*) while [ "$1" != --items ]; do shift; done; printf %s "$2" > rule.json ;;
  "os preauth-request list "*) echo "[]" ;;
  *) echo named ;;
esac
`);
  chmodSync(join(dir, "oci"), 0o755);
  const script = slash(join(KIT, "..", "oracle-cloud", "offsite-backup.sh"));
  const r = spawnSync("bash", [script], { encoding: "utf8", env: { ...process.env, COMPARTMENT_ID: "c", OCI_REGION: "eu-milan-1", ...vars, PATH: `${dir}${delimiter}${process.env.PATH}` } });
  const file = join(dir, "rule.json");
  const rules = existsSync(file) ? (JSON.parse(readFileSync(file, "utf8")) as { action: string; timeAmount: number; objectNameFilter: { inclusionPatterns: string[] } }[]) : null;
  // Object Storage's patterns, over the whole name: * is any text, / included, ? one character, [0-9] a digit.
  const matches = (pattern: string, name: string) =>
    new RegExp(`^${pattern.replace(/\[0-9\]|[*?.\\+^$()[\]{}|]/g, (m) => (m === "[0-9]" ? m : m === "*" ? ".*" : m === "?" ? "." : `\\${m}`))}$`).test(name);
  return { status: r.status, out: r.stdout + r.stderr, rules, expires: (name: string) => rules![0]!.objectNameFilter.inclusionPatterns.some((x) => matches(x, name)) };
}

describe.skipIf(!hasBash)("offsite-backup.sh: the copies it lets expire", () => {
  const AT = "20261224-033001";
  /** What a dump's name begins with today, as backup.sh writes it. */
  const [, today] = /^name="(.+-)\$\(date -u \+%Y%m%d-%H%M%S\)\.dump"$/m.exec(readFileSync(join(KIT, "backup.sh"), "utf8"))!;

  it("are this product's dumps and their checksums, and no other file of the bucket", () => {
    const r = offsite([`${today}${AT}.dump`, `${today}${AT}.dump.sha256`, "contract.pdf"]);
    expect(r.status, r.out).toBe(0);
    expect(r.rules).toHaveLength(1);
    expect(r.rules![0]).toMatchObject({ action: "DELETE", timeAmount: 35 });
    for (const end of [".dump", ".dump.sha256"]) expect(r.expires(`${today}${AT}${end}`), end).toBe(true);
    for (const other of [`shop-${AT}.dump`, `shop/${today}${AT}.dump`, "contract.pdf", `${today}20261224.dump`, `${today}yyyymmdd-hhmmss.dump`, `${today}${AT}.dump.part`]) expect(r.expires(other), other).toBe(false);
    expect(r.out).toContain(`Deleted once 35 days old: ${today}<date>-<time>.dump`);
    expect(r.out).not.toContain("NOT deleted");
  });

  it("are those of a former name only when it is given; until then the script says what stays", () => {
    const there = [`former-name-${AT}.dump`, `former-name-${AT}.dump.sha256`, `${today}${AT}.dump`, "contract.pdf"];
    const told = offsite(there);
    expect(told.expires(there[0]!)).toBe(false);
    expect(told.out).toMatch(/^NOT deleted: the bucket also holds dumps whose names begin with: former-name-\. .*FORMER_PREFIX/m);
    for (const FORMER_PREFIX of ["former-name-", "former-name"]) {
      const r = offsite(there, { FORMER_PREFIX });
      for (const name of there.slice(0, 3)) expect(r.expires(name), name).toBe(true);
      for (const other of ["contract.pdf", `shop-${AT}.dump`]) expect(r.expires(other), other).toBe(false);
      expect(r.out).toContain("Deleted once 35 days old: former-name-<date>-<time>.dump");
      expect(r.out).not.toContain("NOT deleted");
    }
    // Nothing that could stand for other names.
    for (const FORMER_PREFIX of ["*", "a b", "x/"]) expect(offsite(there, { FORMER_PREFIX })).toMatchObject({ status: 1, rules: null });
  });
});
