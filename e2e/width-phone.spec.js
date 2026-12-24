// The console on the narrowest usual phone, 360 px wide (1.0.57), with the text at 100 and at 125 %: the width goes to
// the words. The rules of look.css's last section and lib/sections.js, on the pages and windows as they are, not one test
// per page: a page starts with its title, no text of a paragraph's length has less than 78 % of the screen, nothing makes
// a page or a window scroll sideways, and what cannot be used yet is not shown.
import { expect, seed, signIn, test } from "./helpers.js";
import { DIALOGS, goTo } from "./dialog-actions.js";

const shown = (page) => page.locator("section.page:not(.pending)");
const VIEWS = ["overview", "hours", "teams", "conversations", "insights", "assistants", "models", "knowledge", "actions", "playbooks", "mcp", "evals", "widgets", "channels", "webhooks", "team", "audit", "settings", "account", "replies"];
const SIZES = [
  ["100 %", 16],
  ["125 %", 20],
];

async function phone(page, px, lang = "it") {
  await page.setViewportSize({ width: 360, height: 640 });
  await (await page.context().newCDPSession(page)).send("Page.setFontSizes", { fontSizes: { standard: px, fixed: Math.round(px * 0.8) } });
  await signIn(page, { lang });
}

/** By its address, as a page that is not in the menu (Quick replies) has no entry there. */
async function open(page, view) {
  await page.evaluate((v) => (location.hash = `#/${v}`), view);
  await expect(shown(page)).toHaveAttribute("data-route", `#/${view}`);
  await expect(shown(page).locator(".loading")).toHaveCount(0);
}

/**
 * The texts of `root` that wrap in less than 78 % of the screen: the room of the block that holds each, without its
 * padding. Only texts of a sentence's length: a table's value, a button or a choice in its own frame has its own size.
 */
const narrow = (root) => {
  const found = [];
  for (const el of root.querySelectorAll("p, .hint, .help-text, .notice, .notice *")) {
    if (el.closest("td, th, label, button, summary, .grid, .fm-check, .sr-only") || !el.checkVisibility({ contentVisibilityAuto: true, visibilityProperty: true })) continue;
    if (![...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim().length > 40)) continue;
    let block = el;
    while (/inline/.test(getComputedStyle(block).display)) block = block.parentElement;
    const s = getComputedStyle(block);
    const box = block.getBoundingClientRect();
    const room = box.width - parseFloat(s.paddingLeft) - parseFloat(s.paddingRight) - parseFloat(s.borderLeftWidth) - parseFloat(s.borderRightWidth);
    if (box.height > 1.8 * parseFloat(s.lineHeight) && room < 0.78 * document.documentElement.clientWidth) found.push(`${Math.round((100 * room) / document.documentElement.clientWidth)} %: ${el.textContent.trim().slice(0, 60)}`);
  }
  return found;
};

/** The texts of `root` that end past the frame drawn around them. */
const spilled = (root) =>
  [...root.querySelectorAll("p, span, a, div, li")]
    .filter((el) => !el.closest(".sr-only, table") && el.checkVisibility({ contentVisibilityAuto: true, visibilityProperty: true }) && [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim().length > 20))
    .filter((el) => {
      let box = el;
      while (box !== root && !(parseFloat(getComputedStyle(box).borderRightWidth) > 0)) box = box.parentElement;
      return el.getBoundingClientRect().right > box.getBoundingClientRect().right + 1;
    })
    .map((el) => el.textContent.trim().slice(0, 60));

