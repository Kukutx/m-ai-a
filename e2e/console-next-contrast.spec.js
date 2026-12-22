// The new console in a Windows contrast theme (forced colours; preview at /console/, e2e/preview.js). The browser drops
// every shadow and fill there and repaints the borders (packages/ui/src/styles.css). So only an outline shows where the
// keyboard is: Tab through the kit's gallery, a field's own pages and an open menu; no control has an outline without the
// focus, each has one with it, and on the screen it is a whole ring around the control. And what a fill or a colour said
// is said another way: what is on or chosen, the shape of a button, of a bar and of a box over the page, the lines of a
// chart; read on the screen.
import { clearSignInLimits, expect, seed, settled, test } from "./helpers.js";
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
  const field = page.locator("#signin-key");
  const keyWay = page.getByRole("button", { name: "Sign in with the admin key" });
  // A fresh database has no password yet: the admin key is the first way in; otherwise it is one click away.
  await expect(field.or(keyWay).first()).toBeVisible();
  if (!(await field.isVisible())) await keyWay.click();
  await expect(field).toBeVisible();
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
 * gives the luminance of each point (undefined outside it), `apart(a, b)` whether two of them reach 3:1 (WCAG 1.4.11),
 * `ground(picture)` the most common one.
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
    globalThis.apart = (a, b) => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05) >= 3;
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

/** A ring drawn inside a side menu's entry, 32 px tall, has its round corners inside too: about 26 px of each short side. */
const WHOLE = 0.7;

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

/** The gallery's light and dark panels, each under a light and under a dark contrast theme: the person's choice of one does not follow the other. */
async function* panels(page) {
  await page.mouse.move(0, 0);
  for (const colorScheme of ["light", "dark"]) {
    await page.emulateMedia({ forcedColors: "active", colorScheme });
    for (const name of ["Light", "Dark"]) yield { panel: page.getByRole("region", { name, exact: true }), where: `${name} panel, ${colorScheme} contrast theme` };
  }
}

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
      const { told, ink } = await blank.evaluate(
        async (pngs) => {
          const { picture, apart, ground } = globalThis;
          const [p, q] = [await picture(pngs[0]), await picture(pngs[1])];
          const [width, height] = [Math.min(p.width, q.width), Math.min(p.height, q.height)];
          let told = 0;
          for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) if (apart(p.at(x, y), q.at(x, y))) told++;
          const fill = ground(p);
          return { told: told / (width * height), ink: p.lums.filter((l) => apart(l, fill)).length / p.lums.length };
        },
        [await png(one), await png(other)],
      );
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

test("a contrast theme: a filled button and a switch's knob keep their shape, a button that is plain text stays so", async ({ page, context }) => {
  test.setTimeout(120_000);
  const blank = await reader(context);
  await signIn(page, "/console/gallery");
  const wrong = [];
  for await (const { panel, where } of panels(page))
    for (const [selector, shaped] of [
      ...["default", "secondary", "destructive", "outline"].map((variant) => [`button[data-variant="${variant}"]`, true]),
      ...["checked", "unchecked"].map((state) => [`[data-slot="switch-thumb"][data-state="${state}"]`, true]),
      ['button[data-variant="ghost"]', false],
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
    const mark = panel.locator('[data-slot="trend-legend"] li > span');
    const line = panel.locator('[data-slot="trend-chart"] svg path[fill="none"]');
    for (const [name, one, whole] of [["the first mark", mark.nth(0), true], ["the first line", line.nth(0), true], ["the second mark", mark.nth(1), false], ["the second line", line.nth(1), false]]) {
      const { share, gaps } = await drawn(page, blank, one);
      if (whole ? share < 0.9 || gaps : share < 0.3 || share > 0.9 || !gaps) wrong.push(`${name}, ${where}: ${share.toFixed(2)} drawn, ${gaps} gaps`);
    }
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
  await signIn(page, "/console/platform?view=list");
  await read("the provider's customers", [0.36]);
  expect(wrong).toEqual([]);
});
