// What floats over the console's pages (1.0.56): the name over an icon (lib/tip.js) and a row's menu (look.css --float).
// The name behaves as a tooltip should (WCAG 1.4.13): a moment under the pointer, at once on the next icon and on keyboard
// focus, reachable with the pointer, gone with Escape, a press or a scroll, never cut by a table or a dialog, never between
// the pointer and the row above. A menu, whose words are chosen from, is solid (1.0.60: a line of the page read through it);
// the name lets the page through, blurred, and both keep 4.5:1 over black and over white in every theme, read on the screen;
// who asks for less transparency, for more contrast or for the system's own colours gets a solid name too.
import { expect, fromSources, openPage, seed, signIn, test } from "./helpers.js";

const PAGE = "section.page:not(.pending)";
const firstRow = (page) => page.locator(`${PAGE} tbody>tr`).first();
const act = (page, name) => firstRow(page).getByRole("button", { name, exact: true });
const tip = (page) => page.locator(".tip:popover-open");

/** Whether nothing is drawn over the box of `el`: its own elements are found at its left, middle and right. */
const onTop = (locator) =>
  locator.evaluate((el) => {
    const r = el.getBoundingClientRect();
    return [0.1, 0.5, 0.9].every((x) => el.contains(document.elementFromPoint(r.left + r.width * x, r.top + r.height / 2)));
  });

for (const [width, height] of [
  [1366, 768],
  [1526, 790],
]) {
  test.describe(`${width} px`, () => {
    test.use({ viewport: { width, height } });

    test("an icon's name waits under the pointer, is at once on the next one, stays while pointed at and goes with Escape, a press and a scroll", async ({ page }) => {
      await signIn(page);
      await openPage(page, "assistants");
      const [edit, history, remove] = ["Edit", "History", "Delete"].map((name) => act(page, name));
      await page.mouse.move(2, 2);
      await edit.hover();
      await page.waitForTimeout(120);
      await expect(tip(page), "not while the pointer only passes").toHaveCount(0);
      await expect(tip(page)).toHaveText("Edit");
      // Over its button, centred on it, inside the window.
      const [t, b] = [await tip(page).boundingBox(), await edit.boundingBox()];
      expect(t.y + t.height).toBeLessThanOrEqual(b.y);
      expect(b.y - t.y - t.height).toBeLessThanOrEqual(8);
      expect(Math.abs(t.x + t.width / 2 - b.x - b.width / 2)).toBeLessThanOrEqual(1);
      // The next ones: no wait. Read in the same frame as the move ends, long before the first wait would be over.
      await page.evaluate(() => {
        window.seen = [];
        document.addEventListener("pointerover", () => requestAnimationFrame(() => window.seen.push(document.querySelector(".tip:popover-open")?.textContent)), true);
      });
      await history.hover();
      await expect.poll(() => page.evaluate(() => window.seen.at(-1))).toBe("History");
      await remove.hover();
      await expect.poll(() => page.evaluate(() => window.seen.at(-1))).toBe("Delete");
      // The pointer goes onto the name: it stays.
      const at = await tip(page).boundingBox();
      await page.mouse.move(at.x + at.width / 2, at.y + at.height / 2, { steps: 4 });
      await page.waitForTimeout(400);
      await expect(tip(page)).toHaveText("Delete");
      await page.keyboard.press("Escape");
      await expect(tip(page)).toHaveCount(0);
      // A press: what it opens is what counts, not its name.
      await page.mouse.move(2, 2);
      await history.hover();
      await expect(tip(page)).toHaveText("History");
      await page.mouse.down();
      await expect(tip(page)).toHaveCount(0);
      await page.mouse.move(2, 2);
      await page.mouse.up();
      // A scroll moves the button away from under it.
      await history.hover();
      await expect(tip(page)).toHaveText("History");
      await page.evaluate(() => document.dispatchEvent(new Event("scroll")));
      await expect(tip(page)).toHaveCount(0);
    });

    test("with the keyboard an icon's name shows at once, whole, over everything, until Escape or the next button", async ({ page }) => {
      await signIn(page);
      await openPage(page, "assistants");
      await act(page, "History").focus();
      await page.keyboard.press("Shift+Tab");
      await expect(act(page, "Edit")).toBeFocused();
      await expect(tip(page)).toHaveText("Edit");
      await expect.poll(() => tip(page).evaluate((el) => getComputedStyle(el).opacity)).toBe("1");
      expect(await onTop(tip(page))).toBe(true);
      // The name is the button's own for a screen reader, not said twice.
      await expect(tip(page)).toHaveAttribute("aria-hidden", "true");
      await expect(act(page, "Edit")).toHaveAccessibleName("Edit");
      await page.keyboard.press("Escape");
      await expect(tip(page)).toHaveCount(0);
      await expect(act(page, "Edit")).toBeFocused();
      await page.keyboard.press("Tab");
      await expect(tip(page)).toHaveText("History");
      expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
    });
  });
}

