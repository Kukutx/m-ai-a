/** Where people report a vulnerability (1.0.55): security.txt (RFC 9116), the page /security, and the readiness item. */
import { createHash } from "node:crypto";
import { VendorSettingsPatch } from "@m-ai-a/protocol";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { generateAdminKey } from "../src/auth/adminKey.js";
import { loadConfig } from "../src/config.js";
import { createSql, type Sql } from "../src/db/pool.js";
import { migrate } from "../src/db/migrate.js";
import { createTenant, insertAdminKey } from "../src/db/store.js";
import { createApp } from "../src/http/app.js";
import type { Services } from "../src/http/env.js";
import { SECURITY_PAGE_CSP } from "../src/http/routes/security.js";
import { createLogger } from "../src/lib/log.js";
import { escapeHtml, pageLanguage, PROJECT_REPORT_URL, releaseUrl, securityPage, type SecurityPageInput } from "../src/lib/securityPage.js";
import { contactUri, expiresOn, reportLanguages, SECURITY_TXT_DAYS, securityTxt } from "../src/lib/securityTxt.js";
import { ModelRegistry } from "../src/models/registry.js";
import { createServices } from "../src/services.js";

const SECRET = "test-secret-key-0123456789abcdefghijkl";
const DB = process.env.TEST_DATABASE_URL;
const NOW = new Date("2026-12-17T15:42:10.123Z");

/** The fields of a security.txt, in order, as `name: value` (RFC 9116 §4: a name, a colon, a space, the value). */
const fields = (body: string) =>
  body
    .split("\n")
    .filter((l) => l && !l.startsWith("#"))
    .map((l) => {
      const m = /^([A-Za-z0-9-]+): (\S.*)$/.exec(l);
      if (!m) throw new Error(`not a field: ${JSON.stringify(l)}`);
      return [m[1]!, m[2]!] as const;
    });

describe("security.txt", () => {
  const txt = (over: Partial<Parameters<typeof securityTxt>[0]> = {}) =>
    securityTxt({ contact: "security@example.com", baseUrl: "https://assistant.example.com", language: "it", now: NOW, ...over });

  it("is not made without a contact", () => {
    expect(txt({ contact: null })).toBeNull();
  });

  it("names the contact as a URI (RFC 9116 §2.5.3): an e-mail address with mailto:, a page as the URL parser writes it", () => {
    expect(contactUri("security@example.com")).toBe("mailto:security@example.com");
    expect(contactUri("mailto:security@example.com")).toBe("mailto:security@example.com");
    expect(contactUri("MAILTO:security@example.com")).toBe("mailto:security@example.com");
    expect(contactUri("security+report@example.com")).toBe("mailto:security+report@example.com");
    expect(contactUri("https://example.com/security")).toBe("https://example.com/security");
    // What a URI cannot hold is percent-encoded (RFC 6068 §2: also %, &, ; and = before the @), a name in punycode.
    expect(contactUri('a"b<c>@example.com')).toBe("mailto:a%22b%3Cc%3E@example.com");
    expect(contactUri("a&b=c;d@example.com")).toBe("mailto:a%26b%3Dc%3Bd@example.com");
    expect(contactUri("a%2Fb@example.com")).toBe("mailto:a%2Fb@example.com");
    expect(contactUri("sicurezza@comune.città.it")).toBe("mailto:sicurezza@comune.xn--citt-3na.it");
    expect(contactUri("https://bücher.example/sicurezza")).toBe("https://xn--bcher-kva.example/sicurezza");
    expect(contactUri('https://example.com/a"b<c>')).toBe("https://example.com/a%22b%3Cc%3E");
    // A comma would make two addresses of one (RFC 6068); | is outside RFC 3986.
    expect(contactUri("a,b@example.com")).toBe("mailto:a%2Cb@example.com");
    expect(contactUri("https://example.com/a|b")).toBe("https://example.com/a%7Cb");
  });

  it("takes as a contact only visible text: no control or text-direction characters, so no hidden line or reversed address", () => {
    const ok = (v: string) => VendorSettingsPatch.shape.securityContact.safeParse(v).success;
    expect(ok("security@example.com")).toBe(true);
    expect(ok("https://example.com/security")).toBe(true);
    for (const hidden of ["\u0085", "\u001e", "\u202e", "\u2028", "\u200b"]) expect(ok(`x@exa${hidden}mple.com`), JSON.stringify(hidden)).toBe(false);
    expect(ok("x@example.com\u0085Expires: 1970-01-01T00:00:00Z")).toBe(false);
  });

  it("has Contact, one Expires, the languages, and with an https address Canonical and Policy, one per line ending in LF", () => {
    const body = txt()!;
    expect(body.endsWith("\n")).toBe(true);
    expect(body).not.toMatch(/\r|\n\n/);
    expect(fields(body)).toEqual([
      ["Contact", "mailto:security@example.com"],
      ["Expires", "2027-03-17T00:00:00Z"],
      ["Preferred-Languages", "it, en"],
      ["Canonical", "https://assistant.example.com/.well-known/security.txt"],
      ["Policy", "https://assistant.example.com/security"],
    ]);
    // A trailing slash in PUBLIC_BASE_URL is not doubled; a page contact stays a page.
    expect(fields(txt({ baseUrl: "https://assistant.example.com/", contact: "https://example.com/report" })!)).toContainEqual(["Canonical", "https://assistant.example.com/.well-known/security.txt"]);
    expect(fields(txt({ contact: "https://example.com/report" })!)[0]).toEqual(["Contact", "https://example.com/report"]);
    // Behind a path the host is someone else's site, whose own file applies to it (RFC 9116 §3.1): no Canonical; the
    // policy is the page where this server serves it.
    const prefixed = fields(txt({ baseUrl: "https://www.example.com/assistant/" })!);
    expect(prefixed.map(([n]) => n)).toEqual(["Contact", "Expires", "Preferred-Languages", "Policy"]);
    expect(prefixed).toContainEqual(["Policy", "https://www.example.com/assistant/security"]);
  });

  it("leaves out Canonical and Policy when the address is not https: both must begin with https:// (RFC 9116 §2.5.2, §2.5.7)", () => {
    const names = fields(txt({ baseUrl: "http://localhost:8787" })!).map(([n]) => n);
    expect(names).toEqual(["Contact", "Expires", "Preferred-Languages"]);
  });

  it("expires less than a year ahead, the same all day (RFC 9116 §2.5.5)", () => {
    expect(SECURITY_TXT_DAYS).toBeGreaterThan(0);
    expect(SECURITY_TXT_DAYS).toBeLessThan(365);
    const at = (iso: string) => new Date(expiresOn(new Date(iso))).getTime();
    expect(expiresOn(NOW)).toMatch(/^\d{4}-\d{2}-\d{2}T00:00:00Z$/);
    expect(at("2026-12-17T00:00:00Z")).toBe(at("2026-12-17T23:59:59Z"));
    expect(at("2026-12-18T00:00:00Z") - at("2026-12-17T23:59:59Z")).toBe(86_400_000);
    expect(at("2026-12-17T12:00:00Z") - Date.parse("2026-12-17T00:00:00Z")).toBe(SECURITY_TXT_DAYS * 86_400_000);
  });

  it("asks for reports in the installation's language and in English, once each", () => {
    expect(reportLanguages("it")).toEqual(["it", "en"]);
    expect(reportLanguages("en")).toEqual(["en"]);
    expect(fields(txt({ language: "en" })!)).toContainEqual(["Preferred-Languages", "en"]);
  });
});

