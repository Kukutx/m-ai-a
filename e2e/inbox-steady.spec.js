// The Inbox holds still (1.0.56): with a request open, nothing in it changes size frame after frame, at any window width.
// «Show all» shows when the reason is cut; while it took its room from the lines beside it, showing it moved the reason to
// a line of its own, where it was whole, which hid the button again, and so on some sixty times a second. A still picture
// cannot show that: the frames are recorded. With the browser's scroll bars, which take their room too.
import { randomBytes } from "node:crypto";
import { expect, seed, signIn, test, withTestDatabase } from "./helpers.js";

test.use({ launchOptions: { executablePath: process.env.PLAYWRIGHT_CHROMIUM_PATH || undefined, ignoreDefaultArgs: ["--hide-scrollbars"] } });

const MIN = 60_000;
// From one that fits beside the wait to one longer than a line of its own.
const REASONS = [
  "Orari dello sportello",
  "VORREI PARLARE CON UN OPERATORE",
  "La superficie indicata nell'avviso non è quella della casa e chiede a chi scrivere",
  "Vorrei sapere quali documenti servono per il rinnovo della carta d'identità elettronica di un minore residente all'estero, con appuntamento allo sportello",
];
const id = (prefix) => `${prefix}_E2EST${randomBytes(8).toString("hex").toUpperCase()}`;
const headers = () => ({ authorization: `Bearer ${seed().adminKey}` });
const made = { assistant: null, widget: null, conversations: [] };

test.beforeAll(async ({ request }) => {
  const admin = async (method, path, data) => {
    const res = await request.fetch(`/v1/admin${path}`, { method, headers: headers(), data });
    expect(res.ok(), `${method} ${path}: ${await res.text()}`).toBe(true);
    return res.json();
  };
  made.assistant = await admin("POST", "/assistants", { name: `Sportello ${Date.now()}`, mainLanguage: "it" });
  made.widget = (await admin("POST", "/widgets", { name: "Portale dei servizi online", assistantId: made.assistant.id, allowedOrigins: [], defaultLocale: "it" })).widget;
  await withTestDatabase(async (sql) => {
    const [{ tenant_id: tenantId }] = await sql`SELECT tenant_id FROM widgets WHERE id = ${made.widget.id}`;
    for (const [i, reason] of REASONS.entries()) {
      const cid = id("conv");
      const at = new Date(Date.now() - (90 + i) * MIN);
      // Resolved by a person: «Resolved: <day and time> · waited less than a minute», the longest the header has before
      // the reason, and words that do not change while the frames are recorded.
      const answered = new Date(at.getTime() + 20_000);
      const ended = new Date(at.getTime() + 19 * MIN);
      await sql`INSERT INTO conversations ${sql({ id: cid, tenant_id: tenantId, assistant_id: made.assistant.id, widget_id: made.widget.id, subject_id: `anon:${id("anon")}`, subject_kind: "anonymous", title: "Avviso TARI", created_at: at, updated_at: ended, handoff_at: at, handoff_notified_at: at, handoff_reason: reason, handoff_resolved_at: ended, handoff_wait_ended_at: answered })}`;
      for (let k = 0; k < 12; k++)
        await sql`INSERT INTO messages ${sql({ id: id("msg"), tenant_id: tenantId, conversation_id: cid, role: k % 2 ? "assistant" : "user", content: `Messaggio ${k + 1} della richiesta allo sportello.`, status: "complete", created_at: new Date(at.getTime() + k * 1000) })}`;
      made.conversations.push(cid);
    }
  });
});

test.afterAll(async ({ request }) => {
  if (made.conversations.length) await withTestDatabase((sql) => sql`DELETE FROM conversations WHERE id IN ${sql(made.conversations)}`);
  if (made.widget) await request.delete(`/v1/admin/widgets/${made.widget.id}`, { headers: headers() });
  if (made.assistant) await request.delete(`/v1/admin/assistants/${made.assistant.id}`, { headers: headers() });
});

/** Once the page has settled after a change of width, how many of the next frames find a box of the Inbox changed. */
const changes = () =>
  new Promise((done) => {
    const page = document.querySelector("section.page:not(.pending)");
    const boxes = () =>
      [".ib-rail", ".ib-sites", ".ib-list", ".ib-item", ".ib-head", ".ib-head-reason", ".ib-thread", ".ib-composer"]
        .map((s) => page.querySelector(s))
        .map((el) => (el ? Object.values(el.getBoundingClientRect().toJSON()).map((n) => Math.round(n * 10)).join() : ""))
        .join("|");
    const from = performance.now();
    let last = null;
    let n = 0;
    const frame = () => {
      const t = performance.now() - from;
      if (t > 100) {
        const now = boxes();
        if (last !== null && now !== last) n++;
        last = now;
      }
      if (t < 300) requestAnimationFrame(frame);
      else done(n);
    };
    requestAnimationFrame(frame);
  });

for (const [i, reason] of REASONS.entries()) {
  test(`an open request holds still at every width, its reason of ${reason.length} characters`, async ({ page }) => {
    test.setTimeout(120_000);
    await page.setViewportSize({ width: 1526, height: 790 });
    await signIn(page, { lang: "it" });
    const hash = `#/inbox?tab=resolved&c=${made.conversations[i]}`;
    await page.goto(`/admin/${hash}`);
    const shown = page.locator(`section.page:not(.pending):not([aria-busy])[data-route="${hash}"]`);
    await expect(shown.locator(".ib-thread .ib-msg")).toHaveCount(12);
    await expect(shown.locator(".ib-head-wait")).toHaveText(/^Risolta: .+ · ha atteso meno di un minuto$/);
    await page.evaluate(() => document.fonts.ready);
    const moving = {};
    for (let width = 700 + i * 10; width <= 2600; width += 40) {
      await page.setViewportSize({ width, height: 790 });
      const n = await page.evaluate(changes);
      // One late change is a picture, a font or the list read again.
      if (n > 1) moving[width] = n;
    }
    expect(moving, "changes in 200 ms, by window width").toEqual({});
  });
}
