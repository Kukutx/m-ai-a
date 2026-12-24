// The provider console (/console/platform, apps/console/src/platform) on the preview server (e2e/preview.js).
// A customer's person never reaches it: the address reads "Page not found" and nothing asks the platform API. An
// operator's pages are drawn from the platform API's answers, given here by the test (the preview server runs without
// the platform API, whose own tests are the server's): every page opens and fits the screen at 1366×768 and on a phone
// with text at 125 %. With PLATFORM_SHOTS set to a folder, also on a 4K screen at 150 %, each in light and dark, and
// each page is photographed there. How we look after each customer («Managed by us» or «Status only») shows on the
// customers' board and changes with the operator's code; entering a managed customer's console opens a new tab that
// learns its session from the page that opened it, under a banner that says so (on the real API:
// console-next-tabs.spec.js). A customer's lifecycle: suspending and
// scheduling a deletion send what was typed with the operator's code, and the daily ceiling its value. An operator's way
// in: every address of the console leads to the provider's pages, first through the authenticator app's set-up where
// there is none; the card names the person and their platform role, whole. The customers' names never break inside a
// word, and on a phone the first customer is on the first screen. Once settled, nothing on these pages moves by itself.
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { allowConsoleError, clearSignInLimits, expect, nextKeyField, seed, test as base } from "./helpers.js";
import { preview } from "./preview.js";
import { moving, movingWhilePressed } from "./still.js";
import { upgradable } from "./upgrade.js";

const test = base.extend({
  // The browser's own text size, 1.25 for 125 % (as console-next-devices.spec.js).
  textScale: [1, { option: true }],
  page: async ({ page, textScale }, use) => {
    if (textScale !== 1) {
      const cdp = await page.context().newCDPSession(page);
      await cdp.send("Page.setFontSizes", { fontSizes: { standard: Math.round(16 * textScale), fixed: Math.round(13 * textScale) } });
    }
    await use(page);
  },
});

const SHOTS = process.env.PLATFORM_SHOTS;
const key = () => seed(preview.state).adminKey;
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const at = (msAgo) => new Date(Date.now() - msAgo).toISOString();
const NOT_FOUND = /^(Page not found|Pagina non trovata)$/;

test.beforeEach(() => clearSignInLimits(preview.database));

/** Signs in with the admin key on the page at `path` (a new page load finds the session again: once in each test). */
async function signIn(page, path = "/console/overview") {
  await page.goto(path);
  const field = await nextKeyField(page);
  await field.fill(key());
  await field.press("Enter");
  await expect(field).toBeHidden();
}

/**
 * Moves inside the console without loading a page, as a link does (the router hears pushState by itself); once a page is
 * shown, as nobody follows a link before.
 */
const go = async (page, path) => {
  await expect(page.locator("h1, [data-slot=empty]").first()).toBeVisible();
  await page.evaluate((to) => history.pushState({}, "", to), path);
};

test("a customer's person who opens the provider console finds no page, and nothing asks the platform API", async ({ page }) => {
  const platformCalls = [];
  page.on("request", (r) => {
    if (new URL(r.url()).pathname.startsWith("/v1/platform/")) platformCalls.push(r.url());
  });
  await signIn(page);
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await go(page, "/console/platform");
  await expect(page.getByText(NOT_FOUND)).toBeVisible();
  await go(page, "/console/platform/customers/ten_x/overview");
  await expect(page.getByText(NOT_FOUND)).toBeVisible();
  expect(platformCalls).toEqual([]);
});

