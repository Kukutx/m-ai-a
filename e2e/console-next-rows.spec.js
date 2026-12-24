// The actions of a row in Conversations and Insights (the new console, preview at /console/, e2e/preview.js; the kit's
// row-actions.tsx): icons at every size of screen, each of which says its name on hover and on keyboard focus and has it
// for a screen reader, 36 px, and 44 px of its own for a finger, none of them a neighbour's. The menu says them in words;
// where nothing hovers, whatever the width, only an icon clear alone is outside it.
import { devices } from "@playwright/test";
import { clearSignInLimits, expect, nextKeyField, seed, settled, test } from "./helpers.js";
import { preview } from "./preview.js";

const OPENER = /^(Open the menu|Apri il menu)$/;
const PAGES = /^(Pages|Pagine)$/;
const device = ({ defaultBrowserType: _browser, ...use }) => use;
const QUESTION = "Orari della biblioteca?";
/** Among the top questions, and rated: each with one action, the first not clear alone. */
const [FREQUENT, RATED] = ["Quando apre la piscina comunale?", "Posso prenotare un appuntamento?"];
const now = new Date().toISOString();

test.beforeEach(() => clearSignInLimits(preview.database));

/** One conversation, three gaps, a frequent question and a rated answer, whatever the database holds; the admin key's sign-in; then the page by its menu entry. */
async function open(page, request, baseURL, id) {
  const headers = { origin: baseURL };
  const { token } = await (await request.post("/v1/sessions", { headers, data: { widgetId: seed(preview.state).widgetId, anonymousId: `e2e-rows-${Date.now()}` } })).json();
  expect((await request.post("/v1/conversations", { headers: { ...headers, authorization: `Bearer ${token}` }, data: {} })).ok()).toBe(true);
  await page.route(/\/v1\/admin\/conversations\?/, async (route) => {
    const res = await route.fetch();
    const body = await res.json();
    await route.fulfill({ response: res, json: { ...body, items: body.items.slice(0, 1).map((c) => ({ ...c, title: QUESTION })), nextCursor: null } });
  });
  await page.route("**/v1/admin/insights?*", async (route) => {
    const res = await route.fetch();
    const gap = (question, i) => ({ question, count: 3 - i, lastAskedAt: now });
    await route.fulfill({
      response: res,
      json: {
        ...(await res.json()),
        quotesWithheld: undefined,
        knowledgeGaps: [QUESTION, "Come pago la mensa?", "Dove si buttano gli ingombranti?"].map(gap),
        topQuestions: [{ question: FREQUENT, count: 9 }],
        downvoted: [{ conversationId: "c1", messageId: "m1", question: RATED, answer: "Sì, allo sportello.", comment: null, createdAt: now }],
      },
    });
  });
  await page.addInitScript(() => localStorage.setItem("m-ai-a-console-lang", "it"));
  await page.goto("/console/overview");
  const field = await nextKeyField(page);
  await field.fill(seed(preview.state).adminKey);
  await field.press("Enter");
  await expect(field).toBeHidden();
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  if (await page.getByRole("button", { name: OPENER }).isVisible()) await page.getByRole("button", { name: OPENER }).click();
  await settled(page, async () => {
    await page.getByRole("navigation", { name: PAGES }).locator(`a[href="/console/${id}"]`).click();
    await expect(page.getByRole("heading", { level: 1, name: { conversations: "Conversazioni", insights: "Analisi" }[id] })).toBeVisible();
  });
}

const shown = (page) => page.locator('[data-slot="tooltip-content"]');

/** The name shows under the mouse, goes with it, and shows again as the keyboard reaches the button. */
async function expectNamed(page, button, words) {
  await expect(button).toBeVisible();
  await expect(shown(page)).toHaveCount(0);
  await button.hover();
  await expect(shown(page)).toHaveText(words);
  await page.mouse.move(2, 2);
  await expect(shown(page)).toHaveCount(0);
  await button.focus();
  await page.keyboard.press("Tab");
  await expect(shown(page).filter({ hasText: words })).toHaveCount(0);
  await page.keyboard.press("Shift+Tab");
  await expect(button).toBeFocused();
  await expect(shown(page)).toHaveText(words);
}

