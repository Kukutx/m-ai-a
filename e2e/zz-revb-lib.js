// Reviewer B: a server as installed, an invented site and model beside it, and a person who is filmed while using it.
import { execFileSync, spawn } from "node:child_process";
import { appendFileSync, mkdirSync, readFileSync, renameSync, writeFileSync, existsSync } from "node:fs";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { chromium, request as pwRequest } from "@playwright/test";
import { httpsDoor } from "./https-door.js";
import { startMailSink } from "./mail-sink.mjs";

export const root = join(import.meta.dirname, "..");
export const OUT = process.env.REVB_OUT ?? join(root, "revb");
mkdirSync(OUT, { recursive: true });
// Ports the system gives now: another job may hold the ones after this job's own.
const freePorts = async (n) => {
  const held = await Promise.all(Array.from({ length: n }, () => new Promise((ok, no) => { const s = createServer(); s.once("error", no).listen(0, "127.0.0.1", () => ok(s)); })));
  const found = held.map((s) => s.address().port);
  await Promise.all(held.map((s) => new Promise((r) => s.close(r))));
  return found;
};
const [p1, p2, p3, p4] = await freePorts(4);
export const ports = { server: p1, door: p2, site: p3, model: p4 };
export const HOST = "assistant.example.org";
export const ORIGIN = `https://${HOST}`;
export const SITE = `http://www.comune.example:${ports.site}`;
const req = createRequire(join(root, "apps", "server", "package.json"));
const postgres = (await import(pathToFileURL(req.resolve("postgres")).href)).default;
const otp = await import(pathToFileURL(req.resolve("otpauth")).href);
const { Secret, TOTP } = otp.TOTP ? otp : otp.default;
export const codeOf = (key, steps = 0) => new TOTP({ algorithm: "SHA1", digits: 6, period: 30, secret: Secret.fromBase32(key.replace(/\s/g, "")) }).generate({ timestamp: Date.now() + steps * 30_000 });
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const say = (...x) => {
  const line = x.map((v) => (typeof v === "string" ? v : JSON.stringify(v))).join(" ");
  console.log(line);
  appendFileSync(join(OUT, "diario.txt"), `${line}\n`);
};

const url = new URL(process.env.E2E_DATABASE_URL);
url.pathname += "_revb";
export const DB = url.href;
export const db = (fn, name = DB) => {
  const sql = postgres(name, { max: 1, onnotice: () => {} });
  return Promise.resolve(fn(sql)).finally(() => sql.end());
};

