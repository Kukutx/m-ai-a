// The classic console's menus («⋯» of a row, «Export») open whole on the screen, 8 px from its edges, on a phone and on
// a laptop (lib/ui.js placeMenu); on a phone «Filters» opens its panel under its row, over the list, which stays put, with
// every filter on a line of its own inside the page's margins (admin.css).
import { expect, seed, signIn, test } from "./helpers.js";
import { openRow } from "./dialog-actions.js";

/** Opens a page by its address: below the side menu's breakpoint the menu is a drawer. */
async function go(page, view) {
  await page.evaluate((v) => (location.hash = `#/${v}`), view);
  await expect(page.locator("section.page:not(.pending)")).toHaveAttribute("data-route", new RegExp(`^#/${view}(?:[/?]|$)`));
  await expect(page.locator("section.page:not(.pending) .loading")).toHaveCount(0);
  await expect(page.locator("section.page[aria-busy]")).toHaveCount(0);
}

/** A visitor's conversation, so Conversations has a row and its «⋯». */
async function talk(page) {
  await page.evaluate(
    async ([widgetId, content]) => {
      const post = (path, body, token) =>
        fetch(path, { method: "POST", headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body) }).then((r) => r.json());
      const { token } = await post("/v1/sessions", { widgetId, anonymousId: `e2e-menus-visitor-${Date.now()}` });
      const conv = await post("/v1/conversations", {}, token);
      const { run } = await post(`/v1/conversations/${conv.id}/runs`, { content }, token);
      for (let i = 0; i < 100; i++) {
        const { status } = await fetch(`/v1/runs/${run.id}`, { headers: { authorization: `Bearer ${token}` } }).then((x) => x.json());
        if (status !== "queued" && status !== "running") return;
        await new Promise((ok) => setTimeout(ok, 100));
      }
      throw new Error(`run ${run.id} did not end`);
    },
    [seed().widgetId, `Opening hours of the registry office ${Date.now()}`],
  );
}

/** What of the open menu is not whole on the screen, 8 px inside its edges: the menu and each of its items. */
const offScreen = (page) =>
  page.evaluate(() => {
    const menu = document.querySelector(".row-menu:popover-open");
    if (!menu) return ["no menu is open"];
    if (getComputedStyle(menu).visibility !== "visible") return ["the open menu is hidden"];
    const out = [];
    for (const el of [menu, ...menu.querySelectorAll("[role=menuitem]")]) {
      const r = el.getBoundingClientRect();
      if (r.left < 8 - 0.5 || r.right > innerWidth - 8 + 0.5 || r.top < 0 || r.bottom > innerHeight)
        out.push(`«${el === menu ? menu.getAttribute("aria-label") : el.textContent.trim().slice(0, 30)}» at x ${Math.round(r.left)}–${Math.round(r.right)}, y ${Math.round(r.top)}–${Math.round(r.bottom)} on ${innerWidth}×${innerHeight}`);
    }
    return out;
  });

for (const [width, height] of [
  [390, 844],
  [1366, 768],
]) {
  test.describe(`${width} px`, () => {
    test.use({ viewport: { width, height } });

    test("every «⋯» menu and «Export» opens whole on the screen, 8 px inside its edges", async ({ page }) => {
      test.setTimeout(90_000);
      await signIn(page);
      await talk(page);
      const wrong = [];
      let opened = 0;
      for (const view of ["conversations", "widgets", "knowledge"]) {
        await go(page, view);
        // On a phone a row's «⋯» is in what the row opens (Conversations' rows aside).
        if (view !== "conversations") for (const row of await page.locator("section.page:not(.pending) tbody>tr").all()) await openRow(row);
        const triggers = page.locator("section.page:not(.pending) button.row-more:visible");
        const n = await triggers.count();
        // The first row's and the last row's: by the start of a phone's card and at the foot of the page.
        for (const i of [...new Set([0, n - 1])].filter((i) => i >= 0)) {
          await triggers.nth(i).click();
          await expect(page.locator(".row-menu:popover-open")).toBeVisible();
          wrong.push(...(await offScreen(page)).map((w) => `${view} «⋯» ${i + 1}: ${w}`));
          await page.keyboard.press("Escape");
          await expect(page.locator(".row-menu:popover-open")).toHaveCount(0);
          opened++;
        }
        if (view === "conversations" && width < 600) {
          await page.getByRole("button", { name: "Export", exact: true }).click();
          await expect(page.locator(".row-menu:popover-open")).toBeVisible();
          wrong.push(...(await offScreen(page)).map((w) => `conversations «Export»: ${w}`));
          await page.keyboard.press("Escape");
          opened++;
        }
      }
      expect(opened, "menus were opened").toBeGreaterThan(2);
      expect(wrong).toEqual([]);
    });
  });
}