describe("the page /security", () => {
  const page = (over: Partial<SecurityPageInput> = {}) =>
    securityPage({ language: "it", contact: null, operator: null, supportMonths: null, version: "1.0.54", theme: "m-ai-a", stylesheets: true, ...over });

  it("says when no contact is set, and still names the project's channel and the national coordinator", () => {
    const html = page();
    expect(html).toContain('<html lang="it">');
    expect(html).toContain("non ha ancora indicato un contatto per la sicurezza");
    expect(html).not.toContain("mailto:");
    expect(html).toContain(`href="${PROJECT_REPORT_URL}"`);
    expect(html).toContain('href="https://segnalazioni.acn.gov.it"');
  });

  it("links the contact, as security.txt names it", () => {
    const mail = page({ contact: "security@example.com" });
    expect(mail).toContain('<a href="mailto:security@example.com">security@example.com</a>');
    expect(mail).not.toContain("non ha ancora indicato");
    expect(page({ contact: "https://example.com/report" })).toContain('<a href="https://example.com/report">https://example.com/report</a>');
    // Characters HTML or a URI treat apart: the link percent-encoded, the text escaped.
    const odd = page({ contact: 'a"b<c>@example.com' });
    expect(odd).toContain('<a href="mailto:a%22b%3Cc%3E@example.com">a&quot;b&lt;c&gt;@example.com</a>');
    expect(odd).not.toContain("<c>");
  });

  it("has what to include, what to expect, the rules, supported versions and the SBOM of this release", () => {
    const html = page({ supportMonths: 24 });
    for (const heading of ["Cosa indicare", "Cosa aspettarti", "Ricerca in buona fede", "Versioni supportate", "Componenti del software (SBOM)"]) expect(html).toContain(`<h2>${heading}</h2>`);
    // The national policy's times as targets, with its exceptions; how a report is handled, and no promise about legal action.
    expect(html).toContain("entro 7 giorni solari e di una correzione entro 90 giorni solari dalla conferma");
    expect(html).toContain("elevata complessità");
    expect(html).toContain("non deve costituire reato");
    expect(html).toContain("la trattiamo in modo riservato");
    expect(html).not.toMatch(/denuncia|querela/);
    expect(page({ language: "en" })).not.toMatch(/complaint|legal action|prosecut/i);
    expect(html).toContain("per 24 mesi dal rilascio");
    expect(page()).toContain(escapeHtml("è supportata l'ultima versione"));
    expect(html).toContain(`href="${releaseUrl("1.0.54")}"`);
    expect(releaseUrl("1.0.54")).toBe("https://github.com/Kukutx/m-ai-a/releases/tag/v1.0.54");
  });

  it("escapes what comes from settings, and runs no script", () => {
    const html = page({ operator: `Esempio <b>"S.r.l."</b> & co`, contact: "security@example.com" });
    expect(html).toContain(escapeHtml(`Il servizio è gestito da Esempio <b>"S.r.l."</b> & co.`));
    expect(html).not.toContain("<b>");
    expect(html).not.toMatch(/<script/i);
    expect(html).not.toMatch(/\son\w+=/i);
  });

  it("is in English too, with a link to each language and the current one marked", () => {
    const en = page({ language: "en", supportMonths: 1 });
    expect(en).toContain('<html lang="en">');
    expect(en).toContain("<h1>Report a vulnerability</h1>");
    expect(en).toContain("for 1 month after its release");
    expect(en).toContain('<a href="?lang=en" hreflang="en" lang="en" aria-current="page">English</a>');
    expect(en).toContain('<a href="?lang=it" hreflang="it" lang="it">Italiano</a>');
  });

  it("takes the installation's look: its theme on <html>, the console's stylesheets when they are served", () => {
    expect(page({ theme: "institutional" })).toContain('<html lang="it" data-console-theme="institutional">');
    // Relative to the page, so that they follow it behind a path prefix.
    expect(page()).toContain('<link rel="stylesheet" href="admin/themes.css">');
    expect(page()).toContain('<link rel="stylesheet" href="admin/fonts/fonts.css">');
    expect(page({ stylesheets: false })).not.toContain("<link");
    // A name that is not a theme's is never written.
    expect(page({ theme: 'x" onload="y' })).toContain('<html lang="it">');
  });

  it("picks the language: asked, then the browser's, then the installation's, then English", () => {
    expect(pageLanguage("en", "it-IT,it;q=0.9", "it")).toBe("en");
    expect(pageLanguage("de", "it-IT,it;q=0.9", "en")).toBe("it");
    expect(pageLanguage(undefined, "de-DE,de;q=0.9,en;q=0.5", "it")).toBe("en");
    expect(pageLanguage(undefined, "fr;q=0.2,it;q=0.8", "en")).toBe("it");
    expect(pageLanguage(undefined, "de", "it")).toBe("it");
    expect(pageLanguage(undefined, undefined, "de")).toBe("en");
    expect(pageLanguage(undefined, "it;q=0", "en")).toBe("en");
  });
});

