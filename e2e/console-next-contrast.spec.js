// The new console in a Windows contrast theme (forced colours; preview at /console/, e2e/preview.js). The browser drops
// every shadow and fill there and repaints the borders, so only an outline shows where the keyboard is: Tab through the
// kit's gallery, a field's own pages and an open menu. No control has an outline without the focus, each has one with
// it, and on the screen it is a whole ring around the control (packages/ui/src/styles.css).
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
 * The share of the focused control's worst side along which the screen shows a line that is not there without the focus,
 * at 3:1 or more (WCAG 1.4.11): 1 for a whole ring, 0 for one missing, or cut off, on a side. The focus is taken away to
 * compare, and Tab goes on from there. `blank`: an empty page that reads the pictures (the console's content policy
 * does not allow it there).
 */
async function ringShown(page, blank) {
  const control = await page.evaluateHandle(() => document.activeElement);
  const box = await control.evaluate((el) => {
    el.scrollIntoView({ block: "center" });
    const { x, y, width, height } = el.getBoundingClientRect();
    return { x, y, width, height };
  });
  const clip = { x: Math.floor(box.x) - 8, y: Math.floor(box.y) - 8, width: Math.ceil(box.width) + 17, height: Math.ceil(box.height) + 17 };
  const withFocus = await page.screenshot({ clip });
  await control.evaluate((el) => el.blur());
  const without = await page.screenshot({ clip });
  return blank.evaluate(
    async ([a, b, box]) => {
      const pixels = async (png) => {
        const picture = await createImageBitmap(await (await fetch(`data:image/png;base64,${png}`)).blob());
        const ctx = new OffscreenCanvas(picture.width, picture.height).getContext("2d");
        ctx.drawImage(picture, 0, 0);
        return ctx.getImageData(0, 0, picture.width, picture.height);
      };
      const [p, q] = [await pixels(a), await pixels(b)];
      const lin = (v) => ((v /= 255) <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
      const lum = ({ data }, i) => 0.2126 * lin(data[i]) + 0.7152 * lin(data[i + 1]) + 0.0722 * lin(data[i + 2]);
      const line = (x, y) => {
        const i = (Math.floor(y) * p.width + Math.floor(x)) * 4;
        const [light, dark] = [lum(p, i), lum(q, i)].sort((m, n) => n - m);
        return (light + 0.05) / (dark + 0.05) >= 3;
      };
      // From 6 px outside each edge to 3 px inside it.
      const side = (length, at) => {
        let shown = 0;
        for (let k = 0; k < length; k++) if (Array.from({ length: 10 }, (_, d) => d - 6).some((d) => line(...at(k, d)))) shown++;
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
    [withFocus.toString("base64"), without.toString("base64"), { ...box, x: box.x - clip.x, y: box.y - clip.y }],
  );
}

test("a contrast theme: every control of the kit shows the keyboard's place, and only it", async ({ page, context }) => {
  test.setTimeout(120_000);
  const blank = await context.newPage();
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
  expect([...kinds].filter(([, shown]) => shown < 0.9), "a ring not whole on the screen").toEqual([]);
});

for (const colorScheme of ["light", "dark"]) {
  test(`a contrast theme, ${colorScheme}: the ring of the sign-in's field, a page's filters and the side menu; without one, the fields' own as before`, async ({ page, context }) => {
    const blank = await context.newPage();
    await page.emulateMedia({ forcedColors: "active", colorScheme });
    await openSignIn(page, "/console/conversations");
    await page.locator("#signin-key").focus();
    expect(await focused(page), "the sign-in's field").toMatchObject({ outlined: true });
    expect(await ringShown(page, blank), "the sign-in's field, on the screen").toBeGreaterThan(0.9);

    await settled(page, () => signIn(page, "/console/conversations"));
    expect(await outlinedAtRest(page), "outlined without the focus").toEqual([]);
    const search = page.getByRole("searchbox", { name: "Search titles and visitors" });
    const period = page.getByRole("combobox", { name: "Last activity" });
    // The first entry of the side menu too: the list it is in clips what is outside it, right above it.
    const entry = page.getByRole("link", { name: "Overview", exact: true });
    for (const [name, control] of Object.entries({ search, period, entry })) {
      await control.focus();
      expect(await focused(page), name).toMatchObject({ outlined: true });
      expect(await ringShown(page, blank), `${name}, on the screen`).toBeGreaterThan(0.9);
    }
    // A title that takes the focus for screen readers is not a control: no outline.
    await page.getByRole("heading", { level: 1 }).focus();
    expect(await focused(page), "the page's title").toMatchObject({ outlined: false });

    await page.emulateMedia({ forcedColors: "none", colorScheme });
    for (const field of [search, period]) {
      await field.focus();
      await expect.poll(() => field.evaluate((el) => [getComputedStyle(el).outlineStyle, getComputedStyle(el).boxShadow !== "none"])).toEqual(["none", true]);
    }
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
