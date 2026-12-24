// The classic console's side menu made narrower, wider and folded to its icons (1.0.57): by its edge with a pointer, by its
// button and with the keyboard; kept in the browser and there before the first paint; the page beside it never scrolls
// sideways, with the installation's frame on and off.
import { expect, expectAccessible, fromSources, openPage, seed, signIn, signInAs, test, title } from "./helpers.js";
import { CLASSIC, expectCardGoesStraight, expectCardReached, expectFootStays, expectNextPressWorks, expectNoFocusOnEdge, expectNothingMoves, expectNoTrembling, expectOnePiece, expectOnePressOfTwo, expectOneStep, expectPersonGoesFirst, expectPlaceAfterTurningBack, expectPlaceWhateverIsDone, expectRowsStay, expectSamePlaceInAnyOrder, expectStaysWhilePulled, expectStraightWhenBusy, expectWordsFade, finger, fingerFaults, livelyPage, longPage, menuRows, textAt, withLongNames, withPerson, wordsRoom } from "./menu-place.js";

const KEPT = "m-ai-a-admin-side";
const [USUAL, NARROW, WIDE, RAIL] = [248, 210, 320, 60];
async function setFrame(request, enabled) {
  const res = await request.fetch("/v1/admin/settings/console-frame", { method: "PATCH", headers: { authorization: `Bearer ${seed().adminKey}` }, data: { enabled } });
  expect(res.status(), await res.text()).toBe(200);
}
test.describe.configure({ mode: "serial" });
test.beforeEach(({ page }) => page.setViewportSize({ width: 1366, height: 768 }));
test.afterAll(async ({ playwright, baseURL }) => {
  const api = await playwright.request.newContext({ baseURL });
  await setFrame(api, false);
  await api.dispose();
});

const edge = (page) => page.getByRole("separator", { name: /^(Menu width|Larghezza del menu)$/ });
const button = (page) => page.locator(".side .side-fold");
const kept = (page) => page.evaluate((k) => JSON.parse(localStorage.getItem(k) ?? "null"), KEPT);
/** The menu's width, once nothing of it moves. */
async function width(page) {
  await expect(page.locator(".layout[data-resize]")).toHaveCount(0);
  return page.locator(".side-col").evaluate((el) => el.getBoundingClientRect().width);
}
/** The edge taken with the mouse at 500 px down the window and pulled to where the menu is `to` px wide; `hold`: not let go. */
async function pull(page, to, { hold = false, steps = 6 } = {}) {
  const box = await page.locator(".side-col").boundingBox();
  const at = box.x + box.width - 1;
  await page.mouse.move(at, 500);
  await page.mouse.down();
  await page.mouse.move(at + to - box.width, 500, { steps });
  await page.evaluate(() => new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(ok))));
  if (!hold) await page.mouse.up();
}
/** How far the page can be scrolled sideways, or goes past its box: the frame's cuts what does. */
const sideways = (page) =>
  page.evaluate(() => {
    scrollBy(500, 0);
    const by = scrollX;
    scrollBy(-500, 0);
    const [main, box] = [document.querySelector("main"), document.querySelector('.layout')];
    return Math.max(by, main.scrollWidth - main.clientWidth, Math.round(main.getBoundingClientRect().right - box.getBoundingClientRect().right));
  });

for (const frame of [true, false]) {
  test(`with the frame ${frame ? "on" : "off"}, the edge is pulled from 210 to 320 px, folds the menu well under that, and opens it again`, async ({ page, request }) => {
    test.slow();
    await setFrame(request, frame);
    await signIn(page);
    await expect(page.locator(".cf-band")).toHaveCount(frame ? 1 : 0);
    expect(await width(page)).toBe(USUAL);
    await longPage(page, CLASSIC);
    const { left } = await page.locator(".side-col").evaluate((el) => el.getBoundingClientRect());
    const besides = () => page.locator("main").last().evaluate((el) => el.getBoundingClientRect().left);
    for (const [to, wide, choice] of [[290, 290, { width: 290 }], [500, WIDE, { width: WIDE }], [215, 215, { width: 215 }], [170, NARROW, { width: NARROW }], [100, RAIL, { width: NARROW, rail: true }], [90, RAIL, { width: NARROW, rail: true }], [260, 260, { width: 260 }]]) {
      const label = `pulled to ${to}`;
      await pull(page, to, { hold: true });
      // While it is held the edge is under the pointer, from the rail to the largest width, and the page beside it follows.
      const held = await page.locator(".side-col").evaluate((el) => el.getBoundingClientRect().width);
      expect(held, `${label}, held`).toBe(Math.max(RAIL, Math.min(WIDE, to)));
      expect(await besides(), `${label}, held`).toBeCloseTo(left + held, 0);
      expect(await sideways(page), `${label}, held`).toBe(0);
      expect(await page.evaluate(() => String(getSelection())), label).toBe("");
      await page.mouse.up();
      expect(await width(page), label).toBe(wide);
      expect(await besides(), label).toBeCloseTo(left + wide, 0);
      expect(await kept(page), label).toEqual(choice);
      await expect(button(page), label).toHaveAttribute("aria-expanded", String(!choice.rail));
      await expectOnePiece(page, CLASSIC, { fits: true, atTop: false, label });
    }
    // A press without a pull changes nothing, two give the usual width back.
    await page.mouse.down();
    await page.mouse.up();
    expect(await width(page)).toBe(260);
    await page.waitForTimeout(600);
    await page.mouse.dblclick((await edge(page).boundingBox()).x + 5, 500);
    expect(await width(page)).toBe(USUAL);
    expect(await kept(page)).toBeNull();
  });
}

test("on its way to the rail the edge closes over the menu: nothing in it is laid out again, and its words fade", async ({ page, request }) => {
  await setFrame(request, false);
  await signIn(page);
  await pull(page, NARROW);
  await width(page);
  const places = () =>
    page.evaluate(() => ({
      entries: [...document.querySelectorAll(".side .nav-item, .side .who, .side .brand")].map((el) => { const r = el.getBoundingClientRect(); return [r.left, r.top, r.width, r.height].map(Math.round).join(); }),
      words: Number(getComputedStyle(document.querySelector(".side .nav-item > span")).opacity),
    }));
  const open = await places();
  expect(open.words).toBe(1);
  let last = 1;
  for (const to of [185, 160, 135]) {
    await pull(page, to, { hold: true });
    const at = await places();
    expect(at.entries, `held at ${to}`).toEqual(open.entries);
    expect(at.words, `held at ${to}`).toBeLessThan(last);
    last = at.words;
    // Nothing of the menu goes over the page.
    expect(await page.evaluate((x) => document.elementFromPoint(x, 300).closest(".side") === null, to + 12), `held at ${to}`).toBe(true);
    await page.mouse.up();
    expect(await width(page)).toBe(NARROW);
  }
});

