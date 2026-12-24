// The new console in a Windows contrast theme (forced colours; preview at /console/, e2e/preview.js). The browser drops
// every shadow and fill there and repaints the borders (packages/ui/src/styles.css). So only an outline shows where the
// keyboard is: Tab through the kit's gallery, a field's own pages and an open menu; no control has an outline without the
// focus, each has one with it, and on the screen it is a whole ring around the control. And what a fill or a colour said
// is said another way: what is on or chosen, the shape of a button, of a bar and of a box over the page, the lines, words
// and rings of a chart; read on the screen, with the console's own light or dark the same as the contrast theme's and the
// opposite.
import { clearSignInLimits, expect, nextKeyField, seed, settled, test } from "./helpers.js";
import { preview } from "./preview.js";

test.beforeEach(() => clearSignInLimits(preview.database));
test.use({ viewport: { width: 1366, height: 768 } });

async function signIn(page, path) {
  const field = page.locator("#signin-key");
  await openSignIn(page, path);
  await field.fill(seed(preview.state).adminKey);
  // With a click: no key is pressed until a test does.
  await page.locator('form:has(#signin-key) button[type="submit"]').click();
  await expect(field).toBeHidden();
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
}

async function openSignIn(page, path) {
  await page.goto(path);
  await expect(await nextKeyField(page)).toBeVisible();
}

/** The controls on the page outlined without the focus: each would look like the place of the keyboard. */
const outlinedAtRest = (page) =>
  page.evaluate(() =>
    [...document.querySelectorAll('a[href], button, input, select, textarea, summary, [tabindex], [role^="menuitem"]')]
      .filter((el) => el !== document.activeElement && el.checkVisibility() && getComputedStyle(el).outlineStyle !== "none")
      .map((el) => `${el.dataset.slot ?? el.localName} «${(el.getAttribute("aria-label") ?? el.textContent).trim().slice(0, 40)}»`),
  );

/** The focused control, its transitions ended: its kind in the kit and whether it has an outline; null when none has the focus. */
const focused = (page) =>
  page.evaluate(async () => {
    const el = document.activeElement;
    if (el === document.body) return null;
    await Promise.all(el.getAnimations().map((a) => a.finished.catch(() => {})));
    const s = getComputedStyle(el);
    return {
      kind: el.dataset.sidebar ?? el.dataset.slot ?? el.localName,
      name: (el.getAttribute("aria-label") ?? el.labels?.[0]?.textContent ?? el.textContent).trim().slice(0, 40),
      outlined: s.outlineStyle === "solid" && parseFloat(s.outlineWidth) >= 2,
    };
  });

/**
 * An empty page that reads pictures (the console's content policy does not allow it in the console's own): `picture(png)`
 * gives the luminance of each point (undefined outside it), `contrast(a, b)` the contrast of two of them, `apart(a, b)`
 * whether it reaches 3:1 (WCAG 1.4.11), `ground(picture)` the most common one.
 */
