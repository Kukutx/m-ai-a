// The new console's side menu (preview at /console/, 1.0.56): one piece as the classic console's, with the same pages in the
// same places; a landmark of its own whose lists have their group's name; names that wrap; a drawer that opens on the page
// open now.
import AxeBuilder from "@axe-core/playwright";
import { allowConsoleError, clearSignInLimits, expect, expectAccessible, nextKeyField, seed, test } from "./helpers.js";
import { APP, CLASSIC, asPersonAnswering, entryPlaces, expectCardWhole, expectFocusInSight, expectFocusWhileMoving, expectHelpAtEnd, expectMovesWithPage, expectNothingMoves, expectOnePiece, expectSameCardAway, expectShortPageHoldsMenu, expectStill, goBack, longPage, menuLook, pageBeside, placesDuring, titlePlaces, watchBack } from "./menu-place.js";
import { preview } from "./preview.js";

const origin = `http://localhost:${preview.port}`;
const key = () => seed(preview.state).adminKey;
async function setFrame(request, enabled) {
  const res = await request.fetch(`${origin}/v1/admin/settings/console-frame`, { method: "PATCH", headers: { authorization: `Bearer ${key()}`, origin }, data: { enabled } });
  expect(res.status(), await res.text()).toBe(200);
}
async function signIn(page) {
  await page.goto(`${origin}/console/overview`);
  const field = await nextKeyField(page);
  await field.fill(key());
  await field.press("Enter");
  await expect(field).toBeHidden();
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
}

test.beforeEach(() => clearSignInLimits(preview.database));
test.afterAll(async ({ playwright }) => {
  const api = await playwright.request.newContext();
  await setFrame(api, false);
  await api.dispose();
});

for (const frame of [true, false]) {
  test(`with the frame ${frame ? "on" : "off"}, the menu is one piece beside a long page, and nothing in it moves by itself`, async ({ page, request }) => {
    test.slow();
    await setFrame(request, frame);
    await signIn(page);
    await expect(page.locator(".cf-band")).toHaveCount(frame ? 1 : 0);
    await longPage(page, APP);
    for (const [width, height, fits] of [[1526, 780, frame], [1366, 768, frame], [2061, 1030, true], [1093, 614, false]]) {
      const label = `${width}x${height}`;
      await page.setViewportSize({ width, height });
      await expectOnePiece(page, APP, { fits, atTop: height > 1000, label });
      await expectStill(page, APP);
      if (!fits) await expectMovesWithPage(page, APP, { label });
    }
    await expectFocusInSight(page, APP, { label: "1093x614" });
    await expectShortPageHoldsMenu(page, APP);
    await expectAccessible(page, { include: '[data-slot="sidebar"]' });
  });
}

for (const frame of [true, false]) {
  test(`with the frame ${frame ? "on" : "off"}, going from page to page moves nothing in the menu and nothing in the band`, async ({ page, request }) => {
    test.slow();
    await setFrame(request, frame);
    await page.addInitScript((k) => localStorage.setItem(k, "it"), APP.lang);
    await signIn(page);
    // The entries that open a page of this console (the others go to the classic one).
    const links = page.locator(`${APP.entries}[href^="/console"]`);
    const hrefs = await links.evaluateAll((els) => els.map((el) => el.getAttribute("href")));
    expect(hrefs.length).toBeGreaterThan(4);
    const pages = [...hrefs, hrefs[0]].map((href) => [
      href,
      async () => {
        await page.locator(`${APP.entries}[href="${href}"]`).click();
        await expect(page.locator(`${APP.entries}[href="${href}"]`)).toHaveAttribute("aria-current", "page");
        await expect(page.locator("main h1")).toBeVisible();
        await page.waitForLoadState("networkidle");
      },
    ]);
    for (const [width, height] of [[1526, 780], [1366, 768], [2576, 1300]]) {
      await page.setViewportSize({ width, height });
      await expectNothingMoves(page, APP, pages, { label: `${width}x${height}` });
    }
  });
}

