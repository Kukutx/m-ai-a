// The Inbox on a laptop with Windows' text at 125 % (1093 × 614 to the page) and its rows on every screen (1.0.56): the
// choice between every office and one's own is whole and can be pressed, the bar of views fades where it goes on, a
// request's title takes two lines before «…», and the rows of a list keep one height whatever their titles' length.
import { randomBytes } from "node:crypto";
import { expect, seed, signIn, test, withTestDatabase } from "./helpers.js";

const MIN = 60_000;
const LONG = "Quali documenti servono per il rinnovo della carta d'identità elettronica di un minore residente all'estero e iscritto all'AIRE, e se è possibile farlo durante il periodo natalizio";
const id = (prefix) => `${prefix}_E2ESS${randomBytes(8).toString("hex").toUpperCase()}`;
const headers = () => ({ authorization: `Bearer ${seed().adminKey}` });
const made = { assistant: null, widgets: [], team: null };

/** The admin API with the seeded key. */
const api = (request) => async (method, path, data) => {
  const res = await request.fetch(`/v1/admin${path}`, { method, headers: headers(), ...(data === undefined ? {} : { data }) });
  expect(res.ok(), `${method} ${path}: ${await res.text()}`).toBe(true);
  return res.status() === 204 ? null : res.json();
};

test.beforeAll(async ({ request }) => {
  const admin = api(request);
  made.assistant = await admin("POST", "/assistants", { name: `Sportello ${Date.now()}`, mainLanguage: "it" });
  // Nine channels, so that one is behind «Altri canali».
  for (let i = 1; i <= 9; i++) {
    const { widget } = await admin("POST", "/widgets", { name: `Canale schermi piccoli ${i}`, assistantId: made.assistant.id, allowedOrigins: [], defaultLocale: "it" });
    made.widgets.push(widget);
  }
  await admin("PUT", "/team-settings", { label: "offices" });
  made.team = await admin("POST", "/teams", { name: "Anagrafe", description: "Certificati e residenza", memberIds: [] });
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
    // The second: short ones only.
    await waiting(made.widgets[1], 4, "Pratica SCIA");
    await waiting(made.widgets[1], 3, "Orari");
  });
});

test.afterAll(async ({ request }) => {
  const admin = api(request);
  if (made.widgets.length) await withTestDatabase((sql) => sql`DELETE FROM conversations WHERE widget_id IN ${sql(made.widgets.map((w) => w.id))}`);
  if (made.team) await admin("DELETE", `/teams/${made.team.id}`);
  await admin("PUT", "/team-settings", { label: "groups" });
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

/** Whether every corner of `link` is on screen and a click there lands on it: not cut, not under something else. */
const whole = (link) =>
  link.evaluate((el) => {
    const r = el.getBoundingClientRect();
    return [
      [r.left + 4, r.top + 4],
      [r.right - 4, r.top + 4],
      [r.left + 4, r.bottom - 4],
      [r.right - 4, r.bottom - 4],
    ].every(([x, y]) => el.contains(document.elementFromPoint(x, y)));
  });

for (const [w, h] of [
  [1093, 614],
  [944, 656],
]) {
  test(`at ${w} × ${h} both choices of offices are whole and work, and the bar of views fades where it goes on`, async ({ page }) => {
    await page.setViewportSize({ width: w, height: h });
    await signIn(page, { lang: "it" });
    const shown = await inboxAt(page, "#/inbox?tab=waiting");
    const offices = shown.getByRole("group", { name: "Uffici" });
    for (const name of ["Tutti gli uffici", "I miei uffici"]) {
      const link = shown.getByRole("link", { name, exact: true });
      await expect(link).toHaveCount(1);
      expect(await whole(link), `«${name}» whole`).toBe(true);
    }
    await expect(offices.getByRole("link", { name: "Tutti gli uffici" })).toHaveAttribute("aria-current", "true");

    // The bar goes on to the right: that side fades, the left one does not; at its end the other way round.
    const rail = shown.locator(".ib-rail");
    const fades = () =>
      rail.evaluate((el) => {
        const s = getComputedStyle(el);
        return { start: s.getPropertyValue("--fade-start").trim() || "0px", end: s.getPropertyValue("--fade-end").trim() || "0px", mask: s.maskImage !== "none" };
      });
    await expect.poll(fades).toEqual({ start: "0px", end: "40px", mask: true });
    await rail.evaluate((el) => (el.scrollLeft = el.scrollWidth));
    await expect.poll(fades).toEqual({ start: "40px", end: "0px", mask: true });

    // The list of «Altri canali» hangs under the bar: with it open no fade hides it.
    const more = rail.locator(".ib-more > summary");
    await more.scrollIntoViewIfNeeded();
    await more.click();
    await expect(rail.locator(".ib-more .ib-site").first()).toBeVisible();
    expect((await fades()).mask).toBe(false);
    await page.keyboard.press("Escape");

    await offices.getByRole("link", { name: "I miei uffici" }).click();
    await expect(page).toHaveURL(/team=mine/);
    const mine = page.locator("section.page:not(.pending):not([aria-busy])").getByRole("group", { name: "Uffici" });
    await expect(mine.getByRole("link", { name: "I miei uffici" })).toHaveAttribute("aria-current", "true");
  });
}

test("a wider screen has the offices once, in the column of views", async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  await signIn(page, { lang: "it" });
  const shown = await inboxAt(page, "#/inbox?tab=waiting");
  await expect(shown.getByRole("link", { name: "I miei uffici" })).toHaveCount(1);
  await expect(shown.locator(".ib-teams").getByRole("link", { name: "I miei uffici" })).toBeVisible();
  // A column that fits does not fade.
  expect(await shown.locator(".ib-rail").evaluate((el) => getComputedStyle(el).maskImage)).toBe("none");
});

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
  test(`at ${w} × ${h} a long title takes two lines before «…» and the rows keep one height`, async ({ page }) => {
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
    const heights = seen.map((r) => r.height);
    expect(Math.max(...heights) - Math.min(...heights), JSON.stringify(seen)).toBeLessThanOrEqual(1);
    // Where no text needs the room the rows do not take it.
    const short = await rows(await list(made.widgets[1], 2));
    expect(Math.max(...short.map((r) => r.height))).toBeLessThan(Math.min(...heights));
  });
}