async function reader(context) {
  const page = await context.newPage();
  await page.evaluate(() => {
    const lin = (v) => ((v /= 255) <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
    globalThis.picture = async (png) => {
      const bitmap = await createImageBitmap(await (await fetch(`data:image/png;base64,${png}`)).blob());
      const { width, height } = bitmap;
      const ctx = new OffscreenCanvas(width, height).getContext("2d");
      ctx.drawImage(bitmap, 0, 0);
      const { data } = ctx.getImageData(0, 0, width, height);
      const lums = Array.from({ length: width * height }, (_, i) => 0.2126 * lin(data[i * 4]) + 0.7152 * lin(data[i * 4 + 1]) + 0.0722 * lin(data[i * 4 + 2]));
      return { width, height, lums, at: (x, y) => (x < 0 || y < 0 || x >= width || y >= height ? undefined : lums[Math.floor(y) * width + Math.floor(x)]) };
    };
    globalThis.contrast = (a, b) => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
    globalThis.apart = (a, b) => globalThis.contrast(a, b) >= 3;
    globalThis.ground = ({ lums }) => {
      const count = new Map();
      for (const l of lums) count.set(l, (count.get(l) ?? 0) + 1);
      return [...count].reduce((most, one) => (one[1] > most[1] ? one : most))[0];
    };
  });
  return page;
}

const png = async (target, options) => (await target.screenshot({ animations: "disabled", ...options })).toString("base64");

/**
 * The share of a control's worst side along which the screen shows a line that is not there after `undo`: 0 for a ring or
 * a border missing, or cut off, on a side; for a whole one 1, or a little less where round corners take the ends of a
 * side. The line stands out from what is outside it, and a `ring` from what is inside it too: one in the page's colour at
 * the edge of a fill only makes the fill look smaller. Where the window ends, a line on its edge has nothing outside it.
 */
async function sidesShown(page, blank, control, undo, { ring = false, scroll = true } = {}) {
  const box = await control.evaluate(async (el, scroll) => {
    if (scroll) el.scrollIntoView({ block: "center" });
    // A box that opens grows and slides into its place.
    await Promise.all(el.getAnimations().map((a) => a.finished.catch(() => {})));
    const { x, y, width, height } = el.getBoundingClientRect();
    return { x, y, width, height };
  }, scroll);
  const [x, y] = [Math.max(0, Math.floor(box.x) - 8), Math.max(0, Math.floor(box.y) - 8)];
  const clip = { x, y, width: Math.ceil(box.x + box.width) + 8 - x, height: Math.ceil(box.y + box.height) + 8 - y };
  const shown = await png(page, { clip });
  await control.evaluate(undo);
  return blank.evaluate(
    async ([a, b, box, ring]) => {
      const { picture, apart } = globalThis;
      const [p, q] = [await picture(a), await picture(b)];
      // From 6 px outside each edge to 10 px inside it.
      const depths = Array.from({ length: 17 }, (_, i) => i - 6);
      const side = (length, at) => {
        let shown = 0;
        for (let k = 0; k < length; k++) {
          const [now, then] = [p, q].map((picture) => depths.map((d) => picture.at(...at(k, d))));
          if (now.some((tone, i) => apart(tone, then[i]) && now.slice(0, i).some((t) => t === undefined || apart(t, tone)) && (!ring || now.slice(i + 1).some((t) => apart(t, tone))))) shown++;
        }
        return shown / length;
      };
      const [right, bottom] = [box.x + box.width - 1, box.y + box.height - 1];
      return Math.min(
        side(Math.floor(box.width), (k, d) => [box.x + k, box.y + d]),
        side(Math.floor(box.width), (k, d) => [box.x + k, bottom - d]),
        side(Math.floor(box.height), (k, d) => [box.x + d, box.y + k]),
        side(Math.floor(box.height), (k, d) => [right - d, box.y + k]),
      );
    },
    [shown, await png(page, { clip }), { ...box, x: box.x - clip.x, y: box.y - clip.y }, ring],
  );
}

/** A ring drawn inside a side menu's entry, 26 px tall, has its round corners inside too: 18 px of each short side. */
const WHOLE = 0.65;

/** The ring of the focused control. The focus is taken away to compare, and Tab goes on from there. */
const ringShown = async (page, blank) => sidesShown(page, blank, await page.evaluateHandle(() => document.activeElement), (el) => el.blur(), { ring: true });

/**
 * What is drawn along the middle of a mark or a bar, or along a chart's line: the share of it that stands out from the
 * page, and the gaps between the parts that do.
 */
async function drawn(page, blank, mark) {
  const points = await mark.evaluate((el) => {
    el.scrollIntoView({ block: "center" });
    const { x, y, width, height } = el.getBoundingClientRect();
    if (!(el instanceof SVGPathElement)) return Array.from({ length: Math.ceil(width) }, (_, k) => [x + k, y + height / 2]);
    const onScreen = el.getScreenCTM();
    return Array.from({ length: Math.floor(el.getTotalLength()) }, (_, k) => {
      const at = el.getPointAtLength(k).matrixTransform(onScreen);
      return [at.x, at.y];
    });
  });
  return blank.evaluate(
    async ([a, points]) => {
      const { picture, apart, ground } = globalThis;
      const p = await picture(a);
      const paper = ground(p);
      const ink = points.map(([x, y]) => (apart(p.at(x, y), paper) ? "x" : " ")).join("");
      return { share: ink.replaceAll(" ", "").length / ink.length, gaps: ink.trim().split(/ +/).length - 1 };
    },
    [await png(page), points],
  );
}

/**
 * How far each of `marks` stands out from what is behind it: along its longer side, point after point, the most contrast
 * across it between the screen and the screen without the marks (1: nothing shows).
 */
async function against(page, blank, marks) {
  const boxes = await marks.evaluateAll((els) =>
    els.map((el) => {
      const { x, y, width, height } = el.getBoundingClientRect();
      return { x, y, width, height };
    }),
  );
  const shown = await png(page);
  const show = (visibility) => marks.evaluateAll((els, visibility) => els.forEach((el) => (el.style.visibility = visibility)), visibility);
  await show("hidden");
  const without = await png(page);
  await show("");
  return blank.evaluate(
    async ([a, b, boxes]) => {
      const { picture, contrast } = globalThis;
      const [p, q] = [await picture(a), await picture(b)];
      return boxes.map(({ x, y, width, height }) => {
        const level = width >= height;
        // Two points more on each side: a hairline's own box has no thickness, and a drawing is painted from a whole pixel on.
        const across = Array.from({ length: Math.ceil(level ? height : width) + 5 }, (_, d) => d - 2);
        return Array.from({ length: Math.floor(level ? width : height) }, (_, k) =>
          Math.max(...across.map((d) => (level ? [x + k, y + d] : [x + d, y + k])).filter((at) => p.at(...at) !== undefined).map((at) => contrast(p.at(...at), q.at(...at)))),
        );
      });
    },
    [shown, without, boxes],
  );
}

/** A share's ring, read round its circle: the part of it that stands out from the page, and the part that is thick. */
async function round(page, blank, ring) {
  const box = await ring.evaluate((el) => {
    el.scrollIntoView({ block: "center" });
    const { x, y, width } = el.getBoundingClientRect();
    return { x: x + width / 2, y: y + width / 2, width };
  });
  return blank.evaluate(
    async ([a, { x, y, width }]) => {
      const { picture, apart, ground } = globalThis;
      const p = await picture(a);
      const paper = ground(p);
      // The drawing is 48 wide, its circle 21 from the middle: thin it ends at 22, thick at 24.
      const share = (r) => Array.from({ length: 180 }, (_, k) => (k * Math.PI) / 90).filter((t) => apart(p.at(x + (r * width * Math.sin(t)) / 48, y - (r * width * Math.cos(t)) / 48), paper)).length / 180;
      return { drawn: share(21), thick: share(23) };
    },
    [await png(page), box],
  );
}

/** What does not read of the drawings in `part` of a page: the small lines, the rings (`shares`: what each says) and the trend. */
async function unreadDrawings(page, blank, part, shares) {
  const unread = [];
  const small = part.locator('[data-slot="sparkline"]');
  await expect(small).toHaveCount(2);
  for (const i of [0, 1]) {
    const line = await drawn(page, blank, small.nth(i).locator('path[fill="none"]'));
    if (line.share < 0.9 || line.gaps) unread.push(`small line ${i}: ${line.share.toFixed(2)} drawn, ${line.gaps} gaps`);
    const { gaps } = await drawn(page, blank, small.nth(i).locator("circle"));
    if (gaps !== 1) unread.push(`the last point of small line ${i} is not hollow`);
  }
  const rings = part.locator('[data-slot="progress-ring"]');
  await expect(rings).toHaveCount(shares.length);
  for (const [i, share] of shares.entries()) {
    const { drawn, thick } = await round(page, blank, rings.nth(i));
    // The round ends reach a little further. Of nothing there is no thick part: a point or two of the 180 may still be the
    // thin circle's edge, rounded to a whole pixel (the smallest thick part, a round end alone, takes five or more).
    if (drawn < 0.95 || thick - share > 0.06 || (share ? thick < share : thick > 0.02)) unread.push(`the ring of ${share}: ${drawn.toFixed(2)} drawn, ${thick.toFixed(2)} thick`);
  }

  const chart = part.locator('[data-slot="trend-chart"] [role="group"]');
  await chart.evaluate((el) => el.scrollIntoView({ block: "center" }));
  /** The counts and the dates: their strongest point, as small text needs (WCAG 1.4.3). */
  const words = async (when) => {
    const texts = chart.locator("svg text:not(.invisible)");
    const names = await texts.allTextContents();
    for (const [i, points] of (await against(page, blank, texts)).entries()) if (Math.max(...points) < 4.5) unread.push(`«${names[i]}»${when}: ${Math.max(...points).toFixed(1)}:1`);
  };
  await words("");
  // The grid: whole lines, so none is taken for the second series, and faint.
  for (const [i, points] of (await against(page, blank, chart.locator("svg line"))).entries()) {
    const [there, most] = [points.filter((c) => c > 1.2).length / points.length, Math.max(...points)];
    if (there < 0.8 || most >= 3) unread.push(`grid line ${i}: ${there.toFixed(2)} drawn, up to ${most.toFixed(1)}:1`);
  }
  // The day being read, marked on the keyboard's focus: its date, its line and its two points.
  await chart.focus();
  await expect(chart.locator("svg circle")).toHaveCount(2);
  await words(", its day marked");
  const [points] = await against(page, blank, chart.locator("svg line").last());
  const there = points.filter((c) => c >= 3).length / points.length;
  if (there < 0.75) unread.push(`the marked day's line: ${there.toFixed(2)} drawn`);
  for (const i of [0, 1]) {
    const { gaps } = await drawn(page, blank, chart.locator("svg circle").nth(i));
    if (gaps !== 1) unread.push(`point ${i} of the marked day is not hollow`);
  }
  await chart.blur();
  return unread;
}

/** What does not show, as one whole dot, of the dots before the words of the status labels. */
async function unreadDots(page, blank, dots) {
  const unread = [];
  for (const dot of await dots.all()) {
    const { share, gaps } = await drawn(page, blank, dot);
    if (share < 0.7 || gaps) unread.push(`the dot of «${await dot.locator("xpath=..").textContent()}»: ${share.toFixed(2)} drawn`);
  }
  return unread;
}

/** The gallery's light and dark panels, each under a light and under a dark contrast theme: the person's choice of one does not follow the other. */
async function* panels(page) {
  await page.mouse.move(0, 0);
  for (const colorScheme of ["light", "dark"]) {
    await page.emulateMedia({ forcedColors: "active", colorScheme });
    for (const name of ["Light", "Dark"]) yield { panel: page.getByRole("region", { name, exact: true }), where: `${name} panel, ${colorScheme} contrast theme` };
  }
}

/**
 * A page with the console's own light, then dark, chosen, each under a light and under a dark contrast theme. `here` is
 * something only that page shows: without a session the console shows its sign-in at any address.
 */
async function* choices(page, path, here) {
  await page.mouse.move(0, 0);
  for (const own of ["light", "dark"]) {
    await page.emulateMedia({ forcedColors: "none" });
    // Chosen before the console starts, from a page of the same address without it.
    await page.goto("/healthz");
    await page.evaluate((own) => localStorage.setItem("m-ai-a-console-theme", own), own);
    await page.goto(path);
    await expect(here).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.classList.contains("dark")), "the console's own choice").toBe(own === "dark");
    for (const colorScheme of ["light", "dark"]) {
      await page.emulateMedia({ forcedColors: "active", colorScheme });
      yield `${own} console, ${colorScheme} contrast theme`;
    }
  }
}