for (const frame of [true, false]) {
  test(`with the frame ${frame ? "on" : "off"}, the account card shows a long name and role whole, and stays in sight with them`, async ({ page, request }) => {
    test.slow();
    await setFrame(request, frame);
    await page.setViewportSize({ width: 1526, height: 780 });
    await signIn(page);
    await longPage(page, APP);
    await expectCardWhole(page, APP, { label: "1526x780" });
    // The card has grown: the menu is taller than these windows, and moves with the page.
    for (const [width, height, fits] of [[1526, 780, false], [1366, 768, false], [1093, 614, false]]) {
      const label = `${width}x${height}, a long name and role`;
      await page.setViewportSize({ width, height });
      await expectOnePiece(page, APP, { fits, atTop: height > 1000, label });
      if (!fits) await expectMovesWithPage(page, APP, { label });
    }
  });
}

for (const [role, name] of [["agent", "Operatore"], ["admin", "Amministratore"], ["owner", "Proprietario"]]) {
  test(`${name}: switching to away and back never changes the account card's height`, async ({ page, request }) => {
    await setFrame(request, false);
    const set = await asPersonAnswering(page, APP, role);
    await signIn(page);
    await expectSameCardAway(page, APP, { role: name, set });
  });
}

test("Tab while the page still moves: the entry with the focus is whole in sight once the page rests", async ({ playwright, request }) => {
  test.slow();
  await setFrame(request, false);
  const browser = await playwright.chromium.launch({ args: ["--enable-smooth-scrolling"] });
  try {
    const page = await browser.newPage();
    await signIn(page);
    await expectFocusWhileMoving(page, APP);
  } finally {
    await browser.close();
  }
});

test("both consoles have one menu: the same pages, in the same places, with the same icons and colours", async ({ page, request }) => {
  await setFrame(request, false);
  const heights = [780, 1030];
  const places = async (where) => {
    const at = [];
    for (const height of heights) {
      await page.setViewportSize({ width: 1526, height });
      at.push(await entryPlaces(page, where));
    }
    return at;
  };
  await signIn(page);
  const app = await places(APP);
  const appLook = await menuLook(page, APP);
  // The classic console of the same server.
  await page.goto(`${origin}/admin/`);
  await page.evaluate((k) => sessionStorage.setItem("m-ai-a-admin-key", k), key());
  await page.reload();
  await expect(page.locator("section.page:not(.pending) #page-title")).toBeVisible();
  const classic = await places(CLASSIC);
  const classicLook = await menuLook(page, CLASSIC);
  expect({ ...appLook, icons: appLook.icons.filter(([name]) => name !== "Usage") }).toEqual(classicLook);
  expect(classicLook.contrast.told, "in a contrast theme the page open now reads apart from the others").toBe(true);
  for (const [n, height] of heights.entries()) {
    // Usage is a page of the new console alone: the entries after it start one row lower.
    const usage = app[n].findIndex(([name]) => name === "Usage");
    expect(usage).toBeGreaterThan(0);
    const shared = app[n].filter((_, i) => i !== usage);
    expect(shared.map(([name]) => name)).toEqual(classic[n].map(([name]) => name));
    for (let i = 0; i < usage; i++) expect(Math.abs(shared[i][1] - classic[n][i][1]), `${height} px high, ${shared[i][0]}`).toBeLessThanOrEqual(2);
  }
});

test("the menu is a landmark of its own, and each list has its group's name", async ({ page, request }) => {
  await setFrame(request, false);
  await page.setViewportSize({ width: 1440, height: 900 });
  await signIn(page);
  const menu = page.getByRole("complementary", { name: "Main menu" });
  await expect(menu).toBeVisible();
  for (const group of ["Activity", "Build", "Deploy", "Administration"]) await expect(menu.getByRole("list", { name: group, exact: true })).toBeVisible();
  // The account card is in the menu's landmark, not outside every one.
  await expect(menu.locator('[data-slot="sidebar-footer"] button[aria-haspopup]')).toBeVisible();
  const { violations } = await new AxeBuilder({ page }).withRules(["region", "landmark-unique", "landmark-complementary-is-top-level"]).analyze();
  expect(violations.flatMap((v) => v.nodes.map((n) => `${v.id}: ${n.html}`))).toEqual([]);
});