for (const [size, px] of SIZES) {
  test(`every page starts with its title, keeps to the screen and gives its texts the width, at ${size}`, async ({ page }) => {
    test.setTimeout(120_000);
    await phone(page, px);
    for (const view of VIEWS) {
      await open(page, view);
      const title = shown(page).locator(".page-head h1");
      await expect(title, view).toBeVisible();
      const [top, first] = await shown(page).evaluate((p) => [p.querySelector("h1").getBoundingClientRect().top, p.getBoundingClientRect().top]);
      expect.soft(top - first, `${view}: something stands above the title`).toBeLessThan(6);
      expect.soft(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), `${view}: wider than the screen`).toBeLessThanOrEqual(0);
      expect.soft(await shown(page).evaluate(narrow), view).toEqual([]);
      expect.soft(await shown(page).evaluate(spilled), `${view}: past its frame`).toEqual([]);
    }
  });

  // The seeded organization has no warning, or has them only after other tests: these come with the page.
  test(`Overview's warnings give their texts the width, at ${size}`, async ({ page }) => {
    await page.route("**/v1/admin/capacity?*", async (route) => {
      const response = await route.fetch();
      await route.fulfill({
        response,
        json: {
          ...(await response.json()),
          alerts: [
            { code: "model_fallbacks", severity: "critical", params: { percent: 40, count: 4, total: 10 } },
            { code: "search_keyword_only", severity: "warning", params: { failures: 3 } },
          ],
        },
      });
    });
    await phone(page, px);
    await open(page, "overview");
    const warnings = shown(page).locator(".health > li");
    await expect(warnings).toHaveCount(2);
    expect(await shown(page).evaluate(narrow)).toEqual([]);
    expect(await shown(page).evaluate(spilled)).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
    // Its coloured line stays inside the card.
    const [line, card] = await warnings.first().evaluate((li) => [li.getBoundingClientRect().left, li.closest(".card").getBoundingClientRect().left]);
    expect(line - card).toBeGreaterThan(4);
  });

  test(`a widget's settings keep every text inside its frame, in every category, at ${size}`, async ({ page }) => {
    await phone(page, px, "en");
    await page.goto(`/admin/#/widgets?open=${seed().widgetId}`);
    const dialog = page.locator("dialog[open]");
    const tabs = dialog.locator(".sf-nav [role=tab]");
    await expect(dialog.locator(".sf-pick")).toBeVisible();
    for (const id of await tabs.evaluateAll((all) => all.map((t) => t.id))) {
      await dialog.locator(".sf-pick").click();
      await dialog.locator(`[id="${id}"]`).click();
      expect.soft(await dialog.evaluate(spilled), id).toEqual([]);
    }
  });

  test(`every window gives its texts the width, at ${size}`, async ({ page }) => {
    test.setTimeout(120_000);
    await phone(page, px, "en");
    for (const { view, open: button } of DIALOGS.filter((d) => !d.row)) {
      await goTo(page, view);
      await shown(page).getByRole("button", { name: button, exact: true }).first().click();
      const dialog = page.locator("dialog[open]");
      await expect(dialog).toBeVisible();
      await expect(dialog.locator(".loading")).toHaveCount(0);
      expect.soft(await dialog.evaluate((d) => Math.max(...[d, ...d.querySelectorAll(".dlg-body")].map((x) => x.scrollWidth - x.clientWidth))), `${button}: scrolls sideways`).toBeLessThanOrEqual(0);
      expect.soft(await dialog.evaluate(narrow), button).toEqual([]);
      expect.soft(await dialog.evaluate(spilled), `${button}: past its frame`).toEqual([]);
      await page.keyboard.press("Escape");
      await expect(page.locator("dialog[open]")).toHaveCount(0);
    }
  });
}

test("a notice in a card ends where the text and the boxes around it end, and its words keep the width", async ({ page }) => {
  await page.route("**/v1/admin/operator-hours", async (r) => {
    const response = await r.fetch();
    const now = await response.json();
    await r.fulfill({ response, json: { ...now, hours: { ...now.hours, timeZone: "Europe/Rome", outsideHours: "message" }, status: { open: false, opensAt: new Date(Date.now() + 5 * 24 * 3600_000).toISOString(), closesAt: null } } });
  });
  await phone(page, 16);
  await open(page, "hours");
  for (const width of [360, 390, 760]) {
    await page.setViewportSize({ width, height: 800 });
    const at = await shown(page).locator(".card .notice.warn").first().evaluate((el) => {
      const [n, s] = [el.getBoundingClientRect(), getComputedStyle(el)];
      const card = el.closest(".card");
      const [c, k] = [card.getBoundingClientRect(), getComputedStyle(card)];
      const side = (x) => parseFloat(k[`padding${x}`]) + parseFloat(k[`border${x}Width`]);
      return { left: n.left - c.left - side("Left"), right: c.right - side("Right") - n.right, words: (n.width - parseFloat(s.paddingLeft) - parseFloat(s.paddingRight)) / document.documentElement.clientWidth };
    });
    expect([at.left, at.right].map(Math.round), `${width} px: ${JSON.stringify(at)}`).toEqual([0, 0]);
    expect(at.words, `${width} px`).toBeGreaterThanOrEqual(0.78);
  }
});