test("Conversations at 1366 px: the ⋯ says there is more on hover and focus; its menu has a word and an icon each, Delete last", async ({ page, request, baseURL }) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  await open(page, request, baseURL, "conversations");
  const more = page.getByRole("table", { name: "Conversazioni" }).getByRole("button", { name: `Altre azioni per ${QUESTION}`, exact: true });
  await expectNamed(page, more, "Altre azioni");
  await page.keyboard.press("Enter");
  const items = page.getByRole("menu").getByRole("menuitem");
  await expect(items).toHaveText(["Apri", "Elimina"]);
  await expect(items.locator("svg")).toHaveCount(2);
  // The name does not stay over the open menu.
  await expect(shown(page)).toHaveCount(0);
  await page.keyboard.press("Escape");
  // Nor over the page once the menu has given the focus back.
  await expect(more).toBeFocused();
  await page.waitForTimeout(600);
  await expect(shown(page)).toHaveCount(0);
});

for (const [width, height] of [[1920, 1080], [1366, 768], [600, 860]])
  test(`Insights at ${width} px: a gap's actions are icons with their names, level with each other, and words in its menu`, async ({ page, request, baseURL }) => {
    await page.setViewportSize({ width, height });
    await open(page, request, baseURL, "insights");
    const write = page.getByRole("button", { name: `Scrivi la risposta: ${QUESTION}`, exact: true });
    const more = page.getByRole("button", { name: `Altre azioni per ${QUESTION}`, exact: true });
    await expect(write).toHaveText("");
    await expectNamed(page, write, "Scrivi la risposta");
    const [a, b] = await Promise.all([write.boundingBox(), more.boundingBox()]);
    expect(Math.abs(a.y - b.y)).toBeLessThanOrEqual(0.5);
    expect([a.width, a.height, b.width, b.height].map(Math.round)).toEqual([36, 36, 36, 36]);
    expect(Math.round(b.x - a.x - a.width)).toBe(2);
    await more.click();
    await expect(page.getByRole("menu").getByRole("menuitem")).toHaveText(["Scrivi la risposta", "Aggiungi a una serie di test"]);
    await page.keyboard.press("Escape");
    // One action alone: its icon where a pointer hovers and says its name; on a screen as narrow as a phone, the menu.
    expect(await page.evaluate(() => matchMedia("(hover: hover)").matches)).toBe(true);
    const lone = page.getByRole("listitem").filter({ hasText: FREQUENT }).getByRole("button");
    await expect(lone).toHaveCount(1);
    await expect(lone).toHaveAccessibleName(`${width < 640 ? "Altre azioni per" : "Aggiungi alle domande suggerite:"} ${FREQUENT}`);
  });

