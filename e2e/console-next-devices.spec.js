// The new console (React, preview at /console/, e2e/preview.js) on tablets, a foldable and a phone with large text: the
// projects tablet, tablet-landscape, tablet-text, foldable and phone-text in playwright.config.js, on Chromium as CI
// runs. Signed in once, each page is opened from the menu, as a person does (a new page load signs out: the sign-in
// stays in memory): the menu opens there (a drawer below the side menu's breakpoint) and leads to the page, nothing is
// wider than the screen, no control is beyond its edges, and on a touch screen each control is big enough for a finger;
// no table has to be scrolled sideways, and the page's title is not squeezed beside its actions.
import { clearSignInLimits, consolePages, expect, seed, settled, test as base } from "./helpers.js";
import { preview } from "./preview.js";

const test = base.extend({
  // The browser's own text size (Chrome: Settings, Appearance, Font size), 1.25 for 125 %: a project sets it.
  textScale: [1, { option: true }],
  page: async ({ page, textScale }, use) => {
    if (textScale !== 1) {
      const cdp = await page.context().newCDPSession(page);
      await cdp.send("Page.setFontSizes", { fontSizes: { standard: Math.round(16 * textScale), fixed: Math.round(13 * textScale) } });
    }
    await use(page);
  },
});

const key = () => seed(preview.state).adminKey;
/** The menu's button and the menu, in English or Italian (the foldable's project, where tables are nearest the edge). */
const OPENER = /^(Open the menu|Apri il menu)$/;
const PAGES = /^(Pages|Pagine)$/;
/** In a visitor's question: one long word. */
const ADDRESS = "https://www.comune.example.it/servizi/anagrafe/modulistica/richiesta-carta-identita-elettronica.pdf";
const origin = `http://localhost:${preview.port}`;

/**
 * A visitor asks what the knowledge does not cover: a conversation to list, and a knowledge gap with its row's actions.
 * The question holds an address, one long word: it wraps in its card on Insights, never widening the page.
 */
test.beforeAll(async ({ playwright }) => {
  const api = await playwright.request.newContext({ baseURL: origin, extraHTTPHeaders: { origin } });
  try {
    const insights = await (await api.get("/v1/admin/insights?days=30", { headers: { authorization: `Bearer ${key()}` } })).json();
    // Other specs of the same run leave gaps of their own: this one is looked for.
    if (insights.knowledgeGaps?.some((g) => g.question?.includes(ADDRESS))) return;
    const post = async (path, data, token) => {
      const res = await api.post(path, { data, headers: token ? { authorization: `Bearer ${token}` } : {} });
      expect(res.ok(), `${path}: ${await res.text()}`).toBe(true);
      return res.json();
    };
    const { token } = await post("/v1/sessions", { widgetId: seed(preview.state).widgetId, anonymousId: `e2e-devices-${Date.now()}` });
    const conversation = await post("/v1/conversations", {}, token);
    const { run } = await post(`/v1/conversations/${conversation.id}/runs`, { content: `Il modulo ${ADDRESS} non si apre: dove lo trovo?` }, token);
    await expect
      .poll(async () => (await (await api.get(`/v1/runs/${run.id}`, { headers: { authorization: `Bearer ${token}` } })).json()).status, { timeout: 20_000 })
      .not.toMatch(/^(queued|running)$/);
  } finally {
    await api.dispose();
  }
});

test.beforeEach(() => clearSignInLimits(preview.database));

async function signIn(page) {
  await page.goto("/console/overview");
  const field = page.locator("#signin-key");
  const keyWay = page.getByRole("button", { name: /^(Sign in with the admin key|Accedi con la chiave di amministrazione)$/ });
  await expect(field.or(keyWay).first()).toBeVisible();
  if (!(await field.isVisible())) await keyWay.click();
  await field.fill(key());
  await field.press("Enter");
  await expect(field).toBeHidden();
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
}

/**
 * Opens a page from the menu: the drawer from the bar at the top below the side menu's breakpoint (it closes on the
 * choice), else the side menu itself (the page's entry says it is the current one).
 */
async function openFromMenu(page, id, drawer) {
  const pages = page.getByRole("navigation", { name: PAGES });
  if (drawer) {
    await page.getByRole("button", { name: OPENER }).click();
    await expect(page.getByRole("dialog"), "the drawer").toBeVisible();
  }
  const link = pages.locator(`a[href="/console/${id}"]`);
  await expect(link, `the menu's link to ${id}`).toBeVisible();
  await settled(page, async () => {
    await link.click();
    await expect(page).toHaveURL(new RegExp(`/console/${id}$`));
    if (drawer) await expect(page.getByRole("dialog")).toBeHidden();
    else await expect(link).toHaveAttribute("aria-current", "page");
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  });
}