test("Help answers from the guide beside the page, which stays usable, as in the classic console", async ({ page, request }) => {
  await setFrame(request, false);
  await page.addInitScript(() => localStorage.setItem("m-ai-a-console-lang", "it"));
  await page.setViewportSize({ width: 1440, height: 900 });
  await signIn(page);
  const open = page.locator(APP.side).getByRole("button", { name: "Aiuto" });
  await open.click();
  const panel = page.getByRole("complementary", { name: "Aiuto" });
  const question = panel.getByLabel("La tua domanda");
  await expect(question).toBeFocused();
  await question.fill("Come aggiungo un sito web alla base di conoscenza?");
  await question.press("Enter");
  // No model of the organisation's own: the guide's steps, whole, laid out by the renderer, with the rest closed.
  await expect(panel.getByRole("status")).toHaveText("Aggiungere un sito alle fonti: risposta pronta");
  const answer = panel.locator("[data-turn]").last();
  await expect(answer.getByRole("heading", { level: 4 })).toHaveText("Aggiungere un sito alle fonti");
  await expect(answer.locator("ol > li").filter({ visible: true })).toHaveCount(4);
  const more = answer.locator("details").first();
  await expect(more.locator("> summary")).toHaveText("Leggi nella guida");
  await more.locator("> summary").click();
  await expect(more.locator("details > summary").first()).toHaveText("Aggiungere un sito webGuida per gli amministratori › Base di conoscenza");
  await expectAccessible(page, { include: "#help-panel" });
  // The page beside it stays usable; the panel keeps the conversation and goes on with it.
  await answer.getByRole("link", { name: "Apri Base di conoscenza" }).click();
  await expect(panel).toBeVisible();
  // The dialog they go on in shows the steps under its title, and starts from its form.
  await page.getByRole("button", { name: "Aggiungi una fonte" }).first().click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.locator("summary").filter({ hasText: "Aiuto: Aggiungere un sito alle fonti" })).toBeVisible();
  await expect(dialog.locator("ol > li").first()).toBeInViewport({ ratio: 1 });
  expect(await dialog.evaluate((el) => document.activeElement.closest("details") === null && el.contains(document.activeElement))).toBe(true);
  await expectAccessible(page, { include: '[role="dialog"]' });
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await page.locator(APP.side).getByRole("link", { name: "Widget" }).click();
  await expect(page).toHaveURL(/\/console\/widgets/);
  await question.fill("quando scade la tari?");
  const asked = page.waitForRequest((r) => r.url().endsWith("/v1/admin/help/ask"));
  await question.press("Enter");
  expect((await asked).postDataJSON()).toMatchObject({ pageId: "widgets", history: [{ question: "Come aggiungo un sito web alla base di conoscenza?" }] });
  // Not the guide's subject: said so, with the questions to start again from.
  await expect(panel.locator("[data-turn]")).toHaveCount(2);
  // At the top, whatever is open above it.
  const log = panel.getByRole("log");
  await expect.poll(async () => Math.round((await answer.boundingBox()).y - (await log.locator("..").boundingBox()).y)).toBeLessThanOrEqual(24);
  await expect(answer).toContainText("Qui trovi solo come si usa la console: su questo non c'è nulla.");
  await expect(answer.getByRole("button")).toHaveCount(3);
  // All the topics are one click away from there; one chosen gives its steps, under its name said once.
  await answer.locator("summary").filter({ hasText: "Tutti gli argomenti" }).click();
  await expectAccessible(page, { include: "#help-panel" });
  await answer.getByRole("button", { name: "Creare un ufficio", exact: true }).click();
  await expect(panel.locator("[data-turn]")).toHaveCount(3);
  await expect(answer.getByRole("heading")).toHaveText(["Creare un ufficio"]);
  await expect(answer.locator("ol > li").filter({ visible: true })).not.toHaveCount(0);
  await panel.getByRole("button", { name: "Nuova domanda" }).click();
  await expect(panel.locator("[data-turn]")).toHaveCount(0);
  // From the start the button pressed goes away with the others: the focus goes on from the question.
  await panel.locator("summary").filter({ hasText: "Tutti gli argomenti" }).click();
  await panel.getByRole("button", { name: "Cambiare la tua password", exact: true }).press("Enter");
  await expect(answer.getByRole("heading", { level: 3 })).toBeFocused();
  // One press back to it, where it is in the list.
  await answer.getByRole("button", { name: "Torna agli argomenti" }).click();
  await expect(answer).toHaveCount(0);
  await expect(panel.getByRole("button", { name: "Cambiare la tua password", exact: true })).toBeFocused();
  await expect(panel.getByRole("button", { name: "Cambiare la tua password", exact: true })).toBeInViewport({ ratio: 1 });
  // Escape closes it and gives the focus back to the entry.
  await page.keyboard.press("Escape");
  await expect(panel).toBeHidden();
  await expect(open).toBeFocused();
});