for (const [name, viewport] of [["a phone", { width: 390, height: 844 }], ["a phone on its side", { width: 844, height: 390 }], ["a tablet upright", { width: 768, height: 1024 }]])
  test.describe(`${name}, by touch`, () => {
    test.use({ ...device(devices["Pixel 7"]), viewport, screen: viewport });

    test("outside a row's menu only an icon clear alone; the menu says every action in words, one alone too", async ({ page, request, baseURL }) => {
      await open(page, request, baseURL, "insights");
      expect(await page.evaluate(() => matchMedia("(hover: none)").matches)).toBe(true);
      const buttons = (question) => page.getByRole("listitem").filter({ hasText: question }).getByRole("button");
      for (const [question, names, words] of [
        [QUESTION, [`Scrivi la risposta: ${QUESTION}`, `Altre azioni per ${QUESTION}`], ["Scrivi la risposta", "Aggiungi a una serie di test"]],
        [FREQUENT, [`Altre azioni per ${FREQUENT}`], ["Aggiungi alle domande suggerite"]],
        // Its one action is a pencil, which needs no words.
        [RATED, [`Correggi questa risposta: ${RATED}`], null],
      ]) {
        const row = buttons(question);
        await expect(row).toHaveCount(names.length);
        for (const [i, name] of names.entries()) await expect(row.nth(i)).toHaveAccessibleName(name);
        if (!words) continue;
        await row.last().click();
        await expect(page.getByRole("menuitem")).toHaveText(words);
        await page.keyboard.press("Escape");
        await expect(page.getByRole("menu")).toHaveCount(0);
      }
      // Once done, no menu opens on a grey entry: the row says it in words, and has the focus.
      await page.route("**/v1/admin/assistants/*/suggestions", (route) => route.fulfill({ json: {} }));
      const frequent = buttons(FREQUENT);
      await frequent.click();
      await page.getByRole("menuitem").click();
      await page.getByRole("dialog", { name: "Aggiungi alle domande suggerite" }).getByRole("button", { name: "Aggiungi", exact: true }).click();
      await expect(page.getByRole("dialog")).toHaveCount(0);
      await expect(frequent).toHaveCount(1);
      await expect(frequent).toHaveText("Aggiunta alle domande suggerite");
      await expect(frequent).toBeFocused();
    });
  });

test("a touch screen that says it hovers, as some phones do, has the menu of the others", async ({ page, request, baseURL }) => {
  await page.setViewportSize({ width: 1024, height: 768 });
  await open(page, request, baseURL, "insights");
  const names = async (question) => page.getByRole("listitem").filter({ hasText: question }).getByRole("button").evaluateAll((all) => all.filter((b) => b.checkVisibility()).map((b) => b.getAttribute("aria-label")));
  expect(await names(FREQUENT)).toEqual([`Aggiungi alle domande suggerite: ${FREQUENT}`]);
  // Chromium cannot emulate a finger that hovers: the page's rules are read as on one, those on hovering left as they are.
  const rules = await page.evaluate(() => {
    let n = 0;
    const read = (list) => {
      for (const rule of list) {
        if (rule instanceof CSSMediaRule && /\(pointer: (coarse|fine)\)/.test(rule.media.mediaText)) {
          rule.media.mediaText = rule.media.mediaText.replaceAll("(pointer: coarse)", "(min-width: 0px)").replaceAll("(pointer: fine)", "(max-width: 0px)");
          n++;
        }
        if (rule.cssRules) read(rule.cssRules);
      }
    };
    for (const sheet of document.styleSheets) read(sheet.cssRules);
    return n;
  });
  expect(rules).toBeGreaterThan(0);
  expect(await page.evaluate(() => matchMedia("(hover: hover)").matches)).toBe(true);
  expect(await names(FREQUENT)).toEqual([`Altre azioni per ${FREQUENT}`]);
  expect(await names(QUESTION)).toEqual([`Scrivi la risposta: ${QUESTION}`, `Altre azioni per ${QUESTION}`]);
});

