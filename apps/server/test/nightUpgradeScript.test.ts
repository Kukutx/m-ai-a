/**
 * deploy/single-server/night-upgrade.sh, the host's side of the nightly update (1.0.55): it updates only when the
 * server says so, with a backup first, and tells the server the outcome, also when a step outlives its time limit or the
 * script is stopped half-way; a dry run changes nothing. Runs the script with bash and stand-ins for docker, flock,
 * backup.sh and upgrade.sh that log their calls (skipped without bash).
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
 * `upgrade`: the exit codes of those scripts, or what they run; `term`: the script is sent SIGTERM once upgrade.sh
 * has started.
 */
function run(o: { args?: string[]; answer?: [string, number]; backup?: number | string; upgrade?: number | string; env?: Record<string, string>; term?: boolean } = {}) {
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
  const body = (x: number | string | undefined) => (typeof x === "string" ? x : `exit ${x ?? 0}`);
  const started = slash(join(dir, "started"));
  script(join(dir, "backup.sh"), `echo "backup.sh $*" >> "${log}"\n${body(o.backup)}`);
  script(join(dir, "upgrade.sh"), `echo "upgrade.sh $*" >> "${log}"\n${o.term ? `touch "${started}"\nexec sleep 30` : body(o.upgrade)}`);
  const env = { ...process.env, ...o.env, PATH: `${bin}${delimiter}${process.env.PATH}` };
  const r = o.term
    ? spawnSync("bash", ["-c", 'bash "$1" & pid=$!; for i in $(seq 200); do [ -f "$2" ] && break; sleep 0.1; done; kill -TERM $pid; wait $pid', "sh", slash(join(dir, "night-upgrade.sh")), started], { encoding: "utf8", env })
    : spawnSync("bash", [join(dir, "night-upgrade.sh"), ...(o.args ?? [])], { encoding: "utf8", env });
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

  it("stops a step that outlives its time limit and reports it as failed", () => {
    const r = run({ backup: "exec sleep 30", env: { NIGHT_BACKUP_TIMEOUT: "1s" } });
    expect(r.status).toBe(1);
    expect(r.calls).toEqual(["cli due --claim", "backup.sh ", "cli report --outcome failed --step backup"]);
    expect(r.err).toContain("took longer than 1s");
  });

  it("reports the step it was on when it is stopped half-way", () => {
    const r = run({ term: true });
    expect(r.status).toBe(1);
    expect(r.calls).toEqual(["cli due --claim", "backup.sh ", "upgrade.sh 1.0.56", "cli report --outcome failed --step update"]);
    expect(r.err).toContain("stopped during update");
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

/**
 * The command install.sh and upgrade.sh write into .env for the console (1.0.55): the folder's absolute path, and only
 * when no character of it would be read otherwise by backup.sh's `. ./.env` or by a shell where it is pasted.
 */
describe.skipIf(!hasBash)("the update command written into .env", () => {
  const line = (file: string) => {
    const text = readFileSync(join(REPO, "deploy", "single-server", file), "utf8");
    const found = text.split("\n").find((l) => l.includes("UPDATE_COMMAND") && l.startsWith("if "));
    expect(found, `${file} writes UPDATE_COMMAND under a condition`).toBeTruthy();
    return found!;
  };
  const written = (file: string, folder: string) => {
    const dir = join(mkdtempSync(join(tmpdir(), "ga-cmd-")), folder);
    mkdirSync(dir);
    writeFileSync(join(dir, ".env"), "A=1\n");
    const helpers = 'addenv() { printf "%s=%s\\n" "$1" "$2" >> .env; }\nsetenv() { grep -q "^$1=" .env 2>/dev/null || addenv "$1" "$2"; }\n';
    const r = spawnSync("bash", ["-c", `cd "$1" && ${helpers}${line(file)}\nset -a; . ./.env; set +a; printf '%s' "\${UPDATE_COMMAND-}"`, "sh", dir], { encoding: "utf8" });
    expect(r.status).toBe(0);
    return { value: r.stdout, env: readFileSync(join(dir, ".env"), "utf8") };
  };

  for (const file of ["install.sh", "upgrade.sh"]) {
    it(`${file}: a plain folder gets its absolute upgrade.sh; one with a quote or a space gets none, and .env stays readable`, () => {
      const plain = written(file, "m-ai-a");
      expect(plain.value).toMatch(/^sudo \/.*\/m-ai-a\/upgrade\.sh \{version\}$/);
      for (const odd of ["o'brien", "my app"]) {
        const r = written(file, odd);
        expect(r.value).toBe("");
        expect(r.env).toBe("A=1\n");
      }
    });
  }
});