test("with CONSOLE_PREVIEW=platform, a customer's session left on this browser is ended, and the classic console opens", async ({ page, context }) => {
  // The server's answer under platform mode (its own test: consolePlatformMode.test.ts), here for a session made before it.
  await signIn(page, "/console/");
  allowConsoleError(page, /status of 403 .*\/v1\/admin\/me/);
  const ended = [];
  await page.route("**/v1/admin/me", (route) =>
    route.request().headers()["x-m-ai-a-session"]
      ? route.fulfill({ status: 403, json: { error: { code: "forbidden", message: "this console is for the provider's staff", details: { reason: "console_platform_only" } } } })
      : route.fallback(),
  );
  page.on("request", (r) => r.url().endsWith("/v1/admin/logout") && ended.push(r.headers()["x-m-ai-a-session"]));
  await page.reload();
  await page.waitForURL(/\/admin\//);
  expect(ended).toEqual([expect.stringMatching(/^ses_/)]);
  // What is left of the cookie opens nothing.
  await expect.poll(async () => (await context.request.get("/auth/console-session", { headers: { "x-m-ai-a-console": "1" } })).json()).toEqual({ session: null });
});

// --- The platform API's answers for an operator (example data only) ---

const ALL = [
  "platform:tenants.read", "platform:tenants.write", "platform:tenants.delete", "platform:limits.write", "platform:recovery", "platform:support",
  "platform:people.search", "platform:billing.read", "platform:log.read", "platform:operators.read", "platform:operators.manage", "platform:keys.manage",
  "platform:vendor.read", "platform:vendor.write",
];
const ME = { kind: "operator", id: "usr_op1", name: "Operatrice di esempio", email: "operatrice@example.org", role: "platform_owner", permissions: ALL, organization: { id: "ten_platform", name: "Fornitore di esempio" } };

const health = (h = {}) => ({
  lastConversationAt: at(2 * HOUR),
  lastSignInAt: at(DAY),
  people: { active: 6, owners: 2, ownersWithoutSecondFactor: 0 },
  sites: { total: 2, paused: 0, notReady: 0, blockingSteps: 0 },
  tokensToday: 182_000,
  budgetUsedToday: 0.36,
  sitesOverBudget: 0,
  failingSources: { count: 0, since: null },
  handoffsWaiting: 0,
  computedAt: at(0),
  ...h,
});
const tenant = (i, name, over = {}) => ({
  id: `ten_e2e_${i}`,
  name,
  externalId: `CLI-${1000 + i}`,
  status: "active",
  metadata: { piano: i % 2 ? "standard" : "avanzato", regione: "nord" },
  createdAt: at(400 * DAY - i * 30 * DAY),
  updatedAt: at(3 * DAY),
  suspendedAt: null,
  usage: { conversations: 4200 - i * 500, inputTokens: 21_400_000 - i * 2_000_000, outputTokens: 3_100_000 - i * 300_000 },
  suspensionReason: null,
  deletion: null,
  dailyTokenCeiling: null,
  management: "status_only",
  ...over,
});
const site = (id, name, over = {}) => ({ id, name, kind: "website", paused: false, ready: true, open: { blocking: 0, advice: 1 }, tokensToday: 91_000, dailyBudget: 500_000, ...over });

const CUSTOMERS = [
  tenant(1, "Comune di esempio", {
    management: "managed",
    dailyTokenCeiling: 2_000_000,
    health: health({
      people: { active: 14, owners: 3, ownersWithoutSecondFactor: 1 },
      sites: { total: 3, paused: 0, notReady: 1, blockingSteps: 2 },
      tokensToday: 640_000,
      budgetUsedToday: 0.92,
      failingSources: { count: 1, since: at(3 * DAY) },
      handoffsWaiting: 2,
      siteList: [
        site("wgt_e2e_1", "Sito istituzionale", { tokensToday: 460_000 }),
        site("wgt_e2e_2", "Sportello telematico", { ready: false, open: { blocking: 2, advice: 3 }, tokensToday: 120_000, dailyBudget: 130_000 }),
        site("wgt_e2e_3", "Canale di messaggistica", { kind: "channel", tokensToday: 60_000, dailyBudget: null }),
      ],
    }),
  }),
  tenant(2, "Unione dei comuni di esempio", { health: health() }),
  tenant(3, "Azienda sanitaria di esempio", { health: health({ sites: { total: 4, paused: 1, notReady: null, blockingSteps: null }, budgetUsedToday: 1.08, sitesOverBudget: 1, tokensToday: 1_240_000 }) }),
  tenant(4, "Camera di commercio di esempio", { health: health({ people: { active: 2, owners: 0, ownersWithoutSecondFactor: 0 }, lastConversationAt: at(40 * DAY), lastSignInAt: null, tokensToday: 0, budgetUsedToday: 0 }) }),
  tenant(5, "Ente parco di esempio", {
    management: "managed",
    status: "suspended",
    suspendedAt: at(6 * DAY),
    suspensionReason: { category: "contract_ended", text: "Contratto scaduto il 30 novembre" },
    health: health({ tokensToday: 0, budgetUsedToday: 0, lastConversationAt: at(7 * DAY), lastSignInAt: at(29 * DAY) }),
  }),
  tenant(6, "Consorzio di esempio per i servizi sociali con un nome molto lungo", {
    status: "suspended",
    suspendedAt: at(2 * DAY),
    deletion: { scheduledFor: at(-5 * DAY), requestedAt: at(2 * DAY), requestedBy: "Operatrice di esempio", reason: "Richiesta del cliente" },
    health: health({ tokensToday: 0, budgetUsedToday: null, sites: { total: 0, paused: 0, notReady: 0, blockingSteps: 0 }, lastConversationAt: null, lastSignInAt: at(40 * DAY) }),
  }),
];

const grant = (id, tenantId, tenantName, over) => ({
  id, tenantId, tenantName, operator: { id: "usr_op2", name: "Assistenza di esempio" }, scope: "configuration", sites: null, hours: 4, reason: "", ticket: null,
  status: "requested", requestedAt: at(HOUR), requestExpiresAt: at(-DAY), decidedAt: null, decidedBy: null, standing: false, startsAt: null, expiresAt: null,
  endedAt: null, endedBy: null, endReason: null, extension: null, requested: null, openSessions: 0, ...over,
});
const GRANTS = [
  grant("spg_1", "ten_e2e_1", "Comune di esempio", { reason: "Il sito non risponde alle domande sui tributi", ticket: "T-2041", status: "active", decidedAt: at(50 * 60_000), decidedBy: "Proprietaria di esempio", startsAt: at(50 * 60_000), expiresAt: at(-3 * HOUR), openSessions: 1 }),
  grant("spg_2", "ten_e2e_3", "Azienda sanitaria di esempio", { scope: "conversations", sites: ["wgt_x"], hours: 2, reason: "Verifica di una risposta segnalata", requestedAt: at(10 * 60_000) }),
  grant("spg_3", "ten_e2e_2", "Unione dei comuni di esempio", { operator: { id: "usr_op1", name: "Operatrice di esempio" }, scope: "write", hours: 8, reason: "Configurazione del nuovo assistente", ticket: "T-1990", status: "ended", requestedAt: at(5 * DAY), requestExpiresAt: at(4 * DAY), decidedAt: at(5 * DAY), decidedBy: "Proprietario di esempio", startsAt: at(5 * DAY), expiresAt: at(4 * DAY), endedAt: at(5 * DAY - 3 * HOUR), endedBy: { kind: "operator", id: "usr_op1", name: "Operatrice di esempio" } }),
  grant("spg_4", "ten_e2e_4", "Camera di commercio di esempio", { hours: 1, reason: "Controllo delle fonti", status: "denied", requestedAt: at(9 * DAY), requestExpiresAt: at(8 * DAY), decidedAt: at(9 * DAY), decidedBy: "Proprietaria di esempio" }),
];

const RECOVERIES = [
  {
    id: "rec_1", tenantId: "ten_e2e_1", status: "waiting", email: "proprietaria@example.org", newAddress: false, writtenRequest: null,
    reason: "Nessun proprietario riesce ad accedere", ticket: "T-2077", requestedBy: "Operatrice di esempio", requestedAt: at(3 * HOUR),
    approvedBy: null, approvedAt: null, sendAfter: at(-21 * HOUR), sentAt: null, cancelledBy: null, cancelledAt: null,
  },
];

const operator = (id, email, name, role, over) => ({ id, email, name, role, disabled: false, lastLoginAt: at(HOUR), createdAt: at(200 * DAY), updatedAt: at(20 * DAY), secondFactors: ["totp"], password: true, sso: false, ...over });
const OPERATORS = [
  operator("usr_op1", "operatrice@example.org", "Operatrice di esempio", "platform_owner", { lastLoginAt: at(10 * 60_000), secondFactors: ["totp", "passkey"] }),
  operator("usr_op2", "assistenza@example.org", "Assistenza di esempio", "support", {}),
  operator("usr_op3", "esercizio@example.org", "Esercizio di esempio", "operations", { lastLoginAt: at(2 * DAY), secondFactors: [], password: false, sso: true }),
  operator("usr_op4", "amministrazione@example.org", "Amministrazione di esempio", "billing", { lastLoginAt: null, secondFactors: [], password: false, createdAt: at(DAY) }),
  operator("usr_op5", "collaboratore@example.org", "Collaboratore di esempio", "viewer", { disabled: true, lastLoginAt: at(90 * DAY) }),
];

const OP = { type: "operator", id: "usr_op1", name: "Operatrice di esempio" };
const entry = (i, action, actor, about, status = 200) => ({
  id: `aud_${i}`, at: at(i * HOUR), actor, action, method: "POST", route: "/v1/platform/tenants/{id}", target: { type: "tenant", id: about?.id ?? null },
  status, ip: null, userAgent: null, requestId: null, traceId: null, changes: null, tenant: about,
});
const LOG = [
  entry(1, "support.enter", { type: "operator", id: "usr_op2", name: "Assistenza di esempio" }, { id: "ten_e2e_1", name: "Comune di esempio" }),
  entry(2, "support.approve", { type: "user", id: "usr_c1", name: "Proprietaria di esempio" }, { id: "ten_e2e_1", name: "Comune di esempio" }),
  entry(3, "tenant.deletion-schedule", OP, { id: "ten_e2e_6", name: "Consorzio di esempio per i servizi sociali con un nome molto lungo" }, 202),
  entry(4, "tenant.suspend", OP, { id: "ten_e2e_5", name: "Ente parco di esempio" }),
  entry(5, "platform-keys.create", OP, null, 201),
  entry(6, "operators.invite", OP, null, 201),
  entry(7, "vendor.update", OP, null),
  entry(8, "tenant.token-ceiling", { type: "api_key", id: "pk_1", name: "Fatturazione automatica" }, { id: "ten_e2e_1", name: "Comune di esempio" }),
  entry(9, "tenant.update", { type: "system", id: null, name: null }, { id: "ten_e2e_2", name: "Unione dei comuni di esempio" }, 403),
];

const RULES = { secondFactor: "admins", graceDays: 7, adminGraceDays: 0, sessionHours: 12, idleMinutes: 60 };
const PRESETS = { standard: RULES, strict: { ...RULES, secondFactor: "everyone", graceDays: 0 } };
const VENDOR = {
  vendor: { legalName: "Fornitore di esempio S.r.l.", address: "Via di esempio 1, 00100 Città di esempio", privacyContact: "dpo@example.org", securityContact: "https://www.example.org/sicurezza", supportPeriodMonths: 24, hostingProvider: "Centro dati di esempio", hostingCountry: "IT" },
  editable: true,
  hostingInEu: true,
  updatedAt: at(10 * DAY),
  updatedBy: "Operatrice di esempio",
  countries: [{ code: "IT", eu: true }, { code: "DE", eu: true }, { code: "CH", eu: false }],
};
const KEYS = [
  { id: "pk_1", name: "Fatturazione automatica", role: "billing", prefix: "ga_pk_3f9a", createdAt: at(60 * DAY), createdBy: { id: "usr_op1", name: "Operatrice di esempio" }, expiresAt: at(-300 * DAY), lastUsedAt: at(2 * HOUR), revokedAt: null },
  { id: "pk_2", name: "Monitoraggio", role: "viewer", prefix: "ga_pk_77c1", createdAt: at(120 * DAY), createdBy: null, expiresAt: at(-30 * DAY), lastUsedAt: null, revokedAt: at(5 * DAY) },
];

/** The name of the support session the test's platform API opens (example only). */
const SUPPORT_SESSION = "sps_01ARZ3NDEKTSV4RRFFQ69G5FAV";

/**
 * The platform API as the test gives it, and the console's own `/me` as an operator's. What the console sent to change
 * a customer's management or to enter its console is in the answer's `changed` and `entered`.
 */
async function asOperator(page, { name = ME.name, customers = CUSTOMERS } = {}) {
  const changed = [];
  const entered = [];
  const lifecycle = [];
  const managementOf = new Map();
  const now = (c) => ({ ...c, management: managementOf.get(c.id) ?? c.management });
  await page.route("**/v1/admin/me", async (route) => {
    const res = await route.fetch();
    if (!res.ok()) return route.fulfill({ response: res });
    return route.fulfill({ response: res, json: { ...(await res.json()), type: "operator", id: ME.id, name, email: ME.email } });
  });
  await page.route("**/v1/platform/**", (route) => {
    const url = new URL(route.request().url());
    const p = url.pathname.replace(/^\/v1\/platform/, "");
    const json = (body, status = 200) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
    const notFound = () => json({ error: { code: "not_found", message: "Not found." } }, 404);
    if (p === "/me") return json(ME);
    if (p === "/tenants") {
      const q = (url.searchParams.get("q") ?? "").toLowerCase();
      const status = url.searchParams.get("status");
      const management = url.searchParams.get("management");
      const items = customers.map(now)
        .filter((c) => (!q || c.name.toLowerCase().includes(q)) && (!status || c.status === status) && (!management || c.management === management))
        .map((c) => ({ ...c, health: { ...c.health, siteList: undefined } }));
      return json({ items, nextCursor: null });
    }
    const act = /^\/tenants\/([^/]+)\/(management|enter)$/.exec(p);
    if (act) {
      const c = CUSTOMERS.find((x) => x.id === act[1]);
      if (!c) return notFound();
      const req = route.request();
      const call = { id: c.id, body: req.postDataJSON(), code: req.headers()["x-m-ai-a-code"] ?? null };
      if (act[2] === "management" && req.method() === "PUT") {
        changed.push(call);
        managementOf.set(c.id, call.body.management);
        return json(now(c));
      }
      if (act[2] === "enter" && req.method() === "POST") {
        entered.push(call);
        return json({ session: SUPPORT_SESSION, expiresAt: at(-4 * HOUR), grant: { ...GRANTS[0], scope: call.body.scope } }, 201);
      }
      return notFound();
    }
    const life = /^\/tenants\/([^/]+)\/(recoveries|token-ceiling|deletion)$/.exec(p);
    if (life) {
      const c = CUSTOMERS.find((x) => x.id === life[1]);
      if (!c) return notFound();
      const req = route.request();
      if (life[2] === "recoveries" && req.method() === "GET") return json({ items: RECOVERIES.filter((r) => r.tenantId === c.id) });
      lifecycle.push({ id: c.id, method: req.method(), path: life[2], body: req.postData() ? req.postDataJSON() : null, code: req.headers()["x-m-ai-a-code"] ?? null });
      return json(now(c));
    }
    const one = /^\/tenants\/([^/]+)(\/sign-in-policy)?$/.exec(p);
    if (one) {
      const c = CUSTOMERS.find((x) => x.id === one[1]);
      if (!c) return notFound();
      const req = route.request();
      if (!one[2] && (req.method() === "PATCH" || req.method() === "DELETE")) {
        lifecycle.push({ id: c.id, method: req.method(), path: "", body: req.postDataJSON(), code: req.headers()["x-m-ai-a-code"] ?? null });
        return json(now(c), req.method() === "DELETE" ? 202 : 200);
      }
      if (one[2]) return json({ policy: { ...RULES, preset: "standard" }, chosen: false, floor: RULES, presets: PRESETS, withoutSecondFactor: 3 });
      return json(now(c));
    }
    if (p === "/support-grants") {
      const t = url.searchParams.get("tenantId");
      const s = url.searchParams.get("status");
      return json({ items: GRANTS.filter((g) => (!t || g.tenantId === t) && (!s || g.status === s)), nextCursor: null });
    }
    if (p === "/operators") return json({ items: OPERATORS });
    if (p === "/log") {
      const t = url.searchParams.get("tenantId");
      const a = url.searchParams.get("action");
      return json({ items: LOG.filter((e) => (!t || e.tenant?.id === t) && (!a || e.action.startsWith(a))), nextCursor: null });
    }
    if (p === "/vendor") return json(VENDOR);
    if (p === "/sign-in-policy/floor") return json({ floor: RULES, presets: PRESETS });
    if (p === "/keys") return json({ items: KEYS });
    return notFound();
  });
  return { changed, entered, lifecycle };
}

/** Nothing is wider than the screen; when something is, the message names the innermost parts that stick out. */
async function fits(page, label) {
  const { over, out } = await page.evaluate(() => {
    const width = document.documentElement.clientWidth;
    const over = document.documentElement.scrollWidth - width;
    const sticking = over > 0 ? [...document.querySelectorAll("body *")].filter((e) => e.getBoundingClientRect().right > width + 0.5) : [];
    const innermost = sticking.filter((e) => !sticking.some((o) => o !== e && e.contains(o)));
    const name = (e) => `${e.tagName.toLowerCase()}[${String(e.getAttribute("class") ?? "").slice(0, 80)}] "${(e.textContent ?? "").trim().slice(0, 40)}" right ${Math.round(e.getBoundingClientRect().right)}`;
    return { over, out: innermost.slice(0, 6).map(name) };
  });
  expect(over, `${label}: wider than the screen by ${over}px; sticking out: ${out.join(" | ")}`).toBeLessThanOrEqual(0);
}

/** What moves on the page has arrived (a loading sign, which never ends, aside). */
const settled = (page) =>
  page.evaluate(() => Promise.all(document.getAnimations().filter((a) => a.effect?.getTiming().iterations !== Infinity).map((a) => a.finished.catch(() => undefined))));

/** A dialog's alert is in view whole, and so is the field it speaks of: inside the dialog's box and above its footer, which stays at the foot while the rest scrolls. */
async function alertInView(dialog) {
  const hidden = () =>
    dialog.evaluate((d) => {
      const box = d.getBoundingClientRect();
      const foot = d.querySelector('[data-slot="dialog-footer"]')?.getBoundingClientRect().top ?? box.bottom;
      const parts = [...d.querySelectorAll('[role="alert"], [aria-invalid="true"]')].map((el) => el.getBoundingClientRect());
      return parts.length ? Math.round(Math.max(...parts.map((a) => Math.max(box.top - a.top, a.bottom - Math.min(box.bottom, foot))))) : "no alert";
    });
  await expect.poll(hidden, { message: "pixels of the alert or of its field out of view" }).toBeLessThanOrEqual(0);
}

/** On a phone the bar alone says whose console this is: once, whole, no word of it split, inside the bar with the name above it. */
async function saysWhoseConsole(page) {
  const whose = page.getByText("Console del fornitore", { exact: true }).filter({ visible: true });
  await expect(whose).toHaveCount(1);
  const seen = await whose.evaluate((el) => {
    const bar = el.closest("header").getBoundingClientRect();
    const words = [...el.firstChild.data.matchAll(/\S+/g)].map((w) => {
      const range = document.createRange();
      range.setStart(el.firstChild, w.index);
      range.setEnd(el.firstChild, w.index + w[0].length);
      return [w[0], range.getClientRects().length];
    });
    const all = el.parentElement.getBoundingClientRect();
    return { cut: el.scrollWidth > el.clientWidth, split: words.filter(([, lines]) => lines > 1).map(([w]) => w), out: all.top < bar.top || all.bottom > bar.bottom || all.right > bar.right };
  });
  expect(seen, "the console's name in the bar").toEqual({ cut: false, split: [], out: false });
}

const PAGES = [
  ["customers", "/console/platform", /^(Customers|Clienti)$/],
  ["customers-list", "/console/platform?view=list", /^(Customers|Clienti)$/],
  ["customer-overview", "/console/platform/customers/ten_e2e_1/overview", /^Comune di esempio$/],
  ["customer-people", "/console/platform/customers/ten_e2e_1/people", /^Comune di esempio$/],
  ["customer-sites", "/console/platform/customers/ten_e2e_1/sites", /^Comune di esempio$/],
  ["customer-usage", "/console/platform/customers/ten_e2e_1/usage", /^Comune di esempio$/],
  ["customer-settings", "/console/platform/customers/ten_e2e_1/settings", /^Comune di esempio$/],
  ["customer-suspended", "/console/platform/customers/ten_e2e_5/overview", /^Ente parco di esempio$/],
  ["customer-suspended-settings", "/console/platform/customers/ten_e2e_5/settings", /^Ente parco di esempio$/],
  ["customer-deletion-settings", "/console/platform/customers/ten_e2e_6/settings", /^Consorzio di esempio per i servizi sociali con un nome molto lungo$/],
  ["access", "/console/platform/access", /^(Support access|Accesso di assistenza)$/],
  ["operators", "/console/platform/operators", /^(Operators|Operatori del fornitore)$/],
  ["log", "/console/platform/log", /^(Platform log|Registro della piattaforma)$/],
  ["settings", "/console/platform/settings", /^(Provider settings|Impostazioni del fornitore)$/],
];

const SIZES = [
  // A 1366×768 window under Windows' 125 %.
  ["1093", { viewport: { width: 1093, height: 614 }, deviceScaleFactor: 1.25 }],
  ["1366", { viewport: { width: 1366, height: 768 }, deviceScaleFactor: 1 }],
  ["1920", { viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 }],
  ["2576", { viewport: { width: 2576, height: 1449 }, deviceScaleFactor: 1 }],
  ["4k-150", { viewport: { width: 2553, height: 1382 }, deviceScaleFactor: 1.5 }],
  ["phone-125", { viewport: { width: 412, height: 915 }, deviceScaleFactor: 2.625, isMobile: true, hasTouch: true, textScale: 1.25 }],
  ["phone-390-125", { viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true, textScale: 1.25 }],
];

// On CI: the smallest desktop and the phone, light; with PLATFORM_SHOTS: every size, light and dark.
for (const [size, use] of SHOTS ? SIZES : SIZES.filter(([s]) => s === "1366" || s === "phone-125")) {
  for (const scheme of SHOTS ? ["light", "dark"] : ["light"]) {
    test.describe(`the provider console, ${size}, ${scheme}`, () => {
      test.use({ ...use, colorScheme: scheme, locale: "it-IT" });

      test("an operator opens every page, and each fits the screen", async ({ page }) => {
        test.setTimeout(180_000);
        await asOperator(page);
        await signIn(page, "/console/");
        await expect(page).toHaveURL(/\/console\/platform\/?$/);
        const dir = SHOTS ? join(SHOTS, `${size}-${scheme}`) : null;
        if (dir) mkdirSync(dir, { recursive: true });
        for (const [name, path, heading] of PAGES) {
          await go(page, path);
          await expect(page.getByRole("heading", { level: 1, name: heading })).toBeVisible();
          // The page's data is in: no loading placeholder left.
          await expect(page.locator('[role="status"][aria-label]')).toHaveCount(0);
          await fits(page, name);
          if (dir) await page.screenshot({ path: join(dir, `${name}.png`), fullPage: true });
        }
        if (use.isMobile) {
          await page.getByRole("button", { name: /^(Open the menu|Apri il menu)$/ }).click();
          const menu = page.getByRole("dialog");
          await expect(menu).toBeVisible();
          // Once it has come in, the menu starts at the screen's edge: nothing of it is cut.
          await settled(page);
          const box = await menu.boundingBox();
          test.info().annotations.push({ type: "the menu's left edge", description: `${box.x} px, ${box.width} px wide` });
          expect(Math.round(box.x), "the menu's left edge").toBe(0);
          await fits(page, "the menu");
          if (dir) await page.screenshot({ path: join(dir, "menu.png") });
        }
      });
    });
  }
}

/** What the list says of a customer: its row, with the line under it where the columns that do not fit stand. */
const said = (page, name) =>
  page.getByRole("row").filter({ hasText: name }).first().evaluate((tr) => tr.textContent + (tr.nextElementSibling?.querySelector("dl") ? tr.nextElementSibling.textContent : ""));

/** With PLATFORM_SHOTS: a picture of what is on the screen, in its folder's "steps". */
const step = async (page, name) => {
  if (!SHOTS) return;
  mkdirSync(join(SHOTS, "steps"), { recursive: true });
  // What is still fading in would be photographed half-transparent.
  await settled(page);
  await page.screenshot({ path: join(SHOTS, "steps", `${name}.png`) });
};

test.describe("an operator's way in", () => {
  test.use({ locale: "it-IT", viewport: { width: 1366, height: 768 } });
  const CUSTOMERS_URL = /\/console\/platform\/?$/;
  const title = (page, name) => page.getByRole("heading", { level: 1, name });

  for (const [from, url, name] of [
    ["/console/", CUSTOMERS_URL, "Clienti"],
    ["/console/overview", CUSTOMERS_URL, "Clienti"],
    ["/console/team", /\/console\/platform\/operators$/, "Operatori del fornitore"],
  ]) {
    test(`signing in at ${from} opens «${name}»`, async ({ page }) => {
      await asOperator(page);
      await signIn(page, from);
      await expect(title(page, name)).toBeVisible();
      await expect(page).toHaveURL(url);
      await expect(page.getByRole("navigation").getByRole("link", { name: "Clienti", exact: true })).toBeVisible();
    });
  }

  test("the card names the person and their platform role, whole; My account opens the classic console's page beside", async ({ page, context }) => {
    // A long name, which needs a second line in the menu.
    await asOperator(page, { name: "Maria Antonietta Operatrice di esempio" });
    await signIn(page, "/console/");
    const card = page.getByRole("button", { name: /Maria Antonietta Operatrice di esempio/ });
    await expect(card).toContainText("Amministratore del fornitore");
    await page.evaluate(() => document.fonts.ready);
    const cut = () =>
      card.evaluate((el) =>
        [...el.querySelectorAll("span")]
          // A card not on the screen measures 0 everywhere: nothing would seem cut.
          .filter((s) => !s.clientWidth || s.scrollWidth > s.clientWidth + 1 || s.getBoundingClientRect().bottom > el.getBoundingClientRect().bottom)
          .map((s) => s.textContent),
      );
    await expect.poll(cut, { message: "texts of the card that do not fit it" }).toEqual([]);
    await card.click();
    await step(page, "account-menu");
    const opened = context.waitForEvent("page");
    await page.getByRole("menuitem", { name: "Il mio account" }).click();
    await expect.poll(async () => (await opened).url()).toMatch(/\/admin\/#\/account$/);
    await expect(page).toHaveURL(CUSTOMERS_URL);
  });

  test("the line under the provider's name is one, and the customers' filters never end a little before the customers, with the menu open and folded", async ({ page }) => {
    await asOperator(page);
    await signIn(page, "/console/");
    await expect(page.getByRole("searchbox", { name: "Cerca i clienti per nome" })).toBeVisible();
    await page.evaluate(() => document.fonts.ready);
    // On a very wide page the search has its largest width, and the row ends well before the customers.
    for (const [width, height, folded] of [[1366, 768, "with them"], [1526, 790, "with them"], [1920, 1080, "well before"]]) {
      await page.setViewportSize({ width, height });
      for (const [form, ends] of [["open", "with them"], ["folded", folded]]) {
        const seen = () =>
          page.evaluate(() => {
            const right = (el) => el.getBoundingClientRect().right;
            const line = [...document.querySelectorAll("[data-sidebar=header] [data-slot=sidebar-words]")].at(-1);
            const bar = document.querySelector('#main [class*="@container/filters"]');
            const fields = [...bar.querySelectorAll("[data-slot=input-group], [data-slot=native-select-wrapper]")].filter((el) => el.getClientRects().length);
            const short = Math.round(right(bar) - Math.max(...fields.map(right)));
            return { lines: Math.round(line.getBoundingClientRect().height / parseFloat(getComputedStyle(line).lineHeight)), ends: short === 0 ? "with them" : short >= 160 ? "well before" : `${short} px before` };
          });
        await expect.poll(seen, { message: `${width}x${height}, ${form}` }).toEqual({ lines: 1, ends });
        await page.locator('[data-slot="sidebar-fold"]').click();
        await expect(page.locator('[data-slot="sidebar"]:not([data-mobile])')).toHaveAttribute("data-state", form === "open" ? "collapsed" : "expanded");
        // The menu and the page beside it have moved.
        await page.waitForTimeout(300);
      }
    }
  });

  test("once shown, the menu stays on the screen: on the way to the customers, and when a page opens for the first time", async ({ page }) => {
    await page.addInitScript(() => {
      let seen = false;
      window.__away = 0;
      const look = () => {
        const there = !!document.querySelector("[data-sidebar=footer] button")?.getClientRects().length;
        if (seen && !there) window.__away += 1;
        seen ||= there;
        requestAnimationFrame(look);
      };
      requestAnimationFrame(look);
    });
    const away = () => page.evaluate(() => window.__away);
    await asOperator(page);
    await signIn(page, "/console/");
    await expect(title(page, "Clienti")).toBeVisible();
    expect(await away(), "frames without the menu after the sign-in").toBe(0);
    for (const [link, name] of [
      ["Accesso di assistenza", "Accesso di assistenza"],
      ["Operatori del fornitore", "Operatori del fornitore"],
      ["Registro", "Registro della piattaforma"],
      ["Impostazioni", "Impostazioni del fornitore"],
      ["Clienti", "Clienti"],
    ]) {
      await page.getByRole("navigation").getByRole("link", { name: link, exact: true }).click();
      await expect(title(page, name)).toBeVisible();
    }
    await page.getByRole("main").getByRole("link", { name: "Comune di esempio", exact: true }).first().click();
    await expect(title(page, "Comune di esempio")).toBeVisible();
    expect(await away(), "frames without the menu while the pages open").toBe(0);
  });

  /** An operator with a password and no authenticator app: the platform API refuses until the app is confirmed. */
  const withoutApp = async (page) => {
    // The server's refusals of a wrong password and a wrong code, and of the platform API until the app is there.
    allowConsoleError(page, /status of 40[13] .*\/v1\/(platform\/me|admin\/me\/totp)/);
    await asOperator(page);
    let app = false;
    const refuse = (route, status, reason) => route.fulfill({ status, json: { error: { code: "refused", message: reason, details: { reason } } } });
    await page.route("**/v1/platform/me", (route) => (app ? route.fallback() : refuse(route, 403, "second_factor_required")));
    await page.route("**/v1/admin/me/security", (route) =>
      route.fulfill({ json: { password: true, localPasswords: true, sso: false, totp: null, secondFactors: [], passkeys: [], recoveryCodesLeft: 0, sessions: [] } }),
    );
    await page.route("**/v1/admin/me/totp", (route) =>
      route.request().postDataJSON().current === "example password"
        ? route.fulfill({
            json: {
              secret: "ABCD EFGH IJKL MNOP",
              uri: "otpauth://totp/example",
              qrSvg: `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 8 8"><path d="M0 0h3v3H0zM5 0h3v3H5zM0 5h3v3H0zM4 4h2v2H4z"/></svg>')}`,
            },
          })
        : refuse(route, 403, "step_up"),
    );
    await page.route("**/v1/admin/me/totp/confirm", (route) => {
      if (route.request().postDataJSON().code !== "123456") return refuse(route, 401, "code_wrong");
      app = true;
      return route.fulfill({ json: { recoveryCodes: Array.from({ length: 10 }, (_, i) => `ab${i}d-ef${i}h`) } });
    });
  };

  test("without an authenticator app its set-up comes first, here, and goes on to the customers", async ({ page }) => {
    await withoutApp(page);
    await signIn(page, "/console/");
    await expect(title(page, "Attiva la verifica in due passaggi")).toBeVisible();
    const password = page.getByLabel("Password", { exact: true });
    await step(page, "second-factor-1-password");
    await password.fill("not this one");
    await password.press("Enter");
    await expect(page.getByRole("alert")).toContainText("La password non è corretta.");
    await password.fill("example password");
    await password.press("Enter");

    await expect(title(page, "App di autenticazione")).toBeVisible();
    await fits(page, "the app's step");
    await step(page, "second-factor-2-app");
    const code = page.getByLabel("Inserisci il codice di 6 cifre mostrato dall'app");
    await code.fill("000000");
    await page.getByRole("button", { name: "Conferma" }).click();
    // A wrong code keeps the step and the session.
    await expect(page.getByRole("alert")).toContainText("Il codice è errato.");
    await expect(page.getByText("ABCD EFGH IJKL MNOP")).toBeVisible();
    await code.fill("123456");
    await page.getByRole("button", { name: "Conferma" }).click();

    await expect(page.getByText("ab0d-ef0h")).toBeVisible();
    await step(page, "second-factor-3-codes");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Continua" }).click();
    await expect(title(page, "Clienti")).toBeVisible();
    await expect(page).toHaveURL(CUSTOMERS_URL);
  });

  /** The connection drops and comes back; the console then asks the platform API again who is calling. */
  const reconnect = async (page) => {
    const asked = page.waitForResponse("**/v1/platform/me");
    await page.context().setOffline(true);
    await expect.poll(() => page.evaluate(() => navigator.onLine)).toBe(false);
    await page.context().setOffline(false);
    await asked;
  };
  /** The window loses the focus and gets it back, as after the authenticator app on the same phone. */
  const awayAndBack = (page) =>
    page.evaluate(() => {
      for (const state of ["hidden", "visible"]) {
        Object.defineProperty(document, "visibilityState", { configurable: true, get: () => state });
        dispatchEvent(new Event(state === "hidden" ? "blur" : "focus"));
        document.dispatchEvent(new Event("visibilitychange", { bubbles: true }));
      }
    });
  for (const [what, happens] of [["the connection drops and comes back", reconnect], ["the window loses the focus and gets it back", awayAndBack]]) {
    test(`the set-up keeps its key and its recovery codes when ${what}`, async ({ page }) => {
      allowConsoleError(page, /ERR_INTERNET_DISCONNECTED/);
      await withoutApp(page);
      let keys = 0;
      page.on("request", (r) => (keys += r.method() === "POST" && r.url().endsWith("/v1/admin/me/totp") ? 1 : 0));
      await signIn(page, "/console/");
      const password = page.getByLabel("Password", { exact: true });
      await password.fill("example password");
      await password.press("Enter");
      const still = async (text) => {
        await expect(page.getByText(text)).toBeVisible();
        const drawn = await page.getByText(text).elementHandle();
        await happens(page);
        await page.waitForTimeout(300);
        expect(await drawn.evaluate((el) => el.isConnected), `${text}: the same one, never taken away`).toBe(true);
      };
      await still("ABCD EFGH IJKL MNOP");
      await page.getByLabel("Inserisci il codice di 6 cifre mostrato dall'app").fill("123456");
      await page.getByRole("button", { name: "Conferma" }).click();
      await still("ab0d-ef0h");
      expect(keys, "keys made").toBe(1);
      await page.getByRole("checkbox").check();
      await page.getByRole("button", { name: "Continua" }).click();
      await expect(title(page, "Clienti")).toBeVisible();
    });
  }
});

test.describe("a file of the provider console that does not come", () => {
  test.use({ locale: "it-IT" });
  // A busy server answered so on some of the console's files.
  const busy = (route) => route.fulfill({ status: 508, body: "" });
  const FAILED = "Non è stato possibile caricare questa pagina";
  const LOADED = /status of 508|Failed to fetch dynamically imported module|a file of the console could not be loaded/;

  for (const [what, file] of [["the frame's", /\/console\/assets\/PlatformLayout[-.][\w-]*\.js/], ["a page's", /\/console\/assets\/CustomersPage[-.][\w-]*\.js/]]) {
    test(`refused once, ${what} file is asked for again by itself`, async ({ page }) => {
      allowConsoleError(page, LOADED);
      let asked = 0;
      await page.route(file, (route) => (asked++ ? route.fallback() : busy(route)));
      await asOperator(page);
      await signIn(page, "/console/");
      await expect(page.getByRole("heading", { level: 1, name: "Clienti" })).toBeVisible();
      await expect(page.getByText(FAILED)).toHaveCount(0);
      expect(asked).toBeGreaterThan(1);
    });

    test(`refused again, ${what} place says so, and the console loads again on request only`, async ({ page }) => {
      allowConsoleError(page, LOADED);
      await page.route(file, busy);
      await asOperator(page);
      await signIn(page, "/console/");
      const alert = page.getByRole("alert").filter({ hasText: FAILED });
      await expect(alert).toBeVisible();
      await step(page, `not-loaded-${what.replace(/\W+/g, "-")}`);
      let loads = 0;
      page.on("framenavigated", (f) => (loads += f === page.mainFrame() ? 1 : 0));
      await page.waitForTimeout(2_000);
      expect(loads, "the console loaded again by itself").toBe(0);
      await page.unroute(file);
      await alert.getByRole("button", { name: "Ricarica la pagina" }).click();
      // The operator is still signed in after the load: the customers at once.
      await expect(page.getByRole("heading", { level: 1, name: "Clienti" })).toBeVisible();
    });
  }
});

/** The words of the customers' names that are split over two lines, and how far the list scrolls sideways. */
const namesAndList = (page) =>
  page.evaluate(() => {
    const broken = [];
    for (const link of document.querySelectorAll('main a[href*="/platform/customers/"]')) {
      const walk = document.createTreeWalker(link, NodeFilter.SHOW_TEXT);
      for (let node = walk.nextNode(); node; node = walk.nextNode())
        for (const word of node.data.matchAll(/\S+/g)) {
          const range = document.createRange();
          range.setStart(node, word.index);
          range.setEnd(node, word.index + word[0].length);
          const tops = new Set([...range.getClientRects()].filter((b) => b.width > 0).map((b) => Math.round(b.top)));
          if (tops.size > 1) broken.push(word[0]);
        }
    }
    const list = document.querySelector('main [data-slot="table-container"]');
    // What the list says needs a look reads whole too.
    for (const line of list?.querySelectorAll("td li a") ?? []) if (line.scrollWidth > line.clientWidth + 1) broken.push(line.textContent);
    return { broken, sideways: list ? list.scrollWidth - list.clientWidth : 0 };
  });

// 1230: the narrowest window whose list is a table.
for (const [size, use] of [...SIZES.filter(([s]) => ["1093", "1366", "1920", "2576"].includes(s)), ["1230", { viewport: { width: 1230, height: 700 } }]]) {
  test.describe(`the customers' names, ${size}`, () => {
    test.use({ ...use, locale: "it-IT" });

    test("never break inside a word, and the list needs no sideways scrolling", async ({ page }) => {
      await asOperator(page);
      await signIn(page, "/console/");
      for (const [view, path] of [["board", "/console/platform"], ["list", "/console/platform?view=list"]]) {
        await go(page, path);
        await expect(page.getByRole("link", { name: "Azienda sanitaria di esempio", exact: true })).toBeVisible();
        await step(page, `names-${size}-${view}`);
        expect(await namesAndList(page), view).toEqual({ broken: [], sideways: 0 });
      }
    });
  });
}

for (const [size, use] of [...SIZES.filter(([s]) => ["1093", "1366", "1920"].includes(s)), ["1366, text at 125 %", { viewport: { width: 1366, height: 768 }, textScale: 1.25 }]]) {
  test.describe(`the customers' page, ${size}`, () => {
    test.use({ ...use, locale: "it-IT" });

    test("each filter has its name before it, in the page's language, and nothing goes sideways", async ({ page }) => {
      await asOperator(page);
      await signIn(page, "/console/");
      for (const name of ["Stato", "Gestione"]) {
        const label = page.locator("main label").filter({ hasText: new RegExp(`^${name}$`) });
        await expect(label).toBeVisible();
        const [words, choices] = [await label.boundingBox(), await page.getByRole("combobox", { name, exact: true }).boundingBox()];
        expect(words.width, `«${name}», seen and not only read out`).toBeGreaterThan(20);
        expect(words.x + words.width, `«${name}», before its choices`).toBeLessThanOrEqual(choices.x);
        expect(Math.abs(words.y + words.height / 2 - choices.y - choices.height / 2), `«${name}», on its choices' line`).toBeLessThanOrEqual(1);
      }
      await fits(page, "the customers");
      await step(page, `filters-${size.replace(/\W+/g, "-")}`);
    });

    test("the view is chosen at the end of the title's row, and the last activity takes two lines", async ({ page }) => {
      await asOperator(page);
      await signIn(page, "/console/");
      const title = await page.getByRole("heading", { level: 1, name: "Clienti" }).locator("xpath=../..").boundingBox();
      const views = page.locator('[data-slot="toggle-group"][aria-label="Vista"]').filter({ visible: true });
      await expect(views).toHaveCount(1);
      const box = await views.boundingBox();
      expect(Math.round(title.x + title.width - box.x - box.width), "from the switch to the end of the title's row").toBe(0);
      expect(box.y + box.height, "the switch, above the end of the title's row").toBeLessThanOrEqual(title.y + title.height + 1);
      const search = await page.getByRole("searchbox").boundingBox();
      expect(search.y, "the search, below the title's row").toBeGreaterThan(title.y + title.height);
      await page.getByRole("radio", { name: "Elenco" }).click();
      await expect(page).toHaveURL(/view=list/);
      // Each of the two in few words on a line of its own; read out, and under the mouse, the whole sentence.
      const rows = page.getByRole("row").or(page.getByRole("listitem"));
      // A row and the line under it, where what does not fit in its columns stands.
      const whole = (name) => rows.filter({ hasText: name }).or(rows.filter({ hasText: name }).locator("xpath=following-sibling::*[1][.//dl]"));
      const row = whole("Azienda sanitaria di esempio");
      const never = whole("Camera di commercio di esempio");
      const longest = whole("Consorzio di esempio");
      const words = [[row, "2 ore fa"], [row, "accesso: ieri"], [never, "mese scorso"], [never, "accesso: mai"], [longest, "Ancora nessuna"], [longest, "accesso: mese scorso"]];
      for (const line of words.map(([of, text]) => of.getByText(text, { exact: true }))) {
        await expect(line).toBeVisible();
        expect(await line.evaluate((el) => el.getClientRects().length), "lines").toBe(1);
      }
      await expect(row.getByTitle(/^Ultima conversazione 2 ore fa · /)).toBeVisible();
      await expect(row.getByTitle(/^Ultimo accesso alla console ieri · /)).toBeVisible();
      await expect(row.getByText("Ultimo accesso alla console ieri", { exact: true })).toHaveCount(1);
    });
  });
}

test.describe("the provider's pages once settled", () => {
  test.use({ viewport: { width: 1526, height: 780 }, locale: "it-IT" });

  // A usual laptop window, then each side of the widths where these pages change their layout (sm, side-menu, wide-page).
  test("nothing moves by itself at any width, nor while a control is pressed", async ({ page }) => {
    test.setTimeout(180_000);
    await asOperator(page);
    await signIn(page, "/console/");
    await expect(page.getByRole("heading", { level: 1, name: "Clienti" })).toBeVisible();
    const tab = "/console/platform/customers/ten_e2e_1";
    for (const path of ["/console/platform", "/console/platform?view=list", `${tab}/overview`, `${tab}/people`, `${tab}/usage`, `${tab}/settings`, "/console/platform/operators", "/console/platform/settings"]) {
      await go(page, path);
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
      for (const width of [1526, 1599, 1601, 1025, 1023, 641, 639]) {
        await page.setViewportSize({ width, height: 780 });
        // Data in place, and what fades in done.
        await expect(page.locator('main [data-slot="skeleton"], main .animate-spin')).toHaveCount(0);
        await page.waitForTimeout(300);
        expect(await moving(page, "main"), `${path} at ${width} px`).toEqual([]);
      }
      await page.setViewportSize({ width: 1526, height: 780 });
      await page.waitForTimeout(300);
      expect(await movingWhilePressed(page, "main"), `${path}: a press moves the page`).toEqual([]);
    }
  });
});

test.describe("the customers on a phone, text at 125 %", () => {
  test.use({ ...SIZES.find(([s]) => s === "phone-390-125")[1], locale: "it-IT" });

  test("the first customer is on the first screen; the filters open on request and say how many are on", async ({ page }) => {
    await asOperator(page);
    await signIn(page, "/console/");
    const first = page.locator('main a[href*="/platform/customers/"]').first();
    await expect(first).toBeVisible();
    const box = await first.boundingBox();
    expect(box.y + box.height, "the first customer's name, from the top of the page").toBeLessThan(page.viewportSize().height);
    await saysWhoseConsole(page);
    const filters = page.getByRole("button", { name: /^Filtri/ });
    const choice = (name) => page.getByRole("combobox", { name, exact: true });
    await expect(page.locator("main select")).toHaveCount(3);
    // Cards or list too: it waits with the filters, and takes no row under the title.
    await expect(page.getByRole("combobox")).toHaveCount(0);
    await expect(page.getByRole("radio", { name: "Elenco" })).toHaveCount(0);
    await step(page, "phone-customers");
    await filters.click();
    await expect(filters).toHaveAttribute("aria-expanded", "true");
    // Each with its name above it, one under the other, all as wide as the search and its button; the phone's own list
    // then shows one choice per line.
    const seen = [];
    for (const name of ["Stato", "Gestione", "Vista"]) {
      const [words, field] = [await page.locator("main label").filter({ hasText: new RegExp(`^${name}$`) }).boundingBox(), await choice(name).boundingBox()];
      expect(words.y + words.height, `«${name}», above its choices`).toBeLessThanOrEqual(field.y);
      if (seen.length) expect(words.y, `«${name}», under the one before`).toBeGreaterThan(seen.at(-1).y + seen.at(-1).height);
      seen.push(field);
    }
    expect(new Set(seen.map((s) => `${Math.round(s.x)} ${Math.round(s.width)}`)).size, "one edge, one width").toBe(1);
    await choice("Gestione").selectOption("Solo stato");
    await expect(page).toHaveURL(/management=status_only/);
    await expect(filters).toHaveAccessibleName("Filtri (1)");
    // How the customers are shown is chosen here too, and is not a filter.
    await choice("Vista").selectOption("Elenco");
    await expect(page).toHaveURL(/view=list/);
    await expect(filters).toHaveAccessibleName("Filtri (1)");
    await choice("Vista").selectOption("Schede");
    await expect(page).not.toHaveURL(/view=/);
    await fits(page, "the filters");
    await step(page, "phone-filters");
    // Folded again, the filter that is on is said by its name, and goes with a tap.
    await filters.click();
    await expect(page.getByRole("list", { name: "Filtri attivi" }).getByRole("listitem")).toHaveText(["Gestione: Solo stato"]);
    await step(page, "phone-filter-on");
    await page.getByRole("button", { name: "Rimuovi il filtro «Gestione: Solo stato»" }).click();
    await expect(page).not.toHaveURL(/management=/);
    await expect(filters).toHaveAccessibleName("Filtri");
  });
});

/** A customer's row of tabs: its lines, whether each end says that there is more, and whether the chosen tab is clear of the ends. */
const tabRow = (page) =>
  page.locator('main [data-slot="tabs-row"]').evaluate((row) => {
    const box = row.getBoundingClientRect();
    const tabs = [...row.querySelectorAll('[role="tab"]')];
    const [before, after] = ["start", "end"].map((side) => row.querySelector(`[data-slot="tabs-more"][data-side="${side}"]`)?.getBoundingClientRect());
    const chosen = tabs.find((tab) => tab.getAttribute("aria-selected") === "true");
    const at = chosen.getBoundingClientRect();
    return {
      lines: new Set(tabs.map((tab) => Math.round(tab.getBoundingClientRect().top))).size,
      before: Boolean(before),
      after: Boolean(after),
      chosen: chosen.textContent,
      inSight: at.left >= (before?.right ?? box.left) - 0.5 && at.right <= (after?.left ?? box.right) + 0.5,
      tall: Math.round(box.height),
    };
  });

test.describe("a customer's tabs on a phone, text at 125 %", () => {
  test.use({ ...SIZES.find(([s]) => s === "phone-390-125")[1], locale: "it-IT" });

  test("they are one row that scrolls sideways, the chosen one in sight, and each end that hides more says so", async ({ page }) => {
    await asOperator(page);
    await signIn(page, "/console/");
    const row = page.locator('main [data-slot="tabs-row"]');
    const more = (side) => row.locator(`[data-slot="tabs-more"][data-side="${side}"]`);
    // Opened by its address on the last tab: it is in sight at once.
    await go(page, "/console/platform/customers/ten_e2e_1/settings");
    await expect(row).toBeVisible();
    await expect.poll(() => tabRow(page)).toMatchObject({ lines: 1, before: true, after: false, chosen: "Impostazioni", inSight: true });
    await go(page, "/console/platform/customers/ten_e2e_1/overview");
    await expect.poll(() => tabRow(page)).toMatchObject({ lines: 1, before: false, after: true, chosen: "Panoramica", inSight: true });
    const { tall } = await tabRow(page);
    expect(tall, "one row of tabs, a finger's height and the groove round it").toBeLessThan(60);
    // Only the row scrolls sideways, never the page.
    await fits(page, "the customer's page");
    await step(page, "phone-tabs");

    // The arrow shows the tabs that follow, and chooses none; it takes no focus.
    const [size, first] = [await more("end").boundingBox(), page.getByRole("tab", { name: "Panoramica" })];
    expect(Math.min(size.width, size.height), "a finger's room for the arrow").toBeGreaterThanOrEqual(44);
    // The words the end cuts are gone a few pixels before the arrow.
    const clear = await more("end").evaluate((el) => {
      const [box, arrow] = [el.getBoundingClientRect(), el.querySelector("svg").getBoundingClientRect()];
      return (box.width * parseFloat(getComputedStyle(el).getPropertyValue("--tw-gradient-from-position"))) / 100 - (box.right - arrow.left);
    });
    expect(clear, "from the arrow to where the shade begins to clear").toBeGreaterThanOrEqual(6);
    await first.focus();
    await more("end").click();
    await expect(more("start")).toBeVisible();
    await expect(first).toBeFocused();
    expect((await tabRow(page)).chosen).toBe("Panoramica");

    // The keyboard as before: one stop, the arrow keys, Home and End; what is chosen comes in sight, and the page stays.
    const scrolled = () => page.evaluate(() => scrollY);
    const from = await scrolled();
    for (const [key, name] of [["ArrowRight", "Persone"], ["End", "Impostazioni"], ["ArrowLeft", "Accesso di assistenza"], ["Home", "Panoramica"]]) {
      await page.keyboard.press(key);
      await expect(page.getByRole("tab", { name })).toBeFocused();
      await expect.poll(() => tabRow(page), key).toMatchObject({ chosen: name, inSight: true });
    }
    expect(await scrolled()).toBe(from);

    // A tab chosen while the row is still on its way elsewhere: the row does not go on, and take it out of sight. `busy`:
    // on a slow device the browser slides the row further while the page is still at work, before it can stop it.
    for (const busy of [0, 150]) {
      await more("end").evaluate(async (arrow, busy) => {
        const list = document.querySelector('main [data-slot="tabs-list"]');
        const frame = () => new Promise((ok) => requestAnimationFrame(ok));
        if (busy)
          list.scrollTo = (to) => {
            delete list.scrollTo;
            for (const from = performance.now(); performance.now() - from < busy; );
            list.scrollTo(to);
          };
        arrow.click();
        for (let n = 0; n < 120 && list.scrollLeft < 2; n++) await frame();
        [...list.querySelectorAll('[role="tab"]')].find((tab) => tab.textContent === "Persone").focus({ preventScroll: true });
        // Until it stands still.
        for (let still = 0, was = -1; still < 10; was = list.scrollLeft, await frame()) still = list.scrollLeft === was ? still + 1 : 0;
      }, busy);
      await expect.poll(() => tabRow(page), `chosen on the way, the page at work for ${busy} ms`).toMatchObject({ chosen: "Persone", inSight: true });
      await page.keyboard.press("Home");
      await expect.poll(() => tabRow(page)).toMatchObject({ chosen: "Panoramica", inSight: true });
    }

    // Moved by the person right after a choice, the row stays where they take it: with the arrow, a finger or a wheel.
    for (const by of ["arrow", "pointerdown", "wheel"]) {
      await more("end").evaluate(async (arrow, by) => {
        const list = document.querySelector('main [data-slot="tabs-list"]');
        const frame = () => new Promise((ok) => requestAnimationFrame(ok));
        const tab = [...list.querySelectorAll('[role="tab"]')].find((tab) => tab.textContent === "Persone");
        tab.focus({ preventScroll: true });
        for (let n = 0; n < 120 && tab.dataset.state !== "active"; n++) await frame();
        await frame();
        if (by === "arrow") arrow.click();
        else {
          list.dispatchEvent(new Event(by, { bubbles: true }));
          list.scrollTo({ left: list.scrollWidth, behavior: "instant" });
        }
        for (let n = 0; n < 60; n++) await frame();
      }, by);
      expect(await tabRow(page), by).toMatchObject({ chosen: "Persone", inSight: false });
      await page.keyboard.press("Home");
      await expect.poll(() => tabRow(page)).toMatchObject({ chosen: "Panoramica", inSight: true });
    }

    // For who does not see it, seven tabs and no arrow.
    await expect(row.getByRole("tab")).toHaveCount(7);
    await expect(row.getByRole("button")).toHaveCount(0);

    // The router puts back what was scrolled on a page, but never this row: it would hide the chosen tab. A tab pressed
    // while the row stands far from it, then Back to a page left with the row moved.
    const toTheEnd = async () => {
      while (await more("end").count()) await more("end").click({ timeout: 1_000 }).catch(() => undefined);
    };
    await toTheEnd();
    await expect.poll(() => tabRow(page)).toMatchObject({ before: true, after: false, chosen: "Panoramica", inSight: false });
    await page.getByRole("tab", { name: "Persone" }).dispatchEvent("mousedown", { button: 0 });
    await expect(page).toHaveURL(/\/people$/);
    await expect.poll(() => tabRow(page), "a press").toMatchObject({ chosen: "Persone", inSight: true });
    await toTheEnd();
    await go(page, "/console/platform/customers/ten_e2e_1/settings");
    await expect.poll(() => tabRow(page)).toMatchObject({ before: true, chosen: "Impostazioni", inSight: true });
    await page.goBack();
    await expect.poll(() => tabRow(page), "Back").toMatchObject({ chosen: "Persone", inSight: true });
  });
});

test.describe("a customer's tabs on a laptop", () => {
  test.use({ viewport: { width: 1526, height: 780 }, locale: "it-IT" });

  test("all of them fit: no arrow; in a narrow window with a mouse an arrow shows the others", async ({ page }) => {
    await asOperator(page);
    await signIn(page, "/console/");
    await go(page, "/console/platform/customers/ten_e2e_1/overview");
    const row = page.locator('main [data-slot="tabs-row"]');
    await expect(row).toBeVisible();
    expect(await tabRow(page)).toMatchObject({ lines: 1, before: false, after: false, inSight: true });
    await page.setViewportSize({ width: 560, height: 780 });
    await expect.poll(() => tabRow(page)).toMatchObject({ lines: 1, before: false, after: true });
    await row.locator('[data-slot="tabs-more"][data-side="end"]').click();
    await expect.poll(() => tabRow(page)).toMatchObject({ before: true, after: false });
    await page.getByRole("tab", { name: "Impostazioni" }).click();
    await expect(page).toHaveURL(/\/settings$/);
  });
});

for (const [size, text] of [["1366", 1], ["phone-390-125", 1.25], ["phone-390-125", 1.5]]) {
  test.describe(`the customers looked for, ${size}, text at ${text * 100} %`, () => {
    test.use({ ...SIZES.find(([s]) => s === size)[1], textScale: text, locale: "it-IT" });

    test("they do not move while a search or a filter runs, nor once it has answered", async ({ page }) => {
      await asOperator(page);
      await signIn(page, "/console/");
      const board = page.locator('main section[aria-labelledby^="board-"]').first();
      await expect(board).toBeVisible();
      const phone = size !== "1366";
      if (phone) await page.getByRole("button", { name: "Filtri" }).click();
      // The server answers when the test says.
      let answer = () => undefined;
      await page.route("**/v1/platform/tenants?**", async (route) => {
        await new Promise((go) => (answer = go));
        await route.fallback();
      });
      const top = async () => Math.round((await board.boundingBox()).y + (await page.evaluate(() => scrollY)));
      const running = page.getByRole("status").filter({ hasText: "Aggiornamento…" });
      const before = await top();
      for (const [what, ask] of [
        ["a filter", () => page.getByRole("combobox", { name: "Gestione", exact: true }).selectOption("Solo stato")],
        ["a search", () => page.getByRole("searchbox").fill("esempio")],
      ]) {
        await ask();
        await expect(running).toHaveCount(1);
        await expect(page.locator("main .animate-spin")).toHaveCount(1);
        expect(await top(), `${what}, while it runs`).toBe(before);
        if (what === "a filter") await step(page, `running-${size}-${text * 100}`);
        answer();
        await expect(running).toHaveCount(0);
        expect(await top(), `${what}, once answered`).toBe(before);
      }
    });
  });
}

test.describe("the board without half of it empty", () => {
  test.use({ viewport: { width: 1366, height: 768 }, locale: "it-IT" });
  const only = (management) => CUSTOMERS.map((c) => ({ ...c, management }));

  for (const [name, customers, heading] of [
    ["every customer is only looked after by its state", only("status_only"), /^Solo stato/],
    ["we manage every customer", only("managed"), /^Gestito da noi/],
    ["there is one customer", CUSTOMERS.slice(1, 2), /^Solo stato/],
  ])
    test(`${name}: one column, as wide as the page, its cards from the left`, async ({ page }) => {
      await asOperator(page, { customers });
      await signIn(page, "/console/");
      const columns = page.locator('main section[aria-labelledby^="board-"]');
      await expect(columns.getByRole("listitem").filter({ has: page.getByRole("heading", { level: 3 }) }).or(columns.locator("ul > li")).first()).toBeVisible();
      await expect(columns).toHaveCount(1);
      await expect(columns.getByRole("heading", { level: 2 })).toHaveText(heading);
      const [column, title] = [await columns.boundingBox(), await page.getByRole("heading", { level: 1, name: "Clienti" }).locator("xpath=../..").boundingBox()];
      expect([column.x, column.width].map(Math.round), "the column, as wide as the page").toEqual([title.x, title.width].map(Math.round));
      const cards = await columns.locator("ul").first().evaluate((ul) => [...ul.children].map((li) => li.getBoundingClientRect()).map((b) => ({ x: Math.round(b.x), y: Math.round(b.y), width: Math.round(b.width) })));
      expect(cards).toHaveLength(customers.length);
      // The first row from the left edge, and with more than one customer more than one card in it.
      expect(cards[0].x - Math.round(column.x), "the first card, from the column's edge").toBeLessThanOrEqual(16);
      if (cards.length > 1) expect(cards[1].y, "the second card, beside the first").toBe(cards[0].y);
      expect(new Set(cards.map((c) => c.width)).size, "one width").toBe(1);
      await step(page, `board-${customers.length}-${heading.source.replace(/\W+/g, "")}`);
    });
});

test.describe("the provider's pages on a phone, text at 200 %", () => {
  test.use({ ...SIZES.find(([s]) => s === "phone-390-125")[1], textScale: 2, locale: "it-IT" });

  for (const [name, path, heading] of PAGES)
    test(`${name}: nothing is wider than the screen`, async ({ page }) => {
      await asOperator(page);
      await signIn(page, "/console/");
      await go(page, path);
      await expect(page.getByRole("heading", { level: 1, name: heading })).toBeVisible();
      await expect(page.locator('main [data-slot="skeleton"], main .animate-spin')).toHaveCount(0);
      await step(page, `text-200-${name}`);
      await fits(page, name);
      if (name === "customers") {
        await saysWhoseConsole(page);
        await page.getByRole("button", { name: "Filtri" }).click();
        await step(page, `text-200-filters`);
        await fits(page, "the filters");
      }
    });

  test("a step's dialog keeps its words and its buttons inside it", async ({ page }) => {
    await asOperator(page);
    await signIn(page, "/console/");
    for (const [path, open, name] of [
      ["ten_e2e_1/overview", "Entra nella console", "enter"],
      ["ten_e2e_1/settings", "Sospendi", "suspend"],
      ["ten_e2e_5/settings", "Programma l'eliminazione", "delete"],
    ]) {
      await go(page, `/console/platform/customers/${path}`);
      await page.getByRole("button", { name: open }).first().click();
      const dialog = page.getByRole("dialog");
      await expect(dialog).toBeVisible();
      await settled(page);
      await step(page, `text-200-dialog-${name}`);
      const wide = await dialog.evaluate((d) => {
        const inner = d.getBoundingClientRect().right;
        const out = [...d.querySelectorAll("*")].filter((el) => el.getBoundingClientRect().right > inner + 0.5 || el.scrollWidth > el.clientWidth + 1);
        return d.scrollWidth > d.clientWidth ? out.map((el) => `${el.tagName} ${Math.round(el.getBoundingClientRect().right - inner)} ${(el.textContent ?? "").slice(0, 40)}`) : [];
      });
      expect.soft(wide, `${name}: wider than the dialog`).toEqual([]);
      // Lines of a name on two lines do not touch each other.
      const lines = await dialog.locator("label").evaluateAll((all) => all.filter((el) => parseFloat(getComputedStyle(el).lineHeight) < 1.2 * parseFloat(getComputedStyle(el).fontSize)).map((el) => el.textContent));
      expect(lines, `${name}: names whose lines touch`).toEqual([]);
      await page.keyboard.press("Escape");
      await expect(dialog).toBeHidden();
    }
  });
});

test.describe("the provider console's customers", () => {
  test.use({ locale: "it-IT" });

  test("say what needs a look, and each problem leads to the tab that shows it", async ({ page }) => {
    await asOperator(page);
    await signIn(page, "/console/");
    await go(page, "/console/platform?view=list");
    const row = (name) => page.getByRole("row").filter({ hasText: name }).first();
    await expect.poll(() => said(page, "Comune di esempio")).toContain("1 proprietario senza verifica in due passaggi");
    await expect.poll(() => said(page, "Comune di esempio")).toContain("1 sito non pronto");
    await expect.poll(() => said(page, "Azienda sanitaria di esempio")).toContain("Verifica non disponibile");
    await expect.poll(() => said(page, "Unione dei comuni di esempio")).toContain("Tutto in ordine");
    // The state in one word, and under it what goes with it: why it is suspended, or the day it is deleted.
    await expect.poll(() => said(page, "Ente parco di esempio")).toMatch(/Sospeso\s*Contratto terminato/);
    await expect.poll(() => said(page, "Consorzio di esempio")).toMatch(/Eliminazione\s*\d{1,2} \p{L}+ \d{4}/u);
    await page.getByRole("table", { name: "Clienti" }).getByRole("link", { name: "1 sito non pronto" }).first().click();
    await expect(page).toHaveURL(/\/console\/platform\/customers\/ten_e2e_1\/sites$/);
    await expect(row("Sportello telematico")).toContainText("2 punti bloccanti");
  });

  test("on a computer a table that fits stays whole; where columns stand under each row, each value starts at one place", async ({ page }) => {
    await page.setViewportSize({ width: 1366, height: 768 });
    await asOperator(page);
    await signIn(page, "/console/");
    /** Where each value under the rows starts, by its label; whether the table passes its box, and whether it is as wide as it. */
    const drawn = (path) => async () => {
      await go(page, path);
      await expect(page.locator('[role="status"][aria-label]')).toHaveCount(0);
      return page.locator("main table").first().evaluate((table) => {
        const starts = {};
        for (const value of table.querySelectorAll("dl > div")) {
          const [label, text] = [value.querySelector("dt"), value.querySelector("dd")];
          (starts[label.textContent] ??= new Set()).add(Math.round(text.getBoundingClientRect().left));
        }
        const { left, right } = table.parentElement.getBoundingClientRect();
        return { starts: Object.fromEntries(Object.entries(starts).map(([k, v]) => [k, v.size])), columns: table.querySelectorAll("thead th").length, past: Math.round(table.getBoundingClientRect().right - right) > 1 || left < 0, fills: Math.abs(table.getBoundingClientRect().width - (right - left)) <= 1 };
      });
    };
    for (const [path, columns] of [["/console/platform/operators", 5], ["/console/platform/access", 5]]) {
      expect(await drawn(path)(), path).toEqual({ starts: {}, columns, past: false, fills: true });
    }
    const customers = await drawn("/console/platform?view=list")();
    expect(customers).toMatchObject({ past: false, fills: true });
    expect(Object.keys(customers.starts).length, "columns under the row").toBeGreaterThan(0);
    expect(Object.values(customers.starts).every((n) => n === 1), JSON.stringify(customers.starts)).toBe(true);
  });

  test("with larger text the list keeps each value by its label and inside its row, on computers and on a phone", async ({ page }) => {
    const text = await page.context().newCDPSession(page);
    await page.setViewportSize({ width: 1366, height: 768 });
    await text.send("Page.setFontSizes", { fontSizes: { standard: 20, fixed: 16 } });
    await asOperator(page);
    await signIn(page, "/console/");
    for (const width of [1366, 1526]) {
      await page.setViewportSize({ width, height: 768 });
      await go(page, "/console/platform?view=list");
      await expect(page.locator('[role="status"][aria-label]')).toHaveCount(0);
      const seen = await page.locator("main table").first().evaluate((table) => {
        const lines = (el) => {
          const words = document.createRange();
          words.selectNodeContents([...el.childNodes].findLast((node) => node.nodeType === Node.TEXT_NODE) ?? el);
          return new Set([...words.getClientRects()].filter((r) => r.width > 2).map((r) => Math.round(r.top))).size;
        };
        const far = [...table.querySelectorAll("dl > div")]
          .map((pair) => [...pair.children].map((el) => el.getBoundingClientRect()))
          .filter(([label, value]) => value.left - label.right > 12 && value.top < label.bottom).length;
        const tall = [...table.querySelectorAll("[data-slot=badge]")].filter((badge) => lines(badge) > 1).map((badge) => badge.textContent);
        return { under: table.querySelectorAll("dl > div").length, far, tall, scrolls: table.parentElement.scrollWidth - table.parentElement.clientWidth };
      });
      expect(seen, `${width} px`).toEqual({ under: expect.any(Number), far: 0, tall: [], scrolls: 0 });
      expect(seen.under, "values under the rows").toBeGreaterThan(0);
    }
    await page.setViewportSize({ width: 390, height: 844 });
    await text.send("Page.setFontSizes", { fontSizes: { standard: 32, fixed: 26 } });
    const rows = page.getByRole("list", { name: /^(Customers|Clienti)$/ }).locator(":scope > li");
    await expect(rows.first()).toBeVisible();
    const outside = () =>
      rows.evaluateAll((items) =>
        items.flatMap((li) => {
          const row = li.getBoundingClientRect();
          const edge = Math.min(row.right, document.documentElement.clientWidth);
          return [li, ...li.querySelectorAll("*")].filter((el) => el.checkVisibility() && el.getBoundingClientRect().width > 1 && (el.getBoundingClientRect().right > edge + 1 || el.getBoundingClientRect().left < row.left - 1)).map((el) => el.textContent.trim());
        }),
      );
    expect(await outside(), "closed").toEqual([]);
    for (const opener of await rows.locator("button[aria-expanded]").all()) await opener.click();
    expect(await outside(), "open").toEqual([]);
  });

  test("on a phone held sideways, text at 125 %, an operator's two kinds of verification stand whole inside their label", async ({ page }) => {
    await page.setViewportSize({ width: 844, height: 390 });
    await (await page.context().newCDPSession(page)).send("Page.setFontSizes", { fontSizes: { standard: 20, fixed: 16 } });
    await asOperator(page);
    await signIn(page, "/console/");
    await go(page, "/console/platform/operators");
    const badge = page.getByRole("table", { name: "Operatori del fornitore" }).locator("[data-slot=badge]").filter({ hasText: "App di autenticazione, Passkey" });
    await expect(badge).toBeVisible();
    // Every line of it inside the label's own margin.
    const past = await badge.evaluate((el) => {
      const range = document.createRange();
      range.selectNodeContents([...el.childNodes].findLast((n) => n.nodeType === Node.TEXT_NODE));
      const [box, style] = [el.getBoundingClientRect(), getComputedStyle(el)];
      return [...range.getClientRects()].map((r) => Math.round(r.right - (box.right - parseFloat(style.paddingRight)))).filter((n) => n > 0);
    });
    expect(past).toEqual([]);
  });

  for (const [width, height] of [
    [1366, 700],
    [844, 390],
    [390, 844],
  ])
    test(`${width} px, text at 125 %: an operator's address breaks before its «@», and is copied and read as it is`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      const cdp = await page.context().newCDPSession(page);
      await cdp.send("Page.setFontSizes", { fontSizes: { standard: 20, fixed: 16 } });
      await asOperator(page);
      // Names of many lengths: on every screen some addresses are longer than their line, with room for a part of the domain beside the name.
      const emails = ["ada", "protocollo", "servizi.sociali", "affari.generali.uffici", "ufficio.relazioni.pubblico"].map((name) => `${name}@servizi.comune.example.org`);
      const items = emails.map((email, i) => operator(`usr_long${i}`, email, i % 2 ? null : "Operatrice di esempio", "viewer", {}));
      await page.route("**/v1/platform/operators", (route) => route.fulfill({ json: { items } }));
      await signIn(page, "/console/");
      await go(page, "/console/platform/operators");
      if (width === 390) {
        // A closed row shows the name alone.
        const openers = page.getByRole("list", { name: "Operatori del fornitore" }).locator("button[aria-expanded]");
        await expect(openers).toHaveCount(emails.length);
        for (const opener of await openers.all()) await opener.click();
      }
      await expect(page.getByText(emails[0], { exact: true }).filter({ visible: true })).toBeVisible();
      await page.evaluate(() => document.fonts.ready);
      const seen = await page.locator("main").evaluate((main, emails) => {
        const range = document.createRange();
        return emails.map((email) => {
          const el = [...main.querySelectorAll("*")].filter((e) => e.textContent === email && e.checkVisibility()).at(-1);
          // Its letters, line by line.
          const lines = new Map();
          const texts = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
          while (texts.nextNode())
            for (let i = 0; i < texts.currentNode.data.length; i++) {
              range.setStart(texts.currentNode, i);
              range.setEnd(texts.currentNode, i + 1);
              const top = Math.round(range.getBoundingClientRect().top);
              lines.set(top, (lines.get(top) ?? "") + texts.currentNode.data[i]);
            }
          getSelection().selectAllChildren(el);
          return { copied: String(getSelection()), lines: [...lines.values()] };
        });
      }, emails);
      expect(seen.map((s) => s.copied)).toEqual(emails);
      const broken = seen.map((s) => s.lines).filter((lines) => lines.length > 1);
      expect(broken.length, "addresses longer than their line").toBeGreaterThan(0);
      // On a phone a long domain may go on after a sign too.
      for (const lines of broken)
        if (width === 390) expect(lines.slice(1).every((line, i) => line.startsWith("@") || /[._-]$/.test(lines[i])), lines.join(" | ")).toBe(true);
        else expect(lines).toEqual([lines.join("").split("@")[0], "@servizi.comune.example.org"]);
      // A row that opens on a phone is named by what it shows, the address too.
      const { root } = await cdp.send("DOM.getDocument");
      const { nodeId } = await cdp.send("DOM.querySelector", { nodeId: root.nodeId, selector: "main" });
      const { nodes } = await cdp.send("Accessibility.queryAXTree", { nodeId, role: "button" });
      const named = nodes.map((n) => n.name?.value ?? "").filter((name) => name.includes("@"));
      if (width === 390) expect(named.length, "buttons named by an address").toBeGreaterThan(0);
      for (const name of named) expect(emails.some((email) => name.includes(email)), name).toBe(true);
    });

  test("on a phone a window with a form takes the whole screen, and one that only asks for a yes stays a card", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await asOperator(page);
    await signIn(page, "/console/");
    const customer = (id, tab) => `/console/platform/customers/${id}/${tab}`;
    for (const [path, opener, whole] of [
      [customer("ten_e2e_1", "overview"), "Entra nella console", true],
      [customer("ten_e2e_1", "overview"), "Cambia gestione", true],
      [customer("ten_e2e_1", "usage"), "Modifica", true],
      [customer("ten_e2e_1", "settings"), "Sospendi", true],
      [customer("ten_e2e_5", "settings"), "Programma l'eliminazione", true],
      [customer("ten_e2e_5", "settings"), "Riattiva", false],
      ["/console/platform/settings", "Modifica", true],
    ]) {
      await go(page, path);
      await page.locator("main").getByRole("button", { name: opener, exact: true }).first().click();
      const dialog = page.getByRole("dialog");
      await expect(dialog).toBeVisible();
      await settled(page);
      const { x, y, width, height } = await dialog.boundingBox();
      expect(x === 0 && y === 0 && width === 390 && height === 844, `${path}, «${opener}»: ${[x, y, width, height].map(Math.round).join(", ")}`).toBe(whole);
      await page.keyboard.press("Escape");
      await expect(dialog).toHaveCount(0);
    }
  });

  test("on a phone a customer in order says so with its tick on the first line of the words", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await asOperator(page);
    await signIn(page, "/console/");
    await go(page, "/console/platform/customers/ten_e2e_5/overview");
    const words = page.getByText(/^Tutto in ordine: /);
    await expect(words).toBeVisible();
    const at = await words.evaluate((p) => {
      const range = document.createRange();
      range.selectNodeContents([...p.childNodes].findLast((n) => n.nodeType === Node.TEXT_NODE));
      const [tick, first] = [p.querySelector("svg").getBoundingClientRect(), range.getClientRects()[0]];
      return { lines: range.getClientRects().length, off: Math.abs(tick.top + tick.height / 2 - (first.top + first.height / 2)) };
    });
    expect(at.lines).toBeGreaterThan(1);
    expect(at.off).toBeLessThan(1.5);
  });

  test.describe("text at 125 %", () => {
    test.use({ textScale: 1.25 });

    for (const [width, height] of [
      [950, 700],
      [1366, 768],
      [1526, 780],
    ])
      test(`${width} px: a customer's use stands beside its activity or under it, alike in every card and aligned with it`, async ({ page }) => {
        await page.setViewportSize({ width, height });
        await asOperator(page);
        await signIn(page, "/console/");
        await go(page, "/console/platform");
        await expect(page.getByText("Ultimo accesso alla console 29 giorni fa")).toBeVisible();
        const feet = await page.locator("main [data-slot=card-footer]").evaluateAll((all) =>
          all.map((foot) => {
            const use = [...foot.querySelectorAll("span")].find((s) => /^[\d.]+ conversazioni$/.test(s.textContent)).parentElement;
            const [words, activity] = [[...use.children].map((s) => s.getBoundingClientRect()), use.previousElementSibling.getBoundingClientRect()];
            const under = words[0].top >= activity.bottom - 1;
            return { under, apart: Math.round(under ? Math.max(...words.map((r) => Math.abs(r.left - activity.left))) : Math.abs(words[0].right - words[1].right)) };
          }),
        );
        expect(feet).toHaveLength(CUSTOMERS.length);
        expect(new Set(feet.map((x) => x.under)).size, JSON.stringify(feet)).toBe(1);
        expect(Math.max(...feet.map((x) => x.apart)), JSON.stringify(feet)).toBeLessThanOrEqual(1);
      });

    for (const width of [950, 1366, 1526])
      test(`${width} px: the bars of today's use are as long as one another, each with its figure right after it`, async ({ page }) => {
        await page.setViewportSize({ width, height: 780 });
        // One customer uses many times its budget: a figure of four digits.
        await asOperator(page, { customers: CUSTOMERS.map((c) => (c.health.budgetUsedToday === 0.92 ? { ...c, health: { ...c.health, budgetUsedToday: 12.5 } } : c)) });
        await signIn(page, "/console/");
        await go(page, "/console/platform?view=list");
        await expect(page.getByText(/^1\.?250%$/).filter({ visible: true }).first()).toBeVisible();
        await page.evaluate(() => document.fonts.ready);
        const shares = await page.locator("main [aria-hidden=true]:has(> [style*='--bar'])").filter({ visible: true }).evaluateAll((all) =>
          all.map((bar) => {
            const range = document.createRange();
            range.selectNodeContents(bar.closest(".flex").lastElementChild);
            const words = range.getClientRects();
            return { bar: Math.round(bar.getBoundingClientRect().width), gap: Math.round(words[0].left - bar.getBoundingClientRect().right), lines: words.length };
          }),
        );
        expect(shares.length).toBeGreaterThan(3);
        expect(new Set(shares.map((s) => s.bar)).size, JSON.stringify(shares)).toBe(1);
        expect(shares.filter((s) => s.gap < 6 || s.gap > 13 || s.lines > 1), JSON.stringify(shares)).toEqual([]);
      });

    test("1366 px: the figures under a customer's row share the whole row, and none of them wraps beside empty room", async ({ page }) => {
      await page.setViewportSize({ width: 1366, height: 768 });
      await asOperator(page);
      await signIn(page, "/console/");
      await go(page, "/console/platform?view=list");
      await expect(page.getByText("108%").filter({ visible: true }).first()).toBeVisible();
      await page.evaluate(() => document.fonts.ready);
      const rows = await page.locator("main dl").filter({ visible: true }).evaluateAll((all) =>
        all.map((dl) => {
          const words = [...dl.querySelectorAll("*")].find((el) => !el.children.length && /^[\d.]+ conversazioni$/.test(el.textContent));
          const range = document.createRange();
          range.selectNodeContents(words);
          const facts = [...dl.children].filter((f) => f.getBoundingClientRect().top === dl.children[0].getBoundingClientRect().top);
          return { lines: new Set([...range.getClientRects()].map((r) => Math.round(r.top))).size, empty: Math.round(dl.getBoundingClientRect().right - facts.at(-1).getBoundingClientRect().right) };
        }),
      );
      expect(rows).toHaveLength(CUSTOMERS.length);
      expect(rows.filter((r) => r.lines > 1 || r.empty > 1), JSON.stringify(rows)).toEqual([]);
    });

    test("1526 px: a customer's figures stand on one line, however long the name of one", async ({ page }) => {
      await page.setViewportSize({ width: 1526, height: 780 });
      await asOperator(page);
      await signIn(page, "/console/");
      await go(page, "/console/platform/customers/ten_e2e_1/overview");
      const values = page.locator("main [data-slot=card-title][data-variant^=figure]");
      await expect(values).toHaveCount(4);
      await page.evaluate(() => document.fonts.ready);
      const tops = await values.evaluateAll((all) => all.map((v) => Math.round(v.getBoundingClientRect().top)));
      expect(new Set(tops).size, JSON.stringify(tops)).toBe(1);
    });

    test("360 px, text at 125 %: a newer version is an icon in the bar, and only the bar's name gives it room", async ({ page }) => {
      await (await page.context().newCDPSession(page)).send("Page.setFontSizes", { fontSizes: { standard: 20, fixed: 16 } });
      await page.setViewportSize({ width: 360, height: 780 });
      const server = await upgradable(page);
      await asOperator(page);
      await signIn(page, "/console/");
      await go(page, "/console/platform");
      const bar = page.locator("header").first();
      const held = [bar, bar.getByRole("button").first(), page.getByRole("heading", { level: 1 })];
      const places = () => Promise.all(held.map((l) => l.boundingBox()));
      const before = await places();
      server.version = "99.0.0";
      await server.later();
      const icon = bar.getByRole("button", { name: "Nuova versione" });
      await expect(icon).toBeInViewport({ ratio: 1 });
      expect(await places()).toEqual(before);
      if (SHOTS) await page.screenshot({ path: join(SHOTS, "provider-360-version.png") });
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
      await icon.click();
      await expect(page.getByRole("dialog", { name: "È disponibile una versione aggiornata della console." }).getByRole("button", { name: "Più tardi" })).toBeInViewport({ ratio: 1 });
    });

    test("360 px: the use of a customer's daily ceiling keeps off the pencil beside it", async ({ page }) => {
      await page.setViewportSize({ width: 360, height: 780 });
      await asOperator(page);
      await signIn(page, "/console/");
      await go(page, "/console/platform/customers/ten_e2e_1/usage");
      const used = page.getByText("32% usato oggi");
      await expect(used).toBeVisible();
      await page.evaluate(() => document.fonts.ready);
      const [words, pencil] = [await used.boundingBox(), await page.locator("main").getByRole("button", { name: "Modifica" }).boundingBox()];
      expect(pencil.x - words.x - words.width).toBeGreaterThanOrEqual(10);
    });

    for (const [width, height] of [
      [390, 844],
      [844, 390],
    ])
      test(`${width} px: why an access was asked for is read whole, no room left empty beside it`, async ({ page }) => {
        await page.setViewportSize({ width, height });
        await asOperator(page);
        const reason = `${"Il sito non risponde alle domande sui tributi e sulle scadenze. ".repeat(6)}Fine del motivo.`;
        await page.route("**/v1/platform/support-grants?*", (route) => route.fulfill({ json: { items: [{ ...GRANTS[0], reason }], nextCursor: null } }));
        await signIn(page, "/console/");
        await go(page, "/console/platform/access");
        if (width < 640) await page.getByRole("button", { name: "Comune di esempio" }).click();
        const words = page.locator("main dd span").filter({ hasText: /Fine del motivo\.$/ }).filter({ visible: true }).first();
        await expect(words).toBeVisible();
        const read = await words.evaluate((el) => {
          const [fact, list] = [el.closest("dd").parentElement.getBoundingClientRect(), el.closest("dl")];
          const line = [...list.children].map((f) => f.getBoundingClientRect()).filter((r) => Math.abs(r.top - fact.top) < 1);
          return { hidden: el.scrollHeight - el.clientHeight, empty: Math.round(list.getBoundingClientRect().right - Math.max(...line.map((r) => r.right))) };
        });
        expect(read.hidden, JSON.stringify(read)).toBeLessThanOrEqual(1);
        expect(read.empty, JSON.stringify(read)).toBeLessThanOrEqual(1);
      });

    test("390 px: an operator without two-step verification says so in a label of one line, its name before it", async ({ page }) => {
      await page.setViewportSize({ width: 390, height: 844 });
      await asOperator(page);
      await signIn(page, "/console/");
      await go(page, "/console/platform/operators");
      const badges = page.getByRole("list", { name: "Operatori del fornitore" }).locator("[data-slot=badge]").filter({ hasText: "Non attivata" });
      await expect(badges.first()).toBeVisible();
      await page.evaluate(() => document.fonts.ready);
      const seen = await badges.evaluateAll((all) =>
        all.map((el) => {
          const range = document.createRange();
          range.selectNodeContents(el);
          const lines = new Set([...range.getClientRects()].filter((r) => r.width > 10).map((r) => Math.round(r.top))).size;
          return { lines, words: el.textContent.trim(), before: el.parentElement.textContent.replace(el.textContent, "").trim() };
        }),
      );
      for (const one of seen) expect(one).toEqual({ lines: 1, words: "Non attivata", before: "Verifica in due passaggi:" });
    });

    test("360 px: an address among the provider's details breaks after a sign", async ({ page }) => {
      await page.setViewportSize({ width: 360, height: 780 });
      await asOperator(page);
      await signIn(page, "/console/");
      await go(page, "/console/platform/settings");
      const address = page.getByRole("definition").filter({ hasText: "www.example.org/sicurezza" });
      await expect(address).toBeVisible();
      const lines = await address.evaluate((dd) => {
        const texts = document.createTreeWalker(dd, NodeFilter.SHOW_TEXT);
        const range = document.createRange();
        while (texts.nextNode()) {
          const at = texts.currentNode.data.indexOf("sicurezza");
          if (at < 0) continue;
          range.setStart(texts.currentNode, at);
          range.setEnd(texts.currentNode, at + "sicurezza".length);
          return new Set([...range.getClientRects()].map((r) => Math.round(r.top))).size;
        }
        return 0;
      });
      expect(lines).toBe(1);
    });
  });

  test("the operators' roles come with the list above them, which never pushes them down", async ({ page }) => {
    await asOperator(page);
    await signIn(page, "/console/");
    let answer;
    const held = new Promise((go) => (answer = go));
    await page.route("**/v1/platform/operators", async (route) => {
      await held;
      await route.fallback();
    });
    await go(page, "/console/platform/operators");
    const roles = page.getByRole("heading", { name: "Ruoli" });
    await expect(page.locator('main [role="status"][aria-label]')).toBeVisible();
    await expect(roles).toHaveCount(0);
    answer();
    await expect(page.getByRole("table", { name: "Operatori del fornitore" })).toBeVisible();
    await expect(roles).toBeVisible();
  });

  test("on a phone a customer's name passes under the bar at the top of the page", async ({ page }) => {
    // A short window (a phone with its keyboard open), so the page scrolls whatever the list holds.
    await page.setViewportSize({ width: 390, height: 420 });
    await asOperator(page);
    await signIn(page, "/console/");
    await go(page, "/console/platform?view=list");
    await expect(page.getByRole("link", { name: "Unione dei comuni di esempio" })).toBeVisible();
    const name = page.getByRole("list", { name: "Clienti" }).getByRole("link").first();
    const under = await name.evaluate((link) => {
      const middle = () => link.getBoundingClientRect().top + link.getBoundingClientRect().height / 2;
      scrollBy({ top: middle() - 28, behavior: "instant" });
      const { left, top } = link.getBoundingClientRect();
      return { middle: Math.round(middle()), pressed: link.contains(document.elementFromPoint(left + 10, top + 10)) };
    });
    expect(Math.abs(under.middle - 28), "the name is behind the bar").toBeLessThanOrEqual(1);
    expect(under.pressed).toBe(false);
  });
});

