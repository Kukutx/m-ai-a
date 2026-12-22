// The provider console (/console/platform, apps/console/src/platform) on the preview server (e2e/preview.js).
// A customer's person never reaches it: the address reads "Page not found" and nothing asks the platform API. An
// operator's pages are drawn from the platform API's answers, given here by the test (the preview server runs without
// the platform API, whose own tests are the server's): every page opens and fits the screen at 1366×768 and on a phone
// with text at 125 %. With PLATFORM_SHOTS set to a folder, also on a 4K screen at 150 %, each in light and dark, and
// each page is photographed there. How we look after each customer («Managed by us» or «Status only») shows on the
// customers' board and changes with the operator's code; entering a managed customer's console opens a new tab that
// signs in from the page that opened it, under a banner that says so. A customer's lifecycle: suspending and
// scheduling a deletion send what was typed with the operator's code, and the daily ceiling its value.
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { allowConsoleError, clearSignInLimits, expect, seed, test as base } from "./helpers.js";
import { preview } from "./preview.js";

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

/** Signs in with the admin key on the page at `path` (a new page load signs out: the credential stays in memory). */
async function signIn(page, path = "/console/overview") {
  await page.goto(path);
  const field = page.locator("#signin-key");
  const keyWay = page.getByRole("button", { name: /^(Sign in with the admin key|Accedi con la chiave di amministrazione)$/ });
  await expect(field.or(keyWay).first()).toBeVisible();
  if (!(await field.isVisible())) await keyWay.click();
  await field.fill(key());
  await field.press("Enter");
  await expect(field).toBeHidden();
}

/** Moves inside the console without loading a page, as a link does. */
const go = (page, path) =>
  page.evaluate((to) => {
    history.pushState({}, "", to);
    dispatchEvent(new PopStateEvent("popstate", { state: history.state }));
  }, path);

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

test("with CONSOLE_PREVIEW=platform, a customer's person who signs in to the new console ends up in the classic one", async ({ page }) => {
  // The server's answer under platform mode (its own test: consolePlatformMode.test.ts), here for the sign-in's first call.
  allowConsoleError(page, /status of 403 .*\/v1\/admin\/me/);
  const loggedOut = [];
  await page.route("**/v1/admin/me", (route) =>
    route.request().headers()["x-m-ai-a-console"] === "1"
      ? route.fulfill({ status: 403, json: { error: { code: "forbidden", message: "this console is for the provider's staff", details: { reason: "console_platform_only" } } } })
      : route.fallback(),
  );
  await page.route("**/v1/admin/logout", (route) => {
    loggedOut.push(route.request().headers()["authorization"]);
    return route.fulfill({ status: 204 });
  });
  await page.goto("/console/");
  const field = page.locator("#signin-key");
  const keyWay = page.getByRole("button", { name: /^(Sign in with the admin key|Accedi con la chiave di amministrazione)$/ });
  await expect(field.or(keyWay).first()).toBeVisible();
  if (!(await field.isVisible())) await keyWay.click();
  await field.fill(key());
  await field.press("Enter");
  await page.waitForURL(/\/admin\//);
  expect(loggedOut).toEqual([`Bearer ${key()}`]);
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
    health: health({ tokensToday: 0, budgetUsedToday: 0, lastConversationAt: at(7 * DAY) }),
  }),
  tenant(6, "Consorzio di esempio per i servizi sociali con un nome molto lungo", {
    status: "suspended",
    suspendedAt: at(2 * DAY),
    deletion: { scheduledFor: at(-5 * DAY), requestedAt: at(2 * DAY), requestedBy: "Operatrice di esempio", reason: "Richiesta del cliente" },
    health: health({ tokensToday: 0, budgetUsedToday: null, sites: { total: 0, paused: 0, notReady: 0, blockingSteps: 0 }, lastConversationAt: null }),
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

/** The token of the support session the test's platform API opens (example only). */
const SUPPORT_SESSION = "ga_sp_e2e_example";

/**
 * The platform API as the test gives it, and the console's own `/me` as an operator's. What the console sent to change
 * a customer's management or to enter its console is in the answer's `changed` and `entered`.
 */
async function asOperator(page) {
  const changed = [];
  const entered = [];
  const lifecycle = [];
  const managementOf = new Map();
  const now = (c) => ({ ...c, management: managementOf.get(c.id) ?? c.management });
  await page.route("**/v1/admin/me", async (route) => {
    const res = await route.fetch();
    if (!res.ok()) return route.fulfill({ response: res });
    return route.fulfill({ response: res, json: { ...(await res.json()), type: "operator" } });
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
      const items = CUSTOMERS.map(now)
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
        return json({ token: SUPPORT_SESSION, expiresAt: at(-4 * HOUR), grant: { ...GRANTS[0], scope: call.body.scope } }, 201);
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

/** A dialog's alert is in view whole: inside the dialog's box and above its footer, which stays at the foot while the rest scrolls. */
async function alertInView(dialog) {
  const hidden = () =>
    dialog.evaluate((d) => {
      const a = d.querySelector('[role="alert"]').getBoundingClientRect();
      const box = d.getBoundingClientRect();
      const foot = d.querySelector('[data-slot="dialog-footer"]')?.getBoundingClientRect().top ?? box.bottom;
      return Math.round(Math.max(box.top - a.top, a.bottom - Math.min(box.bottom, foot)));
    });
  await expect.poll(hidden, { message: "pixels of the alert out of view" }).toBeLessThanOrEqual(0);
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
          await expect(page.getByRole("dialog")).toBeVisible();
          if (dir) await page.screenshot({ path: join(dir, "menu.png") });
        }
      });
    });
  }
}

