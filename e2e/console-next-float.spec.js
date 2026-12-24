// What floats over the new console's pages, a row's tooltip and a menu (packages/ui float-surface; preview at /console/,
// e2e/preview.js), read on the screen in the kit's gallery: the page shows through it a little, evened out, and what is
// written on it keeps 4.5:1 over anything behind it, in every theme, light and dark; it is solid for a person who asks
// for less transparency, more contrast or a contrast theme. And how it comes and goes: at once on the keyboard's focus,
// away with Escape, there while the pointer is on it, not again on the focus a closed menu or panel gives back; and always the
// name of the button under the pointer, however the pointer came to it.
import { clearSignInLimits, expect, nextKeyField, seed, test } from "./helpers.js";
import { preview } from "./preview.js";

test.beforeEach(() => clearSignInLimits(preview.database));
test.use({ viewport: { width: 1366, height: 768 } });

async function enter(page, path, title) {
  await page.goto(path);
  const field = await nextKeyField(page);
  await field.fill(seed(preview.state).adminKey);
  await page.locator('form:has(#signin-key) button[type="submit"]').click();
  await expect(page.getByRole("heading", { level: 1, name: title })).toBeVisible();
}
const openGallery = (page) => enter(page, "/console/gallery", "Components");

const panel = (page, scheme) => page.locator(`section[aria-labelledby="gallery-${scheme}"]`);
const tooltip = (page) => page.locator('[data-slot="tooltip-content"]');
const menu = (page) => page.getByRole("menu");
const more = (page, scheme) => panel(page, scheme).getByRole("button", { name: "More actions for RowMenu" });
const icon = (page, scheme, name) => panel(page, scheme).locator('[data-slot="row-actions"]').getByRole("button", { name, exact: true });

/** What may lie behind: the corners of the colour space, black text on white, and a strong gradient. */
const SOLID = ["#000", "#fff", "#f00", "#0f0", "#00f", "#ff0", "#0ff", "#f0f"];
const LINES = "repeating-linear-gradient(90deg, #000 0 3px, #fff 3px 6px)";
const BEHIND = [...SOLID, LINES, "linear-gradient(90deg, #e6007e, #ffb000, #00a34c)"];

/** Fills the page under the surface with `background`, over everything else; the pointer goes through it. */
const behind = (page, background) =>
  page.evaluate((background) => {
    let el = document.querySelector("#behind");
    if (!el) {
      el = document.createElement("div");
      el.id = "behind";
      Object.assign(el.style, { position: "fixed", inset: "0", zIndex: "49", pointerEvents: "none", forcedColorAdjust: "none" });
      document.body.append(el);
    }
    el.style.background = background;
  }, background);
const nothingBehind = (page) => page.evaluate(() => document.querySelector("#behind")?.remove());

/** The surface without its words: what the screen shows inside its round corners. */
async function ground(page, surface) {
  const box = await surface.evaluate(async (el) => {
    await Promise.all(el.getAnimations().map((a) => a.finished.catch(() => {})));
    if (el.dataset.slot === "tooltip-content") el.style.webkitTextFillColor = "transparent";
    else for (const child of el.children) child.style.opacity = "0";
    const { x, y, width, height } = el.getBoundingClientRect();
    return { x, y, width, height, round: parseFloat(getComputedStyle(el).borderTopLeftRadius) };
  });
  const [x, y] = [Math.ceil(box.x + box.round), Math.ceil(box.y) + 2];
  const clip = { x, y, width: Math.floor(box.x + box.width - box.round) - x, height: Math.floor(box.y + box.height) - 2 - y };
  return (await page.screenshot({ clip, animations: "disabled" })).toString("base64");
}