test("a menu closed by a press on the page, or by its scroll, gives its button the focus and moves nothing: the words selected stay selected, the page where it was taken", async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 800 });
  await signIn(page);
  await go(page, "conversations");
  await page.evaluate(() => {
    const words = document.createElement("p");
    words.id = "words";
    words.textContent = "Some words to select";
    words.style.cssText = "position:fixed;left:400px;bottom:20px;margin:0";
    const tall = document.createElement("div");
    tall.style.height = "3000px";
    document.querySelector("main").append(words, tall);
  });
  const [button, menu] = [page.getByRole("button", { name: "Export", exact: true }), page.locator(".row-menu:popover-open")];
  const opened = async () => {
    await button.click();
    await expect(menu).toBeVisible();
  };
  await opened();
  const { x, y, width, height } = await page.locator("#words").evaluate((el) => {
    const range = document.createRange();
    range.selectNodeContents(el);
    return range.getBoundingClientRect().toJSON();
  });
  await page.mouse.move(x + 1, y + height / 2);
  await page.mouse.down();
  await page.mouse.move(x + width - 1, y + height / 2, { steps: 5 });
  const selected = () => page.evaluate(() => getSelection().toString());
  const chosen = await selected();
  expect(chosen).toContain("words to");
  await page.mouse.up();
  await expect(menu).toHaveCount(0);
  await expect(button).toBeFocused();
  expect(await selected()).toBe(chosen);
  expect(await page.evaluate(() => scrollY)).toBe(0);
  for (const scroll of [() => page.mouse.wheel(0, 900), () => page.evaluate(() => scrollTo(0, 900))]) {
    await opened();
    await page.mouse.move(900, 600);
    await scroll();
    await expect(menu).toHaveCount(0);
    await expect(button).toBeFocused();
    await expect.poll(() => page.evaluate(() => scrollY)).toBe(900);
    await page.evaluate(() => scrollTo(0, 0));
    await expect.poll(() => page.evaluate(() => scrollY)).toBe(0);
  }
  // The page has the focus and its button is out of sight as the menu tells of its closing.
  await opened();
  await page.evaluate(
    () =>
      new Promise((done) => {
        const open = document.querySelector(".row-menu:popover-open");
        open.addEventListener("toggle", () => requestAnimationFrame(done), { once: true });
        open.hidePopover();
        document.activeElement.blur();
        scrollTo(0, 900);
      }),
  );
  await expect(button).toBeFocused();
  expect(await page.evaluate(() => scrollY)).toBe(900);
});

test("the account's menu closed by a press on the page's text gives its button the focus; a field that is pressed keeps it", async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 800 });
  await signIn(page);
  await go(page, "conversations");
  const [who, menu] = [page.locator(".side .account>.who"), page.locator(".side .account-menu")];
  const shown = page.locator("section.page:not(.pending)");
  for (const [pressed, focused] of [
    [shown.locator("h1"), who],
    [shown.getByRole("searchbox"), shown.getByRole("searchbox")],
  ]) {
    await who.click();
    await expect(menu).toBeVisible();
    await pressed.click();
    await expect(menu).toBeHidden();
    await expect(focused).toBeFocused();
  }
});