/**
 * Two pictures of a control, on and off: how much of it is light in one and dark in the other, and how much of the first
 * is words or marks on its fill.
 */
const onAndOff = (blank, one, other) =>
  blank.evaluate(
    async (pngs) => {
      const { picture, apart, ground } = globalThis;
      const [p, q] = [await picture(pngs[0]), await picture(pngs[1])];
      const [width, height] = [Math.min(p.width, q.width), Math.min(p.height, q.height)];
      let told = 0;
      for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) if (apart(p.at(x, y), q.at(x, y))) told++;
      const fill = ground(p);
      return { told: told / (width * height), ink: p.lums.filter((l) => apart(l, fill)).length / p.lums.length };
    },
    [one, other],
  );

test("a contrast theme: every control of the kit shows the keyboard's place, and only it", async ({ page, context }) => {
  test.setTimeout(120_000);
  const blank = await reader(context);
  await page.emulateMedia({ forcedColors: "active" });
  await signIn(page, "/console/gallery");
  expect(await outlinedAtRest(page), "outlined without the focus").toEqual([]);

  // From the page's first control, one stop after the other, until none is left (or the first comes round again); the
  // first control of each kind is read on the screen too.
  const first = "Back to the console";
  await page.getByRole("link", { name: first }).focus();
  const kinds = new Map();
  const without = [];
  for (;;) {
    await page.keyboard.press("Tab");
    const stop = await focused(page);
    if (!stop || stop.name === first) break;
    if (!stop.outlined) without.push(`${stop.kind} «${stop.name}»`);
    if (!kinds.has(stop.kind)) kinds.set(stop.kind, await ringShown(page, blank));
  }
  expect(without, "no outline with the focus").toEqual([]);
  const reached = [...kinds.keys()];
  for (const kind of ["input", "textarea", "native-select", "checkbox", "switch", "radio-group-item", "toggle", "toggle-group-item", "tabs-trigger", "button", "menu-button"])
    expect(reached, "the walk reached every kind of control").toContain(kind);
  expect([...kinds].filter(([, shown]) => shown < WHOLE), "a ring not whole on the screen").toEqual([]);
});

