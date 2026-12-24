/**
 * What people and programs read while the server does not answer (deploy/unavailable), given by what stands in front of
 * it: the page loads nothing and names nobody, the JSON has the shape of the API's errors; and install.sh brings both, and
 * the Caddyfile that uses them, to a server already installed without touching what its administrator changed. That the
 * fronts give them when they should, and only then: scripts/check-fronts.sh. The page at work: e2e/unavailable-page.spec.js.
 */
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { appendFileSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ErrorBody, ErrorCode } from "@m-ai-a/protocol";
import { Window } from "happy-dom";
import { describe, expect, it, vi } from "vitest";

vi.setConfig({ testTimeout: 180_000 });

const DEPLOY = join(import.meta.dirname, "..", "..", "..", "deploy");
const SINGLE = join(DEPLOY, "single-server");
const read = (...path: string[]) => readFileSync(join(DEPLOY, ...path), "utf8");
const html = read("unavailable", "unavailable.html");
const json = read("unavailable", "unavailable.json");
/** The page as a browser reads it: its comments, which show an example of a logo, are no part of it. */
const page = new new Window().DOMParser().parseFromString(html, "text/html");

describe("what is read while the server does not answer", () => {
  it("the page is whole in its file: it loads nothing, asks only whether the service is ready, and is small", () => {
    const attributes = [...page.querySelectorAll("*")].flatMap((el) => [...el.attributes].map((a) => ({ of: `${el.localName} ${a.name}`, value: a.value })));
    // Its only addresses are the two links to where the reader already is.
    expect(attributes.filter((a) => /^(?:link|img|image|iframe|frame|object|embed|audio|video|source|track|base|form|use) | (?:href|src|srcset|action|poster|style|on\w+)$/.test(a.of))).toEqual([{ of: "a href", value: "" }, { of: "a href", value: "" }]);
    const own = [...page.querySelectorAll("style, script")].map((el) => el.textContent).join("\n");
    expect(own).toContain("--accent");
    expect(own).toContain("location.reload()");
    expect(attributes.map((a) => a.value).join("\n") + own).not.toMatch(/https?:|\/\/[a-z]|url\(|@import/i);
    expect(page.querySelector('meta[http-equiv="Content-Security-Policy"]')?.getAttribute("content")).toMatch(/^default-src 'none'; connect-src 'self'; img-src data:;/);
    expect(page.body.getAttribute("data-ready")).toBe("/readyz");
    // Within the 16 KB an HAProxy takes for the whole answer of an error file.
    expect(Buffer.byteLength(html)).toBeLessThan(8 * 1024);
  });

  it("the page is in both languages without JavaScript, comes back by itself, is in no search engine and names nobody", () => {
    const body = html.slice(html.indexOf("<main>"));
    expect(body).toMatch(/<section lang="it">\s*<h1>Torniamo subito<\/h1>/);
    expect(body).toMatch(/<section lang="en">\s*<h1>Back soon<\/h1>/);
    expect(html).toContain('<noscript><meta http-equiv="refresh" content="30"></noscript>');
    expect(html).toContain('<meta name="robots" content="noindex">');
    expect(html).toContain('<p class="brand"></p>');
    expect(html).not.toMatch(/m-ai-a/i);
  });

  it("the JSON is an error of the API that programs already know, and neither file reads as the API's own `not_found`", () => {
    const { error } = ErrorBody.strict().parse(JSON.parse(json));
    expect(error).toEqual({ code: ErrorCode.Busy, message: expect.any(String), details: { reason: "no_answer" } });
    // The chat on a page tells a widget that is gone from a server that is away by this word (packages/widget/src/loader.ts).
    expect(json + html).not.toContain("not_found");
  });
});

const hasBash = spawnSync("bash", ["-c", "exit 0"]).status === 0;
const slash = (path: string) => path.replace(/\\/g, "/");
/** The part of install.sh that brings the deployment files into its folder, run on its own (the rest installs Docker and starts the server). */
const FILES = /\nmkdir -p sites\n[\s\S]*?(?=\nrand\(\) )/.exec(read("single-server", "install.sh"))![0];
/** The Caddyfile that installations had until 1.0.58. */
const OLD = `# HTTPS certificates are obtained and renewed automatically for {$DOMAIN}.
{$DOMAIN} {
	# Browsers use HTTPS only for this name for a year (HSTS); this name only, not its subdomains.
	header Strict-Transport-Security "max-age=31536000"
	encode zstd gzip
	reverse_proxy server:8787 {
		# Stream answers (Server-Sent Events) without buffering.
		flush_interval -1
	}
}

# Other sites on this server (one file per site, e.g. sites/www.caddy); reload with
#   docker compose exec caddy caddy reload --config /etc/caddy/Caddyfile
import /etc/caddy/sites/*.caddy
`;

describe.skipIf(!hasBash)("install.sh on a server already installed", () => {
  /** An install folder; `run` brings the files into it from a copy of the repository's, and gives the names of those left as they were. */
  function installed(caddyfile?: string) {
    const dir = mkdtempSync(join(tmpdir(), "ga-install-"));
    const at = (name: string) => join(dir, name);
    const from = mkdtempSync(join(tmpdir(), "ga-deploy-"));
    for (const folder of ["single-server", "unavailable"]) mkdirSync(join(from, folder));
    for (const f of ["docker-compose.yml", "backup.sh", "status.sh", "upgrade.sh", "night-upgrade.sh", "Caddyfile"]) copyFileSync(join(SINGLE, f), join(from, "single-server", f));
    for (const f of ["unavailable.html", "unavailable.json"]) copyFileSync(join(DEPLOY, "unavailable", f), join(from, "unavailable", f));
    if (caddyfile !== undefined) writeFileSync(at("Caddyfile"), caddyfile);
    const run = () => {
      const r = spawnSync("bash", ["-c", `set -euo pipefail\ncd "$DIR"\n${FILES}\necho "kept:$kept"`], { encoding: "utf8", env: { ...process.env, DIR: slash(dir), HERE: slash(join(from, "single-server")), RAW: "none" } });
      expect(r.stderr).toBe("");
      expect(r.status).toBe(0);
      return /kept:(.*)/.exec(r.stdout)![1]!.trim();
    };
    return { at, run, from, text: (name: string) => readFileSync(at(name), "utf8") };
  }
  const NEW = read("single-server", "Caddyfile");

  it("has the page's rules in a new Caddyfile, and the two files where that looks for them", () => {
    const s = installed();
    expect(s.run()).toBe("");
    expect([s.text("Caddyfile"), s.text("sites/unavailable.html"), s.text("sites/unavailable.json")]).toEqual([NEW, html, json]);
    expect(NEW).toMatch(/root \* \/etc\/caddy\/sites\n/);
    expect(read("single-server", "docker-compose.yml")).toContain("- ./sites:/etc/caddy/sites:ro");
  });

  it("replaces the Caddyfile of an earlier version, left as it was installed", () => {
    // The sum install.sh knows it by is that of the file as it was published.
    expect(FILES).toContain(createHash("sha256").update(OLD).digest("hex"));
    const s = installed(OLD);
    const file = () => statSync(s.at("Caddyfile"), { bigint: true }).ino;
    const before = file();
    expect(s.run()).toBe("");
    expect(s.text("Caddyfile")).toBe(NEW);
    // The same file, written again: a running Caddy has that one, whatever takes its name; and it reads it before the server goes.
    expect(file()).toBe(before);
    const script = read("single-server", "install.sh");
    expect(script.indexOf("caddy reload --config /etc/caddy/Caddyfile 2>")).toBeLessThan(script.indexOf("\ndocker compose up -d\n"));
    expect(existsSync(s.at("Caddyfile.new"))).toBe(false);
  });

  it("leaves a Caddyfile its administrator changed as it is, with the new one beside it, each time", () => {
    const mine = `${OLD}\nwww.example.com {\n\trespond hello\n}\n`;
    const s = installed(mine);
    for (let i = 0; i < 2; i++) {
      expect(s.run()).toBe("Caddyfile");
      expect([s.text("Caddyfile"), s.text("Caddyfile.new")]).toEqual([mine, NEW]);
    }
    expect(s.text("sites/unavailable.html")).toBe(html);
  });

  it("keeps the page with the installation's name and colour, and brings a newer page to one that has them not", () => {
    const named = installed(OLD);
    named.run();
    const page = html.replace('<p class="brand"></p>', '<p class="brand">Example</p>');
    writeFileSync(named.at("sites/unavailable.html"), page);
    const plain = installed(OLD);
    plain.run();
    for (const s of [named, plain]) {
      appendFileSync(join(s.from, "unavailable", "unavailable.html"), "<!-- newer -->\n");
      appendFileSync(join(s.from, "single-server", "Caddyfile"), "# newer\n");
    }
    expect([named.run(), named.text("sites/unavailable.html")]).toEqual(["sites/unavailable.html", page]);
    expect([plain.run(), plain.text("sites/unavailable.html")]).toEqual(["", `${html}<!-- newer -->\n`]);
    expect(plain.text("Caddyfile")).toBe(`${NEW}# newer\n`);
  });
});