let sink;
export const mailFile = join(OUT, "mail.jsonl");
async function envOf() {
  sink ??= await startMailSink(mailFile, 0);
  const env = {
    ...process.env, NODE_ENV: "production", DATABASE_URL: DB, PORT: String(ports.server), PUBLIC_BASE_URL: ORIGIN, LOG_LEVEL: "warn", TRUST_PROXY: "true",
    INGEST_ALLOW_PRIVATE_NETWORKS: "true", OUTBOUND_ALLOW_PRIVATE_NETWORKS: "true", SECRET_KEY: "e2e-only-secret-key-not-for-real-use-0123456789",
    SMTP_URL: `smtp://127.0.0.1:${sink.port}`, MAIL_FROM: "Console <console@example.com>", UPDATE_CHECK: "false", CONSOLE_PREVIEW: "true", WEB_PUSH_HOSTS: "push.invalid",
    NODE_OPTIONS: `--import=${pathToFileURL(join(import.meta.dirname, "zz-revb-dns.mjs")).href}`,
  };
  for (const k of ["ANTHROPIC_API_KEY", "OPENAI_API_KEY", "OPENAI_BASE_URL", "OLLAMA_BASE_URL", "EMBEDDINGS_BASE_URL", "RERANK_BASE_URL", "LOCAL_EMBEDDINGS", "MODELS_CONFIG"]) delete env[k];
  return env;
}
export let adminKey = null;
export let demoWidget = null;
/** A fresh installation in `dir` (this version, or an earlier one), as install.sh makes it. */
export async function install({ dir = root, gallery = [] } = {}) {
  const u = new URL(DB);
  const name = u.pathname.slice(1);
  if (!/e2e/.test(name)) throw new Error("not a test database");
  const admin = postgres({ host: u.hostname, port: u.port, username: decodeURIComponent(u.username), password: decodeURIComponent(u.password), database: "postgres", max: 1, onnotice: () => {} });
  await admin.unsafe(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
  await admin.unsafe(`CREATE DATABASE ${name}`);
  await admin.end();
  const out = execFileSync(process.execPath, [join(dir, "apps", "server", "dist", "cli", "seed.js"), ...gallery], { env: await envOf(), encoding: "utf8" });
  adminKey = /\bga_admin_\S+/.exec(out)?.[0];
  demoWidget = /\/demo\?widget=(wgt_\w+)/.exec(out)?.[1];
  say("installed", dir === root ? "this version" : "earlier version", gallery.join(" "), "key", adminKey ? "ok" : "NO");
}
let child;
let closeDoor;
export async function serve({ dir = root } = {}) {
  child = spawn(process.execPath, [join(dir, "apps", "server", "dist", "main.js")], { env: await envOf(), stdio: ["ignore", "ignore", "inherit"] });
  for (let i = 0; ; i++) {
    const ok = await fetch(`http://localhost:${ports.server}/healthz`).then((r) => r.ok, () => false);
    if (ok) break;
    if (i > 180) throw new Error("the server does not start");
    await sleep(500);
  }
  closeDoor ??= await httpsDoor(HOST, ports.door, ports.server);
}
export async function stop() {
  if (!child) return;
  const gone = new Promise((r) => child.once("exit", r));
  child.kill("SIGTERM");
  await gone;
  child = null;
}
export async function end() {
  await stop();
  await closeDoor?.();
  for (const s of servers) (s.closeAllConnections(), s.close());
  sink?.close?.();
  await browser?.close();
  setTimeout(() => process.exit(0), 500);
}

/** The organization's own site and a model that answers one sentence. */
const servers = [];
export const pasted = { code: "" };
const PAGES = {
  "/": ["Comune di Esempio", "<p>Benvenuti nel sito del Comune di Esempio. Uffici, servizi e notizie.</p>"],
  "/anagrafe": ["Ufficio anagrafe", "<h2>Orari</h2><p>Lo sportello anagrafe è aperto dal lunedì al venerdì, dalle 9:00 alle 12:30. Il giovedì anche dalle 15:00 alle 17:00.</p><h2>Carta d'identità</h2><p>La carta d'identità elettronica si chiede su appuntamento e arriva a casa in sei giorni lavorativi.</p>"],
  "/rifiuti": ["Raccolta dei rifiuti", "<h2>Calendario</h2><p>L'umido si raccoglie il lunedì e il giovedì, la carta il mercoledì, la plastica il venerdì. I sacchi vanno esposti entro le 7:00.</p>"],
  "/privacy": ["Informativa privacy", "<p>Come il Comune di Esempio tratta i dati personali dei visitatori di questo sito.</p>"],
};
const listen = (handler, port) => new Promise((ok, no) => { const s = createServer(handler); servers.push(s); s.once("error", no).listen(port, "127.0.0.1", ok); });
export async function neighbours({ slow = 0 } = {}) {
  await listen(async (rq, rs) => {
    const p = PAGES[new URL(rq.url, SITE).pathname.replace(/(.)\/$/, "$1")];
    if (slow) await sleep(slow);
    if (!p) return rs.writeHead(404, { "content-type": "text/html" }).end("<title>404</title>");
    const nav = Object.entries(PAGES).map(([h, [t]]) => `<a href="${h}">${t}</a>`).join(" · ");
    rs.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(`<!doctype html><html lang="it"><head><title>${p[0]}</title><meta name="viewport" content="width=device-width"><style>body{font:16px/1.5 sans-serif;max-width:60rem;margin:2rem auto;padding:0 1rem}</style></head><body><nav>${nav}</nav><main><h1>${p[0]}</h1>${p[1]}</main>${pasted.code}</body></html>`);
  }, ports.site);
  await listen((rq, rs) => {
    let raw = "";
    rq.on("data", (c) => (raw += c));
    rq.on("end", () => {
      if (rq.url === "/v1/models") return rs.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ object: "list", data: [{ id: "modello-prova" }] }));
      const body = raw ? JSON.parse(raw) : {};
      const text = "Lo sportello anagrafe è aperto dal lunedì al venerdì, dalle 9:00 alle 12:30 [1].";
      if (!body.stream) return rs.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ choices: [{ message: { role: "assistant", content: text }, finish_reason: "stop" }], usage: { prompt_tokens: 12, completion_tokens: 9 } }));
      rs.writeHead(200, { "content-type": "text/event-stream" });
      rs.write(`data: ${JSON.stringify({ choices: [{ delta: { content: text } }] })}\n\n`);
      rs.write(`data: ${JSON.stringify({ choices: [], usage: { prompt_tokens: 12, completion_tokens: 9 } })}\n\n`);
      rs.end("data: [DONE]\n\n");
    });
  }, ports.model);
}