test.describe("phone", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test("an editor's categories closed by a press on its text give their button the focus; a field that is pressed keeps it", async ({ page }) => {
    await signIn(page);
    await page.goto(`/admin/#/widgets?open=${seed().widgetId}`);
    const dialog = page.locator("dialog[open]");
    const [pick, list] = [dialog.locator(".sf-pick"), dialog.locator(".sf-nav")];
    const open = async () => {
      await pick.click();
      await expect(list.getByRole("tab", { selected: true })).toBeFocused();
    };
    // On the window's title, and on the category itself where it has nothing to press.
    await open();
    await dialog.locator("h2").first().click();
    await expect(list).toBeHidden();
    await expect(pick).toBeFocused();
    await open();
    const at = await dialog.evaluate((el) => {
      const [from, to] = [el.querySelector(".sf-nav").getBoundingClientRect().bottom + 4, el.querySelector(".sf-foot")?.getBoundingClientRect().top ?? innerHeight];
      for (let y = from; y < to; y += 2)
        for (let x = 20; x < innerWidth - 20; x += 10) {
          const on = document.elementFromPoint(x, y);
          if (on?.closest("[tabindex],label,button,a,input,select,textarea,summary")?.matches(".sf-panel")) return { x, y };
        }
      return null;
    });
    expect(at, "a place in the category with nothing to press").not.toBeNull();
    await page.mouse.click(at.x, at.y);
    await expect(list).toBeHidden();
    await expect(pick).toBeFocused();
    await open();
    const field = await dialog.evaluateHandle((el) => {
      const under = (r) => r.top > el.querySelector(".sf-nav").getBoundingClientRect().bottom && r.bottom < (el.querySelector(".sf-foot")?.getBoundingClientRect().top ?? innerHeight);
      return [...el.querySelectorAll(".sf-panel:not([hidden]) :is(input:not([type=checkbox],[type=radio]),textarea,select)")].find((x) => under(x.getBoundingClientRect())) ?? null;
    });
    if (field.asElement()) {
      await field.asElement().click();
      await expect(list).toBeHidden();
      expect(await field.evaluate((el) => el === document.activeElement)).toBe(true);
    }
  });

  test("«Filters» opens under its row, over the list, which stays put, with each filter on its own line inside the margins", async ({ page }) => {
    await signIn(page);
    await go(page, "conversations");
    const filters = page.getByRole("button", { name: /^Filters/ });
    // 1.0.58: beside the search, as in the Inbox; «Export» is at the end of the title's line.
    const card = page.locator("section.page:not(.pending) .card").first();
    const before = await card.boundingBox();
    await filters.click();
    await expect(filters).toHaveAttribute("aria-expanded", "true");
    expect(await card.boundingBox(), "the list stays where it was").toEqual(before);
    const f = await filters.boundingBox();
    const search = await page.locator("section.page:not(.pending)").getByRole("searchbox").boundingBox();
    expect(Math.abs(search.y + search.height / 2 - f.y - f.height / 2), "«Filters» and the search share a row").toBeLessThan(2);
    const title = await page.locator("section.page:not(.pending) h1").boundingBox();
    const out = await page.getByRole("button", { name: "Export", exact: true }).boundingBox();
    expect(Math.abs(title.y + title.height / 2 - out.y - out.height / 2), "«Export» and the title share a line").toBeLessThan(4);
    const layout = await page.evaluate(() => {
      const panel = document.querySelector("section.page:not(.pending) .filter-panel");
      const card = document.querySelector("section.page:not(.pending) .card").getBoundingClientRect();
      const p = panel.getBoundingClientRect();
      return {
        card: { left: card.left, right: card.right },
        panel: { left: p.left, right: p.right, top: p.top },
        selects: [...panel.querySelectorAll("select")].map((s) => {
          const r = s.getBoundingClientRect();
          return { name: s.getAttribute("aria-label"), shown: s.checkVisibility(), left: r.left, right: r.right, top: r.top };
        }),
      };
    });
    expect(layout.selects.map((s) => s.name)).toContain("Last activity");
    expect(layout.panel.top, "the panel opens under the buttons").toBeGreaterThanOrEqual(f.y + f.height);
    for (const s of layout.selects) {
      expect(s.shown, `«${s.name}» is shown`).toBe(true);
      expect(Math.round(s.left), `«${s.name}» starts at the content's margin`).toBe(Math.round(layout.card.left));
      expect(Math.round(s.right), `«${s.name}» ends at the content's margin`).toBe(Math.round(layout.card.right));
    }
    const tops = layout.selects.map((s) => Math.round(s.top));
    expect(new Set(tops).size, "one filter to a line").toBe(tops.length);
  });
});
