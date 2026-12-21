/**
 * deploy/single-server/night-upgrade.sh, the host's side of the nightly update (1.0.55): it updates only when the
 * server says so, with a backup first, and tells the server the outcome; a dry run changes nothing. Runs the script
 * with bash and stand-ins for docker, flock, backup.sh and upgrade.sh that log their calls (skipped without bash).
 */
import { spawnSync } from "node:child_process";
import { chmodSync, copyFileSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { describe, expect, it, vi } from "vitest";

vi.setConfig({ testTimeout: 60_000 });

const REPO = join(import.meta.dirname, "..", "..", "..");
const SCRIPT = join(REPO, "deploy", "single-server", "night-upgrade.sh");
const hasBash = spawnSync("bash", ["-c", "exit 0"]).status === 0;
const slash = (path: string) => path.replace(/\\/g, "/");

/**
 * Runs the script in a folder of its own. `answer`: what the server's `due` prints, and its exit code; `backup` and
 * `upgrade`: the exit codes of those scripts.
 */
function run(o: { args?: string[]; answer?: [string, number]; backup?: number; upgrade?: number } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "ga-night-"));
  const bin = join(dir, "bin");
  mkdirSync(bin);
  copyFileSync(SCRIPT, join(dir, "night-upgrade.sh"));
  const log = slash(join(dir, "calls.log"));
  const script = (path: string, body: string) => {
    writeFileSync(path, `#!/usr/bin/env bash\n${body}\n`);
    chmodSync(path, 0o755);
  };
  const [text, code] = o.answer ?? ["version=1.0.56", 0];
  script(join(bin, "docker"), `echo "docker $*" >> "${log}"\ncase "$*" in *" due"*) echo '${text}'; exit ${code} ;; esac\nexit 0`);
  script(join(bin, "flock"), "exit 0");
  script(join(dir, "backup.sh"), `echo "backup.sh $*" >> "${log}"\nexit ${o.backup ?? 0}`);
  script(join(dir, "upgrade.sh"), `echo "upgrade.sh $*" >> "${log}"\nexit ${o.upgrade ?? 0}`);
  const r = spawnSync("bash", [join(dir, "night-upgrade.sh"), ...(o.args ?? [])], { encoding: "utf8", env: { ...process.env, PATH: `${bin}${delimiter}${process.env.PATH}` } });
  let calls: string[] = [];
  try {
    calls = readFileSync(join(dir, "calls.log"), "utf8").trim().split("\n");
  } catch {
    // Nothing was called.
  }
  const cli = "docker compose exec -T server node dist/cli/updates.js";
  return { status: r.status, out: r.stdout, err: r.stderr, calls: calls.map((c) => c.replace(cli, "cli")) };
}

describe.skipIf(!hasBash)("night-upgrade.sh", () => {
  it("does nothing, quietly, when the server says it is not time", () => {
    const r = run({ answer: ["not due: off", 3] });
    expect(r.status).toBe(0);
    expect(r.out).toBe("");
    expect(r.calls).toEqual(["cli due --claim"]);
  });

  it("backs up, updates to the version the server names and reports success, in this order", () => {
    const r = run();
    expect(r.status).toBe(0);
    expect(r.calls).toEqual(["cli due --claim", "backup.sh ", "upgrade.sh 1.0.56", "cli report --outcome ok"]);
    expect(r.out).toContain("night update to 1.0.56: done");
  });

  it("does not update when the backup fails, and reports it", () => {
    const r = run({ backup: 1 });
    expect(r.status).toBe(1);
    expect(r.calls).toEqual(["cli due --claim", "backup.sh ", "cli report --outcome failed --step backup"]);
  });

  it("reports a failed update (upgrade.sh has put the previous version back)", () => {
    const r = run({ upgrade: 1 });
    expect(r.status).toBe(1);
    expect(r.calls).toEqual(["cli due --claim", "backup.sh ", "upgrade.sh 1.0.56", "cli report --outcome failed --step update"]);
  });

  it("on a dry run says what it would do and changes nothing", () => {
    const due = run({ args: ["--dry-run", "--now", "2026-12-22T01:00:00Z"] });
    expect(due.status).toBe(0);
    expect(due.out).toContain("dry run: would run ./backup.sh, then ./upgrade.sh 1.0.56");
    expect(due.calls).toEqual(["cli due --now 2026-12-22T01:00:00Z"]);
    const not = run({ args: ["--dry-run"], answer: ["not due: outside_window", 3] });
    expect(not.status).toBe(0);
    expect(not.out).toContain("dry run: nothing to do now (outside_window)");
    expect(not.calls).toEqual(["cli due"]);
  });

  it("runs nothing on an answer it does not expect, or none", () => {
    const odd = run({ answer: ["version=1.0.56; rm -rf /", 0] });
    expect(odd.status).toBe(1);
    expect(odd.calls).toEqual(["cli due --claim"]);
    const down = run({ answer: ["", 1] });
    expect(down.status).toBe(1);
    expect(down.err).toContain("the server did not say whether to update");
    expect(down.calls).toEqual(["cli due --claim"]);
    expect(run({ args: ["--force"] }).status).toBe(2);
  });
});