for (const colorScheme of ["light", "dark"]) {
  test(`a contrast theme, ${colorScheme}: the ring of the sign-in's field, a page's filters and the side menu; without one, the fields' own as before`, async ({ page, context }) => {
    const blank = await reader(context);
    await page.emulateMedia({ forcedColors: "active", colorScheme });
    await openSignIn(page, "/console/conversations");
    await page.locator("#signin-key").focus();
    expect(await focused(page), "the sign-in's field").toMatchObject({ outlined: true });
    expect(await ringShown(page, blank), "the sign-in's field, on the screen").toBeGreaterThan(WHOLE);

    await settled(page, () => signIn(page, "/console/conversations"));
    expect(await outlinedAtRest(page), "outlined without the focus").toEqual([]);
    const search = page.getByRole("searchbox", { name: "Search titles and visitors" });
    const period = page.getByRole("combobox", { name: "Last activity" });
    // The first entry of the side menu too: the list it is in clips what is outside it, right above it.
    const entry = page.getByRole("link", { name: "Overview", exact: true });
    for (const [name, control] of Object.entries({ search, period, entry })) {
      await control.focus();
      expect(await focused(page), name).toMatchObject({ outlined: true });
      expect(await ringShown(page, blank), `${name}, on the screen`).toBeGreaterThan(WHOLE);
    }

    await page.emulateMedia({ forcedColors: "none", colorScheme });
    for (const field of [search, period]) {
      await field.focus();
      await expect.poll(() => field.evaluate((el) => [getComputedStyle(el).outlineStyle, getComputedStyle(el).boxShadow !== "none"])).toEqual(["none", true]);
    }

    // From the menu to another page with the keyboard: its title takes the focus for screen readers. It is no control: no outline.
    await page.emulateMedia({ forcedColors: "active", colorScheme });
    await entry.focus();
    await page.keyboard.press("Enter");
    const title = page.getByRole("heading", { level: 1, name: "Overview" });
    await expect(title).toBeFocused();
    expect(await title.evaluate((el) => el.matches(":focus-visible")), "the title has the keyboard's focus").toBe(true);
    expect(await focused(page), "the page's title").toMatchObject({ outlined: false });
  });
}

test("a contrast theme: of an open menu, only the entry with the focus is outlined, under the pointer and by the arrow keys", async ({ page }) => {
  await page.emulateMedia({ forcedColors: "active" });
  await signIn(page, "/console/gallery");
  const opener = page.getByRole("button", { name: "DropdownMenu" }).first();
  const entries = page.getByRole("menu").locator('[role^="menuitem"]');
  // The outline is drawn inside the entry: the menu clips what is outside it.
  const outlined = () =>
    entries.evaluateAll((els) =>
      els.flatMap((el, i) => {
        const s = getComputedStyle(el);
        return s.outlineStyle === "none" ? [] : [`${i}, ${s.outlineWidth} at ${s.outlineOffset}`];
      }),
    );

  // The pointer gives an entry the focus; until a key is pressed the browser does not call it the keyboard's (:focus-visible).
  await opener.click();
  await entries.nth(2).hover();
  await expect(entries.nth(2)).toBeFocused();
  expect(await outlined()).toEqual(["2, 2px at -2px"]);

  await page.keyboard.press("ArrowDown");
  await expect(entries.nth(3)).toBeFocused();
  expect(await outlined()).toEqual(["3, 2px at -2px"]);
  await page.keyboard.press("Home");
  await expect(entries.nth(0)).toBeFocused();
  expect(await outlined()).toEqual(["0, 2px at -2px"]);
});

test("a contrast theme: what is on, pressed, chosen or open reads without telling colours apart", async ({ page, context }) => {
  test.setTimeout(120_000);
  const blank = await reader(context);
  await signIn(page, "/console/gallery");
  // Each control on and off, and the least part of it that is light in one and dark in the other: a mark in a tick box
  // and a radio, a switch's groove and knob, the whole fill of the others.
  const states = {
    checkbox: ["checked", "unchecked", 0.03],
    "radio-group-item": ["checked", "unchecked", 0.1],
    switch: ["checked", "unchecked", 0.2],
    toggle: ["on", "off", 0.5],
    "toggle-group-item": ["on", "off", 0.5],
    "tabs-trigger": ["active", "inactive", 0.5],
    "sidebar-menu-button": ["true", "false", 0.5],
  };
  const unread = [];
  for await (const { panel, where } of panels(page))
    for (const [slot, [on, off, least]] of Object.entries(states)) {
      const [one, other] = [on, off].map((state) => panel.locator(`[data-slot="${slot}"][data-${slot === "sidebar-menu-button" ? "active" : "state"}="${state}"]`).first());
      const { told, ink } = await onAndOff(blank, await png(one), await png(other));
      if (told < least) unread.push(`${slot}, ${where}: ${told.toFixed(2)} of it tells on from off`);
      // A mark's fill, a radio's dot, is not in the brand's colour, which may be close to the contrast theme's ground.
      const marks = await one.evaluate((el) => [...el.querySelectorAll("svg, svg *")].map((c) => getComputedStyle(c)).filter((s) => s.fill !== "none" && s.fill !== s.color).map((s) => s.fill));
      if (marks.length) unread.push(`${slot}, ${where}: a mark filled with ${marks}`);
      if (least < 0.5) continue;
      // On the fill, the words and icons themselves: not hidden, not on a plate of their own, not in the brand's colours.
      if (ink < 0.02 || ink > 0.25) unread.push(`${slot}, ${where}: ${ink.toFixed(2)} of it is words`);
      const own = await one.evaluate((el) => [...el.querySelectorAll("*")].filter((c) => getComputedStyle(c).color !== getComputedStyle(el).color).map((c) => c.localName));
      if (own.length) unread.push(`${slot}, ${where}: ${own} in a colour of their own`);
    }
  expect(unread).toEqual([]);
});