test("while it is pulled the page is written once for each frame, and the pointer is not lost over the page", async ({ page, request }) => {
  await setFrame(request, false);
  await signIn(page);
  const box = await page.locator(".side-col").boundingBox();
  await page.mouse.move(box.width - 1, 400);
  await page.mouse.down();
  await page.mouse.move(box.width + 5, 400);
  const seen = await page.evaluate(async () => {
    const layout = document.querySelector(".layout");
    const edge = document.querySelector(".side-edge");
    const writes = [];
    let frame = 0;
    const watch = new MutationObserver((list) => writes.push([frame, list.filter((m) => m.target === layout && m.attributeName === "style").length]));
    watch.observe(layout, { attributes: true });
    for (let i = 0; i < 12; i++) {
      // As a fast mouse tells of itself: many times between two frames.
      for (let k = 0; k < 8; k++) edge.dispatchEvent(new PointerEvent("pointermove", { clientX: 250 + i * 4 + k / 2, pointerId: 1 }));
      await new Promise(requestAnimationFrame);
      frame++;
    }
    watch.disconnect();
    const cursor = getComputedStyle(document.querySelector("main")).cursor;
    return { most: Math.max(...writes.map(([, n]) => n)), frames: new Set(writes.map(([f]) => f)).size, writes: writes.length, cursor, select: getComputedStyle(document.documentElement).userSelect };
  });
  expect(seen.most).toBe(1);
  expect(seen.writes, JSON.stringify(seen)).toBeLessThanOrEqual(13);
  expect(seen.writes).toBeGreaterThan(8);
  expect(seen).toMatchObject({ cursor: "col-resize", select: "none" });
  // Far over the page, and out of the window.
  await page.mouse.move(1200, 700);
  await page.mouse.move(1500, 900);
  await page.mouse.up();
  expect(await width(page)).toBe(WIDE);
  await expect(page.locator("html[data-pulling]")).toHaveCount(0);
  await page.mouse.move(700, 400);
  expect(await width(page), "let go: it stays").toBe(WIDE);
});

for (const [lang, names] of Object.entries({ en: ["Collapse the menu", "Expand the menu", "Menu width", "Collapsed"], it: ["Riduci il menu", "Espandi il menu", "Larghezza del menu", "Ridotto alle icone"], zh: ["收起菜单", "展开菜单", "菜单宽度", "已收起"] })) {
  test(`the button folds and opens the menu, with a name and a state (${lang})`, async ({ page, request }) => {
    await setFrame(request, false);
    await signIn(page, { lang });
    const [fold, open, edgeName, collapsed] = names;
    const bar = page.getByRole("separator", { name: edgeName });
    await expect(bar).toHaveAttribute("aria-valuetext", "248 px");
    const act = page.getByRole("button", { name: fold, exact: true });
    await expect(act).toHaveAttribute("aria-expanded", "true");
    await act.click();
    expect(await width(page)).toBe(RAIL);
    const back = page.getByRole("button", { name: open, exact: true });
    await expect(back).toHaveAttribute("aria-expanded", "false");
    await expect(back).toBeFocused();
    await expect(bar).toHaveAttribute("aria-valuetext", collapsed);
    await back.click();
    expect(await width(page)).toBe(USUAL);
    // As wide as before it was folded.
    await pull(page, 300);
    await act.click();
    await back.click();
    expect(await width(page)).toBe(300);
  });
}

test("with the keyboard: arrows, Home and End set the width, Enter folds and opens, and the focus shows", async ({ page, request }) => {
  await setFrame(request, true);
  await signIn(page);
  await page.locator(CLASSIC.card).focus();
  await page.keyboard.press("Tab");
  const bar = edge(page);
  await expect(bar).toBeFocused();
  expect(await bar.evaluate((el) => ({ outline: getComputedStyle(el).outlineStyle, wide: parseFloat(getComputedStyle(el).outlineWidth) }))).toEqual({ outline: "solid", wide: 2 });
  const values = () => bar.evaluate((el) => ["now", "min", "max"].map((n) => Number(el.getAttribute(`aria-value${n}`))));
  await expect(bar).toHaveAttribute("aria-orientation", "vertical");
  expect(await values()).toEqual([USUAL, NARROW, WIDE]);
  for (const [key, wide, choice] of [
    ["ArrowRight", 258, { width: 258 }],
    ["ArrowLeft", 248, { width: 248 }],
    ["End", WIDE, { width: WIDE }],
    ["ArrowRight", WIDE, { width: WIDE }],
    ["Home", NARROW, { width: NARROW }],
    ["ArrowLeft", NARROW, { width: NARROW }],
    ["Enter", RAIL, { width: NARROW, rail: true }],
    ["ArrowLeft", RAIL, { width: NARROW, rail: true }],
    ["Home", RAIL, { width: NARROW, rail: true }],
    ["ArrowRight", NARROW, { width: NARROW }],
    ["Enter", RAIL, { width: NARROW, rail: true }],
    ["End", WIDE, { width: WIDE }],
    ["Enter", RAIL, { width: WIDE, rail: true }],
    ["Enter", WIDE, { width: WIDE }],
  ]) {
    const y = await page.evaluate(() => scrollY);
    await page.keyboard.press(key);
    expect(await width(page), key).toBe(wide);
    expect(await kept(page), key).toEqual(choice);
    expect(await values(), key).toEqual(choice.rail ? [RAIL, RAIL, WIDE] : [wide, NARROW, WIDE]);
    await expect(bar).toBeFocused();
    expect(await page.evaluate(() => scrollY), `${key} does not scroll the page`).toBe(y);
  }
});

for (const [name, choice, wide] of [["the width", { width: 300 }, 300], ["the rail", { width: 300, rail: true }, RAIL], ["a width no longer offered", { width: 900 }, WIDE], ["nothing that can be read", "{", USUAL]]) {
  test(`kept in the browser, before the first paint: ${name}`, async ({ page, request }) => {
    await setFrame(request, true);
    await signIn(page);
    await page.evaluate(([k, v]) => localStorage.setItem(k, typeof v === "string" ? v : JSON.stringify(v)), [KEPT, choice]);
    // Every place the menu has from its first frame on, read as the page draws it.
    await page.addInitScript(() => {
      window.seen = new Set();
      const look = () => {
        const [column, entry] = [document.querySelector(".side-col"), document.querySelector(".side .nav-item")];
        if (column) window.seen.add([column.getBoundingClientRect().width, entry.getBoundingClientRect().left, document.querySelector("main").getBoundingClientRect().left].map(Math.round).join());
        requestAnimationFrame(look);
      };
      requestAnimationFrame(look);
    });
    await page.reload();
    await expect(title(page)).toBeVisible();
    await page.waitForTimeout(500);
    const seen = await page.evaluate(() => [...window.seen]);
    expect(seen, "one place from the first frame on").toHaveLength(1);
    expect(await width(page)).toBe(wide);
    const views = ["overview", "inbox", "assistants", "team"];
    const pages = views.map((view) => [view, async () => {
      await page.locator(`.side .nav [data-view="${view}"]`).click();
      await expect(page.locator("section.page:not(.pending):not([aria-busy])")).toHaveAttribute("data-route", new RegExp(`^#/${view}`));
    }]);
    await expectNothingMoves(page, CLASSIC, pages, { label: name });
    expect(await width(page)).toBe(wide);
  });
}