test("Getting started: a step is pressed anywhere on its row, and says it is to do to a screen reader too", async ({ page }) => {
  // An organization at its start: nothing is there yet.
  for (const list of ["sources", "assistants", "widgets"]) await page.route(`**/v1/admin/${list}`, (r) => r.fulfill({ json: [] }));
  await phone(page, 16);
  await open(page, "overview");
  const steps = shown(page).locator(".steps > li");
  await expect(steps).toHaveCount(5);
  const step = steps.filter({ hasText: "Aggiungi le fonti" });
  await expect(step).toHaveText(/da fare/i);
  const box = await step.boundingBox();
  expect(box.height).toBeGreaterThanOrEqual(44);
  // Its far corner, away from the words.
  await step.click({ position: { x: box.width - 6, y: box.height - 6 } });
  await expect(page).toHaveURL(/#\/knowledge$/);
});

for (const [size, px] of SIZES) {
  test(`the notice of a new version is as low as its words, with both its buttons for a finger, at ${size}`, async ({ page }) => {
    const notes = { version: "9.9.9", sections: [{ heading: "Novità", items: ["**Prova.**"] }] };
    await page.route("**/v1/admin/me/whats-new", (r) => r.fulfill({ json: { version: "9.9.9", current: notes, unseen: [notes] } }));
    await page.route("**/v1/admin/me/whats-new/seen", (r) => r.fulfill({ status: 204 }));
    await phone(page, px);
    const bar = page.locator(".whats-new");
    await expect(bar).toBeVisible();
    const at = await bar.evaluate((el) => {
      const box = (x) => x.getBoundingClientRect();
      const range = document.createRange();
      range.selectNodeContents(el.querySelector("p"));
      const [first] = range.getClientRects();
      const [icon, close, open] = [el.querySelector(":scope > .icon"), el.querySelector(".icon-btn"), el.querySelector(".btn:not(.icon-btn)")].map(box);
      const middle = (r) => r.top + r.height / 2;
      const reach = (r, dy) => el.querySelector(".btn:not(.icon-btn)").contains(document.elementFromPoint(r.left + r.width / 2, middle(r) + dy));
      return { lines: box(el).height / parseFloat(getComputedStyle(el.querySelector("p")).lineHeight), icon: Math.abs(middle(icon) - middle(first)), before: first.left - icon.right, corner: [box(el).right - close.right, close.top - box(el).top].map(Math.round), close: [close.width, close.height], reach: [reach(open, -20), reach(open, 20)], past: el.scrollWidth - el.clientWidth };
    });
    // The sentence and the word after it take three lines at most, plus the notice's own edge.
    expect(at.lines, JSON.stringify(at)).toBeLessThan(4.2);
    expect(at.icon).toBeLessThan(4);
    expect(at.before).toBeGreaterThan(0);
    expect(at.corner.every((v) => v <= 2)).toBe(true);
    expect(at.close.every((v) => v >= 44)).toBe(true);
    expect(at.reach).toEqual([true, true]);
    expect(at.past).toBeLessThanOrEqual(0);
    await bar.getByRole("button", { name: "Novità" }).click();
    await expect(page.locator("dialog[open]")).toBeVisible();
  });
}

test("Conversations: no search, filters or export before the first conversation; all of them once there is a search", async ({ page }) => {
  let answer;
  const asked = new Promise((ok) => (answer = ok));
  let release;
  const held = new Promise((ok) => (release = ok));
  await phone(page, 16);
  await page.route("**/v1/admin/conversations?*", async (route) => {
    answer();
    await held;
    await route.fulfill({ json: { items: [], nextCursor: null } });
  });
  // Whatever is drawn of them while the page loads is counted: nothing may show and go.
  await page.evaluate(() => {
    window.toolbars = 0;
    new MutationObserver(() => {
      const bar = document.querySelector("section.page:not(.pending) .cv-toolbar");
      if (bar?.checkVisibility()) window.toolbars++;
    }).observe(document.body, { childList: true, subtree: true, attributes: true });
    location.hash = "#/conversations";
  });
  await asked;
  release();
  await expect(shown(page).getByText("Ancora nessuna conversazione.")).toBeVisible();
  await expect(shown(page).locator(".cv-toolbar")).toBeHidden();
  expect(await page.evaluate(() => window.toolbars)).toBe(0);
  // A search with no result: what was searched for stays at hand.
  await page.evaluate(() => (location.hash = "#/conversations?q=parcheggio"));
  await expect(shown(page).getByRole("searchbox")).toHaveValue("parcheggio");
  // On a wide screen the toolbar is there from the start.
  await page.evaluate(() => (location.hash = "#/conversations"));
  await expect(shown(page).locator(".cv-toolbar")).toBeHidden();
  await page.setViewportSize({ width: 1366, height: 768 });
  await expect(shown(page).locator(".cv-toolbar")).toBeVisible();
});