test("a contrast theme: a password's «Show» reads as pressed", async ({ page, context }) => {
  test.setTimeout(120_000);
  const blank = await reader(context);
  // On the sign-in step of the gallery.
  const show = page.getByRole("button", { name: "Show password" });
  const unread = [];
  await signIn(page, "/console/gallery");
  for await (const where of choices(page, "/console/gallery/sign-in?screen=signin&poweredByName=Gallery", page.locator(".signin-powered", { hasText: "Gallery" }))) {
    const off = await png(show);
    await show.click();
    await expect(show).toHaveAttribute("aria-pressed", "true");
    const { told, ink } = await onAndOff(blank, await png(show), off);
    if (told < 0.5 || ink < 0.02 || ink > 0.25) unread.push(`${where}: ${told.toFixed(2)} of it tells pressed from not, ${ink.toFixed(2)} of it is words`);
    await show.click();
    await expect(show).toHaveAttribute("aria-pressed", "false");
  }
  expect(unread).toEqual([]);
});

test("a contrast theme: a filled button and a switch's knob keep their shape, a button that is plain text stays so", async ({ page, context }) => {
  test.setTimeout(120_000);
  const blank = await reader(context);
  await signIn(page, "/console/gallery");
  const wrong = [];
  for await (const { panel, where } of panels(page))
    for (const [selector, shaped] of [
      ...["default", "secondary", "destructive", "outline"].map((variant) => [`button[data-variant="${variant}"]`, true]),
      ...["checked", "unchecked"].map((state) => [`[data-slot="switch-thumb"][data-state="${state}"]`, true]),
      ...["ghost", "link", "quiet"].map((variant) => [`button[data-variant="${variant}"]`, false]),
    ]) {
      const one = panel.locator(selector).first();
      const shown = await sidesShown(page, blank, one, (el) => (el.style.visibility = "hidden"));
      await one.evaluate((el) => (el.style.visibility = ""));
      // Less than the whole side: its ends are round.
      if (shaped ? shown < 0.5 : shown > 0.1) wrong.push(`${selector}, ${where}: ${shown.toFixed(2)} of its worst side`);
      // On the fill the knob is solid: an edge in another colour would be close to the fill's.
      if (selector.endsWith('"checked"]')) {
        const [edge, knob] = await one.evaluate((el) => [getComputedStyle(el).borderTopColor, getComputedStyle(el).backgroundColor]);
        if (edge !== knob) wrong.push(`${selector}, ${where}: an edge in ${edge} around ${knob}`);
      }
    }
  expect(wrong).toEqual([]);
});

test("a contrast theme: a trend's lines, and the marks that name them, are told apart by their shape", async ({ page, context }) => {
  test.setTimeout(120_000);
  const blank = await reader(context);
  await signIn(page, "/console/gallery");
  const wrong = [];
  for await (const { panel, where } of panels(page)) {
    const mark = panel.locator('[data-slot="trend-legend"] [data-slot="series-mark"] > span');
    const line = panel.locator('[data-slot="trend-chart"] svg path[fill="none"]');
    for (const [name, one, whole] of [["the first mark", mark.nth(0), true], ["the first line", line.nth(0), true], ["the second mark", mark.nth(1), false], ["the second line", line.nth(1), false]]) {
      const { share, gaps } = await drawn(page, blank, one);
      if (whole ? share < 0.9 || gaps : share < 0.3 || share > 0.9 || !gaps) wrong.push(`${name}, ${where}: ${share.toFixed(2)} drawn, ${gaps} gaps`);
    }
    // No page has a period of one day, whose two values are dots, or the side menu's line between two parts.
    const [ink, paper, ...said] = await panel.evaluate((panel) => {
      const svg = panel.querySelector('[data-slot="trend-chart"] svg');
      const sheet = panel.appendChild(document.createElement("i"));
      sheet.style.cssText = "color: CanvasText; background-color: Canvas";
      const line = panel.appendChild(document.createElement("hr"));
      line.dataset.sidebar = "separator";
      const dots = [1, 2].map(() => svg.appendChild(document.createElementNS(svg.namespaceURI, "circle")));
      dots.forEach((dot, i) => dot.setAttribute("class", `fill-chart-${i + 1}`));
      const [on, first, second, between] = [sheet, ...dots, line].map((el) => getComputedStyle(el));
      const colours = [on.color, on.backgroundColor, first.fill, second.fill, second.stroke, second.strokeWidth, between.backgroundColor];
      for (const el of [sheet, line, ...dots]) el.remove();
      return colours;
    });
    if (said.join() !== [ink, paper, ink, "2px", ink].join()) wrong.push(`${where}: a one-day chart's dots and the side menu's line: ${said.join(", ")}`);
  }
  expect(wrong).toEqual([]);
});