export const call = async (method, path, data, key = adminKey) => {
  const res = await fetch(`http://localhost:${ports.server}/v1/admin${path}`, { method, headers: { authorization: `Bearer ${key}`, ...(data ? { "content-type": "application/json" } : {}) }, body: data ? JSON.stringify(data) : undefined });
  const text = await res.text();
  if (!res.ok) throw new Error(`${method} ${path}: ${res.status} ${text.slice(0, 400)}`);
  return text ? JSON.parse(text) : null;
};
export const mails = () => (existsSync(mailFile) ? readFileSync(mailFile, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)) : []);
export const linkTo = async (address) => {
  for (let i = 0; i < 40; i++) {
    const m = mails().filter((x) => x.to.includes(address) && /set-password\?token=/.test(x.text)).at(-1);
    if (m) return /https?:\/\/\S+#\/set-password\?token=\S+/.exec(m.text)[0];
    await sleep(250);
  }
  throw new Error(`no mail to ${address}`);
};

export const VIEWS = {
  1526: { viewport: { width: 1526, height: 790 }, deviceScaleFactor: 1.25 },
  1366: { viewport: { width: 1366, height: 768 } },
  1920: { viewport: { width: 1920, height: 1080 } },
  768: { viewport: { width: 768, height: 1024 } },
  390: { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, text: 1.25 },
  360: { viewport: { width: 360, height: 640 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, text: 1.25 },
};
let browser;
/** Somebody at a window: every press is written down with its time, and what moved without one. */
export async function person(name, view, { lang = "it-IT", film = false, session = null, cookie = null } = {}) {
  browser ??= await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_PATH || undefined, args: [`--host-resolver-rules=MAP ${HOST} 127.0.0.1:${ports.door}, MAP www.comune.example 127.0.0.1:${ports.site}`] });
  await db((sql) => sql`DELETE FROM rate_limits WHERE key LIKE 'auth:%'`).catch(() => {});
  const { text, ...v } = VIEWS[view];
  const dir = join(OUT, "film");
  const context = await browser.newContext({ ...v, baseURL: ORIGIN, locale: lang, colorScheme: "light", ignoreHTTPSErrors: true, timezoneId: "Europe/Rome", ...(film ? { recordVideo: { dir, size: v.viewport } } : {}) });
  await context.addInitScript(() => {
    if (window.origin === "null") return;
    window.__moves = [];
    try {
      new PerformanceObserver((l) => {
        for (const e of l.getEntries()) window.__moves.push({ at: Math.round(e.startTime), v: +e.value.toFixed(4), input: e.hadRecentInput, what: e.sources.slice(0, 4).map((s) => `${s.node?.nodeName ?? "?"}.${String(s.node?.className ?? "").slice(0, 40)}|${(s.node?.textContent ?? "").trim().slice(0, 30)}| ${Math.round(s.previousRect.x)},${Math.round(s.previousRect.y)} -> ${Math.round(s.currentRect.x)},${Math.round(s.currentRect.y)}`) });
      }).observe({ type: "layout-shift", buffered: true });
    } catch {}
  });
  await context.addInitScript(() => {
    if (window.origin === "null" || window.top !== window) return;
    window.__seen = [];
    let last = "";
    const look = () => {
      const section = document.querySelector("section.page:not(.pending)");
      const fig = section ? section.querySelector(".kpi") : document.querySelector("main .tile-grid");
      const card = [...(section ?? document).querySelectorAll("h2")].find((e) => /^(Primi passi|Getting started|Esempi$|Examples$)/.test(e.textContent.trim()));
      const now = JSON.stringify([fig && fig.getClientRects().length ? Math.round(fig.getBoundingClientRect().y) : null, card ? Math.round(card.getBoundingClientRect().y) : null]);
      if (now !== last) (window.__seen.push([Math.round(performance.now()), ...JSON.parse(now)]), (last = now));
      requestAnimationFrame(look);
    };
    requestAnimationFrame(look);
  });
  if (session) await context.addInitScript((t) => window.origin !== "null" && sessionStorage.setItem("m-ai-a-admin-key", t), session);
  if (cookie) await context.addCookies([{ name: "__Host-ga_console", value: cookie, url: ORIGIN, httpOnly: true, secure: true, sameSite: "Strict" }]);
  const page = await context.newPage();
  page.setDefaultTimeout(12_000);
  if (text) await (await context.newCDPSession(page)).send("Page.setFontSizes", { fontSizes: { standard: 16 * text, fixed: Math.round(13 * text) } });
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const t0 = Date.now();
  const p = { page, context, name, view, presses: 0, fields: 0, errors };
  p.at = () => ((Date.now() - t0) / 1000).toFixed(1);
  p.shot = async (tag, el, { full = false } = {}) => {
    await page.waitForTimeout(350);
    await (el ?? page).screenshot({ path: join(OUT, `${name}-${view}-${tag}.png`), ...(full && !el ? { fullPage: true } : {}) }).catch((e) => say(`! picture ${name}-${view}-${tag}: ${e.message.split("\n")[0]}`));
    const wide = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth).catch(() => 0);
    if (wide > 0) say(`! ${name}-${view}-${tag}: scrolls sideways by ${wide} px`);
  };
  p.press = async (what, locator, { then = null, key = null } = {}) => {
    await page.waitForTimeout(film ? 700 : 50);
    const t = Date.now();
    if (key) await page.keyboard.press(key);
    else await locator.click();
    p.presses++;
    if (then) await then();
    say(`${name}-${view} ${p.at()}s press ${p.presses}: ${what} (${Date.now() - t} ms)`);
  };
  p.type = async (what, locator, value) => {
    await locator.fill(value);
    p.fields++;
    say(`${name}-${view} ${p.at()}s types: ${what}`);
  };
  p.step = async (label, fn) => {
    try {
      return await fn();
    } catch (e) {
      say(`! ${name}-${view} ${label}: ${e.message.split("\n").slice(0, 3).join(" / ")}`);
      await p.shot(`ROTTO-${label.replace(/\W+/g, "-")}`);
      return null;
    }
  };
  p.moves = async (label) => {
    const m = await page.evaluate(() => (window.__moves ?? []).splice(0));
    say(`moves ${name}-${view} ${label}:`, m.filter((x) => x.v > 0.0005));
    return m;
  };
  p.seen = async (label) => {
    const m = await page.evaluate(() => (window.__seen ?? []).splice(0));
    say(`frames ${name}-${view} ${label} [ms, first figure y, card title y]:`, m);
    return m;
  };
  p.close = async () => {
    say(`== ${name}-${view}: ${p.presses} presses, ${p.fields} fields, ${p.at()} s${errors.length ? `; script errors: ${errors.join(" | ")}` : ""}`);
    const video = film ? page.video() : null;
    await context.close();
    if (video) renameSync(await video.path(), join(OUT, `film-${name}-${view}.webm`));
  };
  return p;
}