/**
 * The page as it lies on the screen: how much wider than the screen the layout is, the controls beyond the screen's
 * left or right edge, and on a touch screen the controls smaller than a finger (44 × 44 CSS px, Apple's 44 pt and
 * Material's 48 dp), each with its own reason to be smaller:
 * - buttons (the kit's touch-target): they keep their size on a touch screen and answer a finger just outside their
 *   box, spaced so that a finger never reaches a neighbour (e2e/console-next-touch.spec.js); at least 24 px
 *   (WCAG 2.5.8, the tokens' targetMin);
 * - fields (a text box, a list to choose from, a check box or switch with its label): wide, and the label takes the
 *   tap too; at least 24 px;
 * - links and disclosures drawn as a line of text, with no box of their own (WCAG 2.5.8's exception for targets
 *   held to the line of the text around them).
 * Everything else, a control with a box of its own (the menu's entries, tabs, segments, a menu's items, rows), is at
 * least 44 px there. Hidden for screen readers only (sr-only, clipped to nothing) is not on the screen. Also: the
 * tables that have to be scrolled sideways in their box, and whether the page's title is squeezed beside its actions.
 */
async function layout(page) {
  return page.evaluate(() => {
    const CONTROLS = "a[href], button, input:not([type=hidden]), select, textarea, summary, [role=button], [role=link], [role=tab], [role=menuitem], [role=option], [role=checkbox], [role=radio], [role=switch], [role=combobox]";
    const name = (el) => `${el.tagName.toLowerCase()} "${(el.getAttribute("aria-label") ?? el.textContent ?? "").trim().replace(/\s+/g, " ").slice(0, 40)}"`;
    const coarse = matchMedia("(pointer: coarse)").matches;
    const offScreen = [];
    const small = [];
    for (const el of document.querySelectorAll(CONTROLS)) {
      if (el.closest("[aria-hidden=true], [inert]")) continue;
      const style = getComputedStyle(el);
      if (style.visibility === "hidden" || style.pointerEvents === "none") continue;
      if (style.clipPath.startsWith("inset(50%") || style.clip === "rect(0px, 0px, 0px, 0px)") continue;
      const r = el.getBoundingClientRect();
      // Not drawn.
      if (r.width < 2 || r.height < 2) continue;
      if (r.left < -0.5 || r.right > innerWidth + 0.5) offScreen.push(`${name(el)} at ${Math.round(r.left)}–${Math.round(r.right)}`);
      if (!coarse || el.matches(":disabled")) continue;
      // The kit's touch-target answers a little outside the box (styles.css): its ::after.
      const after = getComputedStyle(el, "::after");
      const grow = el.classList.contains("touch-target") && after.content !== "none" ? -2 * (parseFloat(after.top) || 0) : 0;
      const w = r.width + grow;
      const h = r.height + grow;
      if (w >= 44 && h >= 44) continue;
      // Rows and segments: 44 px whatever their look.
      const row = el.matches("[role=tab], [role=menuitem], [role=option], [data-sidebar=menu-button], [data-slot=toggle-group-item]");
      const field = el.matches("input, select, textarea, [role=combobox], [role=checkbox], [role=radio], [role=switch]");
      const button = el.classList.contains("touch-target");
      const boxless = style.backgroundColor === "rgba(0, 0, 0, 0)" && parseFloat(style.borderTopWidth) === 0;
      if (!row && !field && !button && el.matches("a[href], button, summary") && boxless) continue;
      if (!row && (field || button) && w >= 24 && h >= 24) continue;
      small.push(`${name(el)} ${Math.round(w)}×${Math.round(h)}`);
    }
    // A table never has to be scrolled sideways in its box: where it has no room, its rows are cards.
    const scrolled = [...document.querySelectorAll("[data-slot=table-container]")]
      .filter((el) => el.checkVisibility() && el.scrollWidth > el.clientWidth + 1)
      .map((el) => `table "${el.querySelector("table")?.getAttribute("aria-label") ?? ""}" is ${el.scrollWidth} px in its ${el.clientWidth} px box`);
    // The page's title keeps 20rem beside the actions, or its row's whole width when they go under it.
    const h1 = document.querySelector("h1");
    const rem = parseFloat(getComputedStyle(document.documentElement).fontSize);
    const room = Math.min(20 * rem, h1?.parentElement?.parentElement?.clientWidth ?? 0);
    const title = h1 && h1.getBoundingClientRect().width < room - 1 ? Math.round(h1.getBoundingClientRect().width) : null;
    return { width: innerWidth, sideways: document.scrollingElement.scrollWidth - document.scrollingElement.clientWidth, offScreen, small, scrolled, title };
  });
}