test("a contrast theme: a chart's words, grid, small lines and rings, and a label's dot, read in the kit's light and dark", async ({ page, context }) => {
  test.setTimeout(180_000);
  const blank = await reader(context);
  const wrong = [];
  await signIn(page, "/console/gallery");
  for await (const { panel, where } of panels(page)) {
    const dots = panel.locator('[data-slot="badge-dot"]').filter({ visible: true });
    await expect(dots.first()).toBeVisible();
    for (const what of [...(await unreadDrawings(page, blank, panel, [0.87, 0.04, 0, 0.62])), ...(await unreadDots(page, blank, dots))]) wrong.push(`${where}: ${what}`);
  }
  expect(wrong).toEqual([]);
});

test("a contrast theme: Overview's charts and link buttons, and a running widget's dot, read in the console's light and dark", async ({ page, context }) => {
  test.setTimeout(180_000);
  const blank = await reader(context);
  const wrong = [];
  // A week with figures and with visitors waiting for a person: the way to them is a link that looks like a button. None of
  // twelve ratings is a helpful one: a ring of nothing (under ten ratings there is no ring).
  await page.route("**/v1/admin/overview?*", async (route) => {
    const response = await route.fetch();
    const { current, daily, attention, ...rest } = await response.json();
    const figures = { conversations: 120, engaged: 100, resolved: 80, questions: 100, unanswered: 3, handoffs: 9, feedbackUp: 0, feedbackDown: 12 };
    const days = daily.map((day, i) => ({ ...day, conversations: [12, 18, 15, 22, 9, 25, 19][i % 7], handoffs: [2, 1, 3, 2, 1, 2, 3][i % 7] }));
    await route.fulfill({ response, json: { ...rest, current: { ...current, ...figures }, daily: days, attention: { ...attention, waitingHandoffs: 2 } } });
  });
  await page.route("**/v1/admin/models", async (route) => {
    const response = await route.fetch();
    const either = ({ deployments: [first], ...model }) => ({ ...model, deployments: [{ ...first, available: true }, { ...first, id: "second", available: false }] });
    await route.fulfill({ response, json: (await response.json()).map(either) });
  });
  // The sign-in page's has no id.
  const main = page.locator("main#main");
  await signIn(page, "/console/overview");
  // Whether a model is set up is in a word, not in its badge's colour alone, which goes in a contrast theme.
  await page.getByText("Model types", { exact: true }).click();
  const models = main.locator('details:has(summary:text-is("Model types")) [data-slot="badge"]').filter({ visible: true });
  await expect(models.first()).toBeVisible();
  const said = await models.evaluateAll((all) => all.map((el) => [...el.childNodes].filter((n) => !n.classList?.contains("sr-only")).map((n) => n.textContent).join("").includes("not configured")));
  expect(said).toEqual(said.map((_, i) => i % 2 === 1));
  for await (const where of choices(page, "/console/overview?days=7", main.getByRole("heading", { level: 1 }))) {
    for (const what of await unreadDrawings(page, blank, main, [0.8, 0.03, 0])) wrong.push(`Overview, ${where}: ${what}`);
    const link = page.getByRole("link", { name: "Go to the requests" });
    const shown = await sidesShown(page, blank, link, (el) => (el.style.opacity = "0"));
    await link.evaluate((el) => (el.style.opacity = ""));
    if (shown < 0.5) wrong.push(`Overview, ${where}: «Go to the requests» has ${shown.toFixed(2)} of a button's edge`);
  }

  // The widgets' own page: each says whether it is running.
  await page.route("**/v1/admin/widgets", async (route) => {
    const response = await route.fetch();
    await route.fulfill({ response, json: (await response.json()).map((widget) => ({ ...widget, paused: null })) });
  });
  for await (const where of choices(page, "/console/widgets", main.getByRole("heading", { level: 1 }))) {
    const dot = main.locator('[data-slot="badge"]').filter({ hasText: "Running", visible: true }).first().locator("> span");
    await expect(dot).toBeVisible();
    for (const what of await unreadDots(page, blank, dot)) wrong.push(`Widgets, ${where}: ${what}`);
  }
  expect(wrong).toEqual([]);
});

test("a contrast theme: a tooltip and the box of a chart's day have an edge", async ({ page, context }) => {
  test.setTimeout(120_000);
  const blank = await reader(context);
  await signIn(page, "/console/gallery");
  // A tooltip opens on the keyboard's focus only, not on one given back after a press.
  await page.keyboard.press("Tab");
  const wrong = [];
  for await (const { panel, where } of panels(page))
    // Each opens on the keyboard's focus.
    for (const [name, opener, box] of [
      ["the tooltip", panel.getByRole("button", { name: "Tooltip", exact: true }), panel.locator('[data-slot="tooltip-content"]')],
      ["the day's box", panel.getByRole("group", { name: /^TrendChart/ }), panel.locator('[data-slot="trend-chart"] div[aria-hidden="true"]')],
    ]) {
      // A scroll closes a tooltip, and is announced at the next frame.
      await opener.evaluate(async (el) => {
        el.scrollIntoView({ block: "center" });
        await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
      });
      await opener.focus();
      await expect(box).toBeVisible();
      const shown = await sidesShown(page, blank, box, (el) => (el.style.visibility = "hidden"), { scroll: false });
      if (shown < 0.6) wrong.push(`${name}, ${where}: ${shown.toFixed(2)} of its worst side`);
    }
  expect(wrong).toEqual([]);
});

