// The side menu of either console beside a long page: where its parts are in the window at the page's top, middle and end,
// and whether anything moves by itself.
import { expect } from "./helpers.js";

/** Where the parts are, in each console. */
export const CLASSIC = { side: ".side", entries: ".side .nav .nav-item", card: ".side .account > .who", role: ".side .who .role", lang: "m-ai-a-admin-lang", box: "#app > .layout", main: "main" };
export const APP = {
  side: '[data-slot="sidebar-inner"]',
  entries: '[data-slot="sidebar-container"] nav a',
  card: '[data-slot="sidebar-footer"] button',
  role: '[data-slot="sidebar-footer"] button [dir="auto"] >> nth=0',
  lang: "m-ai-a-console-lang",
  box: ".cf-box",
  main: "main",
};

/** Makes the page 2400 px longer, so it scrolls at every window size. */
export const longPage = (page, { main }) =>
  page.locator(main).last().evaluate((el) => {
    const tail = document.createElement("div");
    tail.style.height = "2400px";
    el.append(tail);
  });

/** Scrolls the page to a part of its length (0 its top, 1 its end), the menu left as it is, and measures the menu. */
export async function menuAt(page, where, part) {
  await page.evaluate((p) => scrollTo(0, (document.documentElement.scrollHeight - innerHeight) * p), part);
  return page.evaluate(async (at) => {
    for (let i = 0; i < 3; i++) await new Promise(requestAnimationFrame);
    const side = document.querySelector(at.side);
    const rect = (el) => el.getBoundingClientRect();
    const box = document.querySelector(at.box);
    const [s, c] = [rect(side), rect(document.querySelector(at.card))];
    // Down to where the menu has to reach: the window's bottom, or the end of the box that holds it.
    const foot = Math.min(innerHeight, box ? rect(box).bottom : innerHeight);
    const entries = [...document.querySelectorAll(at.entries)];
    // An entry in sight that something else covers.
    const covered = entries.filter((el) => {
      const r = rect(el);
      const [x, y] = [r.left + r.width / 2, r.top + r.height / 2];
      if (y < Math.max(0, s.top) || y > Math.min(foot, s.bottom)) return false;
      return !el.contains(document.elementFromPoint(x, y));
    });
    return {
      // Empty between the menu's bottom and where it has to reach, and between the card and the menu's bottom.
      gap: foot - s.bottom,
      underCard: s.bottom - c.bottom,
      cardInside: c.top >= Math.max(0, s.top) && c.bottom <= foot,
      covered: covered.map((el) => el.textContent.trim()),
      entriesInside: entries.every((el) => rect(el).bottom <= foot),
      firstEntry: rect(entries[0]).top,
      /** By how much the menu is taller than its box, and how far it has scrolled by itself. */
      over: side.scrollHeight - side.clientHeight,
      scrolled: side.scrollTop,
      // Parts of the menu that scroll by themselves.
      inner: [...side.querySelectorAll("*")].filter((el) => el.scrollHeight > el.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(el).overflowY)).length,
    };
  }, where);
}

/** Nothing of the menu moves by itself: its parts' places over 60 frames, at the page's top and with the band half gone. */
export async function expectStill(page, where) {
  for (const y of [0, 41]) {
    const places = await page.evaluate(
      async ([at, top]) => {
        scrollTo(0, top);
        for (let i = 0; i < 3; i++) await new Promise(requestAnimationFrame);
        const seen = new Set();
        for (let i = 0; i < 60; i++) {
          await new Promise(requestAnimationFrame);
          seen.add([at.side, at.card, `${at.entries}[aria-current="page"]`].map((s) => Object.values(document.querySelector(s).getBoundingClientRect().toJSON()).join()).join("|"));
        }
        return [...seen];
      },
      [where, y],
    );
    expect(places, `scrolled ${y} px`).toHaveLength(1);
  }
}

/**
 * The menu is one piece at this window size. `fits`: with the page at its middle and its end everything in it is in sight,
 * without scrolling the menu.
 */
export async function expectOnePiece(page, where, { fits, label }) {
  for (const [name, part] of [["top", 0], ["middle", 0.5], ["end", 1]]) {
    const at = await menuAt(page, where, part);
    const said = `${label}, the page at its ${name}: ${JSON.stringify(at)}`;
    expect(at.inner, said).toBe(0);
    expect(at.covered, said).toEqual([]);
    expect(at.scrolled, said).toBe(0);
    if (name === "top") continue;
    // No empty strip under the menu, nor under the card in it.
    expect(Math.abs(at.gap), said).toBeLessThanOrEqual(1.5);
    if (!fits) continue;
    expect(at.over, said).toBeLessThanOrEqual(1);
    expect(at.cardInside, said).toBe(true);
    expect(at.entriesInside, said).toBe(true);
    // (At the page's end the frame's footer takes the window's bottom, and the menu's top has moved on with the page.)
    if (name === "middle") expect(at.firstEntry, said).toBeGreaterThanOrEqual(-0.5);
    expect(at.underCard, said).toBeLessThanOrEqual(12);
  }
}