/** `count` requests wait for a person, whatever the seed has. */
const withWaiting = (page, count) =>
  page.route(/\/v1\/admin\/conversations\?handoff=waiting/, async (route) => {
    const res = await route.fetch();
    const items = Array.from({ length: count }, (_, i) => ({ id: `cnv_E2E${i}`, handoff: { status: "waiting" } }));
    await route.fulfill({ response: res, json: { ...(await res.json()), items, nextCursor: null } });
  });

for (const frame of [true, false]) {
  test(`with the frame ${frame ? "on" : "off"}, on the rail every entry keeps its height and its name, and the number of requests is in sight`, async ({ page, request }) => {
    test.slow();
    await setFrame(request, frame);
    await withWaiting(page, 150);
    await page.route("**/v1/admin/me/presence", (route) => route.fulfill({ json: { answers: true, away: true, awaySince: "2026-01-01T09:00:00.000Z" } }));
    await signInAs(page, "admin", { lang: "it" });
    const count = page.locator('.side [data-view="inbox"] .nav-count');
    await expect(count.locator("[aria-hidden]")).toHaveText("99+");
    const read = () =>
      page.locator(".side .nav .nav-item, .side .help-open").evaluateAll((els) => els.map((el) => { const r = el.getBoundingClientRect(); return { name: el.querySelector("span").textContent, height: Math.round(r.height * 4) / 4, top: r.top, bottom: r.bottom, icon: el.querySelector(".icon").getBoundingClientRect().height }; }));
    const open = await read();
    await button(page).click();
    expect(await width(page)).toBe(RAIL);
    const rail = await read();
    expect(rail.map(({ name, height, icon }) => ({ name, height, icon }))).toEqual(open.map(({ name, height, icon }) => ({ name, height, icon })));
    // Between two entries at most a group's line with its own room on both sides.
    const pages = rail.slice(0, -1);
    expect(Math.max(...pages.slice(1).map((r, i) => r.top - pages[i].bottom))).toBeLessThanOrEqual(19);

    // Its name for screen readers, as the browser gives it to them, with the number waiting in full.
    const session = await page.context().newCDPSession(page);
    const { nodes } = await session.send("Accessibility.getFullAXTree");
    const names = nodes.filter((n) => n.role?.value === "button" && !n.ignored).map((n) => n.name.value);
    for (const { name } of open) expect(names.some((n) => n.startsWith(name)), `${name} in ${names.join(" | ")}`).toBe(true);
    expect(names.some((n) => /^Richieste all'operatore.*150 richieste in attesa/.test(n)), names.join(" | ")).toBe(true);
    // For the eyes: beside the icon, at once on the next one.
    const tip = page.locator(".tip:popover-open");
    for (const [i, { name }] of open.entries()) {
      const entry = page.locator(".side .nav .nav-item, .side .help-open").nth(i);
      await entry.hover();
      await expect(tip).toHaveText(name);
      // Once it has slid in.
      await tip.evaluate((el) => Promise.all(el.getAnimations().map((a) => a.finished)));
      const [t, e] = [await tip.boundingBox(), await entry.boundingBox()];
      const end = await page.locator(".side-col").evaluate((el) => el.getBoundingClientRect().right);
      expect(t.x, name).toBeGreaterThan(end);
      expect(t.x, name).toBeLessThan(end + 12);
      expect(Math.abs(t.y + t.height / 2 - (e.y + e.height / 2)), name).toBeLessThanOrEqual(1);
    }
    // With the keyboard at once: the focus was on the button, the account's card is after it.
    await page.keyboard.press("Tab");
    await expect(tip).toContainText("Admin Example");
    await page.keyboard.press("Shift+Tab");
    await expect(tip).toHaveText("Espandi il menu");

    // The number is whole, over the rail; the entry of the page open now has a ground of its own.
    const seen = await page.evaluate(() => {
      const [n, c, i] = [".side .nav-count", ".side-col", '.side [data-view="inbox"] .icon'].map((q) => document.querySelector(q).getBoundingClientRect());
      const at = document.elementFromPoint(n.left + n.width / 2, n.top + n.height / 2);
      const ground = (el) => getComputedStyle(el).backgroundColor;
      const [current, other] = [document.querySelector('.side [aria-current="page"]'), document.querySelector('.side [data-view="conversations"]')];
      return { inside: n.left >= c.left && n.right <= c.right, besideTheIcon: n.left >= i.left + i.width / 2 && n.top < i.top, whole: n.width > 20 && n.height >= 16, onTop: !!at.closest(".nav-count"), current: ground(current) !== ground(other) };
    });
    expect(seen).toEqual({ inside: true, besideTheIcon: true, whole: true, onTop: true, current: true });

    // Help and the account's menu work from the rail; the account says who and that they are away.
    const card = page.locator(CLASSIC.card);
    // From elsewhere: the page moved with the focus, and may have brought the card under the pointer at rest.
    await page.mouse.move(700, 10);
    await card.hover();
    await expect(tip).toContainText("Admin Example");
    await expect(tip).toContainText("Assente");
    expect(await card.locator(".avatar").evaluate((el) => getComputedStyle(el, "::after").content), "away, on the picture").toBe('""');
    await card.click();
    await expect(tip).toHaveCount(0);
    await expect(page.locator(".account-who"), "whose account it is").toContainText("Admin Example");
    const menu = await page.locator(".account-menu").evaluate((el) => {
      const r = el.getBoundingClientRect();
      const under = [...el.querySelectorAll("select, .btn")].filter((b) => b.getClientRects().length).filter((b) => { const q = b.getBoundingClientRect(); return !b.contains(document.elementFromPoint(q.left + 4, q.top + q.height / 2)); });
      return { inside: r.top >= 0 && r.bottom <= innerHeight && r.right <= innerWidth, beside: r.left >= document.querySelector(".side-col").getBoundingClientRect().right - 1, wide: r.width, under: under.map((b) => b.textContent) };
    });
    expect(menu).toEqual({ inside: true, beside: true, wide: 232, under: [] });
    await expectAccessible(page, { include: ".side-col" });
    await page.keyboard.press("Escape");
    await expect(page.locator(".account-menu")).toBeHidden();
    await page.locator(".side .help-open").click();
    await expect(page.locator(".help-panel")).toBeVisible();
    await page.locator(".side .help-open").click();
    await expectAccessible(page, { include: ".side-col" });
    // Open again it says its names itself, and the card has the browser's own tip back.
    await button(page).click();
    await width(page);
    await expect(card).toHaveAttribute("title", /^Admin Example · admin-/);
    await page.locator(".side .nav .nav-item").nth(2).hover();
    await page.waitForTimeout(600);
    await expect(tip).toHaveCount(0);
  });
}

for (const colorScheme of ["light", "dark"])
  test(`in a contrast theme (${colorScheme}) the menu's edge in use has the theme's colour, and the rail shows who is away`, async ({ page, request }) => {
    await setFrame(request, false);
    await page.emulateMedia({ forcedColors: "active", colorScheme });
    await page.route("**/v1/admin/me/presence", (route) => route.fulfill({ json: { answers: true, away: true, awaySince: "2026-01-01T09:00:00.000Z" } }));
    await signInAs(page, "admin");
    const theme = await page.evaluate(() => {
      const probe = document.body.appendChild(document.createElement("i"));
      probe.style.forcedColorAdjust = "none";
      const read = (name) => ((probe.style.color = name), getComputedStyle(probe).color);
      const all = { rest: read("ButtonBorder"), use: read("Highlight"), words: read("CanvasText"), ground: read("Canvas") };
      probe.remove();
      return all;
    });
    expect(theme.words).not.toBe(theme.ground);
    expect(theme.use).not.toBe(theme.rest);
    // The grip in the middle and the line along the edge.
    const drawn = () => edge(page).evaluate((el) => [el, el.parentElement].map((one) => getComputedStyle(one, "::before").backgroundColor));
    const used = [theme.use, theme.use];
    await page.mouse.move(900, 300);
    await expect.poll(async () => (await drawn())[0], "at rest").toBe(theme.rest);
    await edge(page).hover();
    await expect.poll(drawn, "under the pointer").toEqual(used);
    await page.mouse.move(900, 300);
    await expect.poll(async () => (await drawn())[0], "at rest again").toBe(theme.rest);
    await page.locator(CLASSIC.card).focus();
    await page.keyboard.press("Tab");
    await expect(edge(page)).toBeFocused();
    await expect.poll(drawn, "with the keyboard on it").toEqual(used);
    await pull(page, 290, { hold: true });
    await expect(page.locator("[data-pulling]")).toHaveCount(1);
    await expect.poll(drawn, "pulled").toEqual(used);
    await page.mouse.up();
    // On the rail the dot on the person's picture stands out from its ground, with a ring of the ground around it.
    await button(page).click();
    expect(await width(page)).toBe(RAIL);
    await expect(page.locator(".side .who-away")).toHaveText(/Away/);
    const dot = await page.locator(CLASSIC.card).locator(".avatar").evaluate((el) => (({ content, backgroundColor, boxShadow, width }) => ({ content, fill: backgroundColor, ring: boxShadow, wide: parseFloat(width) }))(getComputedStyle(el, "::after")));
    expect(dot).toMatchObject({ content: '""', fill: theme.words, wide: 10 });
    expect(dot.ring).toContain(theme.ground);
  });

test("at the smallest width, in every language, no word of the menu breaks, and only the brand's and the account's may end in «…»", async ({ page, request }) => {
  await setFrame(request, false);
  await withWaiting(page, 150);
  await signIn(page, { lang: "it" });
  await page.evaluate((k) => localStorage.setItem(k, '{"width":200}'), KEPT);
  for (const lang of ["it", "en", "zh"]) {
    await page.evaluate((l) => localStorage.setItem("m-ai-a-admin-lang", l), lang);
    await page.reload();
    await expect(page.locator('.side [data-view="inbox"] .nav-count')).toBeVisible();
    expect(await width(page)).toBe(NARROW);
    const broken = await page.evaluate(() => {
      const found = [];
      const range = document.createRange();
      const [menu, count] = [document.querySelector(".side-col"), document.querySelector(".side .nav-count")].map((el) => el.getBoundingClientRect());
      const texts = document.createTreeWalker(document.querySelector(".side"), NodeFilter.SHOW_TEXT);
      while (texts.nextNode()) {
        const text = texts.currentNode;
        if (!text.parentElement.checkVisibility() || text.parentElement.closest(".account-menu, .sr-only, .nav-count")) continue;
        const kept = text.parentElement.closest(".keeps");
        if (kept) {
          const { left, right } = kept.getBoundingClientRect();
          if (right - left < 60 || right > menu.right - 4) found.push(`${kept.dataset.text}: past the edge`);
          continue;
        }
        for (const { index, 0: word } of text.data.matchAll(/[^\s\u3000-\u9fff]+/g)) {
          range.setStart(text, index);
          range.setEnd(text, index + word.length);
          const parts = [...range.getClientRects()].filter((r) => r.width > 0);
          if (new Set(parts.map((r) => Math.round(r.top))).size > 1) found.push(`${word}: broken`);
          if (parts.some((r) => r.right > menu.right - 4)) found.push(`${word}: past the edge`);
          // A line has room over its letters, a fifth of its height.
          if (parts.some((r) => r.right > count.left && r.left < count.right && r.bottom > count.top && r.top + r.height / 5 < count.bottom)) found.push(`${word}: under the number`);
        }
      }
      return found;
    });
    expect(broken, lang).toEqual([]);
    expect((await menuRows(page, CLASSIC)).broken, `${lang}: every name on one line`).toEqual([]);
  }
});

for (const frame of [true, false]) {
  test(`with the frame ${frame ? "on" : "off"}, no page scrolls sideways at the menu's widths`, async ({ page, request }) => {
    test.slow();
    await setFrame(request, frame);
    await signIn(page, { lang: "it" });
    const over = [];
    for (const [width, height, menus] of [[901, 700, ["320", "rail"]], [1100, 768, ["320"]], [1366, 768, ["200", "320", "rail"]], [2576, 1290, ["320", "rail"]]]) {
      await page.setViewportSize({ width, height });
      for (const menu of menus) {
        await page.evaluate(([k, m]) => localStorage.setItem(k, JSON.stringify(m === "rail" ? { rail: true } : { width: Number(m) })), [KEPT, menu]);
        await page.reload();
        await expect(title(page)).toBeVisible();
        const views = await page.locator(".side .nav [data-view]").evaluateAll((els) => els.map((el) => el.dataset.view));
        for (const view of views) {
          await openPage(page, view);
          const by = await sideways(page);
          if (by > 0) over.push(`${view}, window ${width}, menu ${menu}: ${by} px`);
        }
        // In a window under 1280 px the menu takes a quarter of it at most, and never less than its usual width.
        if (menu === "320") expect(await page.locator(".side-col").evaluate((el) => el.getBoundingClientRect().width), `window ${width}`).toBeCloseTo(Math.max(USUAL, Math.min(WIDE, width / 4)), 0);
      }
    }
    expect(over).toEqual([]);
  });
}

for (const frame of [true, false]) {
  test(`with the frame ${frame ? "on" : "off"}, the room a narrower menu gives goes to the page`, async ({ page, request }) => {
    await setFrame(request, frame);
    await page.setViewportSize({ width: 1526, height: 790 });
    await signIn(page);
    await openPage(page, "conversations");
    /** What stays empty at the page's right, up to the main column's padding. */
    const empty = () =>
      page.evaluate(() => {
        const [main, view] = [document.querySelector("main"), document.querySelector("section.page:not(.pending)")];
        return Math.round(main.getBoundingClientRect().right - parseFloat(getComputedStyle(main).paddingRight) - view.getBoundingClientRect().right);
      });
    const usual = await empty();
    for (const to of [NARROW, 130, RAIL]) {
      await pull(page, to, { hold: true });
      expect(await empty(), `menu held at ${to} px`).toBeLessThanOrEqual(usual + 1);
      await page.mouse.up();
      await width(page);
      expect(await empty(), `menu of ${to} px`).toBeLessThanOrEqual(usual + 1);
    }
  });
}

for (const long of [false, true]) {
  test(`in Italian every name is on one line at every width, and no row moves while the edge is pulled${long ? ", with a long name of the person and of the organisation" : ""}`, async ({ page, request }) => {
    test.slow();
    await setFrame(request, false);
    await withWaiting(page, 3);
    if (long) await withLongNames(page);
    await signIn(page, { lang: "it" });
    for (const [w, h] of [[1526, 790], [1366, 768]]) {
      await page.setViewportSize({ width: w, height: h });
      await expect(page.locator(".side .nav-count")).toBeVisible();
      await expectRowsStay(page, CLASSIC, { label: `${w}x${h}` });
      await button(page).click();
      expect(await width(page)).toBe(USUAL);
    }
  });
}

for (const text of [100, 110]) {
  test(`in a narrowed menu the number of requests covers neither its entry's icon nor a word: text of ${text} %`, async ({ page, request }) => {
    test.slow();
    await setFrame(request, false);
    if (text > 100) await textAt(page, text / 100);
    await withWaiting(page, 3);
    await signIn(page, { lang: "it" });
    for (const waiting of [3, 30, 150]) {
      await withWaiting(page, waiting);
      for (const wide of [210, 230, 245]) {
        await page.evaluate(([k, width]) => localStorage.setItem(k, JSON.stringify({ width })), [KEPT, wide]);
        await page.reload();
        await expect(page.locator(".side .nav-count > [aria-hidden]")).toHaveText(waiting > 99 ? "99+" : String(waiting));
        const seen = await page.evaluate(() => {
          const item = document.querySelector('.side [data-view="inbox"]');
          const n = item.querySelector(".nav-count").getBoundingClientRect();
          const range = document.createRange();
          // A line has room over its letters, a fifth of its height.
          const words = (el) => {
            range.selectNodeContents(el);
            const { left, right, top, bottom, height } = range.getBoundingClientRect();
            return { left, right, top: top + height / 5, bottom };
          };
          const parts = { icon: item.querySelector(".icon").getBoundingClientRect(), name: words(item.querySelector("span")), group: words(item.parentElement.querySelector(".nav-label")) };
          const covered = Object.entries(parts).filter(([, r]) => r.right > n.left && r.left < n.right && r.bottom > n.top && r.top < n.bottom).map(([part]) => part);
          return { covered, inside: n.right < document.querySelector(".side-col").getBoundingClientRect().right - 3 };
        });
        expect(seen, `${waiting} waiting, ${wide} px`).toEqual({ covered: [], inside: true });
      }
    }
  });
}

test("a hand that trembles near the middle neither folds the menu nor opens it", async ({ page, request }) => {
  await setFrame(request, false);
  await signIn(page);
  await expectNoTrembling(page, CLASSIC);
});

for (const text of [1, 1.25]) {
  test(`a menu nobody has pulled is 248 px wide, as before 1.0.57, its number at the row's end: text of ${text * 100} %`, async ({ page, request }) => {
    await setFrame(request, false);
    await textAt(page, text);
    await withWaiting(page, 3);
    await signIn(page, { lang: "it" });
    await expect(page.locator(".side .nav-count")).toBeVisible();
    for (const [w, h] of [[1526, 790], [1366, 768]]) {
      await page.setViewportSize({ width: w, height: h });
      expect(await width(page), `${w}x${h}`).toBe(USUAL);
      expect(await page.locator('.side [data-view="inbox"]').evaluate((el) => Math.round(el.getBoundingClientRect().right - el.querySelector(".nav-count").getBoundingClientRect().right))).toBe(8);
      expect(await wordsRoom(page, CLASSIC)).toEqual([]);
    }
    expect(await kept(page)).toBeNull();
  });
}

test("with the browser's text at 125 % the usual width is the smallest one: the menu is widened, further than at 100 %, or folded", async ({ page, request }) => {
  await setFrame(request, false);
  await withWaiting(page, 150);
  await textAt(page, 1.25);
  await signIn(page, { lang: "it" });
  await page.setViewportSize({ width: 1526, height: 790 });
  await expect(page.locator(".side .nav-count")).toBeVisible();
  const { rows } = await menuRows(page, CLASSIC);
  await edge(page).press("Home");
  expect(await width(page)).toBe(USUAL);
  expect((await menuRows(page, CLASSIC)).rows).toEqual(rows);
  await edge(page).press("ArrowRight");
  expect(Math.abs((await width(page)) - USUAL - 12.5)).toBeLessThanOrEqual(1);
  await edge(page).press("End");
  expect(Math.abs((await width(page)) - 1526 / 4)).toBeLessThanOrEqual(1);
  expect((await menuRows(page, CLASSIC)).broken).toEqual([]);
  expect(await kept(page), "as much wider than the usual width as at 100 %").toEqual({ width: USUAL + Math.round((1526 / 4 - USUAL) / 1.25) });
  await edge(page).press("Enter");
  expect(await width(page)).toBe(62.5);
  const [menu, count] = await Promise.all([".side-col", ".side .nav-count"].map((s) => page.locator(s).boundingBox()));
  expect(count.x + count.width, "the number, inside the rail").toBeLessThanOrEqual(menu.x + menu.width - 0.9);
});

test("with the browser's text at 125 % a narrow menu chosen at 100 % is not wider than the usual one, and nothing is kept that nobody sees", async ({ page, request }) => {
  await setFrame(request, false);
  await textAt(page, 1.25);
  await signIn(page);
  await page.setViewportSize({ width: 1526, height: 790 });
  await edge(page).press("Home");
  await edge(page).press("ArrowLeft");
  expect(await kept(page), "the usual width is the smallest one here").toBeNull();
  await page.evaluate((k) => localStorage.setItem(k, '{"width":210}'), KEPT);
  await page.reload();
  await expect(button(page)).toBeVisible();
  expect(await width(page)).toBe(USUAL);
  await edge(page).press("Home");
  expect(await kept(page), "nothing changed on the screen").toEqual({ width: NARROW });
  await edge(page).press("ArrowRight");
  expect(await width(page)).toBe(USUAL + 12.5);
  await edge(page).press("Home");
  expect(await width(page)).toBe(USUAL);
  expect(await kept(page), "the usual width was seen").toEqual({ width: USUAL });
});

test("a key pressed while the menu is still moving starts from the width chosen", async ({ page, request }) => {
  await setFrame(request, false);
  await signIn(page);
  for (const [keys, to] of [[["ArrowRight", "ArrowRight"], 310], [["Enter", "ArrowLeft"], 290]]) {
    await page.evaluate((k) => localStorage.setItem(k, '{"width":300,"rail":true}'), KEPT);
    await page.reload();
    await expect(button(page)).toBeVisible();
    expect(await width(page)).toBe(RAIL);
    await edge(page).evaluate((el, all) => all.forEach((key) => el.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }))), keys);
    expect(await kept(page), keys.join()).toEqual({ width: to });
    expect(await width(page), keys.join()).toBe(to);
  }
});

