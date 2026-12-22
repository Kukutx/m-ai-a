// Compares how the widget looks in two versions, element by element, for each preset and in the main states.
//
//   node scripts/widget-style-diff.mjs --before v1.0.53 [--after <ref>|.] [--preset institutional] [--only <regex>]
//
// Each state (the button with the chat closed, start, answer, a person's reply, the wait, the offer of a person,
// resume, the menu, history, right to left, dark, forced colours, reduced motion, a short window, the privacy
// acknowledgement, the list and boxed variants, at a phone with text at 125 %, 1366 x 768 and 2553 x 1382 at 1.5) is
// driven the same way with the widget files of each version, on one server (this checkout's) with the same settings and
// data. Then every element of the widget's shadow root (with ::before, ::after, ::placeholder and ::marker) is read
// with getComputedStyle, with its box, and the two versions are compared value by value. Elements are paired by their
// path of tags and classes, so an element added or removed in between is listed as such and the rest still pair up. The
// chat's CSS rules, as the browser parsed them, are compared too, and screens are taken of the main states, with a
// picture of the pixels that differ.
//
// --before, --after  a tag, branch or commit; "." is this checkout as built (`pnpm -r build`). Default --after: ".".
//                    A ref's widget is built once in a copy of the repository at that commit (git archive, pnpm
//                    install, the widget's build), kept in node_modules/.cache/widget-style-diff/builds of this
//                    checkout for the next run.
// --preset           one preset or a comma-separated list; default: default,institutional,minimal,rounded.
// --only <regex>     only the states whose name matches, e.g. "answer" or "phone".
// --screens all      a screen of every state, not only of the main ones.
// --port <n>         the server's port (default: a free one).
// --out <dir>        where the report goes (default: a new folder of its own in the system's temporary folder, made
//                    for this run and readable only by you; its path is printed at the end).
//
// Needs `pnpm -r build` in this checkout, PostgreSQL with pgvector at E2E_DATABASE_URL (its name with "e2e"; the
// script uses that name with "_style" after it, dropped and created again at each run) and Playwright's Chromium.
// No model provider: answers come from the built-in extractive mode. Invented data only.
// Exit code: 0 when the two versions look the same in every state, 1 when anything differs, 2 when it could not run.
/* global document, getComputedStyle, Image */
import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { dirname, extname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const PRESETS = ["default", "institutional", "minimal", "rounded"];
const { values: opt } = parseArgs({
  options: {
    before: { type: "string" },
    after: { type: "string", default: "." },
    preset: { type: "string", default: PRESETS.join(",") },
    only: { type: "string" },
    screens: { type: "string", default: "main" },
    port: { type: "string" },
    out: { type: "string" },
    help: { type: "boolean", short: "h" },
  },
});
const usage = () => console.log(readFileSync(fileURLToPath(import.meta.url), "utf8").split("\n/* global")[0].replace(/^\/\/ ?/gm, ""));
if (opt.help) {
  usage();
  process.exit(0);
}
const fail = (message) => {
  console.error(`widget-style-diff: ${message}`);
  process.exit(2);
};
if (!opt.before) fail("--before is required (--help for the options)");
const presets = opt.preset.split(",").map((p) => p.trim());
for (const p of presets) if (!PRESETS.includes(p)) fail(`unknown preset ${p} (${PRESETS.join(", ")})`);
if (!process.env.E2E_DATABASE_URL) fail("set E2E_DATABASE_URL to a throwaway PostgreSQL database with pgvector (its name with e2e)");
if (!existsSync(join(root, "apps", "server", "dist", "main.js"))) fail("build this checkout first: pnpm -r build");

const slug = (s) => s.replace(/[^\w.-]+/g, "_");
// The builds of earlier versions are kept in this checkout (not in the shared temporary folder, where another user could
// have made the same path first); the report goes to a folder made for this run, never one that already existed.
const cache = join(root, "node_modules", ".cache", "widget-style-diff");
const out = resolve(opt.out ?? mkdtempSync(join(tmpdir(), `widget-style-diff-${slug(opt.before)}-vs-${slug(opt.after)}-`)));
mkdirSync(join(out, "screens"), { recursive: true });

// ---------------------------------------------------------------------------------------------------------------------
// The widget files of each version.

const run = (cmd, args, cwd) => execFileSync(cmd, args, { cwd, stdio: ["ignore", "inherit", "inherit"], shell: process.platform === "win32" });
const pipe = (a, b) =>
  new Promise((ok, no) => {
    const from = spawn(a[0], a.slice(1), { cwd: root, stdio: ["ignore", "pipe", "inherit"] });
    const to = spawn(b[0], b.slice(1), { stdio: ["pipe", "inherit", "inherit"] });
    from.stdout.pipe(to.stdin);
    let left = 2;
    for (const p of [from, to]) {
      p.on("error", no);
      p.on("exit", (code) => (code ? no(new Error(`${p === from ? a[0] : b[0]} exited with ${code}`)) : --left || ok()));
    }
  });

async function widgetFiles(ref) {
  if (ref === ".") {
    const dir = join(root, "packages", "widget", "dist");
    if (!existsSync(join(dir, "loader.js"))) fail("this checkout's widget is not built: pnpm -r build");
    return { dir, label: "this checkout" };
  }
  let sha;
  try {
    sha = execFileSync("git", ["rev-parse", "--verify", `${ref}^{commit}`], { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  } catch {
    fail(`${ref} is not a tag, branch or commit of this repository (git fetch --tags first?)`);
  }
  const tree = join(cache, "builds", sha.slice(0, 12));
  const dir = join(tree, "packages", "widget", "dist");
  if (!existsSync(join(dir, "loader.js"))) {
    console.log(`building the widget of ${ref} (${sha.slice(0, 10)}) in ${tree}`);
    rmSync(tree, { recursive: true, force: true });
    mkdirSync(tree, { recursive: true });
    await pipe(["git", "archive", "--format=tar", sha], ["tar", "-x", "-C", tree]);
    run("pnpm", ["install", "--frozen-lockfile", "--prefer-offline"], tree);
    run("pnpm", ["--filter", "@m-ai-a/widget...", "run", "build"], tree);
  }
  return { dir, label: `${ref} (${sha.slice(0, 10)})` };
}

const SIDES = { before: await widgetFiles(opt.before), after: await widgetFiles(opt.after) };
for (const side of Object.values(SIDES)) {
  try {
    side.version = JSON.parse(readFileSync(join(side.dir, "manifest.json"), "utf8")).version;
  } catch {
    side.version = "(no manifest.json)";
  }
}
console.log(`before: ${SIDES.before.label}, widget ${SIDES.before.version}; after: ${SIDES.after.label}, widget ${SIDES.after.version}`);

// ---------------------------------------------------------------------------------------------------------------------
// One server for both: this checkout's, on a database of its own, with a document so answers have sources.

const freePort = () =>
  new Promise((ok, no) => {
    const s = createServer();
    s.on("error", no);
    s.listen(0, "127.0.0.1", () => {
      const { port } = s.address();
      s.close(() => ok(port));
    });
  });
const port = opt.port ? Number(opt.port) : await freePort();
const base = `http://localhost:${port}`;
const db = new URL(process.env.E2E_DATABASE_URL);
db.pathname = `${db.pathname}_style`;
const server = spawn(process.execPath, [join(root, "e2e", "start-server.mjs")], {
  env: { ...process.env, E2E_PORT: String(port), E2E_DATABASE_URL: db.href, E2E_STATE: "style-diff" },
  stdio: ["ignore", "ignore", "inherit"],
});
let serverExit = null;
server.on("exit", (code) => (serverExit = code ?? 0));
const stopServer = () => serverExit === null && server.kill("SIGTERM");
process.on("exit", stopServer);
for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => process.exit(2));
for (let t = Date.now(); ; ) {
  if (serverExit !== null) fail(`the server stopped (exit ${serverExit}) before it was ready`);
  if (Date.now() - t > 120_000) fail("the server was not ready after 2 minutes");
  if ((await fetch(`${base}/readyz`).then((r) => r.status, () => 0)) === 200) break;
  await new Promise((r) => setTimeout(r, 500));
}
const seed = JSON.parse(readFileSync(join(root, "e2e", ".seed-style-diff.json"), "utf8"));
const admin = (method, path, body) =>
  fetch(`${base}/v1/admin${path}`, { method, headers: { authorization: `Bearer ${seed.adminKey}`, "content-type": "application/json" }, body: body && JSON.stringify(body) }).then(async (r) => ({ status: r.status, json: await r.json().catch(() => null) }));
await admin("PATCH", `/widgets/${seed.widgetId}`, { defaultLocale: "it" });
const listed = (await admin("GET", "/sources")).json;
const source = (Array.isArray(listed) ? listed : (listed?.items ?? listed?.data ?? [])).find((s) => s.type === "manual");
if (source)
  await admin("PUT", `/sources/${source.id}/documents`, {
    externalId: "orari-anagrafe",
    title: "Orari dell'ufficio anagrafe",
    content: "L'ufficio anagrafe è aperto dal lunedì al venerdì dalle 8:30 alle 12:30 e il giovedì anche dalle 15 alle 17. Per la carta d'identità serve un appuntamento, da prenotare online o allo sportello.",
  });
else console.log("no manual source in the seed: answers will have no sources");

// ---------------------------------------------------------------------------------------------------------------------
// The states.

const IMG = "https://images.example.test/";
const ACCENT = "#2d6a3e";
const SVG = {
  "mascot.svg": `<svg xmlns="http://www.w3.org/2000/svg" width="320" height="319" viewBox="0 0 320 319"><circle cx="160" cy="170" r="140" fill="#e3efe6"/><circle cx="160" cy="150" r="90" fill="${ACCENT}"/><circle cx="128" cy="140" r="14" fill="#fff"/><circle cx="192" cy="140" r="14" fill="#fff"/><path d="M120 190q40 30 80 0" stroke="#fff" stroke-width="10" fill="none" stroke-linecap="round"/><rect x="90" y="250" width="140" height="50" rx="25" fill="${ACCENT}"/></svg>`,
  "mark.svg": `<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24"><path d="M4 5h16v10H9l-5 4z" fill="${ACCENT}"/></svg>`,
  "avatar.svg": `<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64" viewBox="0 0 64 64"><circle cx="32" cy="32" r="32" fill="${ACCENT}"/><circle cx="24" cy="28" r="4" fill="#fff"/><circle cx="40" cy="28" r="4" fill="#fff"/><path d="M22 40q10 8 20 0" stroke="#fff" stroke-width="3" fill="none"/></svg>`,
};
// The widget's settings as the server sends them, with invented texts, pictures and links, in the preset compared.
const settings = (own, preset) => ({
  ...own,
  defaultLocale: "it",
  mainLocale: "it",
  assistant: {
    ...own.assistant,
    name: "Assistente del Comune di esempio",
    greeting: "Benvenuta e benvenuto! Sono l'assistente virtuale del sito: rispondo su servizi, uffici, orari e pratiche, e ti porto alla pagina giusta. Scrivimi pure la tua domanda qui sotto.",
    suggestions: ["Quali sono gli orari dell'anagrafe?", "Come rinnovo la carta d'identità?", "Come pago la tassa sui rifiuti in ritardo?", "Dove trovo i moduli per iscrivermi al nido?"],
    suggestionsQuotesReady: [true, true, true, true],
    placeholder: "Scrivi una domanda…",
  },
  theme: {
    ...own.theme,
    preset, icon: "chat", mode: "auto", intro: null, radius: 16, position: "bottom-right", offsetX: null, offsetY: 120,
    teaser: "Ciao, sono l'assistente. Come posso aiutarti?", teaserMode: "rotate", teaserDelay: 3, teaserOnHover: true, teaserClosable: false, teaserPlacement: "beside",
    subtitle: "Assistente virtuale", accentColor: ACCENT, launcherSize: 64, launcherStyle: "avatar-capsule", launcherLabel: "Chiedi a noi", feedbackStyle: "icons", welcomeStyle: "hero",
    iconUrl: IMG + "avatar.svg", headerIconUrl: IMG + "mark.svg", messageIconUrl: IMG + "mark.svg", welcomeImageUrl: IMG + "mascot.svg", privacyUrl: "https://example.org/privacy",
    links: [
      { url: "https://example.org/segnalazioni", icon: "alert", label: "Segnala un disservizio", description: "Buche, luci, rifiuti: scrivi agli uffici" },
      { url: "https://example.org/prenota", icon: "user", label: "Prenota un turno", description: "Allo sportello, senza coda" },
    ],
  },
  features: { ...own.features, history: true, storage: "session", sources: true, feedback: true },
  privacyAck: null,
  paused: null,
});
const VARIANTS = {
  hero: (c) => c,
  bubble: (c) => ((c.theme.welcomeStyle = "bubble"), c),
  rtl: (c) => ((c.theme.welcomeStyle = "bubble"), (c.defaultLocale = "ar"), (c.mainLocale = "ar"), c),
  noAccent: (c) => ((c.theme.welcomeStyle = "bubble"), (c.theme.accentColor = null), c),
  // No preset sets the list and boxed variants: the page sets their host attributes after the open (below).
  list: (c) => ((c.theme.feedbackStyle = "text"), (c.theme.messageMeta = "name-time"), (c.theme.messageMetaShow = "always"), c),
  ack: (c) => ((c.privacyAck = { version: "v1", url: "https://example.org/privacy", texts: {}, reaskDays: null }), c),
};
const SIZES = {
  phone: { viewport: { width: 390, height: 844 }, mobile: true, dpr: 3, font: 20 },
  1366: { viewport: { width: 1366, height: 768 } },
  2553: { viewport: { width: 2553, height: 1382 }, dpr: 1.5 },
  short: { viewport: { width: 1366, height: 460 } },
};
// [variant, size, colour scheme, state, media, main screen]
const STATES = [
  ...["phone", "1366"].map((size) => ["bubble", size, "light", "closed", null, true]),
  ...["phone", "1366", "2553"].flatMap((size) => ["start", "answer", "operator"].map((state) => ["bubble", size, "light", state, null, true])),
  ["bubble", "1366", "dark", "answer", null, true],
  ["bubble", "1366", "dark", "start", null, false],
  ["bubble", "phone", "dark", "operator", null, false],
  ["hero", "1366", "light", "start", null, false],
  ["hero", "phone", "light", "start", null, false],
  ["hero", "1366", "light", "answer", null, false],
  ...["wait", "offer", "resume", "reopen", "menu", "history"].map((state) => ["bubble", "1366", "light", state, null, false]),
  ["bubble", "phone", "light", "wait", null, false],
  ["rtl", "1366", "light", "answer", null, false],
  ["rtl", "phone", "light", "start", null, false],
  ["noAccent", "1366", "light", "start", null, false],
  ["noAccent", "1366", "light", "answer", null, false],
  ["list", "1366", "light", "start", null, false],
  ["list", "1366", "light", "answer", null, false],
  ["ack", "1366", "light", "start", null, false],
  ["ack", "phone", "light", "start", null, false],
  ["bubble", "short", "light", "answer", null, false],
  ["bubble", "1366", "light", "answer", "forced-colors", false],
  ["bubble", "1366", "light", "answer", "reduced-motion", false],
];
const RUNS = presets
  .flatMap((preset) => STATES.map(([variant, size, scheme, state, media, main]) => ({ preset, variant, size, scheme, state, media, main, name: [preset, variant, state, size, scheme, media].filter(Boolean).join("-") })))
  .filter((r) => !opt.only || new RegExp(opt.only).test(r.name));
if (!RUNS.length) fail(`no state matches ${opt.only}`);

const hostPage = (rtl) => `<!doctype html><html lang="it"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<style>body{margin:0;font-family:system-ui,sans-serif;background:#f2f4f6;color:#1a1a1a}header{background:${ACCENT};color:#fff;padding:24px 48px;font-size:28px;font-weight:700}
main{padding:32px 48px;max-width:900px}p{font-size:18px;line-height:1.6}</style></head>
<body><header>Comune di esempio</header><main><h1>Servizi</h1>${"<p>Testo di prova della pagina del sito, per avere un contenuto dietro al pannello.</p>".repeat(14)}</main>
<script src="${base}/widget/loader.js" data-widget-id="${seed.widgetId}" data-api-base="${base}"${rtl ? ' data-locale="ar"' : ""} async></script></body></html>`;
const TYPES = { ".js": "text/javascript", ".json": "application/json", ".ts": "text/plain" };

const { chromium } = createRequire(join(root, "package.json"))("@playwright/test");
const browser = await chromium.launch({ headless: true, ignoreDefaultArgs: ["--hide-scrollbars"] });
const W = "[data-m-ai-a]";

/** Drives one version's widget into the state; returns the page and what it read. */
async function drive(side, r) {
  const s = SIZES[r.size];
  const notes = [];
  const ctx = await browser.newContext({
    viewport: s.viewport, deviceScaleFactor: s.dpr ?? 1, isMobile: !!s.mobile, hasTouch: !!s.mobile, locale: "it-IT", colorScheme: r.scheme,
    reducedMotion: r.media === "reduced-motion" ? "reduce" : "no-preference", forcedColors: r.media === "forced-colors" ? "active" : "none",
  });
  const page = await ctx.newPage();
  await page.clock.setFixedTime(new Date("2026-03-11T10:30:00+01:00"));
  if (s.font) await (await ctx.newCDPSession(page)).send("Page.setFontSizes", { fontSizes: { standard: s.font, fixed: 13 } });
  await page.route(`${base}/style-diff-host`, (q) => q.fulfill({ contentType: "text/html", body: hostPage(r.variant === "rtl") }));
  await page.route(`${base}/widget/**`, (q) => {
    const file = join(SIDES[side].dir, ...new URL(q.request().url()).pathname.slice("/widget/".length).split("/").filter((p) => p && p !== ".."));
    if (!existsSync(file)) return q.fulfill({ status: 404, body: "" });
    return q.fulfill({ body: readFileSync(file), contentType: TYPES[extname(file)] ?? "application/octet-stream", headers: { "access-control-allow-origin": "*" } });
  });
  await page.route(`${IMG}*`, (q) => q.fulfill({ body: SVG[q.request().url().split("/").pop()] ?? "", contentType: "image/svg+xml", headers: { "access-control-allow-origin": "*" } }));
  await page.route(`${base}/v1/widgets/*/config`, async (q) => {
    const res = await q.fetch();
    const c = VARIANTS[r.variant](settings(await res.json(), r.preset));
    if (r.state === "resume") c.theme.resumeConversation = "ask";
    await q.fulfill({ response: res, json: c });
  });
  const shadow = (sel) => page.waitForFunction((x) => document.querySelector("[data-m-ai-a]")?.shadowRoot?.querySelector(x), sel, { timeout: 15_000 }).then(() => true, () => false);
  const open = async () => {
    await page.evaluate(() => document.querySelector("[data-m-ai-a]").shadowRoot.querySelector(".ga-launcher").click());
    if (!(await shadow(".ga-panel.ga-open"))) notes.push("the panel did not open");
  };
  await page.goto(`${base}/style-diff-host`);
  await page.waitForSelector(W, { state: "attached" });
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(800);
  // "closed": the button and its teaser as a page shows them before anyone opens the chat.
  if (r.state !== "closed") await open();
  if (r.variant === "list")
    await page.evaluate(() => {
      const host = document.querySelector("[data-m-ai-a]");
      host.setAttribute("data-ga-suggestions", "list");
      host.setAttribute("data-ga-messages", "boxed");
    });
  if (r.state !== "start" && r.state !== "closed") {
    const input = page.locator(`${W} .ga-input`);
    await input.fill(r.state === "offer" ? "Vorrei parlare con un operatore" : "Quali sono gli orari dell'anagrafe?");
    await input.press("Enter");
    if (!(await shadow(".ga-msg-assistant .ga-actions, .ga-msg-assistant .ga-error, .ga-propose"))) notes.push("no answer");
    await page.waitForTimeout(600);
  }
  if (r.state === "operator") {
    const id = await page.evaluate((w) => sessionStorage.getItem(`m-ai-a:${w}:conversation`) ?? localStorage.getItem(`m-ai-a:${w}:conversation`), seed.widgetId);
    const codes = [
      (await admin("POST", `/conversations/${id}/assign`, { displayName: "Maria Rossi" })).status,
      (await admin("POST", `/conversations/${id}/reply`, { content: "Buongiorno, sono Maria dell'ufficio. L'anagrafe è aperta dal lunedì al venerdì, dalle 8:30 alle 12:30. Le serve un appuntamento?" })).status,
    ];
    if (codes.some((c) => c >= 300)) notes.push(`the person's reply failed (${codes.join(", ")})`);
    if (!(await shadow(".ga-msg-person"))) notes.push("no person's message");
    await page.waitForTimeout(800);
  }
  if (r.state === "offer" && !(await shadow(".ga-propose"))) notes.push("no offer of a person");
  if (r.state === "wait") {
    await page.locator(`${W} button[aria-label="Parla con un operatore"]`).first().click({ timeout: 8_000 }).catch(() => notes.push("no person button"));
    await page.locator(`${W} button`, { hasText: /^Sì, parla(re)? con un operatore$/ }).first().click({ timeout: 8_000 }).catch(() => notes.push("no Yes button"));
    if (!(await shadow(".ga-wait:not([hidden])"))) notes.push("no wait");
  }
  if (r.state === "resume" || r.state === "reopen") {
    await page.evaluate(() => document.querySelector("[data-m-ai-a]").shadowRoot.querySelector(".ga-launcher").click());
    await page.waitForTimeout(500);
    await open();
    if (!(await shadow(".ga-resume, .ga-previous"))) notes.push("no way back to the conversation");
  }
  if (r.state === "menu" || r.state === "history") {
    await page.locator(`${W} .ga-header button[aria-haspopup="menu"]`).click({ timeout: 8_000 }).catch(() => notes.push("no menu button"));
    if (!(await shadow(".ga-menu:not([hidden])"))) notes.push("no menu");
    if (r.state === "history") {
      const items = page.locator(`${W} .ga-menu-item`);
      const at = (await items.allTextContents()).findIndex((t) => /cronolog|conversazioni/i.test(t));
      if (at >= 0) await items.nth(at).click();
      if (at < 0 || !(await shadow(".ga-history, .ga-history-new"))) notes.push("no history");
    }
  }
  await page.waitForTimeout(r.state === "closed" ? 4500 : 1500);
  if (r.state !== "menu") await page.mouse.move(5, 5);
  await page.waitForTimeout(300);
  const dump = await page.evaluate(() => {
    const root = document.querySelector("[data-m-ai-a]").shadowRoot;
    // Every animation at its start, so both versions are read at the same point.
    for (const a of [...document.getAnimations(), ...(root.getAnimations?.() ?? [])]) {
      try {
        a.pause();
        a.currentTime = 0;
      } catch {}
    }
    const desc = (el) => (el === root.host ? "host" : el.tagName.toLowerCase() + (typeof el.className === "string" && el.className.trim() ? "." + el.className.trim().split(/\s+/).join(".") : ""));
    const path = (el) => {
      const p = [];
      for (let e = el; e && e !== root; e = e.parentNode) p.unshift(desc(e));
      return p.join(" > ");
    };
    const elements = [];
    for (const el of [root.host, ...root.querySelectorAll("*")]) {
      const style = {};
      for (const pseudo of [null, "::before", "::after", "::placeholder", "::marker"]) {
        if (pseudo === "::placeholder" && !/^(INPUT|TEXTAREA)$/.test(el.tagName)) continue;
        if (pseudo === "::marker" && el.tagName !== "LI") continue;
        const cs = getComputedStyle(el, pseudo);
        if ((pseudo === "::before" || pseudo === "::after") && cs.content === "none") continue;
        for (let i = 0; i < cs.length; i++) style[(pseudo ?? "") + cs[i]] = cs.getPropertyValue(cs[i]);
      }
      const b = el.getBoundingClientRect();
      elements.push({ path: el === root.host ? "host" : path(el), box: [b.x, b.y, b.width, b.height].map((v) => Math.round(v * 100) / 100).join(","), style });
    }
    const rules = (root.adoptedStyleSheets ?? []).flatMap((sheet) => [...sheet.cssRules].map((rule) => rule.cssText));
    const panel = root.querySelector(".ga-panel")?.getBoundingClientRect();
    return { elements, rules, panel: panel ? panel.x : null };
  });
  return { page, ctx, dump, notes, size: s };
}

/** Pairs the elements of both versions by path, in document order (longest common subsequence). */
function pair(b, a) {
  const n = b.length, m = a.length;
  const L = Array.from({ length: n + 1 }, () => new Int32Array(m + 1));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) L[i][j] = b[i].path === a[j].path ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
  const pairs = [], onlyBefore = [], onlyAfter = [];
  let i = 0, j = 0;
  while (i < n && j < m) {
    if (b[i].path === a[j].path) pairs.push([b[i++], a[j++]]);
    else if (L[i + 1][j] >= L[i][j + 1]) onlyBefore.push(b[i++].path);
    else onlyAfter.push(a[j++].path);
  }
  while (i < n) onlyBefore.push(b[i++].path);
  while (j < m) onlyAfter.push(a[j++].path);
  return { pairs, onlyBefore, onlyAfter };
}

/** How many pixels differ between two screens, and a picture of them (red on a faded copy of the after screen). */
async function pixels(before, after) {
  const page = await browser.newPage();
  const res = await page.evaluate(
    async ([b64, a64]) => {
      const load = (s) => new Promise((ok, no) => Object.assign(new Image(), { onload() { ok(this); }, onerror: no, src: `data:image/png;base64,${s}` }));
      const [ib, ia] = await Promise.all([load(b64), load(a64)]);
      if (ib.width !== ia.width || ib.height !== ia.height) return { size: `${ib.width}x${ib.height} vs ${ia.width}x${ia.height}` };
      const c = Object.assign(document.createElement("canvas"), { width: ia.width, height: ia.height });
      const x = c.getContext("2d", { willReadFrequently: true });
      x.drawImage(ib, 0, 0);
      const db = x.getImageData(0, 0, c.width, c.height).data;
      x.clearRect(0, 0, c.width, c.height);
      x.drawImage(ia, 0, 0);
      const img = x.getImageData(0, 0, c.width, c.height);
      const da = img.data;
      let n = 0;
      for (let i = 0; i < da.length; i += 4) {
        if (db[i] !== da[i] || db[i + 1] !== da[i + 1] || db[i + 2] !== da[i + 2] || db[i + 3] !== da[i + 3]) {
          n++;
          da[i] = 230, da[i + 1] = 0, da[i + 2] = 0, da[i + 3] = 255;
        } else {
          const g = 255 - (255 - (da[i] + da[i + 1] + da[i + 2]) / 3) * 0.25;
          da[i] = da[i + 1] = da[i + 2] = g, da[i + 3] = 255;
        }
      }
      if (!n) return { n };
      x.putImageData(img, 0, 0);
      return { n, url: c.toDataURL("image/png") };
    },
    [before.toString("base64"), after.toString("base64")],
  );
  await page.close();
  return res;
}

const summary = [];
let differ = 0;
let unreached = 0;
const cap = (list, max = 400) => (list.length > max ? [...list.slice(0, max), `… and ${list.length - max} more`] : list);
for (const r of RUNS) {
  const res = { before: await drive("before", r), after: await drive("after", r) };
  const [b, a] = [res.before.dump, res.after.dump];
  const { pairs, onlyBefore, onlyAfter } = pair(b.elements, a.elements);
  const styles = [];
  let elementsDiffer = 0;
  for (const [eb, ea] of pairs) {
    const lines = [];
    if (eb.box !== ea.box) lines.push(`  box: ${eb.box} -> ${ea.box}`);
    for (const k of new Set([...Object.keys(eb.style), ...Object.keys(ea.style)])) if (eb.style[k] !== ea.style[k]) lines.push(`  ${k}: ${eb.style[k] ?? "(none)"} -> ${ea.style[k] ?? "(none)"}`);
    if (lines.length) elementsDiffer++, styles.push(eb.path, ...lines);
  }
  // The rules of the chat's style sheets as the browser parsed them, as two lists (their order is in the styles above).
  const count = (list) => list.reduce((m, x) => m.set(x, (m.get(x) ?? 0) + 1), new Map());
  const [rb, ra] = [count(b.rules), count(a.rules)];
  const rulesOnlyBefore = [...rb].flatMap(([x, k]) => Array(Math.max(0, k - (ra.get(x) ?? 0))).fill(x));
  const rulesOnlyAfter = [...ra].flatMap(([x, k]) => Array(Math.max(0, k - (rb.get(x) ?? 0))).fill(x));
  let screen = "";
  if (r.main || opt.screens === "all") {
    const shots = {};
    // The same part of the window on both: the panel and what is beside it, or the whole phone screen.
    const left = [b.panel, a.panel].filter((x) => x !== null);
    const vp = res.after.size.viewport;
    const x0 = res.after.size.mobile || !left.length || r.state === "closed" ? 0 : Math.max(0, Math.min(...left) - 24);
    const clip = x0 ? { x: x0, y: 0, width: vp.width - x0, height: vp.height } : undefined;
    for (const side of ["before", "after"]) {
      shots[side] = await res[side].page.screenshot({ clip });
      writeFileSync(join(out, "screens", `${r.name}-${side}.png`), shots[side]);
    }
    if (shots.before.equals(shots.after)) screen = "; screen identical";
    else {
      const px = await pixels(shots.before, shots.after);
      if (px.size) screen = `; screen of another size (${px.size})`;
      else if (!px.n) screen = "; screen identical (pixels)";
      else {
        screen = `; screen: ${px.n} pixels differ`;
        writeFileSync(join(out, "screens", `${r.name}-diff.png`), Buffer.from(px.url.split(",")[1], "base64"));
      }
    }
  }
  for (const side of ["before", "after"]) await res[side].ctx.close();
  const notes = ["before", "after"].flatMap((side) => res[side].notes.map((x) => `${side}: ${x}`));
  if (notes.length) unreached++;
  const same = !styles.length && !onlyBefore.length && !onlyAfter.length && !rulesOnlyBefore.length && !rulesOnlyAfter.length;
  if (!same) differ++;
  const line = `${r.name}: ${same ? "same" : `${elementsDiffer} elements differ, ${onlyBefore.length} only before, ${onlyAfter.length} only after, rules ${rulesOnlyBefore.length} only before and ${rulesOnlyAfter.length} only after`} (${b.elements.length} and ${a.elements.length} elements)${screen}${notes.length ? `; NOT REACHED: ${notes.join(", ")}` : ""}`;
  summary.push(line);
  console.log(line);
  if (!same)
    writeFileSync(
      join(out, `${r.name}.txt`),
      [
        `${r.name}`,
        `before: ${SIDES.before.label}, widget ${SIDES.before.version}`,
        `after: ${SIDES.after.label}, widget ${SIDES.after.version}`,
        "",
        `## Elements only before (${onlyBefore.length})`, ...cap(onlyBefore),
        "",
        `## Elements only after (${onlyAfter.length})`, ...cap(onlyAfter),
        "",
        `## Elements in both whose box or styles differ (${elementsDiffer})`, ...cap(styles, 4000),
        "",
        `## Rules only before (${rulesOnlyBefore.length})`, ...rulesOnlyBefore,
        "",
        `## Rules only after (${rulesOnlyAfter.length})`, ...rulesOnlyAfter,
        "",
      ].join("\n"),
    );
}
await browser.close();
const total = `${RUNS.length} states, ${differ} with differences${unreached ? `, ${unreached} not reached on one version or both (NOT REACHED below)` : ""}`;
writeFileSync(join(out, "summary.txt"), `before: ${SIDES.before.label}, widget ${SIDES.before.version}\nafter: ${SIDES.after.label}, widget ${SIDES.after.version}\n${total}\n\n${summary.join("\n")}\n`);
console.log(`${total}; report in ${out}`);
process.exit(differ ? 1 : 0);
