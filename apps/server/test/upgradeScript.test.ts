/**
 * deploy/single-server/upgrade.sh: an install that no script of 1.0.45 or later has prepared (its .env names no
 * database, or its compose file reads no M_AI_A_VERSION) is refused before anything changes, since its stored secrets
 * are under the key of before 1.0.45. install.sh, run again on such an install, refuses it too. Runs the scripts with
 * bash and stand-ins for docker and the commands that change a machine (skipped without bash and flock).
 */
import { spawnSync } from "node:child_process";
import { chmodSync, copyFileSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { describe, expect, it, vi } from "vitest";

vi.setConfig({ testTimeout: 60_000 });

const KIT = join(import.meta.dirname, "..", "..", "..", "deploy", "single-server");
const COMPOSE = readFileSync(join(KIT, "docker-compose.yml"), "utf8");
const hasBash = spawnSync("bash", ["-c", "command -v flock >/dev/null"]).status === 0;
const slash = (path: string) => path.replace(/\\/g, "/");

/** Runs `upgrade.sh 1.0.54` in a folder of its own with this .env and compose file. */
function upgrade(env: string, compose = COMPOSE): { status: number | null; err: string; env: string; calls: string } {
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
  const r = spawnSync("bash", [join(dir, "upgrade.sh"), "1.0.54"], { encoding: "utf8", env: { ...process.env, PATH: `${bin}${delimiter}${process.env.PATH}` } });
  let calls = "";
  try {
    calls = readFileSync(join(dir, "calls.log"), "utf8");
  } catch {}
  return { status: r.status, err: r.stderr, env: readFileSync(join(dir, ".env"), "utf8"), calls };
}

const REFUSED = /^this install was made before 1\.0\.45: upgrade it to 1\.0\.58 first .*: nothing was changed$/m;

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

/** Runs `install.sh` on a folder that holds this .env; `volume`: whether its database volume exists. */
function install(env: string, volume: boolean): { status: number | null; out: string; env: string; files: string[]; calls: string } {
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
  stub("docker", `echo "$*" >> "${slash(join(dir, "calls.log"))}"\ncase "$*" in "compose version") exit 0 ;; "volume inspect assistant_db-data") exit ${volume ? 0 : 1} ;; esac\nexit 1`);
  const r = spawnSync("bash", [slash(join(KIT, "install.sh"))], {
    encoding: "utf8",
    env: { ...process.env, PATH: `${bin}${delimiter}${process.env.PATH}`, DIR: slash(at), DOMAIN: "assistant.example.com", VERSION: "1.0.59" },
  });
  return { status: r.status, out: r.stdout + r.stderr, env: readFileSync(join(at, ".env"), "utf8"), files: readdirSync(at).sort(), calls: readFileSync(join(dir, "calls.log"), "utf8") };
}

describe.skipIf(!hasBash)("install.sh on an install made before 1.0.45", () => {
  const SENT_BACK = /^This install was made before 1\.0\.45: upgrade it to 1\.0\.58 first .* Nothing was changed in \S+$/m;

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