test("the name never stands between the pointer and the row above: that row's icon shows its own and takes the press", async ({ page }) => {
  await page.setViewportSize({ width: 1526, height: 790 });
  const headers = { authorization: `Bearer ${seed().adminKey}` };
  const made = [];
  try {
    for (const url of ["https://hooks.example.com/one", "https://hooks.example.com/two"]) {
      const res = await page.request.post("/v1/admin/webhooks", { headers, data: { url, events: ["handoff.requested"] } });
      expect(res.ok()).toBe(true);
      made.push((await res.json()).webhook.id);
    }
    await signIn(page);
    await openPage(page, "webhooks");
    const rows = page.locator(`${PAGE} tbody>tr`);
    const [above, below] = [0, 1].map((n) => rows.nth(n).getByRole("button", { name: "Edit", exact: true }));
    const url = (await rows.nth(0).textContent()).match(/https:\S+?\/(?:one|two)/)[0];
    const middle = async (el) => { const b = await el.boundingBox(); return [b.x + b.width / 2, b.y + b.height / 2]; };
    await page.mouse.move(2, 2);
    await page.mouse.move(...(await middle(below)));
    await expect(tip(page)).toHaveText("Edit");
    // One-line rows: the name of the second row's icon lies over the first row's.
    const [name, icon] = [await tip(page).boundingBox(), await above.boundingBox()];
    expect(name.y, "the rows are close enough for this test").toBeLessThan(icon.y + icon.height);
    await page.mouse.move(...(await middle(above)), { steps: 12 });
    await expect.poll(async () => { const t = await tip(page).boundingBox(); return !!t && t.y + t.height <= icon.y; }, "its own name, over it").toBe(true);
    expect(await above.evaluate((el) => el.matches(":hover"))).toBe(true);
    await page.mouse.down();
    await page.mouse.up();
    await expect(page.getByRole("dialog").getByRole("textbox").first()).toHaveValue(url);
  } finally {
    for (const id of made) await page.request.delete(`/v1/admin/webhooks/${id}`, { headers });
  }
});

test("with the keyboard, an icon the page scrolls to keeps its name, over it", async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  await signIn(page);
  await openPage(page, "assistants");
  const [edit, history] = ["Edit", "History"].map((name) => act(page, name));
  // A window that ends above the row: the keyboard comes back to the row's first icon and the page scrolls to it.
  await page.setViewportSize({ width: 1366, height: Math.floor((await edit.boundingBox()).y) - 10 });
  await history.evaluate((el) => el.focus({ preventScroll: true }));
  const before = await page.evaluate(() => scrollY);
  await page.keyboard.press("Shift+Tab");
  await expect(edit).toBeFocused();
  await expect.poll(() => page.evaluate(() => scrollY), "the page scrolled").toBeGreaterThan(before);
  await page.waitForTimeout(600);
  await expect(tip(page)).toHaveText("Edit");
  const [t, b] = [await tip(page).boundingBox(), await edit.boundingBox()];
  expect(Math.abs(t.x + t.width / 2 - b.x - b.width / 2)).toBeLessThanOrEqual(1);
  expect(Math.min(Math.abs(b.y - t.y - t.height), Math.abs(t.y - b.y - b.height))).toBeLessThanOrEqual(8);
});

