/**
 * scripts/check-image.sh, the check CI makes of a built image: it stops when the classic console at /admin/ is not the
 * one the build packs, or misses a file that its page or its script names. Runs the script with bash and curl against a
 * small server of this test, with a stand-in for docker (skipped without them).
 */
import { spawn, spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

// Every test starts bash and many short programs.
vi.setConfig({ testTimeout: 60_000 });

const REPO = join(import.meta.dirname, "..", "..", "..");
const ready = ["bash", "curl"].every((program) => spawnSync(program, ["--version"]).status === 0);
const slash = (path: string) => path.replace(/\\/g, "/");

/** What the image answers: the new console only with its preview on, the classic one always. */
const CONSOLE = { "/console/": '<div id="root"></div><script type="module" src="/console/assets/index-AbCd1234.js"></script>', "/console/assets/index-AbCd1234.js": "1" };
const ADMIN: Record<string, string> = {
  "/admin/": '<link rel="stylesheet" href="./console.0123456789.css"><script type="module" src="./console.abcdef0123.js"></script>',
  "/admin/console.0123456789.css": "body{}",
  "/admin/console.abcdef0123.js": 'const names={it:["it.00112233aa.json","sha384-x"]}',
  "/admin/it.00112233aa.json": "{}",
};

describe.skipIf(!ready)("check-image.sh", () => {
  const dir = mkdtempSync(join(tmpdir(), "check-image-"));
  const calls = join(dir, "calls.log");
  let files: Record<string, string> = {};
  const server = createServer((req, res) => {
    // The container started last is the one that answers.
    const started = readFileSync(calls, "utf8").split("\n").filter((line) => line.startsWith("run -d") && line.includes("SECRET_KEY")).at(-1) ?? "";
    const all: Record<string, string> = { "/readyz": "{}", ...(started.includes("CONSOLE_PREVIEW=platform") ? CONSOLE : {}), ...files };
    const body = all[req.url ?? ""];
    res.writeHead(body === undefined ? 404 : 200).end(body);
  });

  beforeAll(async () => {
    await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
    const answers = [
      '"image inspect"*) echo 1000000 ;;',
      '"inspect -f"*) echo true ;;',
      `"port "*) echo 127.0.0.1:${(server.address() as AddressInfo).port} ;;`,
      '*"/assets"*) echo index-AbCd1234.js ;;',
    ];
    writeFileSync(join(dir, "docker"), `#!/usr/bin/env bash\necho "$*" >> "${slash(calls)}"\ncase "$*" in\n${answers.join("\n")}\nesac\nexit 0\n`);
    chmodSync(join(dir, "docker"), 0o755);
  });
  afterAll(() => void server.close());

  const check = async (admin: Record<string, string>) => {
    files = admin;
    writeFileSync(calls, "");
    const run = spawn("bash", [slash(join(REPO, "scripts", "check-image.sh")), "image:test"], { env: { ...process.env, PATH: `${dir}${delimiter}${process.env.PATH}` } });
    let out = "";
    for (const stream of [run.stdout, run.stderr]) stream.on("data", (data) => (out += data));
    const status = await new Promise<number | null>((done) => run.on("close", done));
    return { status, out };
  };
  const without = (path: string) => Object.fromEntries(Object.entries(ADMIN).filter(([name]) => name !== path));

  it("passes an image whose console is there with every file", async () => {
    const { status, out } = await check(ADMIN);
    expect(out).toContain("ok: preview off: /admin/ and its 3 files answer 200, /console/ 404");
    expect(status).toBe(0);
  });

  it("stops at one that gives the console's source files", async () => {
    const { status, out } = await check({ ...ADMIN, "/admin/": '<link rel="stylesheet" href="./admin.css"><script type="module" src="./admin.js"></script>' });
    expect(out).toContain("::error::/admin/ names no console.<hash>.js");
    expect(status).toBe(1);
  });

  it("stops at one that misses the script, the stylesheet or a translation", async () => {
    for (const path of Object.keys(ADMIN).slice(1)) {
      const { status, out } = await check(without(path));
      expect(out, path).toContain(`${path} answers 404 instead of 200`);
      expect(status, path).toBe(1);
    }
  });
});