/** What the list says of a customer: its row, with the line under it where the columns that do not fit stand. */
const said = (page, name) =>
  page.getByRole("row").filter({ hasText: name }).first().evaluate((tr) => tr.textContent + (tr.nextElementSibling?.querySelector("dl") ? tr.nextElementSibling.textContent : ""));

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
    await page.getByRole("table", { name: "Clienti" }).getByRole("link", { name: "1 sito non pronto" }).first().click();
    await expect(page).toHaveURL(/\/console\/platform\/customers\/ten_e2e_1\/sites$/);
    await expect(row("Sportello telematico")).toContainText("2 punti bloccanti");
  });

  test("on a computer a table that fits stays whole; where columns stand under each row, each value starts at one place", async ({ page }) => {
    await page.setViewportSize({ width: 1366, height: 768 });
    await asOperator(page);
    await signIn(page, "/console/");
    /** Where each value under the rows starts, by its label; whether the table passes its box, or its names are held wide. */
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
        return { starts: Object.fromEntries(Object.entries(starts).map(([k, v]) => [k, v.size])), columns: table.querySelectorAll("thead th").length, past: Math.round(table.getBoundingClientRect().right - right) > 1 || left < 0, held: parseFloat(getComputedStyle(table.querySelector("[data-slot=row-name]")).minWidth) > 0 };
      });
    };
    for (const [path, columns] of [["/console/platform/operators", 5], ["/console/platform/access", 5]]) {
      expect(await drawn(path)(), path).toEqual({ starts: {}, columns, past: false, held: false });
    }
    const customers = await drawn("/console/platform?view=list")();
    expect(customers.past).toBe(false);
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
  /** With PLATFORM_SHOTS: a picture of this step, in its folder's "steps". */
  const shot = async (page, name) => {
    if (!SHOTS) return;
    mkdirSync(join(SHOTS, "steps"), { recursive: true });
    // A dialog that is still fading in would be photographed half-transparent.
    await page.evaluate(() => Promise.all(document.getAnimations().filter((a) => a.effect?.getTiming().iterations !== Infinity).map((a) => a.finished.catch(() => undefined))));
    await page.screenshot({ path: join(SHOTS, "steps", `${name}.png`) });
  };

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
    await page.getByRole("radio", { name: "Solo stato" }).click();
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
    await shot(page, "management-dialog");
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
    // admin key, and only to that session's token; `/me` names the operator as the server does for a support session
    // (support/session.ts: the operator's name, no address), and the banner's own answer is the test's.
    await context.route("**/v1/admin/**", async (route) => {
      const req = route.request();
      if (req.headers()["authorization"] !== `Bearer ${SUPPORT_SESSION}`) return route.fallback();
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
    await shot(page, "enter-dialog");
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
    await shot(tab, "support-tab");
    await expect(dialog).toBeHidden();
    expect(sent.entered).toEqual([{ id: "ten_e2e_1", body: { scope: "write", reason: "Gestione per conto del cliente" }, code: "654321" }]);
    // The token passed between the two pages only: never in the address.
    expect(tab.url()).not.toContain(SUPPORT_SESSION);
    expect(tab.url()).not.toContain("assistenza");
    // Leaving ends the session and closes the tab.
    const closed = tab.waitForEvent("close");
    await banner.getByRole("button", { name: "Esci" }).click();
    await closed;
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
      if (req.headers()["authorization"] !== `Bearer ${SUPPORT_SESSION}`) return route.fallback();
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
    // The session ends while the tab is open (unused for a while, or revoked): the tab says so, and signs nobody in.
    ended = true;
    await go(tab, "/console/knowledge");
    const over = tab.getByRole("dialog", { name: "La sessione di assistenza è terminata" });
    await expect(over).toBeVisible();
    await expect(over.getByRole("button", { name: "Chiudi questa scheda" })).toBeVisible();
    await shot(tab, "support-ended");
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
    await shot(page, "enter-paused");
  });

  test("the entry tab opened on its own signs nobody in and says where to start", async ({ page }) => {
    await page.goto("/console/assistenza");
    await expect(page.getByText("Questa pagina si apre dalla console del fornitore")).toBeVisible();
    await expect(page.getByRole("link", { name: "Vai alla console" })).toBeVisible();
    await shot(page, "entry-alone");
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
        await page.evaluate(() => Promise.all(document.getAnimations().filter((a) => a.effect?.getTiming().iterations !== Infinity).map((a) => a.finished.catch(() => undefined))));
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
        await page.getByRole("button", { name: "Modifica" }).click();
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