test("with a person's own text spacing a long name goes on to a second line, whole", async ({ page, request }) => {
  await setFrame(request, false);
  await page.setViewportSize({ width: 1440, height: 900 });
  await signIn(page);
  // WCAG 1.4.12's spacing, on the longest word a name has here.
  await page.addStyleTag({ content: "* { letter-spacing: 0.12em !important; word-spacing: 0.16em !important; line-height: 1.5 !important; }" });
  const names = page.locator(`${APP.entries} > span`);
  await names.first().evaluate((el) => (el.textContent = "Knowledge base of the example office"));
  const seen = await names.evaluateAll((els) =>
    els.map((el) => {
      const row = el.closest("a").getBoundingClientRect();
      const r = el.getBoundingClientRect();
      return { name: el.textContent, whole: el.scrollWidth <= el.clientWidth + 1 && r.right <= row.right && r.top >= row.top && r.bottom <= row.bottom, tall: r.height };
    }),
  );
  expect(seen.filter((s) => !s.whole)).toEqual([]);
  expect(seen[0].tall).toBeGreaterThan(seen[1].tall * 1.5);
});

test("the page moves once as Help opens and once as it closes, in both consoles", async ({ page, request }) => {
  await setFrame(request, false);
  const sizes = [[1526, 790], [1366, 768], [1920, 1000]];
  const expectOneMove = async (where, console) => {
    for (const [width, height] of sizes) {
      await page.setViewportSize({ width, height });
      const label = `${console}, ${width}x${height}`;
      const help = page.locator(where.help);
      const opening = await titlePlaces(page, where, () => help.click());
      expect(opening, `${label}, opening`).toHaveLength(2);
      const closing = await titlePlaces(page, where, () => page.keyboard.press("Escape"));
      expect(closing, `${label}, closing`).toEqual(opening.toReversed());
    }
  };
  await signIn(page);
  await expectOneMove(APP, "new console");
  await page.goto(`${origin}/admin/`);
  await page.evaluate((k) => sessionStorage.setItem("m-ai-a-admin-key", k), key());
  await page.reload();
  await expect(page.locator("section.page:not(.pending) #page-title")).toBeVisible();
  await expectOneMove(CLASSIC, "classic console");
});