test("a contrast theme: on the side menu folded to its icons, its edge reads at rest and in use, and so does a person's state", async ({ page, context }) => {
  test.setTimeout(120_000);
  const blank = await reader(context);
  const wrong = [];
  // Someone who is away for visitors: beside the icons only the dot on their picture says it.
  await page.route("**/v1/admin/me", async (route) => {
    const response = await route.fetch();
    return response.ok() ? route.fulfill({ response, json: { ...(await response.json()), type: "user", name: "Example person", email: "person@example.org" } }) : route.fulfill({ response });
  });
  await page.route("**/v1/admin/me/presence", (route) => route.fulfill({ json: { answers: true, away: true, awaySince: "2026-01-01T09:00:00.000Z" } }));
  const dot = page.locator('[data-slot="sidebar"] [data-slot="state-dot"]');
  const edge = page.getByRole("separator", { name: "Menu width" });
  /** The grip and the line along the edge, and the contrast theme's colours for one at rest and one in use. */
  const seen = () =>
    edge.evaluate(async (el) => {
      const sheet = document.body.appendChild(document.createElement("i"));
      sheet.style.cssText = "forced-color-adjust: none; color: ButtonBorder; background-color: Highlight";
      for (let i = 0; i < 2; i++) await new Promise(requestAnimationFrame);
      await Promise.all(el.parentElement.getAnimations({ subtree: true }).map((a) => a.finished.catch(() => {})));
      const { color: rest, backgroundColor: use } = getComputedStyle(sheet);
      sheet.remove();
      const [grip, line] = [el, el.parentElement].map((one) => getComputedStyle(one, "::before").backgroundColor);
      return { grip, line, rest, use };
    });
  const pulled = (on) => page.evaluate((on) => document.documentElement.toggleAttribute("data-pulling", on), on);
  const reached = async () => {
    await dot.locator("xpath=ancestor::button").focus();
    await page.keyboard.press("Tab");
    await expect(edge).toBeFocused();
  };
  await signIn(page, "/console/widgets");
  await page.locator('[data-slot="sidebar-fold"]').click();
  for await (const where of choices(page, "/console/widgets", dot)) {
    for (const what of await unreadDots(page, blank, dot)) wrong.push(`the person's state, ${where}: ${what}`);
    const at = await seen();
    if (at.grip !== at.rest) wrong.push(`the edge at rest, ${where}: its grip is ${at.grip}, not ${at.rest}`);
    for (const [how, on, off] of [
      ["pulled", () => pulled(true), () => pulled(false)],
      ["under the pointer", () => edge.hover(), () => page.mouse.move(700, 0)],
      ["with the keyboard on it", reached, () => edge.blur()],
    ]) {
      await on();
      const { grip, line, use } = await seen();
      if (grip !== use || line !== use) wrong.push(`the edge ${how}, ${where}: its grip is ${grip} and its line ${line}, not ${use}`);
      await off();
    }
  }
  expect(wrong).toEqual([]);
});

test("a contrast theme: an icon reads as the words beside it, and the line between two groups shows", async ({ page, context }) => {
  test.setTimeout(180_000);
  const blank = await reader(context);
  const wrong = [];
  // Everywhere an icon is in the colour of the element it is in; a chart's drawings have their own test.
  const strange = (part) =>
    part.evaluate((el) =>
      [...el.querySelectorAll("svg")]
        .filter((icon) => icon.checkVisibility() && !icon.closest('[data-slot="trend-chart"], [data-slot="sparkline"], [data-slot="progress-ring"]'))
        .filter((icon) => getComputedStyle(icon).color !== getComputedStyle(icon.parentElement).color)
        .map((icon) => `${icon.closest("[data-slot]")?.dataset.slot}: ${icon.getAttribute("class")}`),
    );
  // The sign-in page has a style sheet of its own, and in it the language menu's icons.
  for await (const where of choices(page, "/console/", page.locator('.signin-page [data-variant="field"] svg').first())) {
    for (const icon of await strange(page.locator("body"))) wrong.push(`the sign-in page, ${where}: ${icon} keeps a colour of its own`);
  }
  await signIn(page, "/console/gallery");
  for await (const { panel, where } of panels(page)) {
    for (const icon of await strange(page.locator("body"))) wrong.push(`${where}: ${icon} keeps a colour of its own`);
    const parts = panel.locator('[data-slot="separator"]');
    await parts.first().scrollIntoViewIfNeeded();
    const [across] = await against(page, blank, parts.first());
    if (Math.min(...across) < 3) wrong.push(`${where}: the line between two parts ${Math.min(...across).toFixed(1)}:1`);
    // A menu with groups, and a row's, whose last entry deletes: its icon is red elsewhere.
    for (const [name, sort] of [["DropdownMenu", '[data-slot="dropdown-menu-separator"]'], ["More actions for RowMenu", '[data-variant="destructive"] svg']]) {
      await panel.getByRole("button", { name, exact: true }).focus();
      await page.keyboard.press("Enter");
      const menu = page.locator('[data-slot="dropdown-menu-content"]');
      await expect(menu).toBeVisible();
      await menu.evaluate((el) => Promise.all(el.getAnimations({ subtree: true }).map((a) => a.finished.catch(() => {}))));
      await expect(menu.locator(sort).first(), name).toBeVisible();
      for (const icon of await strange(menu)) wrong.push(`${where}: in ${name}'s menu ${icon} keeps a colour of its own`);
      const icons = await against(page, blank, menu.locator("svg"));
      const lines = await against(page, blank, menu.locator('[data-slot="dropdown-menu-separator"]'));
      if (!icons.length) wrong.push(`${where}: no icon in ${name}'s menu`);
      for (const [i, points] of icons.entries()) if (Math.max(...points) < 4.5) wrong.push(`${where}: icon ${i} of ${name}'s menu ${Math.max(...points).toFixed(1)}:1`);
      for (const [i, points] of lines.entries()) if (Math.min(...points) < 3) wrong.push(`${where}: line ${i} of ${name}'s menu ${Math.min(...points).toFixed(1)}:1`);
      await page.keyboard.press("Escape");
      await expect(menu).toHaveCount(0);
    }
  }
  expect(wrong).toEqual([]);
});