/** How far down each window the picture's middle was on the rail before the card went straight there (1.0.57), with the usual names and with long ones. */
const ON_RAIL = [
  [[1526, 790], [763, 763]],
  [[1366, 768], [741, 748.6]],
  [[1280, 720], [711.7, 748.6]],
];
for (const [[w, h], places] of ON_RAIL)
  test(`folded or opened, by its button or pulled at any speed, the menu takes the account's card straight to its place, and its picture is no lower than it was: ${w}x${h}`, async ({ page, request }) => {
    test.setTimeout(90_000);
    await setFrame(request, false);
    await page.setViewportSize({ width: w, height: h });
    // In Italian: the Inbox's name is as long as a narrow menu.
    await signIn(page, { lang: "it" });
    await width(page);
    await expectCardGoesStraight(page, CLASSIC, { speeds: h === 790 ? [12, 24, 400] : [24], rail: places[0] });
    // Beside a page that gets longer, or shorter, as the menu opens.
    for (const as of ["longer", "shorter"]) {
      await page.reload();
      await width(page);
      await livelyPage(page, CLASSIC, as);
      await expectCardGoesStraight(page, CLASSIC, { speeds: [], rail: places[0], label: `a page that gets ${as}, ` });
    }
    // A line for the organization under the role: on the rail the picture is where it is with two lines.
    await withPerson(page);
    await page.reload();
    await expect(page.locator(CLASSIC.card)).toContainText("Comune di Esempio");
    await width(page);
    await expectCardGoesStraight(page, CLASSIC, { rail: places[0] });
    // A name on two lines, and the organization under the role.
    await withLongNames(page);
    await page.reload();
    await expect(page.locator(CLASSIC.card)).toContainText("Unione dei Comuni della Val Lunga");
    await width(page);
    await expectCardGoesStraight(page, CLASSIC, { rail: places[1] });
    await page.emulateMedia({ reducedMotion: "reduce" });
    await expectCardGoesStraight(page, CLASSIC, { speeds: [], rail: places[1] });
  });