// The account's card has two lines, or three with the organization's: on the rail it is as tall as its picture either way.
for (const [frame, lines] of [[true, 2], [false, 2], [false, 3]]) {
  test(`with the frame ${frame ? "on" : "off"} and a card of ${lines} lines, pressed again in the same place Help closes, in both consoles`, async ({ page, request }) => {
    const expectClosedAgain = async (where, console) => {
      for (const [width, height] of [[1526, 790], [1366, 768], [1526, 900]]) {
        await page.setViewportSize({ width, height });
        const label = `${console}, ${width}x${height}`;
        const [panel, fold] = [page.locator("#help-panel"), page.locator(where.fold)];
        const icon = await page.locator(where.help).locator("svg").first().boundingBox();
        const press = () => page.mouse.click(icon.x + icon.width / 2, icon.y + icon.height / 2);
        const tall = (await page.locator(where.side).boundingBox()).height;
        for (const [shown, open] of [[true, "false"], [false, "true"]]) {
          // Help stays, in every frame; in a window the open menu is taller than it goes up once, as the folded one fits there.
          const seen = await placesDuring(page, `${where.help} svg`, press);
          const said = `${label}, Help ${shown ? "opened" : "closed"}: ${seen.map(Math.round).join(" ")}, the menu ${Math.round(tall)} px`;
          expect(seen.length, said).toBeLessThanOrEqual(tall > height + 1 ? 2 : 1);
          await expect(panel, said).toBeVisible({ visible: shown });
          await expect(fold, said).toHaveAttribute("aria-expanded", open);
          // (A window the folded menu has room in.)
          if (shown && height >= 790) expect((await page.locator(where.side).boundingBox()).height, said).toBeLessThanOrEqual(height + 0.5);
        }
        // Opened by its own button beside Help, the menu has Help where it was too.
        await press();
        await expect(fold, label).toHaveAttribute("aria-expanded", "false");
        const seen = await placesDuring(page, `${where.help} svg`, () => fold.click());
        await expect(fold, label).toHaveAttribute("aria-expanded", "true");
        await expect(panel, label).toBeVisible();
        expect(Math.abs(seen.at(-1) - icon.y), label).toBeLessThanOrEqual(1);
        expect(seen.length, `${label}, the menu opened beside Help: ${seen.map(Math.round).join(" ")}`).toBeLessThanOrEqual(tall > height + 1 ? 2 : 1);
        await page.locator(where.help).click();
        await expect(panel, label).toBeHidden();
        await page.mouse.move(700, 10);
        await page.waitForTimeout(300);
      }
    };
    await setFrame(request, frame);
    if (lines === 3) for (const where of [APP, CLASSIC]) await asPersonAnswering(page, where, "admin");
    // A key has no sign-in of its own to tell of.
    if (lines === 3) allowConsoleError(page, /status of 400 .*\/v1\/admin\/me\/security/);
    await signIn(page);
    await expectClosedAgain(APP, "new console");
    await page.goto(`${origin}/admin/`);
    await page.evaluate((k) => sessionStorage.setItem("m-ai-a-admin-key", k), key());
    await page.reload();
    await expect(page.locator("section.page:not(.pending) #page-title")).toBeVisible();
    await expectClosedAgain(CLASSIC, "classic console");
  });
}

test("Help covers the page up to 720 px, and is beside it in a wider window", async ({ page, request }) => {
  await setFrame(request, false);
  await page.setViewportSize({ width: 719, height: 800 });
  await signIn(page);
  await page.locator("header").getByRole("button", { name: "Help" }).click();
  const panel = page.getByRole("complementary", { name: "Help" });
  await expect(panel.getByLabel("Your question")).toBeFocused();
  // Under the panel nothing is in reach; the panel itself is.
  const reached = () => page.evaluate(() => [!document.querySelector("main").closest("[inert]"), !document.querySelector("#help-panel").closest("[inert]")]);
  expect((await panel.boundingBox()).width).toBe(719);
  await expect.poll(reached).toEqual([false, true]);
  // Up to the side menu the page stands in the room left, nothing of it under the panel.
  for (const width of [720, 768, 1023]) {
    await page.setViewportSize({ width, height: 800 });
    await expect.poll(reached).toEqual([true, true]);
    for (const to of ["overview", "knowledge", "widgets"]) {
      await page.evaluate((path) => (history.pushState(null, "", path), dispatchEvent(new PopStateEvent("popstate"))), `/console/${to}`);
      await expect(page).toHaveURL(new RegExp(`/console/${to}`));
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
      const from = (await panel.boundingBox()).x;
      expect(from, `${to}, ${width}`).toBe(width - 340);
      expect(await pageBeside(page, "main", from), `${to}, ${width}`).toEqual({ wider: false, under: false, past: [] });
    }
  }
});