test("each page from the menu fits the screen, with its controls on it and big enough for a finger", async ({ page }, info) => {
  test.setTimeout(120_000);
  const { width } = page.viewportSize();
  await signIn(page);
  // Below the side menu's breakpoint the menu is a drawer, opened from the bar at the top.
  const drawer = await page.getByRole("button", { name: OPENER }).isVisible();
  const sideMenu = await page.getByRole("navigation", { name: PAGES }).isVisible();
  expect(drawer !== sideMenu, "either the drawer's button or the side menu, never both or neither").toBe(true);
  // Every page built in the new console, and one still in the classic one (its notice).
  const all = consolePages().filter((p) => p.id !== "account");
  const pages = [...all.filter((p) => p.built), all.find((p) => !p.built)].filter(Boolean).map((p) => p.id);
  const found = [];
  for (const id of pages) {
    await openFromMenu(page, id, drawer);
    const seen = await layout(page);
    // A mobile browser widens its layout to the page when the page is wider than the screen: innerWidth tells.
    if (seen.width !== width || seen.sideways > 0) found.push(`${id}: the page is ${seen.width + Math.max(0, seen.sideways)} px wide on a ${width} px screen`);
    for (const c of seen.offScreen) found.push(`${id}: ${c} is off the screen`);
    for (const c of seen.small) found.push(`${id}: ${c} is too small for a finger`);
    for (const c of seen.scrolled) found.push(`${id}: ${c}`);
    if (seen.title !== null) found.push(`${id}: the title is squeezed to ${seen.title} px beside the actions`);
    if (id === "insights") {
      // The question with the address is on the page (measured above), and the window its gap opens holds it.
      await expect(page.getByText(ADDRESS.slice(0, 30)).first()).toBeAttached();
      await page.getByRole("button", { name: /^(Write the answer|Scrivi la risposta): Il modulo https:/ }).first().click();
      const dialog = page.getByRole("dialog");
      await expect(dialog).toBeVisible();
      const inside = await layout(page);
      const wide = await dialog.evaluate((el) => el.scrollWidth - el.clientWidth);
      if (wide > 0) found.push(`insights, the answer's window: its content is ${wide} px wider than the window`);
      for (const c of inside.offScreen) found.push(`insights, the answer's window: ${c} is off the screen`);
      await page.keyboard.press("Escape");
      await expect(dialog).toBeHidden();
    }
  }
  expect(found, `${info.project.name}, ${width} px`).toEqual([]);
});

test("the menu follows a rotation and a change of text size, and opens each time", async ({ page }, info) => {
  test.skip(info.project.name !== "tablet-landscape", "once, on the tablet held sideways");
  await signIn(page);
  const opener = page.getByRole("button", { name: OPENER });
  const sideMenu = page.getByRole("navigation", { name: PAGES });
  const drawer = page.getByRole("dialog");
  // Sideways, 1024 px: the side menu.
  await expect(sideMenu).toBeVisible();
  await expect(opener).toBeHidden();
  // Upright, 768 px: the drawer, which opens.
  await page.setViewportSize({ width: 768, height: 1024 });
  await expect(opener).toBeVisible();
  await opener.click();
  await expect(drawer.getByRole("navigation", { name: PAGES })).toBeVisible();
  // Turned sideways with the drawer open: the side menu takes its place. Turned back: the drawer stays closed (it
  // would open by itself a moment after the turn, so a moment is given).
  await page.setViewportSize({ width: 1024, height: 768 });
  await expect(sideMenu).toBeVisible();
  await expect(drawer).toBeHidden();
  await page.setViewportSize({ width: 768, height: 1024 });
  await expect(opener).toBeVisible();
  await page.waitForTimeout(500);
  await expect(drawer).toBeHidden();
  // Sideways again, then the browser's text at 125 %: 1024 px is under the breakpoint's 64rem then (1280 px).
  await page.setViewportSize({ width: 1024, height: 768 });
  await expect(sideMenu).toBeVisible();
  await expect(opener).toBeHidden();
  await (await page.context().newCDPSession(page)).send("Page.setFontSizes", { fontSizes: { standard: 20, fixed: 16 } });
  await expect(opener).toBeVisible();
  await opener.click();
  await drawer.getByRole("navigation", { name: PAGES }).locator('a[href="/console/knowledge"]').click();
  await expect(page).toHaveURL(/\/console\/knowledge$/);
  await expect(drawer).toBeHidden();
});

test("something wider than the room beside the menu scrolls in its own box, not the page", async ({ page }, info) => {
  test.skip(info.project.name !== "tablet-landscape", "once, beside the side menu");
  await signIn(page);
  // A stand-in for the kit's Table (a box that scrolls sideways) holding a row wider than any screen: the page beside
  // the menu keeps its width, so the box scrolls and the page does not.
  const seen = await page.evaluate(async () => {
    const box = document.createElement("div");
    box.style.overflowX = "auto";
    box.innerHTML = '<div style="width: 2000px; height: 1px"></div>';
    document.querySelector("main").prepend(box);
    await new Promise(requestAnimationFrame);
    return { box: box.scrollWidth > box.clientWidth, page: document.scrollingElement.scrollWidth - document.scrollingElement.clientWidth };
  });
  expect(seen, "the box scrolls, the page is not wider than the screen").toEqual({ box: true, page: 0 });
});