for (const text of [1, 1.25])
  test(`the account's card is whole once the page has moved, with two lines, three and a long organization, the menu open and folded: text of ${text * 100} %`, async ({ page, request }) => {
    test.slow();
    await setFrame(request, false);
    await textAt(page, text);
    await signIn(page, { lang: "it" });
    let tall;
    for (const person of [null, {}, { tenantName: "Unione dei Comuni della Val Lunga" }]) {
      if (person) {
        await withPerson(page, person);
        await page.reload();
        await expect(page.locator(CLASSIC.card)).toContainText(person.tenantName ?? "Comune di Esempio");
      }
      // (A page still loading is drawn anew under the person: it goes back up, and shows the menu's head.)
      await expect(page.locator("section.page:not(.pending)")).toBeVisible();
      await longPage(page, CLASSIC);
      for (const [w, h] of [[1366, 768], [1280, 720]]) {
        await page.setViewportSize({ width: w, height: h });
        const label = `${w}x${h}, ${person ? (person.tenantName ?? "three lines") : "two lines"}`;
        await expectCardReached(page, CLASSIC, { label: `${label}, open` });
        await button(page).click();
        await width(page);
        tall = await expectCardReached(page, CLASSIC, { folded: true, tall, label: `${label}, folded` });
        await button(page).click();
        await width(page);
      }
    }
  });

