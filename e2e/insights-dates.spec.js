// A date in a list keeps one line also outside the `fit` tables: the console's date formatter joins date and time with a
// no-break space (lib/ui.js fmtDate). Analisi's «Lacune nei contenuti» on a tablet and a laptop, in Italian.
import { adminKeyForm, expect, seed, test } from "./helpers.js";

/** A visitor's question the knowledge cannot answer, so it is a knowledge gap. */
async function gap(request, baseURL) {
  const headers = { authorization: `Bearer ${seed().adminKey}` };
  const admin = async (path, data) => {
    const res = await request.post(`/v1/admin${path}`, { headers, data });
    expect(res.ok(), await res.text()).toBe(true);
    return res.json();
  };
  const assistant = await admin("/assistants", { name: `Date ${Date.now()}`, greeting: "Buongiorno", mainLanguage: "it" });
  const { widget } = await admin("/widgets", { name: `Date ${Date.now()}`, assistantId: assistant.id, allowedOrigins: [baseURL], defaultLocale: "it" });
  const visitor = async (path, data, token) => {
    const res = await request.post(path, { headers: { origin: baseURL, ...(token ? { authorization: `Bearer ${token}` } : {}) }, data });
    expect(res.ok(), await res.text()).toBe(true);
    return res.json();
  };
  const { token } = await visitor("/v1/sessions", { widgetId: widget.id, anonymousId: `dates_${Date.now()}_${Math.random().toString(36).slice(2, 10)}` });
  const conversation = await visitor("/v1/conversations", {}, token);
  const { run } = await visitor(`/v1/conversations/${conversation.id}/runs`, { content: "Il modulo per il cambio di residenza non si apre: dove lo trovo?" }, token);
  await expect
    .poll(async () => (await (await request.get(`/v1/runs/${run.id}`, { headers: { origin: baseURL, authorization: `Bearer ${token}` } })).json()).status, { timeout: 30_000 })
    .not.toMatch(/^(queued|running)$/);
}

for (const [width, height] of [
  [768, 1024],
  [1366, 768],
]) {
  test.describe(`${width} px`, () => {
    test.use({ viewport: { width, height }, locale: "it-IT", timezoneId: "Europe/Rome" });

    test("a knowledge gap's date keeps one line", async ({ page, request, baseURL }) => {
      await gap(request, baseURL);
      await page.addInitScript(() => localStorage.setItem("m-ai-a-admin-lang", "it"));
      await page.goto("/admin/");
      const form = await adminKeyForm(page);
      await form.locator("input").fill(seed().adminKey);
      await form.locator('button[type="submit"]').click();
      await expect(page.locator("section.page:not(.pending) #page-title")).toBeVisible();
      await page.evaluate(() => (location.hash = "#/insights"));
      await expect(page.locator("section.page:not(.pending)")).toHaveAttribute("data-route", /^#\/insights/);
      await expect(page.locator("section.page:not(.pending) .loading")).toHaveCount(0);
      const list = page.locator("section.page:not(.pending) .card").filter({ has: page.getByRole("heading", { name: "Lacune nei contenuti" }) });
      // Under the question (1.0.56).
      const dates = list.locator("td div").filter({ hasText: /\d{1,2}\/\d{1,2}\/\d{4}/ });
      await expect(dates.first()).toBeVisible();
      const lines = await dates.evaluateAll((cells) =>
        cells.map((td) => {
          const r = document.createRange();
          r.selectNodeContents(td);
          return `${td.textContent}: ${new Set([...r.getClientRects()].filter((x) => x.width).map((x) => Math.round(x.top))).size}`;
        }),
      );
      expect(lines.filter((x) => !x.endsWith(": 1"))).toEqual([]);
    });
  });
}