test.describe("on a phone", () => {
  test.use({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });

  test("the menu opens with the focus on the page open now, and its rows are tall enough for a finger", async ({ page, request }) => {
    await setFrame(request, false);
    await signIn(page);
    const button = page.getByRole("button", { name: "Open the menu" });
    const { width, height } = await button.boundingBox();
    expect(Math.min(width, height)).toBeGreaterThanOrEqual(44);
    await expect(button.locator("svg path")).toHaveAttribute("d", "M4 5h16M4 12h16M4 19h16");
    await button.click();
    const drawer = page.getByRole("dialog");
    await expect(drawer.getByRole("link", { name: "Overview" })).toBeFocused();
    const rows = await drawer.locator('[data-slot="sidebar-menu-button"]').evaluateAll((els) => els.map((el) => el.getBoundingClientRect().height));
    expect(Math.min(...rows)).toBeGreaterThanOrEqual(44);
    await expectCardWhole(page, { ...APP, card: `[role="dialog"] ${APP.card}` }, { label: "phone" });
    await expectAccessible(page, { include: '[role="dialog"]' });
  });

  for (const frame of [true, false]) {
    test(`with the frame ${frame ? "on" : "off"}, Help stands at the end of the bar at the top`, async ({ page, request }) => {
      await setFrame(request, frame);
      await signIn(page);
      await expectHelpAtEnd(page.locator("header", { has: page.getByRole("button", { name: "Open the menu" }) }), { label: "phone" });
    });
  }

  test("the bar at the top is the classic console's: the menu's button, the name and Help in the same places", async ({ page, request }) => {
    await setFrame(request, false);
    const places = (bar) =>
      bar.evaluate((el) => {
        const [first, ...others] = [...el.querySelectorAll("svg")].map((svg) => svg.getBoundingClientRect());
        const text = document.createTreeWalker(el, NodeFilter.SHOW_TEXT, (n) => (n.parentElement.closest("button") ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT)).nextNode();
        const name = document.createRange();
        name.selectNodeContents(text);
        return { menu: first.left, size: first.width, name: name.getBoundingClientRect().left, help: others.at(-1).right, helpSize: others.at(-1).width };
      });
    await signIn(page);
    const app = await places(page.locator("header", { has: page.getByRole("button", { name: "Open the menu" }) }));
    await page.goto(`${origin}/admin/`);
    await page.evaluate((k) => sessionStorage.setItem("m-ai-a-admin-key", k), key());
    await page.reload();
    await expect(page.locator("section.page:not(.pending) #page-title")).toBeVisible();
    const classic = await places(page.locator(".mobilebar"));
    for (const part of Object.keys(classic)) expect(Math.abs(app[part] - classic[part]), `${part}: ${JSON.stringify({ app, classic })}`).toBeLessThanOrEqual(1);
  });

  test("the phone's Back closes the menu, and the page stays", async ({ page, request }) => {
    await setFrame(request, false);
    await watchBack(page);
    await signIn(page);
    const { href } = new URL(page.url());
    const button = page.getByRole("button", { name: "Open the menu" });
    for (let i = 0; i < 2; i++) {
      await button.click();
      await expect(page.getByRole("dialog")).toBeVisible();
      await goBack(page);
      await expect(page.getByRole("dialog")).toHaveCount(0);
      await expect(button).toBeFocused();
    }
    expect(page.url()).toBe(href);
  });

  test("where the browser does not tell of Back, the page changes and the menu closes with it", async ({ page, request }) => {
    await setFrame(request, false);
    await signIn(page);
    const { href } = new URL(page.url());
    const button = page.getByRole("button", { name: "Open the menu" });
    await button.click();
    await page.getByRole("dialog").getByRole("link", { name: "Conversations" }).click();
    await expect(page.getByRole("heading", { level: 1, name: "Conversations" })).toBeVisible();
    await button.click();
    await expect(page.getByRole("dialog")).toBeVisible();
    await page.goBack();
    await expect(page).toHaveURL(href);
    await expect(page.getByRole("dialog")).toHaveCount(0);
  });

  test("Help covers the page, from the menu and from the bar at the top", async ({ page, request }) => {
    await setFrame(request, false);
    await signIn(page);
    await page.getByRole("button", { name: "Open the menu" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Help" }).click();
    const panel = page.getByRole("complementary", { name: "Help" });
    // On the panel's title: in the field, a phone's keyboard would cover the questions to start from.
    const title = panel.getByRole("heading", { name: "Help", exact: true });
    await expect(title).toBeFocused();
    expect(await panel.boundingBox()).toMatchObject({ x: 0, y: 0, width: 390 });
    // The drawer is gone and has not taken the focus back.
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(title).toBeFocused();
    expect((await panel.getByRole("button", { name: "Ask" }).boundingBox()).height).toBeGreaterThanOrEqual(44);
    // Closed, the focus is on the bar's button: the entry that opened it is in the drawer, closed too.
    const bar = page.locator("header").getByRole("button", { name: "Help" });
    await panel.getByRole("button", { name: "Close" }).click();
    await expect(panel).toBeHidden();
    await expect(bar).toBeFocused();
    await bar.click();
    await expect(title).toBeFocused();
    await title.press("Escape");
    await expect(bar).toBeFocused();
  });
});
