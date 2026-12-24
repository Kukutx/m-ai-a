import { expect, seed, signInAs, test } from "./helpers.js";
import { handoffWidget, openChat } from "./handoff-widget.js";
import { pressAction } from "./request-actions.js";

// Groups (1.0.55) on a phone 390 px wide with the text at 125 %, in Italian: the visitor's choice of office on the
// person card, and the Inbox's «Trasferisci a…» with its note, each whole on the screen and large enough to tap; an
// office's name of 60 letters without a space with the text at 200 %. The groups are the organization's: removed after
// the test, also one that failed.

const NOTE = "Chiede il certificato di residenza.";
test.use({ viewport: { width: 390, height: 844 } });

/** The admin API with the seeded key. */
const api = (request) => async (method, path, data) => {
  const res = await request.fetch(`/v1/admin${path}`, { method, headers: { authorization: `Bearer ${seed().adminKey}` }, ...(data === undefined ? {} : { data }) });
  expect(res.ok(), `${method} ${path}: ${await res.text()}`).toBe(true);
  return res.status() === 204 ? null : res.json();
};

test.afterEach(async ({ request }) => {
  const call = api(request);
  for (const t of (await call("GET", "/teams")).teams) await call("DELETE", `/teams/${t.id}`);
  await call("PUT", "/team-settings", { label: "groups" });
});

/** The text at `scale` (125 % by default), as a phone's larger text setting gives it to the browser. */
async function largerText(page, scale = 1.25) {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Page.setFontSizes", { fontSizes: { standard: Math.round(16 * scale), fixed: Math.round(13 * scale) } });
}

/** Nothing wider than the screen: no sideways scrolling. */
const fitsWidth = (page) => page.evaluate(() => document.scrollingElement.scrollWidth <= window.innerWidth);

test("the card's offices and the move with a note fit a phone with larger text", async ({ page, request, browser }) => {
  test.setTimeout(120_000);
  const call = api(request);
  const w = await handoffWidget(request);
  const baseURL = `http://localhost:${process.env.E2E_PORT ?? 8788}`;
  const phone = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2.625, baseURL };
  const other = await browser.newContext(phone);
  const visitorContext = await browser.newContext(phone);
  try {
    await call("PUT", "/team-settings", { label: "offices" });
    const tina = await signInAs(page, "agent", { lang: "it" });
    const aldoPage = await other.newPage();
    const aldo = await signInAs(aldoPage, "agent", { lang: "it" });
    await call("POST", "/teams", { name: "Tributi e pagamenti", description: "TARI, IMU e tasse locali", memberIds: [tina] });
    await call("POST", "/teams", { name: "Anagrafe e stato civile", description: "Certificati e residenza", memberIds: [aldo] });

    const visitor = await visitorContext.newPage();
    await largerText(visitor);
    const { panel, person } = await openChat(visitor, w.widget.id);
    await person.click();
    const card = panel.getByRole("group", { name: "Parlare con un operatore?" });
    const choice = card.getByRole("button", { name: /^Tributi e pagamenti/ });
    await expect(choice).toBeVisible();
    expect(await fitsWidth(visitor)).toBe(true);
    // Each choice whole in the card and at least 44 px high.
    for (const b of await card.locator(".ga-teams .ga-btn").all()) {
      const box = await b.boundingBox();
      const outer = await card.boundingBox();
      expect(box.height).toBeGreaterThanOrEqual(44);
      expect(box.x + box.width).toBeLessThanOrEqual(outer.x + outer.width + 1);
    }
    await choice.click();
    await expect(panel.locator(".ga-handoff")).toBeVisible();

    await page.reload();
    await largerText(page);
    await page.goto("/admin/#/inbox?tab=waiting&team=mine");
    const row = page.locator(".ib-item", { has: page.locator(".ib-team", { hasText: "Tributi e pagamenti" }) });
    await row.locator(".ib-open").click();
    await pressAction(page.locator("section.page:not(.pending):not([aria-busy])"), "Trasferisci a…");
    const dialog = page.getByRole("dialog", { name: "Trasferisci la richiesta" });
    await dialog.getByRole("radio", { name: "Anagrafe e stato civile" }).check();
    await dialog.getByRole("textbox", { name: "Nota (facoltativa)" }).fill(NOTE);
    const submit = dialog.getByRole("button", { name: "Trasferisci" });
    const d = await dialog.boundingBox();
    expect(d.x).toBeGreaterThanOrEqual(0);
    expect(d.x + d.width).toBeLessThanOrEqual(390);
    expect((await submit.boundingBox()).height).toBeGreaterThanOrEqual(44);
    expect(await fitsWidth(page)).toBe(true);
    await submit.click();
    await expect(dialog).toHaveCount(0);

    await largerText(aldoPage);
    await aldoPage.goto("/admin/#/inbox?tab=waiting&team=mine");
    const his = aldoPage.locator(".ib-item", { has: aldoPage.locator(".ib-team", { hasText: "Anagrafe e stato civile" }) });
    await his.locator(".ib-open").click();
    // Among the messages, in sight where the request opens; not also in the header that goes by with them.
    await expect(aldoPage.locator(".ib-pane .ib-passed")).toContainText(NOTE);
    await expect(aldoPage.locator(".ib-pane .ib-passed")).toBeInViewport({ ratio: 1 });
    await expect(aldoPage.locator(".ib-pane .ib-team-note:visible")).toHaveCount(0);
    expect(await fitsWidth(aldoPage)).toBe(true);
  } finally {
    await other.close();
    await visitorContext.close();
    // Off the Inbox first: its next refresh would ask for the request that goes with the widget.
    await page.goto("/healthz").catch(() => {});
    await w.remove();
  }
});

test("an office's name of 60 letters without a space stays inside the card on a phone with the text at 200 %", async ({ request, browser }) => {
  test.setTimeout(90_000);
  const call = api(request);
  const w = await handoffWidget(request);
  const baseURL = `http://localhost:${process.env.E2E_PORT ?? 8788}`;
  const visitorContext = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2.625, baseURL });
  const long = "Serviziodemograficoanagrafestatocivileelettoraleecimiteriale";
  expect(long).toHaveLength(60);
  try {
    await call("PUT", "/team-settings", { label: "offices" });
    await call("POST", "/teams", { name: long, description: "Certificati, residenza e cimiteri" });
    await call("POST", "/teams", { name: "Tributi", description: "TARI, IMU e tasse locali" });

    const visitor = await visitorContext.newPage();
    await largerText(visitor, 2);
    const { panel, person } = await openChat(visitor, w.widget.id);
    await person.click();
    const card = panel.getByRole("group", { name: "Parlare con un operatore?" });
    const choice = card.getByRole("button", { name: new RegExp(`^${long}`) });
    await expect(choice).toBeVisible();
    expect(await fitsWidth(visitor)).toBe(true);
    // Each choice, and each line in it (the name, its marks), within the card: the name breaks over lines.
    const outer = await card.boundingBox();
    for (const b of await card.locator(".ga-teams .ga-btn").all()) {
      const box = await b.boundingBox();
      expect(box.x + box.width).toBeLessThanOrEqual(outer.x + outer.width + 1);
      expect(await b.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
      for (const part of await b.locator(":scope > *").all()) {
        const p = await part.boundingBox();
        expect(p.x + p.width).toBeLessThanOrEqual(box.x + box.width + 1);
      }
    }
    expect((await choice.locator(":scope > span").boundingBox()).height).toBeGreaterThan(60);
  } finally {
    await visitorContext.close();
    await w.remove();
  }
});