test("a double click on the button folds the menu, or opens it, and presses nothing else", async ({ page, request }) => {
  await setFrame(request, false);
  await page.setViewportSize({ width: 1526, height: 790 });
  await signIn(page, { lang: "it" });
  await width(page);
  await expectOnePressOfTwo(page, CLASSIC);
});

/** Entries at the menu's head, in its middle and at its foot, as `expectNextPressWorks` takes them. */
const ENTRIES = ["knowledge", "overview", "settings", "conversations", "webhooks"].map((view) => [`.side .nav [data-view="${view}"]`, new RegExp(`#/${view}`)]);
for (const [how, options] of [["the mouse", {}], ["the keyboard", { keys: true }]])
  test(`the menu folded or opened, the next press works at once on any entry: ${how}`, async ({ page, request }) => {
    test.slow();
    await setFrame(request, false);
    await signIn(page, { lang: "it" });
    await width(page);
    await expectNextPressWorks(page, CLASSIC, ENTRIES, options);
  });

for (const as of [undefined, "longer", "shorter"])
  test(`with less motion the menu folds and opens in one step, to where it goes with motion: the page ${as ?? "as it is"}`, async ({ page, request }) => {
    test.setTimeout(120_000);
    await setFrame(request, false);
    await signIn(page, { lang: "it" });
    await width(page);
    await expectOneStep(page, CLASSIC, { as });
  });

test("the menu comes to rest where it was to go, whatever the browser tells of first and whatever the page beside it does", async ({ page, request }) => {
  test.setTimeout(90_000);
  await setFrame(request, false);
  await signIn(page, { lang: "it" });
  await width(page);
  await expectSamePlaceInAnyOrder(page, CLASSIC);
});

test("the menu turned back as it is about to arrive comes to rest where it has to be", async ({ page, request }) => {
  test.setTimeout(60_000 + 1_500 * Number(process.env.E2E_TWICE ?? 12));
  await setFrame(request, false);
  await signIn(page, { lang: "it" });
  await width(page);
  await expectPlaceAfterTurningBack(page, CLASSIC);
});

