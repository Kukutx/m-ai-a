// The rows of the Inbox on every screen (1.0.56): a request's title takes two lines before «…», and a row
// is as tall as what it says, whatever the titles of the others. The choice of offices and the views on a small screen:
// inbox-window.spec.js.
import { randomBytes } from "node:crypto";
import { expect, seed, signIn, test, withTestDatabase } from "./helpers.js";

const MIN = 60_000;
const LONG = "Quali documenti servono per il rinnovo della carta d'identità elettronica di un minore residente all'estero e iscritto all'AIRE, e se è possibile farlo durante il periodo natalizio";
const id = (prefix) => `${prefix}_E2ESS${randomBytes(8).toString("hex").toUpperCase()}`;
const headers = () => ({ authorization: `Bearer ${seed().adminKey}` });
const made = { assistant: null, widgets: [] };

/** The admin API with the seeded key. */
const api = (request) => async (method, path, data) => {
  const res = await request.fetch(`/v1/admin${path}`, { method, headers: headers(), ...(data === undefined ? {} : { data }) });
  expect(res.ok(), `${method} ${path}: ${await res.text()}`).toBe(true);
  return res.status() === 204 ? null : res.json();
};

test.beforeAll(async ({ request }) => {
  const admin = api(request);
  made.assistant = await admin("POST", "/assistants", { name: `Sportello ${Date.now()}`, mainLanguage: "it" });
  for (let i = 1; i <= 2; i++) {
    const { widget } = await admin("POST", "/widgets", { name: `Canale schermi piccoli ${i}`, assistantId: made.assistant.id, allowedOrigins: [], defaultLocale: "it" });
    made.widgets.push(widget);
  }
  await withTestDatabase(async (sql) => {
    const [{ tenant_id: tenantId }] = await sql`SELECT tenant_id FROM widgets WHERE id = ${made.widgets[0].id}`;
    const waiting = async (widget, minutes, title, reason = null) => {
      const at = new Date(Date.now() - minutes * MIN);
      await sql`INSERT INTO conversations ${sql({ id: id("conv"), tenant_id: tenantId, assistant_id: made.assistant.id, widget_id: widget.id, subject_id: `anon:${id("anon")}`, subject_kind: "anonymous", title, created_at: at, updated_at: at, handoff_at: at, handoff_notified_at: at, handoff_reason: reason })}`;
    };
    // The first channel: a title of several lines, a short one, and a short one with a long reason.
    await waiting(made.widgets[0], 4, LONG);
    await waiting(made.widgets[0], 3, "Pratica SCIA");
    await waiting(made.widgets[0], 2, "Avviso TARI", "La superficie indicata nell'avviso non è quella della casa e la persona chiede a chi scrivere per correggerla");
    // The second: short titles only, one with a long reason.
    await waiting(made.widgets[1], 4, "Pratica SCIA");
    await waiting(made.widgets[1], 3, "Orari", "La persona chiede gli orari di apertura dello sportello durante le festività natalizie e a chi scrivere");
  });
});

test.afterAll(async ({ request }) => {
  const admin = api(request);
  if (made.widgets.length) await withTestDatabase((sql) => sql`DELETE FROM conversations WHERE widget_id IN ${sql(made.widgets.map((w) => w.id))}`);
  for (const w of made.widgets) await admin("DELETE", `/widgets/${w.id}`);
  if (made.assistant) await admin("DELETE", `/assistants/${made.assistant.id}`);
});

/** An address of the Inbox, drawn whole. */
async function inboxAt(page, hash) {
  await page.goto(`/admin/${hash}`);
  const shown = page.locator(`section.page:not(.pending):not([aria-busy])[data-route="${hash}"]`);
  await expect(shown.locator(".ib")).toBeVisible();
  return shown;
}

/** The rows' heights, how many lines each title takes, and whether its text is cut after them. */
const rows = (shown) =>
  shown.locator(".ib-list").evaluate((list) =>
    [...list.querySelectorAll(".ib-item")].map((row) => {
      const t = row.querySelector(".ib-title");
      return {
        title: t.textContent,
        height: Math.round(row.getBoundingClientRect().height),
        lines: Math.round(t.offsetHeight / parseFloat(getComputedStyle(t).lineHeight)),
        cut: t.scrollHeight > t.clientHeight + 1,
      };
    }),
  );

for (const [w, h] of [
  [1366, 768],
  [1920, 1080],
  [1093, 614],
  [390, 844],
]) {
  test(`at ${w} × ${h} a long title takes two lines before «…» and a row is as tall as what it says`, async ({ page }) => {
    await page.setViewportSize({ width: w, height: h });
    await signIn(page, { lang: "it" });
    const list = async (widget, count) => {
      const shown = await inboxAt(page, `#/inbox?tab=waiting&site=${widget.id}`);
      await expect(shown.locator(".ib-item")).toHaveCount(count);
      await page.evaluate(() => document.fonts.ready);
      return shown;
    };
    const mixed = await list(made.widgets[0], 3);
    await expect.poll(async () => (await rows(mixed)).find((r) => r.title === LONG)).toMatchObject({ lines: 2, cut: true });
    const seen = await rows(mixed);
    expect(seen.filter((r) => r.title !== LONG).map((r) => r.lines)).toEqual([1, 1]);
    // No row takes the room another's title needs: one is as tall in this list as in one of short titles.
    const height = (list, title) => list.find((r) => r.title === title).height;
    const short = await rows(await list(made.widgets[1], 2));
    expect(height(seen, "Pratica SCIA"), JSON.stringify([seen, short])).toBe(height(short, "Pratica SCIA"));
    expect(height(seen, LONG), JSON.stringify(seen)).toBeGreaterThan(height(seen, "Pratica SCIA"));
  });
}