test.describe("how the provider looks after each customer", () => {
  test.use({ locale: "it-IT" });
  const CODE = "Codice dell'app di autenticazione";

  test("the board shows the customers we manage apart from the others, and the filter keeps one column", async ({ page }) => {
    await asOperator(page);
    await signIn(page, "/console/");
    const managed = page.getByRole("region", { name: /^Gestito da noi/ });
    const statusOnly = page.getByRole("region", { name: /^Solo stato/ });
    const card = (column, name) => column.getByRole("link", { name, exact: true });
    await expect(card(managed, "Comune di esempio")).toBeVisible();
    await expect(card(managed, "Ente parco di esempio")).toBeVisible();
    await expect(card(managed, "Unione dei comuni di esempio")).toHaveCount(0);
    await expect(card(statusOnly, "Unione dei comuni di esempio")).toBeVisible();
    await expect(card(statusOnly, "Comune di esempio")).toHaveCount(0);
    await page.getByRole("combobox", { name: "Gestione", exact: true }).selectOption("Solo stato");
    await expect(page).toHaveURL(/management=status_only/);
    await expect(managed).toHaveCount(0);
    await expect(card(statusOnly, "Unione dei comuni di esempio")).toBeVisible();
    await expect(page.getByRole("link", { name: "Comune di esempio", exact: true })).toHaveCount(0);
    // The list says it too.
    await page.getByRole("radio", { name: "Elenco" }).click();
    await expect.poll(() => said(page, "Unione dei comuni di esempio")).toContain("Solo stato");
  });

  test("an operator changes it: opening the customer's console to us asks for a code, closing it does not", async ({ page }) => {
    const sent = await asOperator(page);
    await signIn(page, "/console/");
    await go(page, "/console/platform/customers/ten_e2e_2/overview");
    await expect(page.getByRole("heading", { level: 1, name: "Unione dei comuni di esempio" })).toBeVisible();
    const enter = page.getByRole("button", { name: "Entra nella console" });
    await expect(enter).toHaveCount(0);
    await page.getByRole("button", { name: "Cambia gestione" }).click();
    const dialog = page.getByRole("dialog");
    const save = dialog.getByRole("button", { name: "Salva" });
    await expect(save).toBeDisabled();
    await dialog.getByRole("radio", { name: "Gestito da noi" }).click();
    await expect(save).toBeDisabled();
    await dialog.getByLabel(CODE).fill("12 34 56");
    await expect(save).toBeEnabled();
    await step(page, "management-dialog");
    await save.click();
    await expect(dialog).toBeHidden();
    expect(sent.changed).toEqual([{ id: "ten_e2e_2", body: { management: "managed" }, code: "123456" }]);
    await expect(enter).toBeVisible();

    await page.getByRole("button", { name: "Cambia gestione" }).click();
    await dialog.getByRole("radio", { name: "Solo stato" }).click();
    await expect(dialog.getByText("Il nostro accesso alla sua console termina subito, sessioni aperte comprese.")).toBeVisible();
    await expect(dialog.getByLabel(CODE)).toHaveCount(0);
    await dialog.getByRole("button", { name: "Salva" }).click();
    await expect(dialog).toBeHidden();
    expect(sent.changed[1]).toEqual({ id: "ten_e2e_2", body: { management: "status_only" }, code: null });
    await expect(enter).toHaveCount(0);
  });

  test("a suspended customer's console cannot be entered, even one we manage", async ({ page }) => {
    await asOperator(page);
    await signIn(page, "/console/");
    await go(page, "/console/platform/customers/ten_e2e_5/overview");
    await expect(page.getByRole("heading", { level: 1, name: "Ente parco di esempio" })).toBeVisible();
    await expect(page.getByText("Finché il cliente è sospeso non si può entrare nella sua console.")).toBeVisible();
    await expect(page.getByRole("button", { name: "Entra nella console" })).toHaveCount(0);
  });

  test("entering a managed customer's console opens a new tab, signed in from the page that opened it, under a banner", async ({ page, context }) => {
    const sent = await asOperator(page);
    // Inside the support session the test's platform API opened, the customer's console answers as it does to the
    // admin key, and only to calls that name that session; `/me` names the operator as the server does for a support session
    // (support/session.ts: the operator's name, no address), and the banner's own answer is the test's.
    await context.route("**/v1/admin/**", async (route) => {
      const req = route.request();
      if (req.headers()["x-m-ai-a-session"] !== SUPPORT_SESSION) return route.fallback();
      const path = new URL(req.url()).pathname;
      if (path === "/v1/admin/me/support-session") {
        return route.fulfill({
          json: { grantId: "spg_1", scope: "write", sites: null, operator: { id: "usr_op1", name: "Operatrice di esempio" }, provider: "Fornitore di esempio", tenantName: "Comune di esempio", expiresAt: at(-4 * HOUR) },
        });
      }
      if (path === "/v1/admin/logout") return route.fulfill({ status: 204 });
      const res = await route.fetch({ headers: { ...req.headers(), authorization: `Bearer ${key()}` } });
      if (path === "/v1/admin/me" && res.ok()) {
        return route.fulfill({ response: res, json: { ...(await res.json()), type: "support", id: "usr_op1", name: "Operatrice di esempio", email: null, role: "viewer", publicName: null, visitorName: null } });
      }
      return route.fulfill({ response: res });
    });
    await signIn(page, "/console/");
    await go(page, "/console/platform/customers/ten_e2e_1/overview");
    await page.getByRole("button", { name: "Entra nella console" }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog.getByLabel("Motivo")).toHaveValue("Gestione per conto del cliente");
    const enterNow = dialog.getByRole("button", { name: "Entra", exact: true });
    await expect(enterNow).toBeDisabled();
    await dialog.getByLabel(CODE).fill("654321");
    await step(page, "enter-dialog");
    const opened = page.waitForEvent("popup");
    await enterNow.click();
    const tab = await opened;
    const banner = tab.getByRole("region", { name: "Accesso di assistenza" });
    await expect(banner).toContainText("Accesso di assistenza a Comune di esempio");
    await expect(banner).toContainText("Operatrice di esempio");
    await expect(tab.getByRole("heading", { level: 1 })).toBeVisible();
    // The person at the foot of the menu is the operator, as the banner and the customer's audit log say.
    const person = tab.getByRole("button", { name: /Operatrice di esempio/ });
    await expect(person).toContainText("Assistenza del fornitore");
    await step(tab, "support-tab");
    await expect(dialog).toBeHidden();
    expect(sent.entered).toEqual([{ id: "ten_e2e_1", body: { scope: "write", reason: "Gestione per conto del cliente" }, code: "654321" }]);
    // Its name passed between the two pages only: never in the address.
    expect(tab.url()).not.toContain(SUPPORT_SESSION);
    expect(tab.url()).not.toContain("assistenza");
    // Leaving ends the session and closes the tab.
    const closed = tab.waitForEvent("close");
    await banner.getByRole("button", { name: "Esci" }).click();
    await closed;
    // What the closed tab still asked for ends with this test, not in the next one.
    await context.unrouteAll({ behavior: "ignoreErrors" });
  });

  test("a tab ready before the server answers still gets its session, and lets go of the provider console's tab", async ({ page, context }) => {
    await asOperator(page);
    // The server answers late (a slow network, the e-mail to the owners): the new tab has loaded and said it is ready.
    await page.route("**/v1/platform/tenants/*/enter", async (route) => {
      await new Promise((r) => setTimeout(r, 1_500));
      return route.fallback();
    });
    let ended = false;
    await context.route("**/v1/admin/**", async (route) => {
      const req = route.request();
      if (req.headers()["x-m-ai-a-session"] !== SUPPORT_SESSION) return route.fallback();
      if (ended) return route.fulfill({ status: 401, json: { error: { code: "unauthorized", message: "this support session has ended" } } });
      const path = new URL(req.url()).pathname;
      if (path === "/v1/admin/me/support-session") {
        return route.fulfill({
          json: { grantId: "spg_1", scope: "write", sites: null, operator: { id: "usr_op1", name: "Operatrice di esempio" }, provider: "Fornitore di esempio", tenantName: "Comune di esempio", expiresAt: at(-4 * HOUR) },
        });
      }
      const res = await route.fetch({ headers: { ...req.headers(), authorization: `Bearer ${key()}` } });
      if (path === "/v1/admin/me" && res.ok()) return route.fulfill({ response: res, json: { ...(await res.json()), type: "support", id: "usr_op1", name: "Operatrice di esempio", email: null, role: "viewer" } });
      return route.fulfill({ response: res });
    });
    await signIn(page, "/console/");
    await go(page, "/console/platform/customers/ten_e2e_1/overview");
    await page.getByRole("button", { name: "Entra nella console" }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel(CODE).fill("654321");
    const opened = page.waitForEvent("popup");
    await dialog.getByRole("button", { name: "Entra", exact: true }).click();
    const tab = await opened;
    await expect(tab.getByRole("region", { name: "Accesso di assistenza" })).toContainText("Comune di esempio");
    expect(await tab.evaluate(() => window.opener)).toBeNull();
    // The session ends while the tab is open (unused for a while, or revoked): the tab says so, and signs nobody in. Its page
    // has opened by then; what it still reads may be refused first, so the move after it waits for no heading.
    await expect(tab.getByRole("heading", { level: 1 })).toBeVisible();
    ended = true;
    await tab.evaluate(() => history.pushState({}, "", "/console/knowledge"));
    const over = tab.getByRole("dialog", { name: "La sessione di assistenza è terminata" });
    await expect(over).toBeVisible();
    await expect(over.getByRole("button", { name: "Chiudi questa scheda" })).toBeVisible();
    await step(tab, "support-ended");
    await expect(tab.locator("#signin-key")).toHaveCount(0);
    await tab.close();
    await context.unrouteAll({ behavior: "ignoreErrors" });
  });

  test("a blocked new tab asks nothing of the server: no session, no log entry, no e-mail", async ({ page }) => {
    const sent = await asOperator(page);
    await signIn(page, "/console/");
    await go(page, "/console/platform/customers/ten_e2e_1/overview");
    await page.evaluate(() => {
      window.open = () => null;
    });
    await page.getByRole("button", { name: "Entra nella console" }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel(CODE).fill("654321");
    await dialog.getByRole("button", { name: "Entra", exact: true }).click();
    await expect(dialog.getByRole("alert")).toContainText("Il browser ha bloccato");
    await alertInView(dialog);
    expect(sent.entered).toEqual([]);
  });

  test("a refusal to enter says why in the operator's words: the owners stopped our entries", async ({ page }) => {
    await asOperator(page);
    allowConsoleError(page, /status of 409 .*\/enter/);
    await page.route("**/v1/platform/tenants/*/enter", (route) =>
      route.fulfill({ status: 409, json: { error: { code: "conflict", message: "paused", details: { reason: "management_paused" } } } }),
    );
    await signIn(page, "/console/");
    await go(page, "/console/platform/customers/ten_e2e_1/overview");
    await page.getByRole("button", { name: "Entra nella console" }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel(CODE).fill("654321");
    const opened = page.waitForEvent("popup");
    await dialog.getByRole("button", { name: "Entra", exact: true }).click();
    const tab = await opened;
    await expect(dialog.getByRole("alert")).toContainText("solo un proprietario può consentirli di nuovo");
    // Below the form, on a 720 px screen it would sit under the footer: it is scrolled into the dialog's view, whole.
    await alertInView(dialog);
    // The tab opened for nothing is closed.
    await expect.poll(() => tab.isClosed()).toBe(true);
    await step(page, "enter-paused");
  });

  test("the entry tab opened on its own signs nobody in and says where to start", async ({ page }) => {
    await page.goto("/console/assistenza");
    await expect(page.getByText("Questa pagina si apre dalla console del fornitore")).toBeVisible();
    await expect(page.getByRole("link", { name: "Vai alla console" })).toBeVisible();
    await step(page, "entry-alone");
  });
});

test.describe("a refused code, on a phone with the text at 125 %", () => {
  test.use(SIZES.find(([s]) => s === "phone-390-125")[1]);
  const REFUSALS = {
    wrong: { reason: "step_up", cause: "code_wrong", methods: ["totp"] },
    used: { reason: "step_up", cause: "code_used", methods: ["totp"] },
    right: { reason: "platform_permission", permission: "platform:tenants.write", role: "viewer" },
  };
  const LANGS = [
    {
      locale: "it-IT", code: "Codice dell'app di autenticazione", change: "Cambia gestione", managed: "Gestito da noi", save: "Salva",
      said: { wrong: "Il codice è errato.", used: "Questo codice è già stato usato. Attendi il codice successivo", right: "Il tuo ruolo (Visualizzatore) non consente questa operazione." },
    },
    {
      locale: "en-GB", code: "Code from your authenticator app", change: "Change management", managed: "Managed by us", save: "Save",
      said: { wrong: "The code is wrong.", used: "This code was already used. Wait for the next code", right: "Your role (Viewer) does not allow this." },
    },
  ];
  /** Every call that carries a code is refused as the test says; how many were. */
  const refusing = async (page) => {
    allowConsoleError(page, /status of 403 .*\/v1\/platform\/tenants\//);
    const now = { why: "wrong", calls: 0 };
    await page.route("**/v1/platform/tenants/**", (route) => {
      if (!route.request().headers()["x-m-ai-a-code"]) return route.fallback();
      now.calls += 1;
      return route.fulfill({ status: 403, json: { error: { code: "forbidden", message: "refused", details: REFUSALS[now.why] } } });
    });
    return now;
  };
  const open = async (page, path, button) => {
    await signIn(page, "/console/");
    await go(page, path);
    await page.getByRole("button", { name: button, exact: true }).click();
    return page.getByRole("dialog");
  };

  for (const { locale, code, change, managed, save, said } of LANGS) {
    test.describe(locale, () => {
      test.use({ locale });
      test("changing the management: wrong, used or no right, each is read above the buttons", async ({ page }) => {
        await asOperator(page);
        const now = await refusing(page);
        const dialog = await open(page, "/console/platform/customers/ten_e2e_2/overview", change);
        // On a touch screen the label covers the whole row, the circle too (touch-option).
        await dialog.locator("label").filter({ hasText: managed }).click();
        await expect(dialog.getByRole("radio", { name: managed })).toBeChecked();
        const field = dialog.getByLabel(code);
        for (const [why, typed] of [["wrong", "000000"], ["used", "123456"], ["right", "123457"]]) {
          now.why = why;
          await field.fill(typed);
          await dialog.getByRole("button", { name: save }).click();
          await expect(dialog.getByRole("alert")).toContainText(said[why]);
          await alertInView(dialog);
          if (why === "right") await expect(field).not.toHaveAttribute("aria-invalid");
          else {
            await expect(field).toBeFocused();
            await expect(field).toHaveAttribute("aria-invalid", "true");
          }
          await step(page, `code-${locale.slice(0, 2)}-${why}`);
        }
        // The code the server called used is not sent again.
        const calls = now.calls;
        await field.fill("123456");
        await dialog.getByRole("button", { name: save }).click();
        await expect(dialog.getByRole("alert")).toContainText(said.used);
        await alertInView(dialog);
        expect(now.calls).toBe(calls);
      });
    });
  }

  test.describe("the other dialogs", () => {
    test.use({ locale: "it-IT" });
    const [{ code, said }] = LANGS;
    for (const [name, path, button, submit, fill] of [
      ["entering a customer's console", "ten_e2e_1/overview", "Entra nella console", "Entra", {}],
      ["suspending", "ten_e2e_2/settings", "Sospendi", "Sospendi", {}],
      ["scheduling a deletion", "ten_e2e_5/settings", "Programma l'eliminazione", "Programma l'eliminazione", { "Scrivi il nome del cliente per confermare": "Ente parco di esempio", Motivo: "Contratto terminato" }],
      ["starting a recovery", "ten_e2e_2/people", "Avvia un recupero", "Avvia il recupero", { "Indirizzo e-\u2060mail": "proprietaria@example.org", Motivo: "Nessun proprietario riesce ad accedere", Ticket: "T-1" }],
    ]) {
      test(`${name}: a wrong code is read above the buttons`, async ({ page }) => {
        await asOperator(page);
        await refusing(page);
        const dialog = await open(page, `/console/platform/customers/${path}`, button);
        for (const [label, value] of Object.entries(fill)) await dialog.getByLabel(label, { exact: true }).fill(value);
        await dialog.getByLabel(code).fill("000000");
        await dialog.getByRole("button", { name: submit, exact: true }).click();
        await expect(dialog.getByRole("alert")).toContainText(said.wrong);
        await alertInView(dialog);
        await expect(dialog.getByLabel(code)).toBeFocused();
        await step(page, `code-${path.replace("/", "-")}`);
      });
    }
  });
});

test.describe("a customer's lifecycle", () => {
  test.use({ locale: "it-IT" });
  const CODE = "Codice dell'app di autenticazione";
  const SIZES_SHOT = SHOTS ? SIZES.filter(([s]) => s === "1366" || s === "phone-390-125") : SIZES.filter(([s]) => s === "1366");
  for (const [size, use] of SIZES_SHOT) {
    test.describe(size, () => {
      test.use(use);
      /** With PLATFORM_SHOTS: a picture of this step, in "lifecycle-<size>". */
      const shot = async (page, name) => {
        if (!SHOTS) return;
        const dir = join(SHOTS, `lifecycle-${size}`);
        mkdirSync(dir, { recursive: true });
        await settled(page);
        await page.screenshot({ path: join(dir, `${name}.png`), fullPage: !(await page.getByRole("dialog").count()) });
      };

      test("suspending sends the reason, the note and the code; the deletion the exact name, the reason and the code; the ceiling its value", async ({ page }) => {
        test.setTimeout(120_000);
        const sent = await asOperator(page);
        await signIn(page, "/console/");
        await go(page, "/console/platform/customers/ten_e2e_2/settings");
        await expect(page.getByRole("heading", { level: 1, name: "Unione dei comuni di esempio" })).toBeVisible();
        await shot(page, "settings-active");
        await page.getByRole("button", { name: "Sospendi" }).click();
        const dialog = page.getByRole("dialog");
        await dialog.getByRole("radio", { name: "Contratto terminato" }).click();
        await dialog.getByLabel("Nota").fill("Contratto non rinnovato");
        const suspend = dialog.getByRole("button", { name: "Sospendi" });
        await expect(suspend).toBeDisabled();
        await dialog.getByLabel(CODE).fill("123456");
        await expect(suspend).toBeEnabled();
        await fits(page, "suspend dialog");
        await shot(page, "suspend-dialog");
        await suspend.click();
        await expect(dialog).toBeHidden();
        expect(sent.lifecycle).toEqual([
          { id: "ten_e2e_2", method: "PATCH", path: "", body: { status: "suspended", suspensionReason: { category: "contract_ended", text: "Contratto non rinnovato" } }, code: "123456" },
        ]);

        await go(page, "/console/platform/customers/ten_e2e_5/settings");
        await expect(page.getByRole("heading", { level: 1, name: "Ente parco di esempio" })).toBeVisible();
        await page.getByRole("button", { name: "Programma l'eliminazione" }).click();
        const schedule = dialog.getByRole("button", { name: "Programma l'eliminazione" });
        await dialog.getByLabel("Scrivi il nome del cliente per confermare").fill("Ente parco di esempio");
        await dialog.getByLabel("Motivo").fill("Contratto terminato");
        await dialog.getByLabel(CODE).fill("654321");
        await expect(schedule).toBeEnabled();
        await fits(page, "deletion dialog");
        await shot(page, "delete-dialog");
        await schedule.click();
        await expect(dialog).toBeHidden();
        expect(sent.lifecycle[1]).toEqual({ id: "ten_e2e_5", method: "DELETE", path: "", body: { confirmName: "Ente parco di esempio", reason: "Contratto terminato" }, code: "654321" });

        await go(page, "/console/platform/customers/ten_e2e_1/usage");
        await expect(page.getByRole("heading", { level: 1, name: "Comune di esempio" })).toBeVisible();
        // The pencil stands beside the value and today's use, over none of their words.
        const change = page.getByRole("button", { name: "Modifica" });
        const covered = await change.evaluate((el) => {
          const b = el.getBoundingClientRect();
          const words = document.createRange();
          words.selectNodeContents(el.parentElement.firstElementChild);
          const rects = [...words.getClientRects()].filter((r) => r.width);
          return { seen: rects.length > 1, over: rects.filter((r) => r.right > b.left && r.left < b.right && r.bottom > b.top && r.top < b.bottom).length };
        });
        expect(covered).toEqual({ seen: true, over: 0 });
        await change.click();
        await dialog.getByLabel("Token al giorno").fill("3000000");
        await fits(page, "ceiling dialog");
        await shot(page, "ceiling-dialog");
        await dialog.getByRole("button", { name: "Salva" }).click();
        await expect(dialog).toBeHidden();
        expect(sent.lifecycle[2]).toEqual({ id: "ten_e2e_1", method: "PUT", path: "token-ceiling", body: { dailyTokenCeiling: 3_000_000 }, code: null });

        await go(page, "/console/platform/customers/ten_e2e_1/people");
        await expect(page.getByText("proprietaria@example.org")).toBeVisible();
        await shot(page, "people-recovery");
      });
    });
  }
});

test("the provider's settings: nothing on the page moves when its answers come", async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 2_400 });
  await asOperator(page);
  let answer;
  const asked = new Promise((ok) => (answer = ok));
  await page.route(/\/v1\/platform\/(vendor|sign-in-policy\/floor)$/, async (route) => {
    await asked;
    await route.fallback();
  });
  await signIn(page, "/console/");
  await go(page, "/console/platform/settings");
  await expect(page.getByRole("heading", { name: "Platform keys" })).toBeVisible();
  const places = () => page.locator("main h2").evaluateAll((all) => all.map((h) => ({ name: h.textContent, top: Math.round(h.getBoundingClientRect().top) })));
  const before = await places();
  expect(before.length).toBeGreaterThan(1);
  answer();
  await expect(page.getByText(VENDOR.vendor.address)).toBeVisible();
  await expect(page.locator("main [role=status][aria-label]")).toHaveCount(0);
  const after = await places();
  expect(after.map((h, i) => ({ ...h, moved: Math.abs(h.top - before[i].top) > 4 })).filter((h) => h.moved)).toEqual([]);
});

test("a window that only asks for a yes has no empty room between its words and its buttons", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await asOperator(page);
  await signIn(page, "/console/");
  for (const [id, opener, leave] of [
    ["ten_e2e_5", "Reactivate", "Cancel"],
    // «Cancel» beside «Cancel the deletion» would say either.
    ["ten_e2e_6", "Cancel the deletion", "Close"],
  ]) {
    await go(page, `/console/platform/customers/${id}/settings`);
    await page.locator("main").getByRole("button", { name: opener, exact: true }).first().click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();
    await settled(page);
    // The room between the two, as the window is and as it would be without its form, which asks nothing.
    const [is, without] = await dialog.evaluate((el) => {
      const [words, buttons, form] = ["[data-slot=dialog-description]", "[data-slot=dialog-footer]", "form"].map((part) => el.querySelector(part));
      const room = () => Math.round(buttons.getBoundingClientRect().top - words.getBoundingClientRect().bottom);
      const now = room();
      const next = form.nextSibling;
      form.remove();
      const bare = room();
      el.insertBefore(form, next);
      return [now, bare];
    });
    expect(is, opener).toBe(without);
    // The two buttons on one line of words each: as tall as each other, the one with an edge too, where they stand side by side.
    await page.setViewportSize({ width: 1526, height: 780 });
    const buttons = dialog.locator("[data-slot=dialog-footer] button");
    await expect(buttons).toHaveText([leave, opener]);
    await expect
      .poll(async () => {
        const [a, b] = await buttons.evaluateAll((all) => all.map((el) => el.getBoundingClientRect().toJSON()));
        return [a.top - b.top, a.height - b.height];
      }, opener)
      .toEqual([0, 0]);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
  }
});