describe.skipIf(!DB)("security.txt and /security on the server (postgres)", () => {
  let sql: Sql;
  const built: Services[] = [];
  let app: ReturnType<typeof createApp>;
  let adminKey: string;

  const services = (extra: Record<string, string> = {}) => {
    const cfg = loadConfig({ SECRET_KEY: SECRET, DATABASE_URL: DB, LOG_LEVEL: "silent", SERVE_WIDGET: "false", SERVE_CONSOLE: "false", PUBLIC_BASE_URL: "https://assistant.example.com", DEFAULT_LANGUAGE: "it", ...extra });
    const models = new ModelRegistry({ deployments: [{ id: "extractive", provider: "builtin-extractive" }], aliases: { standard: ["extractive"] } });
    const s = createServices(cfg, { sql, log: createLogger("silent"), models });
    built.push(s);
    return createApp(s);
  };
  const admin = async (method: string, path: string, body?: unknown) => {
    const r = await app.request(`/v1/admin${path}`, {
      method,
      headers: { authorization: `Bearer ${adminKey}`, ...(body !== undefined ? { "content-type": "application/json" } : {}) },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    expect(r.status, path).toBeLessThan(300);
    return r.json();
  };

  beforeAll(async () => {
    sql = createSql(DB!, 5);
    await sql.unsafe("DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;");
    await migrate(sql);
    app = services();
    const tenantId = await createTenant(sql, "Esempio");
    const k = generateAdminKey();
    await insertAdminKey(sql, tenantId, "test", k.hash, k.prefix);
    adminKey = k.key;
  });

  afterAll(async () => {
    if (!sql) return;
    for (const s of built) await s.executor.shutdown(1000);
    await sql.end({ timeout: 5 });
  });

  it("answers 404 without a contact, and the page says so; readiness names what is missing", async () => {
    const none = await app.request("/.well-known/security.txt");
    expect(none.status).toBe(404);
    expect((await none.json()).error.code).toBe("not_found");
    const page = await app.request("/security", { headers: { "accept-language": "it-IT,it;q=0.9" } });
    expect(page.status).toBe(200);
    expect(page.headers.get("content-type")).toBe("text/html; charset=utf-8");
    expect(await page.text()).toContain("non ha ancora indicato un contatto per la sicurezza");

    const a = await admin("POST", "/assistants", { name: "Sportello" });
    const { widget } = await admin("POST", "/widgets", { assistantId: a.id, name: "Sito" });
    const item = async () => ((await admin("GET", `/widgets/${widget.id}/readiness`)).items as { id: string; state: string; reason: string | null; severity: string; fix: unknown }[]).find((i) => i.id === "security_contact");
    expect(await item()).toMatchObject({ state: "todo", reason: "not_set", severity: "advice", fix: { page: "settings", id: null } });
    await admin("PATCH", "/settings/vendor", { securityContact: "security@example.com" });
    expect(await item()).toMatchObject({ state: "ok" });
    // The same installation behind an address that is not https: advice again.
    const http = services({ PUBLIC_BASE_URL: "http://assistant.example.com" });
    const r = await http.request(`/v1/admin/widgets/${widget.id}/readiness`, { headers: { authorization: `Bearer ${adminKey}` } });
    expect(((await r.json()).items as { id: string; reason: string }[]).find((i) => i.id === "security_contact")).toMatchObject({ state: "todo", reason: "not_https" });
  });

  it("serves the file once a contact is set: text/plain in UTF-8, named by the setting at once", async () => {
    await admin("PATCH", "/settings/vendor", { securityContact: "security@example.com", legalName: "Esempio S.r.l.", supportPeriodMonths: 36 });
    const r = await app.request("/.well-known/security.txt");
    expect(r.status).toBe(200);
    expect(r.headers.get("content-type")).toBe("text/plain; charset=utf-8");
    const body = await r.text();
    expect(fields(body).map(([n]) => n)).toEqual(["Contact", "Expires", "Preferred-Languages", "Canonical", "Policy"]);
    expect(fields(body)[0]).toEqual(["Contact", "mailto:security@example.com"]);
    expect(Date.parse(fields(body)[1]![1]) - Date.now()).toBeGreaterThan(0);
    expect(fields(body)).toContainEqual(["Policy", "https://assistant.example.com/security"]);
    // A change shows at once; clearing it takes the file away.
    await admin("PATCH", "/settings/vendor", { securityContact: "https://example.com/report" });
    expect(fields(await (await app.request("/.well-known/security.txt")).text())[0]).toEqual(["Contact", "https://example.com/report"]);
    await admin("PATCH", "/settings/vendor", { securityContact: null });
    expect((await app.request("/.well-known/security.txt")).status).toBe(404);
    await admin("PATCH", "/settings/vendor", { securityContact: "security@example.com" });
  });

  it("sends the top-level /security.txt to the one under /.well-known/ (RFC 9116 §3)", async () => {
    const r = await app.request("/security.txt");
    expect(r.status).toBe(301);
    expect(r.headers.get("location")).toBe("/.well-known/security.txt");
  });

  it("shows the page with the contact, the operator and the period, in the browser's language, under a rule that runs nothing and frames nothing", async () => {
    const r = await app.request("/security", { headers: { "accept-language": "en-GB,en;q=0.9" } });
    expect(r.status).toBe(200);
    expect(r.headers.get("content-security-policy")).toBe(SECURITY_PAGE_CSP);
    const policy = new Map(SECURITY_PAGE_CSP.split(";").map((d) => d.trim().split(/\s+/)).map(([k, ...v]) => [k!, v.join(" ")]));
    expect(policy.get("frame-ancestors")).toBe("'none'");
    expect(policy.get("default-src")).toBe("'none'");
    expect(policy.has("script-src")).toBe(false);
    // Styles: this server's and the page's own block, by its hash, and no other inline style.
    expect(policy.get("style-src")).not.toContain("unsafe-inline");
    expect(r.headers.get("vary")).toMatch(/accept-language/i);
    const html = await r.text();
    expect(html).toContain('<html lang="en">');
    expect(html).toContain('<a href="mailto:security@example.com">security@example.com</a>');
    expect(html).toContain("This service is run by Esempio S.r.l.");
    expect(html).toContain("for 36 months after its release");
    // Without the console, no stylesheet of its is named.
    expect(html).not.toContain("admin/themes.css");
    const style = /<style>([\s\S]*?)<\/style>/.exec(html)![1]!;
    expect(policy.get("style-src")).toBe(`'self' 'sha256-${createHash("sha256").update(style).digest("base64")}'`);
    expect(await (await app.request("/security?lang=it")).text()).toContain('<html lang="it">');
  });
});
