// A new customer of the provider, all the way: «New customer» in the provider's console, the invitation's e-mail, the
// first owner's password, authenticator app and recovery codes, their console on the first steps, Quick setup and the
// first answer in the chat. Against a server of its own with the real platform API (CONSOLE_PREVIEW=platform): a customer
// on its own on a laptop's screen, one looked after by the provider on a phone. Then what goes wrong: an e-mail that
// does not leave, an address corrected, a link that expired. With NEW_CUSTOMER_SHOTS set to a folder, both kinds are
// done on both screens and each step is photographed there.
import { spawn } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { allowConsoleError, clearSignInLimits, expect, test, withTestDatabase } from "./helpers.js";
import { UNDELIVERABLE } from "./mail-sink.mjs";
import { platform } from "./preview.js";

const PW = "a quiet bookshelf in the corner";
const OWNER_PW = "seven lanterns along the harbour";
const server = join(import.meta.dirname, "..", "apps", "server");
const otp = await import(pathToFileURL(createRequire(join(server, "package.json")).resolve("otpauth")).href);
const { Secret, TOTP } = otp.TOTP ? otp : otp.default;
const codeOf = (secret) => new TOTP({ algorithm: "SHA1", digits: 6, period: 30, secret: Secret.fromBase32(secret) }).generate();
const SHOTS = process.env.NEW_CUSTOMER_SHOTS;
const origin = `http://localhost:${platform.port}`;

const LAPTOP = { id: "1366", name: "a laptop", use: { viewport: { width: 1366, height: 768 } } };
const PHONE = { id: "390", name: "a phone", use: { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true } };
const LOCAL = { locale: "it-IT", colorScheme: "light", timezoneId: "Europe/Rome" };

/** The customer's website: two pages, one with the answer to QUESTION. */
const PAGES = {
  "/": `<html lang="it"><head><title>Comune di Valchiara</title></head><body><main><h1>Comune di Valchiara</h1><p>Benvenuti nel sito del Comune di Valchiara, un comune di esempio.</p><a href="/anagrafe">Ufficio anagrafe</a></main></body></html>`,
  "/anagrafe": `<html lang="it"><head><title>Ufficio anagrafe</title></head><body><main><h1>Ufficio anagrafe</h1><h2>Orari di apertura</h2><p>L'ufficio anagrafe è aperto al pubblico il martedì e il giovedì dalle 9:00 alle 12:30, al piano terra del municipio.</p><h2>Carta d'identità</h2><p>La carta d'identità elettronica si richiede su appuntamento e costa 22 euro.</p></main></body></html>`,
};
const QUESTION = "Quando è aperto l'ufficio anagrafe?";

let child;
let site;
test.beforeAll(async ({ playwright }) => {
  test.setTimeout(120_000);
  site = createServer((req, res) => {
    const page = PAGES[new URL(req.url, "http://x").pathname];
    res.writeHead(page ? 200 : 404, { "content-type": "text/html; charset=utf-8" }).end(page ?? "not here");
  });
  await new Promise((r) => site.listen(0, "127.0.0.1", r));
  child = spawn(process.execPath, [join(import.meta.dirname, "start-server.mjs")], {
    env: {
      ...process.env, E2E_PORT: String(platform.port), E2E_DATABASE_URL: platform.database, E2E_STATE: platform.state,
      CONSOLE_PREVIEW: "platform", PLATFORM_API: "on", PLATFORM_ADMIN_TOKEN: platform.token,
      DEFAULT_LANGUAGE: "it",
      // A mail port of its own: the preview's server, still running, holds the one a runner set for it.
      E2E_PREVIEW_MAIL_PORT: process.env.E2E_PLATFORM_MAIL_PORT ?? "0",
    },
    stdio: ["ignore", "ignore", "inherit"],
  });
  const api = await playwright.request.newContext();
  await expect.poll(() => api.get(`${origin}/healthz`).then((r) => r.ok(), () => false), { timeout: 90_000 }).toBe(true);
  await api.dispose();
});
test.afterAll(async () => {
  site.close();
  const gone = new Promise((r) => child.once("exit", r));
  child.kill("SIGTERM");
  await gone;
});
test.beforeEach(() => clearSignInLimits(platform.database));
test.use({ baseURL: origin, ...LOCAL });