test("the menu stays where it is while its edge is pulled beside a long text, also with the keys", async ({ page, request }) => {
  await setFrame(request, false);
  await signIn(page, { lang: "it" });
  await width(page);
  await expectStaysWhilePulled(page, CLASSIC);
});

test("folded and opened beside a page that has moved, the menu keeps its foot where it is, and the account's card whole", async ({ page, request }) => {
  test.setTimeout(120_000);
  await setFrame(request, false);
  await withPerson(page);
  await signIn(page, { lang: "it" });
  await width(page);
  await expectFootStays(page, CLASSIC);
});

test("with a browser that is busy as the menu folds or opens, the account's card still goes straight to its place", async ({ page, request }) => {
  await setFrame(request, false);
  await withLongNames(page);
  await signIn(page, { lang: "it" });
  await width(page);
  await expectStraightWhenBusy(page, CLASSIC);
});

test("while the menu folds or opens the person goes on: the wheel moves it with the page, an entry the keyboard comes to is in sight", async ({ page, request }) => {
  await setFrame(request, false);
  await signIn(page, { lang: "it" });
  await width(page);
  await expectPersonGoesFirst(page, CLASSIC);
});

test("whatever is done with the menu and the page, however quickly, the menu comes to rest where it has to be", async ({ page, request }) => {
  test.setTimeout(60_000 + 4_000 * Number(process.env.E2E_ROUNDS ?? 10));
  await page.setViewportSize({ width: 1280, height: 768 });
  await setFrame(request, false);
  await signIn(page, { lang: "it" });
  await width(page);
  await expectPlaceWhateverIsDone(page, CLASSIC);
});

test("after a pull with the pointer the next key is not the edge's", async ({ page, request }) => {
  await setFrame(request, false);
  await signIn(page);
  await width(page);
  await expectNoFocusOnEdge(page, CLASSIC);
});

test("Escape gives a pull up, and the console drawn again under a held edge lets go of it", async ({ page, request }) => {
  await setFrame(request, false);
  // Its modules, not the bundle: the test draws the console again itself.
  await fromSources(page);
  await signIn(page);
  for (const to of [300, 90]) {
    await pull(page, to, { hold: true });
    await page.keyboard.press("Escape");
    expect(await width(page), `pulled to ${to}`).toBe(USUAL);
    await page.mouse.move(400, 520);
    await page.mouse.up();
    expect(await width(page), `pulled to ${to}, let go`).toBe(USUAL);
    expect(await kept(page)).toBeNull();
    await expect(button(page)).toHaveAttribute("aria-expanded", "true");
  }
  await button(page).click();
  expect(await width(page)).toBe(RAIL);
  await pull(page, 260, { hold: true });
  await page.keyboard.press("Escape");
  await page.mouse.up();
  expect(await width(page)).toBe(RAIL);
  expect(await kept(page)).toEqual({ rail: true });

  await pull(page, 300, { hold: true });
  await expect(page.locator("html[data-pulling]")).toHaveCount(1);
  await page.evaluate(() => import("/admin/lib/nav.js").then(({ render }) => render()));
  await expect(button(page)).toBeVisible();
  await expect(page.locator("html[data-pulling]")).toHaveCount(0);
  expect(await page.locator("main").last().evaluate((el) => [getComputedStyle(el).cursor, getComputedStyle(document.documentElement).userSelect])).toEqual(["auto", "auto"]);
  await page.mouse.move(420, 520);
  await page.mouse.up();
  expect(await width(page)).toBe(RAIL);
  expect(await kept(page)).toEqual({ rail: true });
});

test("the button's hint goes with the press, and no other shows while the menu folds under a pointer that rests", async ({ page, request }) => {
  await setFrame(request, false);
  await page.setViewportSize({ width: 1526, height: 790 });
  await signIn(page, { lang: "it" });
  const tip = page.locator(".tip:popover-open");
  for (const hint of ["Riduci il menu", "Espandi il menu"]) {
    await page.mouse.move(700, 20);
    await button(page).hover();
    await expect(tip).toHaveText(hint);
    await page.evaluate(() => {
      const seen = (window.hints = new Set());
      addEventListener("click", () => requestAnimationFrame(function look() {
        const now = document.querySelector(".tip:popover-open");
        if (now) seen.add(now.textContent);
        if (window.hints === seen) requestAnimationFrame(look);
      }), { once: true });
    });
    await page.mouse.down();
    await page.mouse.up();
    await page.waitForTimeout(900);
    expect(await page.evaluate(() => { const seen = [...window.hints]; window.hints = null; return seen; }), `after «${hint}»`).toEqual([]);
  }
  // The pointer moves: what is under it says its name, also when it was there before.
  await button(page).click();
  await width(page);
  const help = await page.locator(CLASSIC.help).boundingBox();
  await page.mouse.move(help.x + help.width / 2, help.y + help.height / 2);
  await expect(tip).toHaveText("Aiuto");
  // The keyboard's press too: the button says something else now, and stands elsewhere.
  await page.mouse.move(700, 20);
  for (const hint of ["Espandi il menu", "Riduci il menu"]) {
    await page.locator(CLASSIC.help).focus();
    await page.keyboard.press("Tab");
    await expect(tip).toHaveText(hint);
    await page.keyboard.press("Enter");
    await width(page);
    await expect(button(page), `after «${hint}»`).toBeFocused();
    await expect(tip, `after «${hint}»`).toHaveCount(0);
  }
});

test("two tabs: each keeps only what the person changes in it", async ({ page, request }) => {
  await setFrame(request, false);
  await signIn(page);
  const other = await page.context().newPage();
  await other.setViewportSize({ width: 1366, height: 768 });
  await signIn(other);
  await button(other).click();
  expect(await width(other)).toBe(RAIL);
  await edge(page).press("ArrowRight");
  expect(await width(page), "open, as it was in this tab").toBe(USUAL + 10);
  expect(await kept(page)).toEqual({ width: USUAL + 10, rail: true });
  await button(other).click();
  expect(await kept(page)).toEqual({ width: USUAL + 10 });
});

test("as the button folds the menu its words fade", async ({ page, request }) => {
  await setFrame(request, false);
  await signIn(page, { lang: "it" });
  await width(page);
  await expectWordsFade(page, CLASSIC);
});