test("in a dialog that scrolls, an icon's name is over the dialog's foot and head, inside the window", async ({ page }) => {
  await page.setViewportSize({ width: 1526, height: 790 });
  await fromSources(page);
  await signIn(page);
  await openPage(page, "webhooks");
  await page.locator(PAGE).getByRole("button", { name: "New webhook" }).first().click();
  const dialog = page.getByRole("dialog", { name: "New webhook" });
  await dialog.evaluate(async (dlg) => {
    const { rowAction } = await import("/admin/lib/ui.js");
    dlg.querySelector(".dlg-body").prepend(rowAction("edit", "A name long enough to be wider than what is left beside it"));
  });
  const button = dialog.getByRole("button", { name: /^A name long enough/ });
  await button.hover();
  await expect(tip(page)).toHaveText(/^A name long enough/);
  await expect.poll(() => tip(page).evaluate((el) => getComputedStyle(el).opacity)).toBe("1");
  expect(await tip(page).evaluate((el) => !!el.closest("dialog"))).toBe(true);
  expect(await onTop(tip(page))).toBe(true);
  const box = await tip(page).boundingBox();
  expect(box.x).toBeGreaterThanOrEqual(8);
  expect(box.x + box.width).toBeLessThanOrEqual(1526 - 8);
});

/** An empty page that reads pictures (the console's content policy does not allow it in the console's own). */
async function reader(context) {
  const page = await context.newPage();
  await page.evaluate(() => {
    globalThis.average = async (png) => {
      const bitmap = await createImageBitmap(await (await fetch(`data:image/png;base64,${png}`)).blob());
      const ctx = new OffscreenCanvas(bitmap.width, bitmap.height).getContext("2d");
      ctx.drawImage(bitmap, 0, 0);
      const { data } = ctx.getImageData(0, 0, bitmap.width, bitmap.height);
      const sum = [0, 0, 0];
      for (let i = 0; i < data.length; i += 4) for (const c of [0, 1, 2]) sum[c] += data[i + c];
      return sum.map((v) => v / (data.length / 4));
    };
  });
  return page;
}

const luminance = (rgb) => rgb.map((v) => ((v /= 255) <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)).reduce((s, v, i) => s + v * [0.2126, 0.7152, 0.0722][i], 0);
const contrast = (a, b) => {
  const [low, high] = [luminance(a), luminance(b)].sort((x, y) => x - y);
  return (high + 0.05) / (low + 0.05);
};

test("the name and the menu are read over anything: 4.5:1 over black and over white, in every theme, light and dark", async ({ page, context }) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 1526, height: 790 });
  await signIn(page);
  await openPage(page, "widgets");
  const blank = await reader(context);
  await page.bringToFront();
  const more = firstRow(page).getByRole("button", { name: /^More actions for / });
  const low = [];
  let seen = 0;
  for (const theme of ["", "institutional"])
    for (const mode of ["light", "dark"]) {
      await page.evaluate(([look, light]) => {
        const root = document.documentElement;
        root.dataset.theme = light;
        if (look) root.dataset.consoleTheme = look;
        else delete root.dataset.consoleTheme;
      }, [theme, mode]);
      for (const back of ["#000", "#fff"]) {
        for (const what of [".tip", ".row-menu"]) {
          await page.evaluate((color) => {
            document.querySelector(".behind")?.remove();
            // Drawn over the page, under the top layer.
            const cover = Object.assign(document.createElement("div"), { className: "behind" });
            Object.assign(cover.style, { position: "fixed", inset: 0, background: color, zIndex: 9999, pointerEvents: "none" });
            document.body.append(cover);
          }, back);
          if (what === ".tip") {
            await more.focus();
            await page.keyboard.press("Shift+Tab");
            await page.keyboard.press("Tab");
          } else await more.evaluate((b) => b.click());
          const box = page.locator(`${what}:popover-open`);
          await expect(box).toBeVisible();
          await box.evaluate((el) => Promise.all(el.getAnimations().map((a) => a.finished.catch(() => {}))));
          const texts = await box.evaluate((el) => {
            const rgb = (c) => {
              const cx = new OffscreenCanvas(1, 1).getContext("2d");
              cx.fillStyle = c;
              cx.fillRect(0, 0, 1, 1);
              return [...cx.getImageData(0, 0, 1, 1).data].slice(0, 3);
            };
            const parts = el.matches(".tip") ? [el] : [...el.querySelectorAll('[role="menuitem"]')];
            return parts.map((p) => ({ text: p.textContent, color: rgb(getComputedStyle(p).color) }));
          });
          // Its ground without the text and the icons.
          const style = await page.addStyleTag({ content: ".tip,.row-menu,.row-menu *{color:transparent!important;stroke:transparent!important;outline-color:transparent!important}.row-menu-item{background:none!important}" });
          const r = await box.boundingBox();
          const ground = await blank.evaluate((png) => globalThis.average(png), (await page.screenshot({ clip: { x: r.x + 4, y: r.y + r.height / 2 - 6, width: r.width - 8, height: 12 } })).toString("base64"));
          await style.evaluate((el) => el.remove());
          for (const t of texts) {
            seen++;
            const c = contrast(t.color, ground);
            if (c < 4.5) low.push(`${theme || "default"} ${mode}, ${what} «${t.text}» over ${back}: ${c.toFixed(2)}`);
          }
          await page.keyboard.press("Escape");
          await expect(box).toHaveCount(0);
        }
      }
    }
  await page.evaluate(() => document.querySelector(".behind")?.remove());
  expect(seen).toBeGreaterThanOrEqual(4 * 2 * 4);
  expect(low).toEqual([]);
});