/** The colours written on it, as the browser paints them: a tooltip's words; a menu's entry, its icon, a delete. */
const inks = (surface) =>
  surface.evaluate((el) => {
    const of = (e) => getComputedStyle(e).color;
    if (el.dataset.slot === "tooltip-content") return { words: of(el) };
    const plain = el.querySelector('[role="menuitem"][data-variant="default"]:not([data-highlighted])');
    return { words: of(plain), quiet: of(plain.querySelector("svg")), danger: of(el.querySelector('[role="menuitem"][data-variant="destructive"]')) };
  });

/**
 * An empty page that reads pictures (the console's content policy does not allow it in its own): `read(png, inks)` gives
 * the lowest contrast of each ink over any point of it, how far its lightest and darkest points are apart, and the
 * mean of its red, green and blue.
 */
async function reader(context) {
  const page = await context.newPage();
  await page.evaluate(() => {
    const lin = (v) => ((v /= 255) <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
    const lum = (r, g, b) => 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
    const ratio = (a, b) => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
    globalThis.read = async (png, inks) => {
      const bitmap = await createImageBitmap(await (await fetch(`data:image/png;base64,${png}`)).blob());
      const ctx = new OffscreenCanvas(bitmap.width, bitmap.height).getContext("2d");
      ctx.drawImage(bitmap, 0, 0);
      const { data } = ctx.getImageData(0, 0, bitmap.width, bitmap.height);
      let [low, high] = [1, 0];
      const sum = [0, 0, 0];
      for (let i = 0; i < data.length; i += 4) {
        const l = lum(data[i], data[i + 1], data[i + 2]);
        [low, high] = [Math.min(low, l), Math.max(high, l)];
        for (let k = 0; k < 3; k++) sum[k] += data[i + k];
      }
      const over = (ink) => {
        const l = lum(...ink.match(/[\d.]+/g).map(Number));
        return Math.min(ratio(l, low), ratio(l, high), l > low && l < high ? 1 : 21);
      };
      return { contrast: Object.fromEntries(Object.entries(inks).map(([k, v]) => [k, over(v)])), uneven: ratio(high, low), mean: sum.map((s) => (s * 4) / data.length) };
    };
  });
  return page;
}
const read = (blank, png, inks = {}) => blank.evaluate(([png, inks]) => globalThis.read(png, inks), [png, inks]);
const far = (a, b) => Math.max(...a.map((v, i) => Math.abs(v - b[i])));

/** Where a name or a menu is once it has come in. */
async function at(surface) {
  await surface.evaluate((el) => Promise.all(el.getAnimations().map((a) => a.finished.catch(() => {}))));
  return surface.boundingBox();
}

/** Opens one of the two; `close` leaves the page as it was. */
async function open(page, kind, scheme) {
  await page.mouse.move(0, 0);
  if (kind === "menu") await more(page, scheme).click();
  else await icon(page, scheme, "Delete").hover();
  const surface = kind === "menu" ? menu(page) : tooltip(page);
  await expect(surface).toBeVisible();
  return surface;
}
async function close(page) {
  await nothingBehind(page);
  await page.keyboard.press("Escape");
  await expect(menu(page)).toHaveCount(0);
  await page.mouse.move(0, 0);
  await expect(tooltip(page)).toHaveCount(0);
}

test("what is written on a tooltip and on a menu keeps 4.5:1 over anything behind, in each theme, and the page shows through evened out", async ({ page, context }) => {
  test.setTimeout(180_000);
  await openGallery(page);
  const blank = await reader(context);
  const low = [];
  for (const theme of ["m-ai-a", "institutional"]) {
    await page.getByRole("radio", { name: theme }).check();
    for (const scheme of ["light", "dark"])
      for (const kind of ["tooltip", "menu"]) {
        const at = `${theme} ${scheme} ${kind}`;
        const surface = await open(page, kind, scheme);
        const written = await inks(surface);
        expect(Object.keys(written).length, at).toBe(kind === "menu" ? 3 : 1);
        const seen = {};
        for (const background of BEHIND) {
          await behind(page, background);
          seen[background] = await read(blank, await ground(page, surface), written);
          for (const [ink, ratio] of Object.entries(seen[background].contrast)) if (ratio < 4.5) low.push(`${at}, ${ink} over ${background}: ${ratio.toFixed(2)}`);
        }
        // The page shows through, more in a tooltip than in a menu; what was black and white lines is one even tone.
        expect(far(seen["#000"].mean, seen["#fff"].mean), at).toBeGreaterThan(5);
        expect(seen[LINES].uneven, `${at}: the lines behind`).toBeLessThan(1.15);
        await close(page);
      }
  }
  expect(low).toEqual([]);
});

for (const [asked, ask] of [
  ["more contrast", (page) => page.emulateMedia({ contrast: "more" })],
  ["a contrast theme", (page) => page.emulateMedia({ forcedColors: "active" })],
  ["less transparency", async (page) => (await page.context().newCDPSession(page)).send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-transparency", value: "reduce" }] })],
])
  test(`they are solid for a person who asks for ${asked}`, async ({ page, context }) => {
    await openGallery(page);
    const blank = await reader(context);
    // Without the wish the same two grounds differ: the test sees through the surface.
    for (const wish of [null, ask]) {
      if (wish) await wish(page);
      for (const kind of ["tooltip", "menu"]) {
        const surface = await open(page, kind, "light");
        const means = [];
        for (const background of ["#000", "#fff"]) {
          await behind(page, background);
          means.push((await read(blank, await ground(page, surface))).mean);
        }
        if (wish) expect(far(...means), kind).toBeLessThan(1);
        else expect(far(...means), kind).toBeGreaterThan(5);
        await close(page);
      }
    }
  });

test("a row's name comes at once on the keyboard's focus, goes with Escape, and stays while the pointer is on it", async ({ page }) => {
  await openGallery(page);
  const sync = icon(page, "light", "Sync");
  await sync.focus();
  await page.keyboard.press("Tab");
  await expect(icon(page, "light", "Documents")).toBeFocused();
  await expect(tooltip(page)).toHaveText(/^Documents/);
  await page.keyboard.press("Escape");
  await expect(tooltip(page)).toHaveCount(0);
  await expect(icon(page, "light", "Documents")).toBeFocused();

  await sync.hover();
  await expect(tooltip(page)).toHaveText(/^Sync/);
  // Over the button, 6 px from it.
  const [button, name] = [await sync.boundingBox(), await at(tooltip(page))];
  expect(Math.abs(button.y - (name.y + name.height) - 6)).toBeLessThan(1);
  await page.mouse.move(name.x + name.width / 2, name.y + name.height / 2, { steps: 8 });
  await page.waitForTimeout(600);
  await expect(tooltip(page)).toHaveText(/^Sync/);
  await page.mouse.move(5, 5, { steps: 4 });
  await expect(tooltip(page)).toHaveCount(0);
});

/** The names shown 100 ms after the pointer has come to rest. */
const namesShown = async (page) => {
  await page.evaluate(() => new Promise((done) => setTimeout(done, 100)));
  return tooltip(page).allTextContents();
};
const middle = async (button) => {
  const { x, y, width, height } = await button.boundingBox();
  return [x + width / 2, y + height / 2];
};

test("the only name shown is that of the button under the pointer: in one jump, slowly, and back", async ({ page }) => {
  test.setTimeout(120_000);
  await openGallery(page);
  const stops = [
    ["Documents", icon(page, "light", "Documents")],
    ["Delete", icon(page, "light", "Delete")],
    ["More actions", more(page, "light")],
  ];
  const [documents, bin, others] = stops;
  await documents[1].hover();
  await expect(tooltip(page)).toHaveText("Documents");
  // In one jump, as a quick hand; and in a few steps.
  for (const steps of [1, 5])
    for (const [name, button] of [bin, documents, others, bin, others, documents]) {
      await page.mouse.move(...(await middle(button)), { steps });
      expect(await namesShown(page), `to ${name}, ${steps} steps`).toEqual([name]);
      // The next comes at once however long the pointer has been on this one.
      if (button === documents[1]) await page.waitForTimeout(600);
    }
  // Slowly, there and back: at every point the name of what is under the pointer, or none between two buttons.
  const [from, y] = await middle(documents[1]);
  const [to] = await middle(others[1]);
  const wrong = [];
  const path = Array.from({ length: Math.floor((to - from) / 4) + 1 }, (_, i) => from + i * 4);
  for (const x of [...path, ...path.toReversed()]) {
    await page.mouse.move(x, y);
    const under = await page.evaluate(([x, y]) => document.elementFromPoint(x, y)?.closest("button")?.getAttribute("aria-label") ?? null, [x, y]);
    const names = await namesShown(page);
    const right = under === null ? [] : [under.startsWith("More actions") ? "More actions" : under];
    if (JSON.stringify(names) !== JSON.stringify(right)) wrong.push(`${x - from} px: ${names} over ${under}`);
  }
  expect(wrong).toEqual([]);
  // In one jump to a place with no button.
  await page.mouse.move(5, 5);
  expect(await namesShown(page)).toEqual([]);
});

test("Escape takes a name away under a still pointer, and it does not come back until the pointer has left", async ({ page }) => {
  await openGallery(page);
  const documents = icon(page, "light", "Documents");
  await documents.scrollIntoViewIfNeeded();
  const [x, y] = await middle(documents);
  await page.mouse.move(x, y);
  await expect(tooltip(page)).toHaveText("Documents");
  await page.keyboard.press("Escape");
  expect(await namesShown(page)).toEqual([]);
  await page.mouse.move(x + 2, y + 1);
  await page.waitForTimeout(600);
  expect(await namesShown(page)).toEqual([]);
  await page.mouse.move(5, 5);
  await page.mouse.move(x, y);
  await expect(tooltip(page)).toHaveText("Documents");
});

test("a button that was pressed keeps its name away until the pointer has left it", async ({ page }) => {
  await openGallery(page);
  const sync = icon(page, "light", "Sync");
  await sync.scrollIntoViewIfNeeded();
  const [x, y] = await middle(sync);
  // Pressed as the name was about to show, and held.
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.waitForTimeout(700);
  expect(await namesShown(page)).toEqual([]);
  await page.mouse.up();
  await page.mouse.move(x + 2, y + 1);
  await page.waitForTimeout(700);
  expect(await namesShown(page)).toEqual([]);
  await page.mouse.move(5, 5);
  await page.mouse.move(x, y);
  await expect(tooltip(page)).toHaveText("Sync");
  await page.mouse.down();
  await page.mouse.up();
  await page.mouse.move(x + 2, y + 1);
  await page.waitForTimeout(700);
  expect(await namesShown(page)).toEqual([]);
});

test("a menu closed with the pointer gives the focus back without the button's name over the page", async ({ page }) => {
  await openGallery(page);
  await more(page, "light").click();
  await menu(page).getByRole("menuitem", { name: "Documents" }).click();
  await expect(menu(page)).toHaveCount(0);
  await expect(more(page, "light")).toBeFocused();
  await page.mouse.move(5, 5);
  await page.waitForTimeout(600);
  await expect(tooltip(page)).toHaveCount(0);
});

test("a menu cut by the screen scrolls, and shows a shade only where more of it is hidden", async ({ page }) => {
  await openGallery(page);
  await more(page, "light").evaluate((el) => el.scrollIntoView({ block: "center" }));
  const list = menu(page).locator("> div");
  const edges = () => list.evaluate((el) => ({ above: el.hasAttribute("data-above"), below: el.hasAttribute("data-below"), size: getComputedStyle(el).backgroundSize }));
  await more(page, "light").click();
  expect(await edges()).toMatchObject({ above: false, below: false });
  await page.keyboard.press("Escape");
  await page.setViewportSize({ width: 800, height: 220 });
  await more(page, "light").evaluate((el) => el.scrollIntoView({ block: "center" }));
  await more(page, "light").click();
  await expect.poll(edges).toMatchObject({ above: false, below: true, size: "100% 0px, 100% 12px" });
  await list.evaluate((el) => el.scrollTo(0, el.scrollHeight));
  await expect.poll(edges).toMatchObject({ above: true, below: false, size: "100% 12px, 100% 0px" });
  const [box, view] = [await at(menu(page)), page.viewportSize()];
  expect(box.y).toBeGreaterThanOrEqual(7.5);
  expect(box.y + box.height).toBeLessThanOrEqual(view.height - 7.5);
});

test("Help and its panel's Close say their names as a row's button does; one Escape still closes the panel", async ({ page }) => {
  // The bar at the top, and the panel beside the page.
  await page.setViewportSize({ width: 820, height: 800 });
  await enter(page, "/console/knowledge", "Knowledge");
  const help = page.locator("header").getByRole("button", { name: "Help", exact: true });
  const side = page.getByRole("complementary", { name: "Help" });
  const shut = side.getByRole("button", { name: "Close", exact: true });
  await help.hover();
  await expect(tooltip(page)).toHaveText("Help");
  for (const twice of ["title", "aria-describedby"]) await expect(help).not.toHaveAttribute(twice);
  await help.click();
  await expect(side.getByLabel("Your question")).toBeFocused();
  await expect(tooltip(page)).toHaveCount(0);
  await shut.hover();
  await expect(tooltip(page)).toHaveText("Close");
  for (const twice of ["title", "aria-describedby"]) await expect(shut).not.toHaveAttribute(twice);
  await page.mouse.move(400, 500);
  await expect(tooltip(page)).toHaveCount(0);
  // Back past the topics and the questions to start from.
  await expect(side.getByText("All topics", { exact: true })).toBeVisible();
  for (let i = 0; i < 6 && !(await shut.evaluate((el) => el === document.activeElement)); i++) await page.keyboard.press("Shift+Tab");
  await expect(shut).toBeFocused();
  await expect(tooltip(page)).toHaveText("Close");
  await page.keyboard.press("Escape");
  await expect(side).toBeHidden();
  // The page gives the focus back: the name does not come over it, until the keyboard reaches the button again.
  await expect(help).toBeFocused();
  await page.waitForTimeout(600);
  await expect(tooltip(page)).toHaveCount(0);
  await page.keyboard.press("Tab");
  await page.keyboard.press("Shift+Tab");
  await expect(help).toBeFocused();
  await expect(tooltip(page)).toHaveText("Help");
});

test("the box of a chart's day has the menu's surface, and its words read over the chart, in each theme", async ({ page, context }) => {
  test.setTimeout(120_000);
  await openGallery(page);
  const blank = await reader(context);
  const look = (surface) =>
    surface.evaluate((el) => {
      const { backgroundColor, backdropFilter, borderTopColor, borderTopWidth, boxShadow, color } = getComputedStyle(el);
      return { backgroundColor, backdropFilter, borderTopColor, borderTopWidth, boxShadow, color };
    });
  for (const theme of ["m-ai-a", "institutional"]) {
    await page.getByRole("radio", { name: theme }).check();
    for (const scheme of ["light", "dark"]) {
      const at = `${theme} ${scheme}`;
      const menuLook = await look(await open(page, "menu", scheme));
      expect(menuLook.backdropFilter, at).toContain("blur");
      await close(page);
      const chart = panel(page, scheme).locator('[data-slot="trend-chart"] [role="group"]').first();
      await chart.focus();
      const box = chart.locator('[data-slot="trend-tip"]');
      await expect(box).toBeVisible();
      expect(await look(box), at).toEqual(menuLook);
      const { contrast } = await read(blank, await ground(page, box), { words: menuLook.color });
      expect(contrast.words, at).toBeGreaterThanOrEqual(4.5);
      await chart.blur();
      await expect(box).toHaveCount(0);
    }
  }
});
