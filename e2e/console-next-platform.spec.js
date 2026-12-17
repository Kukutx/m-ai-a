// The provider console (/console/platform, apps/console/src/platform) on the preview server (e2e/preview.js).
// A customer's person never reaches it: the address reads "Page not found" and nothing asks the platform API. An
// operator's pages are drawn from the platform API's answers, given here by the test (the preview server runs without
// the platform API, whose own tests are the server's): every page opens and fits the screen at 1366×768 and on a phone
// with text at 125 %. With PLATFORM_SHOTS set to a folder, also on a 4K screen at 150 %, each in light and dark, and
// each page is photographed there.
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { clearSignInLimits, expect, seed, test as base } from "./helpers.js";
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
  await expect(page.getByRole("heading", { level: 1, name: NOT_FOUND })).toBeVisible();
  await go(page, "/console/platform/customers/ten_x/overview");
  await expect(page.getByRole("heading", { level: 1, name: NOT_FOUND })).toBeVisible();
  expect(platformCalls).toEqual([]);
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
  ...over,
});
const site = (id, name, over = {}) => ({ id, name, kind: "website", paused: false, ready: true, open: { blocking: 0, advice: 1 }, tokensToday: 91_000, dailyBudget: 500_000, ...over });

const CUSTOMERS = [
  tenant(1, "Comune di esempio", {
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

/** The platform API as the test gives it, and the console's own `/me` as an operator's. */
async function asOperator(page) {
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
      const items = CUSTOMERS.filter((c) => (!q || c.name.toLowerCase().includes(q)) && (!status || c.status === status)).map((c) => ({ ...c, health: { ...c.health, siteList: undefined } }));
      return json({ items, nextCursor: null });
    }
    const one = /^\/tenants\/([^/]+)(\/sign-in-policy)?$/.exec(p);
    if (one) {
      const c = CUSTOMERS.find((x) => x.id === one[1]);
      if (!c) return notFound();
      if (one[2]) return json({ policy: { ...RULES, preset: "standard" }, chosen: false, floor: RULES, presets: PRESETS, withoutSecondFactor: 3 });
      return json(c);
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
}

/** Nothing is wider than the screen. */
async function fits(page, label) {
  const over = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(over, `${label}: wider than the screen by ${over}px`).toBeLessThanOrEqual(0);
}

const PAGES = [
  ["customers", "/console/platform", /^(Customers|Clienti)$/],
  ["customer-overview", "/console/platform/customers/ten_e2e_1/overview", /^Comune di esempio$/],
  ["customer-people", "/console/platform/customers/ten_e2e_1/people", /^Comune di esempio$/],
  ["customer-sites", "/console/platform/customers/ten_e2e_1/sites", /^Comune di esempio$/],
  ["customer-usage", "/console/platform/customers/ten_e2e_1/usage", /^Comune di esempio$/],
  ["customer-settings", "/console/platform/customers/ten_e2e_1/settings", /^Comune di esempio$/],
  ["customer-suspended", "/console/platform/customers/ten_e2e_5/overview", /^Ente parco di esempio$/],
  ["access", "/console/platform/access", /^(Support access|Accesso di assistenza)$/],
  ["operators", "/console/platform/operators", /^(Operators|Operatori del fornitore)$/],
  ["log", "/console/platform/log", /^(Platform log|Registro della piattaforma)$/],
  ["settings", "/console/platform/settings", /^(Provider settings|Impostazioni del fornitore)$/],
];

const SIZES = [
  ["1366", { viewport: { width: 1366, height: 768 }, deviceScaleFactor: 1 }],
  ["4k-150", { viewport: { width: 2553, height: 1382 }, deviceScaleFactor: 1.5 }],
  ["phone-125", { viewport: { width: 412, height: 915 }, deviceScaleFactor: 2.625, isMobile: true, hasTouch: true, textScale: 1.25 }],
];

// On CI: the smallest desktop and the phone, light; with PLATFORM_SHOTS: every size, light and dark.
for (const [size, use] of SHOTS ? SIZES : SIZES.filter(([s]) => s !== "4k-150")) {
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

test.describe("the provider console's customers", () => {
  test.use({ locale: "it-IT" });

  test("say what needs a look, and each problem leads to the tab that shows it", async ({ page }) => {
    await asOperator(page);
    await signIn(page, "/console/");
    const row = (name) => page.getByRole("row").filter({ hasText: name }).first();
    await expect(row("Comune di esempio")).toContainText("1 proprietario senza verifica in due passaggi");
    await expect(row("Comune di esempio")).toContainText("1 sito non pronto");
    await expect(row("Azienda sanitaria di esempio")).toContainText("Verifica non disponibile");
    await expect(row("Unione dei comuni di esempio")).toContainText("Tutto in ordine");
    await row("Comune di esempio").getByRole("link", { name: "1 sito non pronto" }).click();
    await expect(page).toHaveURL(/\/console\/platform\/customers\/ten_e2e_1\/sites$/);
    await expect(row("Sportello telematico")).toContainText("2 punti bloccanti");
  });
});