for (const [what, media, name] of [
  ["nothing", {}, "through"],
  ["more contrast", { contrast: "more" }, "solid"],
  ["the system's own colours", { forcedColors: "active" }, "solid"],
])
  test(`with ${what} asked for, a menu is solid and an icon's name is ${name === "solid" ? "solid too" : "not"}`, async ({ page }) => {
    await page.emulateMedia(media);
    await page.setViewportSize({ width: 1526, height: 790 });
    await signIn(page);
    await openPage(page, "widgets");
    const more = firstRow(page).getByRole("button", { name: /^More actions for / });
    await more.click();
    const menu = page.locator(".row-menu:popover-open");
    await expect(menu).toBeVisible();
    // The ground's opacity as it is painted, however the colour is written.
    const look = (surface) =>
      surface.evaluate((el) => {
        const s = getComputedStyle(el);
        const cx = new OffscreenCanvas(1, 1).getContext("2d");
        cx.fillStyle = s.backgroundColor;
        cx.fillRect(0, 0, 1, 1);
        return { filter: s.backdropFilter === "none" ? "none" : "blur", solid: cx.getImageData(0, 0, 1, 1).data[3] === 255 };
      });
    expect(await look(menu)).toEqual({ filter: "none", solid: true });
    await page.keyboard.press("Escape");
    await expect(menu).toHaveCount(0);
    await page.mouse.move(2, 2);
    await firstRow(page).getByRole("button", { name: "Edit", exact: true }).hover();
    await expect(tip(page)).toBeVisible();
    expect(await look(tip(page))).toEqual(name === "solid" ? { filter: "none", solid: true } : { filter: "blur", solid: false });
  });

test("with a dialog open the page darkens up to its right edge, light and dark", async ({ page, context }) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  await signIn(page);
  await openPage(page, "webhooks");
  await page.locator(PAGE).getByRole("button", { name: "New webhook" }).first().click();
  await expect(page.getByRole("dialog", { name: "New webhook" })).toBeVisible();
  const read = await reader(context);
  for (const colorScheme of ["light", "dark"]) {
    await page.emulateMedia({ colorScheme });
    await page.waitForTimeout(300);
    // The last 8 px are the room kept for the scroll bar, which no backdrop covers; beside them, the page under the veil.
    const strip = async (x) => read.evaluate((png) => globalThis.average(png), (await page.screenshot({ clip: { x, y: 600, width: 8, height: 100 } })).toString("base64"));
    const [edge, beside] = [await strip(1366 - 8), await strip(1366 - 34)];
    for (const c of [0, 1, 2]) expect(Math.abs(edge[c] - beside[c]), `${colorScheme}: ${edge} beside ${beside}`).toBeLessThan(12);
  }
});