const db = (fn) => withTestDatabase(fn, platform.database);
/** The e-mails sent to this address, oldest first. */
const mailsTo = (address) =>
  readFileSync(join(import.meta.dirname, `.mail-${platform.state}.jsonl`), "utf8")
    .split("\n")
    .filter(Boolean)
    .map((l) => JSON.parse(l))
    .filter((m) => m.to.includes(address));
const linkOf = (mail) => /https?:\/\/\S+#\/set-password\?token=\S+/.exec(mail?.text ?? "")?.[0];
const mailedLink = async (address, n = 0) => {
  await expect.poll(() => mailsTo(address).length).toBeGreaterThan(n);
  return linkOf(mailsTo(address)[n]);
};

/** Photographs each step when asked to, and always checks that none is wider than the screen. */
const camera = (folder) => {
  let n = 0;
  return async (page, name) => {
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth), name).toBeLessThanOrEqual(0);
    if (!SHOTS) return;
    const dir = join(SHOTS, folder);
    mkdirSync(dir, { recursive: true });
    // What fades in (a dialog, a page) is there.
    await page.waitForTimeout(400);
    await page.screenshot({ path: join(dir, `${String(++n).padStart(2, "0")}-${name}.png`) });
  };
};

/** A provider administrator, signed in from their invitation (the shared token makes the first one only). */
async function operator(page, request) {
  const email = `olga.neri.${Date.now()}@provider.example.com`;
  await db((sql) => sql`UPDATE console_users SET disabled = true WHERE platform_role = 'platform_owner'`);
  const res = await request.post(`${origin}/v1/platform/operators`, { headers: { authorization: `Bearer ${platform.token}` }, data: { email, name: "Olga Neri", role: "platform_owner", send: false } });
  expect(res.ok(), await res.text()).toBe(true);
  // The platform API refuses an operator without the app: the console asks for it first.
  allowConsoleError(page, /status of 403 .*\/v1\/platform\/me/);
  await page.goto((await res.json()).invitation.url.replace(/^.*#/, "/console/#"));
  await page.getByLabel("Password", { exact: true }).fill(PW);
  await page.getByLabel("Ripeti la password").fill(PW);
  await page.getByRole("button", { name: "Attiva l'account" }).click();
  await expect(page.getByRole("heading", { name: "Attiva la verifica in due passaggi", level: 1 })).toBeVisible();
  await page.getByLabel("Password", { exact: true }).fill(PW);
  await page.getByRole("button", { name: "Continua" }).click();
  const secret = ((await page.locator("code").first().textContent()) ?? "").replace(/\s/g, "");
  await page.getByLabel("Inserisci il codice di 6 cifre mostrato dall'app").fill(codeOf(secret));
  await page.getByRole("button", { name: "Conferma", exact: true }).click();
  await page.getByText("Li ho salvati").click();
  await page.getByRole("button", { name: "Continua" }).click();
  await expect(heading(page, "Clienti")).toBeVisible();
  // Opened again: this page would refuse the code used a moment ago, where a person waits for the next one.
  await page.goto("/console/platform");
  await expect(heading(page, "Clienti")).toBeVisible();
  return {
    /** A code not used yet: each counts once, so the step used last is forgotten first. */
    code: async () => {
      await db((sql) => sql`UPDATE console_users SET totp_last_step = NULL WHERE email = ${email}`);
      return codeOf(secret);
    },
  };
}

const dialog = (page) => page.getByRole("dialog");
const field = (page, name) => dialog(page).getByLabel(name, { exact: true });
/** A choice, by its words: on a phone they cover the whole row, the round button included. */
const choose = async (page, words) => {
  await dialog(page).getByText(words, { exact: true }).click();
  await expect(dialog(page).getByRole("radio", { name: words })).toBeChecked();
};
/** Fills «New customer», up to the button that sends it. */
async function fillCustomer(page, op, { name, kind = "Pubblica amministrazione", owner = "Marta Conti", email, managed = false }) {
  await page.getByRole("button", { name: "Nuovo cliente" }).first().click();
  await expect(page.getByRole("dialog", { name: "Nuovo cliente" })).toBeVisible();
  await field(page, "Nome dell'organizzazione").fill(name);
  await choose(page, kind);
  await field(page, "Nome del primo proprietario").fill(owner);
  await field(page, "E-mail del primo proprietario").fill(email);
  if (managed) await choose(page, "Gestito da noi");
  await field(page, "Codice dell'app di autenticazione").fill(await op.code());
}
const send = (page) => dialog(page).getByRole("button", { name: "Crea e invita" }).click();
const heading = (page, name) => page.getByRole("heading", { name, level: 1 });

/** What the owner does with the link: password, authenticator app, recovery codes. Leaves at the last button. */
async function activate(page, link, shot, organisation) {
  await page.goto(link);
  await expect(heading(page, "Attiva il tuo account")).toBeVisible();
  // They read whose console it is.
  await expect(page.locator("#app")).toContainText(organisation);
  await shot(page, "proprietario-invito");
  await page.locator('input[name="password"]').fill(OWNER_PW);
  await page.locator('input[name="again"]').fill(OWNER_PW);
  await shot(page, "proprietario-password");
  await page.getByRole("button", { name: "Attiva l'account" }).click();
  await expect(page.getByRole("button", { name: "App di autenticazione" })).toBeVisible();
  await shot(page, "proprietario-secondo-fattore");
  await page.getByRole("button", { name: "App di autenticazione" }).click();
  await expect(page.locator("img.qr")).toBeVisible();
  const secret = (await page.locator("code.key").textContent()).replace(/\s/g, "");
  await shot(page, "proprietario-app");
  await page.locator('input[name="code"]').fill(codeOf(secret));
  await page.getByRole("button", { name: "Conferma" }).click();
  await expect(page.locator(".recovery-codes ol.codes li")).toHaveCount(10);
  await shot(page, "proprietario-codici");
  await page.locator(".recovery-codes input[type=checkbox]").check();
}

/** The provider's page of the customer as the person sees it when the page is asked again. */
async function again(page, name) {
  await page.reload();
  await expect(heading(page, name)).toBeVisible();
}

const WAYS = [
  { id: "da-solo", name: "that manages itself", managed: false },
  { id: "gestito", name: "looked after by the provider", managed: true },
];
for (const [device, way] of [[LAPTOP, WAYS[0]], [PHONE, WAYS[1]], ...(SHOTS ? [[LAPTOP, WAYS[1]], [PHONE, WAYS[0]]] : [])])
  test(`from «New customer» to the first answer: a customer ${way.name}, on ${device.name}`, async ({ browser, request }, info) => {
    test.setTimeout(240_000);
    const shot = camera(`${way.id}-${device.id}`);
    const organisation = "Comune di Valchiara";
    const email = `marta.conti.${Date.now()}@valchiara.example.com`;
    const provider = await browser.newContext({ baseURL: origin, ...LOCAL, ...device.use });
    provider.setDefaultTimeout(20_000);
    const page = await provider.newPage();
    const op = await operator(page, request);
    // Customers of this name whose owner is already in, from the cases before.
    const [{ earlier }] = await db((sql) => sql`SELECT count(*)::int AS earlier FROM tenants WHERE name = ${organisation}`);
    await shot(page, "clienti");

    await page.getByRole("button", { name: "Nuovo cliente" }).first().click();
    await expect(page.getByRole("dialog", { name: "Nuovo cliente" })).toBeVisible();
    await shot(page, "nuovo-cliente-vuoto");
    await page.keyboard.press("Escape");
    await expect(dialog(page)).toHaveCount(0);
    await fillCustomer(page, op, { name: organisation, email, managed: way.managed });
    await shot(page, "nuovo-cliente-compilato");
    await field(page, "Nome dell'organizzazione").scrollIntoViewIfNeeded();
    await shot(page, "nuovo-cliente-compilato-inizio");
    await send(page);

    // The customer's page, saying what happens now.
    await expect(heading(page, organisation)).toBeVisible();
    await expect(page.getByText(`Invito inviato a Marta Conti (${email})`)).toBeVisible();
    await expect(page.getByRole("button", { name: "Invia di nuovo" })).toBeVisible();
    // Not «Attivo» yet, in green, beside a notice that waits for the owner.
    await expect(page.getByText("In attivazione", { exact: true })).toBeVisible();
    await expect(page.getByText("Attivo", { exact: true })).toHaveCount(0);
    await shot(page, "cliente-in-attesa");
    expect(await page.content()).not.toMatch(/ga_admin_|set-password\?token/);
    await page.goto("/console/platform");
    await expect(page.getByText("In attesa del primo proprietario").first()).toBeVisible();
    await expect(page.getByRole("main").locator('[data-slot="badge"]', { hasText: "In attivazione" }).first()).toBeVisible();
    await shot(page, "elenco-in-attesa");
    await page.goto("/console/platform?status=active");
    await expect(page.getByRole("link", { name: "La mia organizzazione" })).toBeVisible();
    await expect(page.getByRole("link", { name: organisation })).toHaveCount(earlier);
    await page.goto("/console/platform?status=activating");
    await page.getByRole("link", { name: organisation }).first().click();

    const link = await mailedLink(email);
    const mail = mailsTo(email)[0];
    if (SHOTS) writeFileSync(join(SHOTS, `mail-${way.id}.txt`), `${mail.subject}\n\n${mail.text.replace(/token=\S+/, "token=...")}`);
    expect(mail.text).toContain(organisation);

    // The owner, in a browser of their own.
    const theirs = await browser.newContext({ baseURL: origin, ...LOCAL, ...device.use });
    theirs.setDefaultTimeout(20_000);
    const own = await theirs.newPage();
    await activate(own, link, shot, organisation);
    if (SHOTS) {
      // A slow connection for the first page: what is there while it loads.
      const cdp = await theirs.newCDPSession(own);
      await cdp.send("Network.enable");
      await cdp.send("Network.emulateNetworkConditions", { offline: false, latency: 900, downloadThroughput: 40_000, uploadThroughput: 40_000 });
      const started = Date.now();
      await own.getByRole("button", { name: "Continua" }).click();
      const seen = [];
      for (const at of [300, 1500, 3500, 6000, 9000]) {
        await own.waitForTimeout(Math.max(0, at - (Date.now() - started)));
        seen.push(`${Date.now() - started} ms: ${(await own.locator("#app").innerText()).replace(/\s+/g, " ").slice(0, 400)}`);
        await own.screenshot({ path: join(SHOTS, `${way.id}-${device.id}`, `lenta-${at}.png`) });
      }
      writeFileSync(join(SHOTS, `${way.id}-${device.id}`, "lenta.txt"), seen.join("\n"));
      await cdp.send("Network.emulateNetworkConditions", { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
    } else {
      // The first page says that it is loading, however long its figures take: it was an empty page until 1.0.59.
      await own.route("**/v1/admin/overview?**", async (route) => {
        await new Promise((r) => setTimeout(r, 3000));
        await route.continue();
      });
      await own.getByRole("button", { name: "Continua" }).click();
      await expect(own.locator("main .page:not(.pending) .loading")).toBeVisible();
    }
    const quick = own.getByRole("button", { name: "Configurazione rapida" });
    await expect(quick).toBeVisible({ timeout: 30_000 });
    await expect(own.getByText(/^Primi passi/)).toBeVisible();
    await expect(own.locator("body")).toContainText(organisation);
    await shot(own, "proprietario-primi-passi");

    // A public body reads «Offices» without anybody choosing, and the empty page says what one is for.
    await own.goto("/admin/#/teams");
    await expect(own.getByText(/Un ufficio/).first()).toBeVisible();
    await shot(own, "proprietario-uffici");
    await own.goto("/admin/#/overview");

    // The provider sees that the invitation was taken up.
    await again(page, organisation);
    await expect(page.getByText(`Invito inviato a Marta Conti`)).toHaveCount(0);
    await expect(page.getByText("Attivo", { exact: true })).toBeVisible();
    await shot(page, "cliente-accettato");

    // Quick setup with the customer's website, and the chat on the sample page.
    await quick.click();
    const setup = own.getByRole("dialog", { name: "Configurazione rapida" });
    await setup.getByRole("radio", { name: /^Servizi pubblici/ }).check();
    await setup.getByLabel(/Indirizzo del tuo sito web/).fill(`http://127.0.0.1:${site.address().port}`);
    await shot(own, "proprietario-configurazione");
    await setup.getByRole("button", { name: "Crea", exact: true }).click();
    await expect(setup).toContainText("Il tuo assistente è pronto.");
    await shot(own, "proprietario-assistente-pronto");
    await expect
      .poll(() => db((sql) => sql`SELECT count(*)::int AS n FROM documents d JOIN tenants t ON t.id = d.tenant_id WHERE t.name = ${organisation} AND t.id = (SELECT tenant_id FROM console_users WHERE email = ${email})`).then((r) => r[0].n), { timeout: 60_000 })
      .toBeGreaterThan(1);
    const opened = theirs.waitForEvent("page");
    await setup.getByRole("link", { name: "Provalo su una pagina di esempio" }).click();
    const demo = await opened;
    await demo.waitForLoadState();
    await shot(demo, "pagina-di-esempio");
    await demo.locator(".ga-launcher").click();
    const chat = demo.locator(".ga-panel");
    await expect(chat).toHaveClass(/ga-open/);
    await shot(demo, "chat-aperta");
    // The chat opens on its home page.
    await chat.getByRole("button", { name: "Fai una domanda" }).click();
    await chat.locator(".ga-input").fill(QUESTION);
    await chat.locator(".ga-input").press("Enter");
    await expect(demo.locator(".ga-msg-assistant").last()).toContainText(/martedì/, { timeout: 20_000 });
    await shot(demo, "prima-risposta");
    info.annotations.push({ type: "answer", description: ((await demo.locator(".ga-msg-assistant").last().textContent()) ?? "").slice(0, 300) });
    await provider.close();
    await theirs.close();
  });

for (const device of [LAPTOP, ...(SHOTS ? [PHONE] : [])])
  test(`an e-mail that does not leave, an address corrected and a link that expired, on ${device.name}`, async ({ browser, request }) => {
    test.setTimeout(180_000);
    const shot = camera(`imprevisti-${device.id}`);
    const provider = await browser.newContext({ baseURL: origin, ...LOCAL, ...device.use });
    provider.setDefaultTimeout(20_000);
    const page = await provider.newPage();
    const op = await operator(page, request);

    // The e-mail does not leave: the link is given once, to hand over, and the customer's page and the list say so.
    const name = `Biblioteca di Montefiore ${device.id}`;
    await fillCustomer(page, op, { name, kind: "Azienda o altra organizzazione", owner: "Livio Sala", email: `livio.sala@${UNDELIVERABLE}` });
    await send(page);
    await expect(page.getByRole("dialog", { name: "Cliente creato" })).toContainText(name);
    const handed = await field(page, "Link per impostare la password").inputValue();
    expect(handed).toMatch(/#\/set-password\?token=/);
    await shot(page, "link-da-consegnare");
    await dialog(page).getByRole("button", { name: "Vai al cliente" }).click();
    await expect(page.getByText("L'invito al primo proprietario non risulta inviato")).toBeVisible();
    await shot(page, "cliente-non-partito");
    await page.goto("/console/platform");
    await expect(page.getByRole("link", { name: "Invito al primo proprietario non partito" }).first()).toBeVisible();
    await shot(page, "elenco-non-partito");
    await page.getByRole("link", { name }).first().click();

    // The right address: a new link by e-mail, and the one handed over is dead at once.
    const email = `livio.sala.${Date.now()}@example.com`;
    await page.getByRole("button", { name: "Correggi l'indirizzo" }).click();
    await field(page, "E-mail del primo proprietario").fill(email);
    await field(page, "Codice dell'app di autenticazione").fill(await op.code());
    await shot(page, "correggi-indirizzo");
    await dialog(page).getByRole("button", { name: "Invia", exact: true }).click();
    await expect(page.getByText(`Invito inviato a Livio Sala (${email})`)).toBeVisible();
    const link = await mailedLink(email);
    const theirs = await browser.newContext({ baseURL: origin, ...LOCAL, ...device.use });
    theirs.setDefaultTimeout(20_000);
    const own = await theirs.newPage();
    await own.goto(handed);
    await expect(heading(own, "Il link non è più valido")).toBeVisible();
    await shot(own, "link-vecchio");

    // Nobody came in within 72 hours: the page and the list say it, and the link opens nothing.
    await db((sql) => sql`
      WITH i AS (UPDATE tenant_owner_invitations SET expires_at = now() - interval '1 minute' WHERE user_id = (SELECT id FROM console_users WHERE email = ${email}) RETURNING user_id)
      UPDATE console_password_links SET expires_at = now() - interval '1 minute' WHERE user_id = (SELECT user_id FROM i)`);
    await own.goto("about:blank");
    await own.goto(link);
    await expect(heading(own, "Il link non è più valido")).toBeVisible();
    await shot(own, "link-scaduto");
    await again(page, name);
    await expect(page.getByText("L'invito al primo proprietario è scaduto")).toBeVisible();
    await shot(page, "cliente-scaduto");
    await page.goto("/console/platform");
    await expect(page.getByRole("link", { name: "Invito al primo proprietario scaduto" }).first()).toBeVisible();
    await shot(page, "elenco-scaduto");
    await page.getByRole("link", { name }).first().click();

    // Stopped meanwhile: no day to count on and nothing to send, until it works again.
    const stop = (status) => db((sql) => sql`UPDATE tenants SET status = ${status}, suspended_at = ${status === "active" ? null : new Date()} WHERE name = ${name}`);
    await stop("suspended");
    await page.reload();
    await expect(page.getByText(/non funziona finché il cliente è sospeso/)).toBeVisible();
    await expect(page.getByRole("button", { name: "Invia di nuovo" })).toHaveCount(0);
    await shot(page, "cliente-sospeso");
    await stop("active");
    await page.reload();

    // Sent again, and taken up.
    await page.getByRole("button", { name: "Invia di nuovo" }).click();
    await field(page, "Codice dell'app di autenticazione").fill(await op.code());
    await shot(page, "invia-di-nuovo");
    await dialog(page).getByRole("button", { name: "Invia", exact: true }).click();
    await expect(page.getByText(`Invito inviato a Livio Sala (${email})`)).toBeVisible();
    await own.goto("about:blank");
    await activate(own, await mailedLink(email, 1), async () => {}, name);
    // The provider's page, still open, says so once its window comes back to the front.
    await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange", { bubbles: true })));
    await expect(page.getByText("Attivo", { exact: true })).toBeVisible();
    await expect(page.getByText(`Invito inviato a Livio Sala (${email})`)).toHaveCount(0);
    await own.getByRole("button", { name: "Continua" }).click();
    await expect(own.getByRole("button", { name: "Configurazione rapida" })).toBeVisible({ timeout: 30_000 });
    // Not a public body: groups, not offices.
    await own.goto("/admin/#/teams");
    await expect(own.getByText(/Un gruppo/).first()).toBeVisible();
    await shot(own, "gruppi");
    await provider.close();
    await theirs.close();
  });