test("Export is a window of its size on a computer, and the whole screen on a phone", async ({ page, request, baseURL }) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  await open(page, request, baseURL, "conversations");
  await page.getByRole("button", { name: "Esporta", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Esporta" });
  await expect.poll(async () => Math.round((await dialog.boundingBox()).width)).toBe(512);
  await page.setViewportSize({ width: 390, height: 844 });
  await expect.poll(async () => Object.values(await dialog.boundingBox())).toEqual([0, 0, 390, 844]);
});

test("Insights: the keyboard's name stays as the page scrolls to its button, whatever comes under a pointer at rest", async ({ page, request, baseURL }) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  await open(page, request, baseURL, "insights");
  const [above, below] = ["Come pago la mensa?", "Dove si buttano gli ingombranti?"].map((q) => page.getByRole("button", { name: `Scrivi la risposta: ${q}`, exact: true }));
  const more = page.getByRole("button", { name: `Altre azioni per ${QUESTION}`, exact: true });
  await more.evaluate((el) => el.scrollIntoView({ block: "center" }));
  const [a, b] = [await above.boundingBox(), await below.boundingBox()];
  // The pointer rests between two rows; the page then moves the lower one's button under it.
  const [x, y] = [b.x + b.width / 2, (a.y + b.y + b.height) / 2];
  await page.mouse.move(x, y);
  await page.getByRole("button", { name: `Scrivi la risposta: ${QUESTION}`, exact: true }).focus();
  // As the browser brings into view what Tab reaches.
  await more.evaluate((el, by) => {
    const scroll = () => {
      for (let at = el.parentElement; at; at = at.parentElement) {
        const before = at.scrollTop;
        at.scrollTop += by;
        if (at.scrollTop !== before) return;
      }
    };
    el.addEventListener("focus", () => requestAnimationFrame(scroll), { once: true });
  }, b.y + b.height / 2 - y);
  await page.keyboard.press("Tab");
  await page.waitForTimeout(700);
  expect(await below.evaluate((el, [x, y]) => el.contains(document.elementFromPoint(x, y)), [x, y])).toBe(true);
  await expect(more).toBeFocused();
  await expect(shown(page)).toHaveText("Altre azioni");
  await expect(shown(page)).toHaveCount(1);
  // The pointer moves: what is under it now.
  await page.mouse.move(x + 2, y + 1);
  await expect(shown(page)).toHaveText("Scrivi la risposta");
  await expect(shown(page)).toHaveCount(1);
});

test("Insights: a name that covers the button of the row above gives way to it, in name and in press", async ({ page, request, baseURL }) => {
  await page.setViewportSize({ width: 1920, height: 1080 });
  await open(page, request, baseURL, "insights");
  const [above, below] = ["Come pago la mensa?", "Dove si buttano gli ingombranti?"].map((q) => page.getByRole("button", { name: `Scrivi la risposta: ${q}`, exact: true }));
  await below.scrollIntoViewIfNeeded();
  // As close as rows get: 45 px from one to the next, where the lower name covers the middle of the button above. The
  // last one too has a line under it here: its button would stand half a pixel lower.
  await below.evaluate((el) => {
    const list = el.closest("ul");
    for (const li of list.children) Object.assign(li.style, { paddingBlock: "0", height: "45px", borderBottomWidth: "1px" });
  });
  const [a, b] = [await above.boundingBox(), await below.boundingBox()];
  expect(Math.round(b.y - a.y)).toBe(45);
  const middle = (box) => [box.x + box.width / 2, box.y + box.height / 2];
  const over = async (box) => {
    await page.waitForTimeout(100);
    await expect(shown(page)).toHaveCount(1);
    await shown(page).evaluate((el) => Promise.all(el.getAnimations().map((a) => a.finished.catch(() => {}))));
    const words = await shown(page).boundingBox();
    return Math.round(box.y - words.y - words.height);
  };
  for (const steps of [1, 12]) {
    await page.mouse.move(2, 2);
    await page.mouse.move(...middle(b));
    await expect(shown(page)).toHaveText("Scrivi la risposta");
    expect(await over(b)).toBe(6);
    const words = await shown(page).boundingBox();
    expect(words.y).toBeLessThan(middle(a)[1]);
    expect(words.y + words.height).toBeGreaterThan(middle(a)[1]);
    await page.mouse.move(...middle(a), { steps });
    expect(await over(a), `${steps} steps`).toBe(6);
  }
  // Where nothing can be pressed the pointer rests on it.
  await page.mouse.move(2, 2);
  await page.mouse.move(...middle(b));
  await expect(shown(page)).toHaveText("Scrivi la risposta");
  const words = await shown(page).boundingBox();
  await page.mouse.move(words.x + 6, words.y + words.height / 2, { steps: 6 });
  expect(await over(b)).toBe(6);
  // One jump and one press, with nothing between: the question of the row above.
  await page.mouse.move(2, 2);
  await page.mouse.move(...middle(b));
  await expect(shown(page)).toHaveText("Scrivi la risposta");
  await page.mouse.move(...middle(a));
  await page.mouse.down();
  await page.mouse.up();
  await expect(page.getByRole("dialog")).toContainText("Come pago la mensa?");
});

