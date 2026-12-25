/**
 * deploy/ssh-deploy/deploy-gate.sh, the only command a deploy key can run on a server: the actions listed for that key,
 * with one plain argument, and nothing else, whatever the client asks for. Runs the script with bash (skipped without
 * it); its folder of actions is a temporary one, `sudo` a stand-in that prints what it would run, and `stat` one that
 * says who owns an action, since these tests do not run as root everywhere.
 */
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { beforeAll, describe, expect, it, vi } from "vitest";

vi.setConfig({ testTimeout: 60_000 });

const SCRIPT = join(import.meta.dirname, "..", "..", "..", "deploy", "ssh-deploy", "deploy-gate.sh");
const canRun = process.platform !== "win32" && spawnSync("bash", ["-c", "exit 0"]).status === 0;

describe.skipIf(!canRun)("deploy-gate.sh", () => {
  const dir = mkdtempSync(join(tmpdir(), "m-ai-a-gate-"));
  const actions = join(dir, "actions");
  const bin = join(dir, "bin");
  const gate = join(dir, "deploy-gate");
  const touched = join(dir, "touched");

  beforeAll(() => {
    mkdirSync(actions);
    mkdirSync(bin);
    const program = (path: string, body: string, mode = 0o755) => {
      writeFileSync(path, `#!/usr/bin/env bash\n${body}\n`);
      chmodSync(path, mode);
    };
    const text = readFileSync(SCRIPT, "utf8");
    expect(text).toContain("target=/etc/deploy-gate/$action\n");
    writeFileSync(gate, text.replace("target=/etc/deploy-gate/$action\n", `target=${actions}/$action\n`));
    program(join(bin, "sudo"), `printf '[%s]' "$@"`);
    program(join(bin, "stat"), `case "\${@: -1}" in */not-root) echo 1000 ;; *) echo 0 ;; esac`);
    for (const name of ["m-ai-a", "m-ai-a-status", "other-app", "not-root"]) program(join(actions, name), "exit 0");
    program(join(actions, "not-executable"), "exit 0", 0o644);
    mkdirSync(join(actions, "folder"));
    program(join(dir, "outside"), "exit 0");
  });

  /** What the client asks for, with the actions the key's authorized_keys line lists. */
  const ask = (command: string | undefined, allowed = ["m-ai-a", "m-ai-a-status"]) => {
    const env: NodeJS.ProcessEnv = { ...process.env, PATH: `${bin}${delimiter}${process.env.PATH}` };
    delete env.SSH_ORIGINAL_COMMAND;
    if (command !== undefined) env.SSH_ORIGINAL_COMMAND = command;
    const r = spawnSync("bash", [gate, ...allowed], { encoding: "utf8", cwd: dir, env });
    return { status: r.status, ran: r.stdout, err: r.stderr.trim() };
  };

  it("runs a listed action as root, with its argument or none", () => {
    expect(ask("m-ai-a 1.0.58")).toEqual({ status: 0, ran: `[-n][${actions}/m-ai-a][1.0.58]`, err: "" });
    expect(ask("m-ai-a latest").ran).toBe(`[-n][${actions}/m-ai-a][latest]`);
    expect(ask("m-ai-a-status")).toEqual({ status: 0, ran: `[-n][${actions}/m-ai-a-status]`, err: "" });
  });

  it("refuses an action that is on the server but not listed for this key", () => {
    expect(ask("other-app")).toEqual({ status: 2, ran: "", err: "this key may not run: other-app" });
    // Listed whole: not by its beginning, and a key that lists none runs none.
    expect(ask("m-ai-a-status", ["m-ai-a"]).err).toBe("this key may not run: m-ai-a-status");
    expect(ask("m-ai-a", ["m-ai-a-status"]).err).toBe("this key may not run: m-ai-a");
    expect(ask("m-ai-a", []).err).toBe("this key may not run: m-ai-a");
  });

  it("refuses no command, more than one argument, paths and shell characters, and runs none of it", () => {
    for (const command of [
      undefined,
      "",
      "m-ai-a 1.0.58 extra",
      "../outside",
      "/bin/sh",
      "-i",
      "M-AI-A",
      "m-ai-a ../../etc/passwd",
      `m-ai-a $(touch\${IFS}${touched})`,
      "m-ai-a `id`",
      "m-ai-a 1.0.58;id",
      "m-ai-a *",
      `m-ai-a ${"1".repeat(65)}`,
      "a".repeat(65),
    ]) {
      expect(ask(command, ["m-ai-a", "../outside", "/bin/sh", "-i", "M-AI-A"]), String(command)).toEqual({ status: 2, ran: "", err: "usage: <action> [argument]" });
    }
    // Only the first line is read: a second one is not a second command.
    expect(ask(`m-ai-a 1.0.58\ntouch ${touched}`).ran).toBe(`[-n][${actions}/m-ai-a][1.0.58]`);
    expect(existsSync(touched)).toBe(false);
  });

  it("refuses a listed name whose file is missing, a folder, not executable or not root's", () => {
    for (const name of ["missing", "folder", "not-executable", "not-root"]) {
      expect(ask(name, [name]), name).toEqual({ status: 2, ran: "", err: `unknown action: ${name}` });
    }
  });

  it("answers with the words the Deploy and Operations workflows look for", () => {
    for (const workflow of ["deploy.yml", "operations.yml"]) {
      const text = readFileSync(join(SCRIPT, "..", "..", "..", ".github", "workflows", workflow), "utf8");
      expect(text).toContain("^(this key may not run|unknown action): m-ai-a");
    }
  });
});