test("folding takes about 180 ms, and none for a person who asked for less motion", async ({ page, request }) => {
  await setFrame(request, false);
  await withWaiting(page, 3);
  await signIn(page);
  await expect(page.locator(".side .nav-count")).toBeVisible();
  const widths = () =>
    page.evaluate(async () => {
      const column = document.querySelector(".side-col");
      const [count, word, label] = ["[data-view=inbox] .nav-count", "[data-view=inbox]>span:not(.nav-count)", ".nav-label"].map((q) => document.querySelector(`.side ${q}`));
      const range = document.createRange();
      const seen = [];
      const clash = new Set();
      const from = performance.now();
      document.querySelector(".side-fold").click();
      while (performance.now() - from < 400) {
        await new Promise(requestAnimationFrame);
        seen.push([Math.round(performance.now() - from), column.getBoundingClientRect().width]);
        // On the way the number is not over the entry's words, nor a group's name over the entry under it.
        const shown = (el) => Number(getComputedStyle(el).opacity) > 0.2;
        const [n, w] = [count.getBoundingClientRect(), word.getBoundingClientRect()];
        if (shown(count) && shown(word) && n.left < w.right - 1 && n.right > w.left + 1) clash.add("number over the words");
        range.selectNodeContents(label);
        if (shown(label) && getComputedStyle(label).overflow !== "hidden" && range.getBoundingClientRect().bottom > label.getBoundingClientRect().bottom + 1) clash.add("group's name over an entry");
      }
      const end = seen.at(-1)[1];
      return { takes: seen.find(([, w]) => w === end)[0], steps: new Set(seen.map(([, w]) => w)).size, end, clash: [...clash] };
    });
  const moving = await widths();
  expect(moving.clash).toEqual([]);
  expect(moving.end).toBe(RAIL);
  expect(moving.steps, JSON.stringify(moving)).toBeGreaterThan(4);
  expect(moving.takes, JSON.stringify(moving)).toBeGreaterThan(100);
  expect(moving.takes, JSON.stringify(moving)).toBeLessThan(330);
  const back = await widths();
  expect(back.end).toBe(USUAL);
  expect(back.steps, JSON.stringify(back)).toBeGreaterThan(4);
  expect(back.clash).toEqual([]);
  await page.emulateMedia({ reducedMotion: "reduce" });
  expect(await widths()).toMatchObject({ steps: 1, end: RAIL });
});

test("under 901 px the menu is the phone's drawer, whatever was chosen; wider again it is the rail", async ({ page, request }) => {
  await setFrame(request, false);
  await signIn(page);
  await button(page).click();
  expect(await width(page)).toBe(RAIL);
  await page.setViewportSize({ width: 900, height: 768 });
  await expect(page.locator(".side")).toBeHidden();
  // A landmark while it is open, none while it is not.
  const landmark = page.getByRole("complementary", { name: "Menu" });
  await expect(landmark).toHaveCount(0);
  await page.locator(".mobilebar .btn").first().click();
  await expect(page.locator(".side")).toBeInViewport();
  await expect(landmark).toHaveCount(1);
  await expect(button(page)).toBeHidden();
  await expect(page.locator(".side-edge")).toBeHidden();
  await expect(page.locator('.side [data-view="conversations"] > span')).toBeInViewport();
  // The entries say their names themselves: none shows over them, however long the pointer stays. (Once the drawer is still:
  // an entry that slides under the pointer starts the tip's wait again.)
  await page.locator(".side").evaluate((el) => Promise.all(el.getAnimations().map((a) => a.finished)));
  await page.locator('.side [data-view="conversations"]').hover();
  const shown = await page.evaluate(async () => {
    const from = performance.now();
    while (performance.now() - from < 1000) {
      await new Promise(requestAnimationFrame);
      const tip = document.querySelector(".tip:popover-open");
      if (tip) return tip.textContent;
    }
    return null;
  });
  expect(shown, "a name over an entry of the drawer").toBeNull();
  expect((await page.locator(".side").boundingBox()).width).toBeCloseTo(300, 1);
  await page.setViewportSize({ width: 901, height: 768 });
  expect(await width(page)).toBe(RAIL);
});

test.describe("with a finger", () => {
  test.use({ hasTouch: true });
  /** There its icons are 44 px wide. */
  const TOUCH_RAIL = RAIL + 1;
  test("the edge is pulled as with the mouse", async ({ page, request }) => {
    await setFrame(request, false);
    await signIn(page);
    const go = (from, to, end) => finger(page, [from, 420], [to, 420], end);
    await go(USUAL + 3, 303);
    expect(await width(page)).toBe(300);
    await go(302, 80);
    expect(await width(page)).toBe(TOUCH_RAIL);
    await go(TOUCH_RAIL + 4, 284);
    expect(await width(page)).toBe(280);
    expect(await page.evaluate(() => scrollY)).toBe(0);
    // Taken by the system meanwhile, the pull is undone.
    await go(283, 230, "touchCancel");
    expect(await width(page)).toBe(280);
    expect(await kept(page)).toEqual({ width: 280 });
    // Up and down on the edge the page scrolls, as beside it.
    await longPage(page, CLASSIC);
    await finger(page, [283, 600], [283, 300]);
    await expect.poll(() => page.evaluate(() => scrollY)).toBeGreaterThan(100);
    expect(await width(page)).toBe(280);
    expect(await kept(page)).toEqual({ width: 280 });
  });

  test("two taps on the button fold the menu, or open it, and press nothing else; the next tap works at once on any entry", async ({ page, request }) => {
    test.slow();
    await page.setViewportSize({ width: 1024, height: 1366 });
    await setFrame(request, false);
    await signIn(page, { lang: "it" });
    await width(page);
    await expectOnePressOfTwo(page, CLASSIC, { touch: true });
    await expectNextPressWorks(page, CLASSIC, ENTRIES, { touch: true });
  });

  test("the menu stays where it is while its edge is pulled beside a long text", async ({ page, request }) => {
    await setFrame(request, false);
    await signIn(page, { lang: "it" });
    await width(page);
    await expectStaysWhilePulled(page, CLASSIC, { touch: true });
  });

  test("whatever is done with taps, however quickly, the menu comes to rest where it has to be", async ({ page, request }) => {
    test.setTimeout(60_000 + 4_000 * Number(process.env.E2E_ROUNDS ?? 10));
    await page.setViewportSize({ width: 1280, height: 768 });
    await setFrame(request, false);
    await signIn(page, { lang: "it" });
    await width(page);
    await expectPlaceWhateverIsDone(page, CLASSIC, { touch: true });
  });

  test("everything in the menu is big enough, and the edge lies over no control, of the menu or of a page", async ({ page, request }) => {
    test.slow();
    await page.setViewportSize({ width: 1024, height: 768 });
    await setFrame(request, true);
    await signIn(page, { lang: "it" });
    expect(await page.evaluate(() => matchMedia("(pointer:coarse)").matches)).toBe(true);
    const found = [];
    for (const menu of ["open", "folded"]) {
      if (menu === "folded") await button(page).tap();
      await expect(button(page)).toHaveAttribute("aria-expanded", String(menu === "open"));
      await width(page);
      const views = await page.locator(".side .nav [data-view]").evaluateAll((els) => els.map((el) => el.dataset.view));
      for (const view of views) {
        await openPage(page, view);
        for (const fault of await fingerFaults(page, CLASSIC)) found.push(`${view}, menu ${menu}: ${fault}`);
      }
    }
    expect(found).toEqual([]);
  });
});