test("a contrast theme: a menu, a tooltip and the box of a chart's day have an edge and a solid ground, whatever their surface is elsewhere", async ({ page, context }) => {
  test.setTimeout(120_000);
  const blank = await reader(context);
  await signIn(page, "/console/gallery");
  const wrong = [];
  for await (const { panel, where } of panels(page))
    for (const [name, opener, key, slot] of [
      ["the tooltip", panel.getByRole("button", { name: "Tooltip", exact: true }), null, "tooltip-content"],
      ["the menu", panel.getByRole("button", { name: "DropdownMenu", exact: true }), "Enter", "dropdown-menu-content"],
      ["the menu in a menu", panel.getByRole("button", { name: "DropdownMenu", exact: true }), "Enter", "dropdown-menu-sub-content"],
      ["the day's box", panel.locator('[data-slot="trend-chart"] [role="group"]'), null, "trend-tip"],
    ]) {
      const box = panel.locator(`[data-slot="${slot}"]`);
      // A tooltip opens on the keyboard's focus only, and not on the one the page gives back after Escape.
      await page.keyboard.press("Tab");
      // A scroll closes a tooltip, and is announced at the next frame.
      await opener.evaluate(async (el) => {
        el.scrollIntoView({ block: "center" });
        await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
      });
      await opener.focus();
      if (key) await page.keyboard.press(key);
      if (slot === "dropdown-menu-sub-content") {
        await expect(panel.getByRole("menuitem").first()).toBeFocused();
        await page.keyboard.press("End");
        await expect(panel.locator('[data-slot="dropdown-menu-sub-trigger"]')).toBeFocused();
        await page.keyboard.press("ArrowRight");
      }
      await expect(box).toBeVisible();
      // Without the surface its classes give it: what is left is said by its name in the kit alone.
      const [ground, paper] = await box.evaluate((el) => {
        el.className = el.className.split(" ").filter((name) => !/^(bg-|border|shadow|backdrop-|float-)/.test(name)).join(" ");
        const sheet = document.body.appendChild(document.createElement("i"));
        sheet.style.backgroundColor = "Canvas";
        const colours = [el, sheet].map((one) => getComputedStyle(one).backgroundColor);
        sheet.remove();
        return colours;
      });
      if (ground !== paper) wrong.push(`${name}, ${where}: its ground is ${ground}, the page's ${paper}`);
      const shown = await sidesShown(page, blank, box, (el) => (el.style.opacity = "0"), { scroll: false });
      if (shown < 0.6) wrong.push(`${name}, ${where}: ${shown.toFixed(2)} of its worst side`);
      await page.keyboard.press("Escape");
      await opener.blur();
      await expect(box).toHaveCount(0);
    }
  expect(wrong).toEqual([]);
});

test("a contrast theme: a bar shows its share, in Insights and in the provider's list of customers", async ({ page, context }) => {
  test.setTimeout(120_000);
  const blank = await reader(context);
  const now = new Date().toISOString();
  await page.route("**/v1/admin/insights?*", async (route) => {
    const response = await route.fetch();
    const topQuestions = [8, 2].map((count) => ({ question: `Question asked ${count} times`, count, lastAskedAt: now }));
    await route.fulfill({ response, json: { ...(await response.json()), quotesWithheld: false, topQuestions } });
  });
  const wrong = [];
  /** `shares`: what each bar of the page says, from the first one. */
  const read = async (where, shares) => {
    // A table is in the page a second time, hidden, as the cards of a narrow page.
    const bars = page.locator(':has(> [style*="--bar"])').filter({ visible: true });
    await expect(bars).toHaveCount(shares.length);
    for (const colorScheme of ["light", "dark"]) {
      await page.emulateMedia({ forcedColors: "active", colorScheme });
      for (const [i, says] of shares.entries()) {
        const { share, gaps } = await drawn(page, blank, bars.nth(i));
        // Solid up to its share, then empty up to the frame's end.
        if (Math.abs(share - says) > 0.06 || gaps !== (says < 1 ? 1 : 0)) wrong.push(`${where}, ${colorScheme}: ${share.toFixed(2)} drawn of ${says}, ${gaps} gaps`);
      }
    }
  };
  await signIn(page, "/console/insights?days=7");
  await read("Insights", [1, 0.25]);

  // The provider's console, from the platform API's answers (console-next-platform.spec.js).
  const customer = {
    id: "ten_e2e_bar", name: "Example customer", externalId: null, status: "active", metadata: {}, createdAt: now, updatedAt: now, suspendedAt: null, suspensionReason: null, deletion: null, dailyTokenCeiling: null, management: "status_only",
    usage: { conversations: 10, inputTokens: 1000, outputTokens: 100 },
    health: {
      lastConversationAt: now, lastSignInAt: now, people: { active: 1, owners: 1, ownersWithoutSecondFactor: 0 }, sites: { total: 1, paused: 0, notReady: 0, blockingSteps: 0 }, tokensToday: 180_000, budgetUsedToday: 0.36, sitesOverBudget: 0,
      failingSources: { count: 0, since: null }, handoffsWaiting: 0, computedAt: now,
    },
  };
  await page.route("**/v1/admin/me", async (route) => {
    const response = await route.fetch();
    return response.ok() ? route.fulfill({ response, json: { ...(await response.json()), type: "operator" } }) : route.fulfill({ response });
  });
  await page.route("**/v1/platform/**", (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith("/me")) return route.fulfill({ json: { kind: "operator", id: "usr_e2e_bar", name: "Example operator", email: "operator@example.org", role: "viewer", permissions: ["platform:tenants.read"], organization: { id: "ten_platform", name: "Example provider" } } });
    return path.endsWith("/tenants") ? route.fulfill({ json: { items: [customer], nextCursor: null } }) : route.fallback();
  });
  await page.goto("/console/platform?view=list");
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await read("the provider's customers", [0.36]);
  expect(wrong).toEqual([]);
});