// The classic console.
export const main = (page) => page.locator("section.page:not(.pending)");
export const ready = async (page) => {
  await page.locator("section.page:not(.pending) #page-title").waitFor();
  await page.waitForFunction(() => !document.querySelector("section.page:not(.pending) .loading") && !document.querySelector("section.page[aria-busy]"));
};
export const card = (page) => main(page).locator(".card").filter({ has: page.locator(".steps, .examples-offer") }).first();
export async function classicIn(page, key = adminKey) {
  await page.goto("/admin/");
  const form = page.locator('.login form:has(input[placeholder="ga_admin_…"])');
  await form.or(page.locator("section.page:not(.pending) #page-title")).first().waitFor({ state: "attached" });
  if (await form.count()) {
    const other = page.locator(".login details.other-ways");
    if ((await other.count()) && (await other.getAttribute("open")) === null) await other.locator("summary").click();
    await form.locator("input").fill(key);
    await form.locator('button[type="submit"]').click();
  }
  await ready(page);
}
export async function go(page, view) {
  await page.goto(`/admin/#/${view}`);
  await page.waitForFunction((v) => document.querySelector("section.page:not(.pending)")?.dataset.route?.startsWith(`#/${v}`), view.split("?")[0]);
  await ready(page);
}
// The new console.
export async function nextIn(page, path = "/console/overview", key = adminKey) {
  await page.goto(path);
  const field = page.locator("#signin-key");
  const inside = page.locator("main [data-slot=card]").first();
  await field.or(inside).first().waitFor({ state: "attached", timeout: 20_000 });
  if (await field.count()) {
    if (!(await field.isVisible())) await page.locator("details:has(#signin-key) > summary").click();
    await field.fill(key);
    await field.press("Enter");
    await field.waitFor({ state: "detached" });
  }
  await inside.waitFor({ timeout: 20_000 });
  await page.waitForFunction(() => !document.querySelector('[data-slot="skeleton"]'));
  await page.waitForTimeout(400);
}
/** Someone of the organization with this role, signed in as single sign-on would: the session's token. */
export async function session(role, name, extra = {}, { signedIn = true } = {}) {
  const email = `${role}@comune.example`;
  const u = await call("POST", "/users", { email, name, role, ...extra });
  const { createLoginCode, redeemLoginCode } = await import(pathToFileURL(join(root, "apps", "server", "dist", "auth", "console.js")).href);
  const { createCookieSession } = await import(pathToFileURL(join(root, "apps", "server", "dist", "auth", "cookieSession.js")).href);
  if (signedIn) await db((sql) => sql`UPDATE console_users SET last_login_at = now() WHERE id = ${u.id}`);
  return db(async (sql) => ({ id: u.id, email, token: (await redeemLoginCode(sql, await createLoginCode(sql, u.id), 1, { ip: null, userAgent: "review" })).token, cookie: await createCookieSession(sql, { userId: u.id }, { method: "sso", factor: null, hours: 2, ip: null, userAgent: "review" }).then((c) => c.token, (e) => (say("cookie", e.message), null)) }));
}
export const write = (name, text) => writeFileSync(join(OUT, name), text);