/** A menu a little taller than the window: it scrolls by itself, and then the whole card is in sight. */
export async function expectReachesCard(page, where, { label }) {
  const side = page.locator(where.side);
  await side.evaluate((el) => el.scrollTo(0, el.scrollHeight));
  const at = await menuAt(page, where, 0.5);
  expect(at.cardInside, `${label}: ${JSON.stringify(at)}`).toBe(true);
  expect(at.inner, label).toBe(0);
  await side.evaluate((el) => el.scrollTo(0, 0));
}

/** A window shorter than the menu: it scrolls by itself, whole, and the keyboard's focus brings the card into sight. */
export async function expectScrollsWhole(page, where) {
  const before = await menuAt(page, where, 0.5);
  expect(before.over).toBeGreaterThan(20);
  expect(before.cardInside).toBe(false);
  const side = page.locator(where.side);
  await expect(side).toHaveAttribute("data-more");
  // From the last page's entry, Tab goes on to what follows it, up to the card.
  await page.locator(where.entries).last().focus();
  const card = page.locator(where.card);
  for (let i = 0; i < 3 && !(await card.evaluate((el) => el === document.activeElement)); i++) await page.keyboard.press("Tab");
  await expect(card).toBeFocused();
  const after = await menuAt(page, where, 0.5);
  expect(after.cardInside, JSON.stringify(after)).toBe(true);
  expect(after.inner).toBe(0);
  await side.evaluate((el) => el.scrollTo(0, el.scrollHeight));
  await expect(side).not.toHaveAttribute("data-more");
}

/**
 * The account card with a 40-character name and the longest role: whole, on as many lines as they take, inside the card;
 * with short words it keeps its height, 51 to 53 px. The long words stay for what the test measures next.
 */
export async function expectCardWhole(page, where, { label }) {
  const seen = await page.locator(where.card).evaluate((card, [name, role]) => {
    const [first, second] = card.querySelectorAll(".who-text > span, [data-slot=avatar] ~ span > span");
    const read = () => {
      const c = card.getBoundingClientRect();
      const cut = [first, second].filter((el) => {
        const r = el.getBoundingClientRect();
        return el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1 || r.left < c.left || r.right > c.right || r.top < c.top || r.bottom > c.bottom;
      });
      return { height: c.height, cut: cut.map((el) => el.textContent) };
    };
    [first.textContent, second.textContent] = ["Sam", "Owner"];
    const short = read();
    [first.textContent, second.textContent] = [name, role];
    const long = read();
    return { short, long };
  }, ["Maria Example Long-Surname Of-The-Office", "Proprietario della piattaforma"]);
  expect(seen.short.cut, label).toEqual([]);
  expect(seen.short.height, label).toBeGreaterThan(50);
  expect(seen.short.height, label).toBeLessThan(54);
  expect(seen.long.cut, label).toEqual([]);
  expect(seen.long.height, label).toBeGreaterThan(seen.short.height + 10);
}

/** Before the sign-in: the console is a person's who answers requests, in Italian. `set(away)`: their state, changed elsewhere. */
export async function asPersonAnswering(page, where, role) {
  let away = false;
  await page.addInitScript((k) => localStorage.setItem(k, "it"), where.lang);
  await page.route("**/v1/admin/me", async (route) => {
    const res = await route.fetch();
    await route.fulfill({ response: res, json: { ...(await res.json()), type: "user", name: "Anna Example", email: "anna@example.com", role, tenantName: "Comune di Esempio", tenantNameFromSetup: false } });
  });
  await page.route("**/v1/admin/me/presence", (route) => route.fulfill({ json: { answers: true, away, awaySince: away ? "2026-01-01T09:00:00.000Z" : null } }));
  return async (value) => {
    away = value;
    // The page seen again: the state is read again.
    await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange", { bubbles: true })));
  };
}

/** The account card says «Away» on the role's line: it is as tall as before, and the menu's entries stay where they were. */
export async function expectSameCardAway(page, where, { role, set }) {
  const read = () =>
    page.evaluate((at) => {
      const [card, side, last] = [document.querySelector(at.card), document.querySelector(at.side), [...document.querySelectorAll(at.entries)].at(-1)];
      return { card: card.getBoundingClientRect().height, needs: side.scrollHeight, last: last.getBoundingClientRect().bottom, place: card.textContent.includes("Comune di Esempio") };
    }, where);
  for (const [width, height] of [[1526, 780], [1366, 768], [2061, 1030]]) {
    await page.setViewportSize({ width, height });
    await expect(page.locator(where.role)).toHaveText(role);
    const available = await read();
    expect(available.place).toBe(true);
    await set(true);
    await expect(page.locator(where.role)).toHaveText(`${role} · Assente`);
    expect(await read(), `${width}x${height}, ${role}`).toEqual(available);
    await set(false);
  }
}

/** The entries' names, and where each starts below the first, in whole pixels. */
export const entryPlaces = (page, { entries }) =>
  page.locator(entries).evaluateAll((els) => {
    const from = els[0].getBoundingClientRect().top;
    // The name alone, without the number waiting beside it.
    return els.map((el) => [el.querySelector("span").textContent.trim(), Math.round(el.getBoundingClientRect().top - from)]);
  });