for (const text of [1, 1.25]) {
  test.describe(`a phone, the text at ${text * 100} %`, () => {
    test.use({ ...device(devices["Pixel 7"]), viewport: { width: 390, height: 844 }, screen: { width: 390, height: 844 } });

    test("a conversation's second line stands close under its title, both beside the menu", async ({ page, request, baseURL }) => {
      if (text !== 1) await (await page.context().newCDPSession(page)).send("Page.setFontSizes", { fontSizes: { standard: 16 * text, fixed: Math.round(13 * text) } });
      await open(page, request, baseURL, "conversations");
      const menu = page.getByRole("button", { name: `Altre azioni per ${QUESTION}`, exact: true });
      await menu.scrollIntoViewIfNeeded();
      const seen = await menu.evaluate((el) => {
        const row = el.closest("li").querySelector("[data-slot=row-text]");
        const [name, said] = [...row.querySelectorAll(":scope > div")].map((x) => x.getBoundingClientRect());
        const r = el.getBoundingClientRect();
        return { gap: said.top - name.bottom, one: name.height < r.height, beside: r.top < name.bottom && r.bottom > said.top && said.right <= r.left };
      });
      expect(seen, JSON.stringify(seen)).toMatchObject({ one: true, beside: true });
      expect(seen.gap).toBeLessThanOrEqual(4 * text + 0.5);
    });

    for (const id of ["conversations", "insights"])
      test(`${id}: the icon has 44 px of its own for a finger, and the button beside it keeps its edge`, async ({ page, request, baseURL }) => {
        if (text !== 1) await (await page.context().newCDPSession(page)).send("Page.setFontSizes", { fontSizes: { standard: 16 * text, fixed: Math.round(13 * text) } });
        await open(page, request, baseURL, id);
        const icon = page.getByRole("button", { name: `Altre azioni per ${QUESTION}`, exact: true });
        await icon.scrollIntoViewIfNeeded();
        await expect(icon).toHaveText("");
        const own = await icon.evaluate((el) => {
          const r = el.getBoundingClientRect();
          const [x, y] = [r.left + r.width / 2, r.top + r.height / 2];
          const reach = (dx, dy) => {
            let n = 0;
            while (el.contains(document.elementFromPoint(x + dx * (n + 1), y + dy * (n + 1)))) n++;
            return n;
          };
          return { across: reach(-1, 0) + reach(1, 0) + 1, down: reach(0, -1) + reach(0, 1) + 1 };
        });
        expect(own.across, JSON.stringify(own)).toBeGreaterThanOrEqual(43);
        expect(own.down, JSON.stringify(own)).toBeGreaterThanOrEqual(43);
        const beside = await icon.evaluate((el) =>
          [...(el.parentElement?.querySelectorAll("button") ?? [])]
            .filter((b) => b !== el)
            .map((b) => {
              const r = b.getBoundingClientRect();
              const [mx, my] = [r.left + r.width / 2, r.top + r.height / 2];
              // Half a pixel outside: a button answers one pixel outside its line (touch-target, from inside the line).
              const sides = { left: [r.left - 0.5, my], right: [r.right + 0.5, my], top: [mx, r.top - 0.5], bottom: [mx, r.bottom + 0.5] };
              return Object.entries(sides)
                .filter(([, [x, y]]) => !b.contains(document.elementFromPoint(x, y)))
                .map(([side, [x, y]]) => `${b.textContent}, ${side} (${x.toFixed(2)}, ${y.toFixed(2)}): ${document.elementFromPoint(x, y)?.outerHTML.slice(0, 120)}`);
            }),
        );
        expect(beside.flat()).toEqual([]);
      });
  });
}
