// The new console's side menu made narrower, wider and folded to its icons (preview at /console/, 1.0.57), as the classic
// console's (console-side.spec.js): by its edge, by its button and with the keyboard; one choice for both consoles, there
// before the first paint; the page beside it never scrolls sideways, with the installation's frame on and off.
import { clearSignInLimits, expect, expectAccessible, nextKeyField, seed, test } from "./helpers.js";
import { APP, expectCardGoesStraight, expectCardReached, expectFootStays, expectNextPressWorks, expectNoFocusOnEdge, expectNoTrembling, expectOnePiece, expectOnePressOfTwo, expectOneStep, expectPersonGoesFirst, expectPlaceAfterTurningBack, expectPlaceWhateverIsDone, expectRowsStay, expectSamePlaceInAnyOrder, expectStaysWhilePulled, expectStraightWhenBusy, expectWordsFade, finger, fingerFaults, livelyPage, longPage, menuRows, textAt, withLongNames, withPerson, wordsRoom } from "./menu-place.js";
import { preview } from "./preview.js";

const origin = `http://localhost:${preview.port}`;
const key = () => seed(preview.state).adminKey;
const KEPT = "m-ai-a-admin-side";
const [USUAL, NARROW, WIDE, RAIL] = [248, 210, 320, 60];
const COLUMN = '[data-slot="sidebar"]:not([data-mobile])';
async function setFrame(request, enabled) {
  const res = await request.fetch(`${origin}/v1/admin/settings/console-frame`, { method: "PATCH", headers: { authorization: `Bearer ${key()}`, origin }, data: { enabled } });
  expect(res.status(), await res.text()).toBe(200);
}
/** `choice`: what is kept in the browser from another time. */
async function signIn(page, choice) {
  await page.goto(`${origin}/console/overview`);
  if (choice) {
    await page.evaluate(([k, v]) => localStorage.setItem(k, typeof v === "string" ? v : JSON.stringify(v)), [KEPT, choice]);
    await page.reload();
  }
  const field = await nextKeyField(page);
  await field.fill(key());
  await field.press("Enter");
  await expect(field).toBeHidden();
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
}
test.beforeEach(async ({ page }) => {
  clearSignInLimits(preview.database);
  await page.setViewportSize({ width: 1366, height: 768 });
});
test.afterAll(async ({ playwright }) => {
  const api = await playwright.request.newContext();
  await setFrame(api, false);
  await api.dispose();
});

const edge = (page) => page.getByRole("separator", { name: /^(Menu width|Larghezza del menu)$/ });
const button = (page) => page.locator('[data-slot="sidebar-fold"]');
const kept = (page) => page.evaluate((k) => JSON.parse(localStorage.getItem(k) ?? "null"), KEPT);
/** The menu's width, once nothing of it moves. */
async function width(page) {
  return page.locator(COLUMN).evaluate(async (el) => {
    await new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(ok)));
    await Promise.all(el.getAnimations({ subtree: true }).map((a) => a.finished.catch(() => {})));
    return Math.round(el.getBoundingClientRect().width * 10) / 10;
  });
}
async function pull(page, to, { hold = false } = {}) {
  const box = await page.locator(COLUMN).boundingBox();
  const at = box.x + box.width - 1;
  await page.mouse.move(at, 500);
  await page.mouse.down();
  await page.mouse.move(at + to - box.width, 500, { steps: 6 });
  await page.evaluate(() => new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(ok))));
  if (!hold) await page.mouse.up();
}
/** How far the page can be scrolled sideways, or goes past its box: the frame's cuts what does. */
const sideways = (page) =>
  page.evaluate(() => {
    scrollBy(500, 0);
    const by = scrollX;
    scrollBy(-500, 0);
    const [main, box] = [document.querySelector("main"), document.querySelector('[data-slot="sidebar-wrapper"]')];
    return Math.max(by, main.scrollWidth - main.clientWidth, Math.round(main.getBoundingClientRect().right - box.getBoundingClientRect().right));
  });

for (const frame of [true, false]) {
  test(`with the frame ${frame ? "on" : "off"}, the edge is pulled from 210 to 320 px, folds the menu well under that, and opens it again`, async ({ page, request }) => {
    test.slow();
    await setFrame(request, frame);
    // Tall enough for the whole menu, folded too: there its button has a row of its own.
    await page.setViewportSize({ width: 1366, height: 900 });
    await signIn(page);
    await expect(page.locator(".cf-band")).toHaveCount(frame ? 1 : 0);
    expect(await width(page)).toBe(USUAL);
    await longPage(page, APP);
    const { left } = await page.locator(COLUMN).evaluate((el) => el.getBoundingClientRect());
    const besides = () => page.locator("main").evaluate((el) => el.getBoundingClientRect().left);
    for (const [to, wide, choice] of [[290, 290, { width: 290 }], [500, WIDE, { width: WIDE }], [170, NARROW, { width: NARROW }], [100, RAIL, { width: NARROW, rail: true }], [90, RAIL, { width: NARROW, rail: true }], [260, 260, { width: 260 }]]) {
      const label = `pulled to ${to}`;
      await pull(page, to, { hold: true });
      const held = await page.locator(COLUMN).evaluate((el) => el.getBoundingClientRect().width);
      expect(held, `${label}, held`).toBe(Math.max(RAIL, Math.min(WIDE, to)));
      expect(await besides(), `${label}, held`).toBeCloseTo(left + held, 0);
      expect(await sideways(page), `${label}, held`).toBe(0);
      expect(await page.evaluate(() => String(getSelection())), label).toBe("");
      await page.mouse.up();
      expect(await width(page), label).toBe(wide);
      expect(await kept(page), label).toEqual(choice);
      await expect(button(page), label).toHaveAttribute("aria-expanded", String(!choice.rail));
      await expectOnePiece(page, APP, { fits: true, atTop: false, label });
    }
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
    page.evaluate(({ entries, card, head }) => {
      const els = [...document.querySelectorAll(`${entries}, ${card}, ${head}`)];
      return {
        entries: els.map((el) => { const r = el.getBoundingClientRect(); return [r.left, r.top, r.width, r.height].map(Math.round).join(); }),
        words: Number(getComputedStyle(document.querySelector(`${entries} > span`)).opacity),
      };
    }, APP);
  const open = await places();
  expect(open.words).toBe(1);
  let last = 1;
  for (const to of [185, 160, 135]) {
    await pull(page, to, { hold: true });
    const at = await places();
    expect(at.entries, `held at ${to}`).toEqual(open.entries);
    expect(at.words, `held at ${to}`).toBeLessThan(last);
    last = at.words;
    expect(await page.evaluate(([x, side]) => document.elementFromPoint(x, 300).closest(side) === null, [to + 12, APP.side]), `held at ${to}`).toBe(true);
    await page.mouse.up();
    expect(await width(page)).toBe(NARROW);
  }
});

test("with the keyboard: arrows, Home and End set the width, Enter folds and opens, and the focus shows", async ({ page, request }) => {
  await setFrame(request, true);
  await signIn(page);
  await page.locator(APP.card).focus();
  await page.keyboard.press("Tab");
  const bar = edge(page);
  await expect(bar).toBeFocused();
  expect(await bar.evaluate((el) => ({ outline: getComputedStyle(el).outlineStyle, wide: parseFloat(getComputedStyle(el).outlineWidth) }))).toEqual({ outline: "solid", wide: 2 });
  const values = () => bar.evaluate((el) => ["now", "min", "max"].map((n) => Number(el.getAttribute(`aria-value${n}`))));
  await expect(bar).toHaveAttribute("aria-orientation", "vertical");
  expect(await bar.evaluate((el) => document.getElementById(el.getAttribute("aria-controls"))?.dataset.slot)).toBe("sidebar-container");
  expect(await values()).toEqual([USUAL, NARROW, WIDE]);
  for (const [name, wide, choice] of [
    ["ArrowRight", 258, { width: 258 }],
    ["ArrowLeft", 248, { width: 248 }],
    ["End", WIDE, { width: WIDE }],
    ["Home", NARROW, { width: NARROW }],
    ["ArrowLeft", NARROW, { width: NARROW }],
    ["Enter", RAIL, { width: NARROW, rail: true }],
    ["ArrowLeft", RAIL, { width: NARROW, rail: true }],
    ["Home", RAIL, { width: NARROW, rail: true }],
    ["ArrowRight", NARROW, { width: NARROW }],
    ["Enter", RAIL, { width: NARROW, rail: true }],
    ["End", WIDE, { width: WIDE }],
  ]) {
    await page.keyboard.press(name);
    expect(await width(page), name).toBe(wide);
    expect(await kept(page), name).toEqual(choice);
    expect(await values(), name).toEqual(choice.rail ? [RAIL, RAIL, WIDE] : [wide, NARROW, WIDE]);
    await expect(bar).toHaveAttribute("aria-valuetext", choice.rail ? /^(Collapsed|Ridotto alle icone)$/ : `${wide} px`);
    await expect(bar).toBeFocused();
  }
});

for (const [name, choice, wide] of [["the width", { width: 300 }, 300], ["the rail", { width: 300, rail: true }, RAIL], ["a width no longer offered", { width: 900 }, WIDE], ["nothing that can be read", "{", USUAL]]) {
  test(`kept in the browser, before the first paint: ${name}`, async ({ page, request }) => {
    await setFrame(request, true);
    await page.addInitScript((column) => {
      window.seen = new Set();
      const look = () => {
        const [col, main] = [document.querySelector(column), document.querySelector("main")];
        if (col && main) window.seen.add([col.getBoundingClientRect().width, main.getBoundingClientRect().left].map(Math.round).join());
        requestAnimationFrame(look);
      };
      requestAnimationFrame(look);
    }, COLUMN);
    // As the classic console writes it: one choice for both.
    await signIn(page, choice);
    await expect(page.locator("main h1")).toBeVisible();
    await page.waitForTimeout(500);
    expect(await page.evaluate(() => [...window.seen]), "one place from the first frame on").toHaveLength(1);
    expect(await width(page)).toBe(wide);
  });
}

for (const frame of [true, false]) {
  test(`with the frame ${frame ? "on" : "off"}, on the rail every entry keeps its height, its place in its list and its name`, async ({ page, request }) => {
    test.slow();
    await setFrame(request, frame);
    await page.addInitScript((k) => localStorage.setItem(k, "it"), APP.lang);
    await signIn(page);
    const read = () =>
      page.locator(`${APP.entries}, ${APP.help}`).evaluateAll((els) => els.map((el) => { const r = el.getBoundingClientRect(); return { name: el.querySelector("span").textContent, height: Math.round(r.height), top: r.top, bottom: r.bottom, left: el.querySelector("svg:not(.lucide-arrow-up-right)").getBoundingClientRect().left }; }));
    const open = await read();
    await button(page).click();
    await expect(button(page)).toBeFocused();
    expect(await width(page)).toBe(RAIL);
    const rail = await read();
    expect(rail.map(({ name, height }) => ({ name, height }))).toEqual(open.map(({ name, height }) => ({ name, height })));
    // One column of icons, in the rail's middle; between two of them at most a group's line with its own room.
    const { left: from } = await page.locator(COLUMN).evaluate((el) => el.getBoundingClientRect());
    for (const { name, left } of rail) expect(Math.abs(left + 9 - from - RAIL / 2), name).toBeLessThanOrEqual(1);
    const pages = rail.slice(0, -1);
    expect(Math.max(...pages.slice(1).map((r, i) => r.top - pages[i].bottom))).toBeLessThanOrEqual(19);

    const session = await page.context().newCDPSession(page);
    const { nodes } = await session.send("Accessibility.getFullAXTree");
    const names = nodes.filter((n) => ["button", "link"].includes(n.role?.value) && !n.ignored).map((n) => n.name.value);
    for (const { name } of open) expect(names.some((n) => n.startsWith(name)), `${name} in ${names.join(" | ")}`).toBe(true);
    // Not the one that fades away. On its way as a hand moves it: a name stays while the pointer goes from its entry to it.
    const tip = page.locator('[data-slot="tooltip-content"]:not([data-state="closed"])');
    const over = async (el) => {
      await el.scrollIntoViewIfNeeded();
      const box = await el.boundingBox();
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 8 });
    };
    for (const [i, { name }] of open.entries()) {
      const entry = page.locator(`${APP.entries}, ${APP.help}`).nth(i);
      await over(entry);
      await expect(tip).toContainText(name);
      await expect.poll(async () => Math.round((await tip.boundingBox()).x - from), name).toBeGreaterThan(RAIL);
    }
    await over(page.locator(APP.card));
    await expect(tip).toContainText("Proprietario");
    await expectAccessible(page, { include: COLUMN });
    // The account's menu and Help work from the rail.
    await page.locator(APP.card).click();
    const menu = page.getByRole("menu");
    await expect(menu).toBeInViewport({ ratio: 1 });
    // Once it has slid in, from the rail's own line on.
    await expect.poll(async () => (await menu.boundingBox()).x).toBeGreaterThanOrEqual(from + RAIL - 1);
    await page.keyboard.press("Escape");
    await expect(menu).toBeHidden();
    await page.locator(APP.help).click();
    await expect(page.locator(APP.help)).toHaveAttribute("aria-expanded", "true");
    await page.locator(APP.help).click();
    await button(page).click();
    expect(await width(page)).toBe(USUAL);
    // Open, the entries say their names themselves.
    await page.locator(APP.entries).nth(2).hover();
    await page.waitForTimeout(500);
    await expect(tip).toHaveCount(0);
  });
}

for (const frame of [true, false]) {
  test(`with the frame ${frame ? "on" : "off"}, no page scrolls sideways at the menu's widths`, async ({ page, request }) => {
    test.slow();
    await setFrame(request, frame);
    await page.addInitScript((k) => localStorage.setItem(k, "it"), APP.lang);
    await signIn(page);
    const over = [];
    for (const [w, h, menus] of [[1024, 768, [WIDE, "rail"]], [1366, 768, [NARROW, WIDE, "rail"]], [2576, 1290, [WIDE, "rail"]]]) {
      await page.setViewportSize({ width: w, height: h });
      for (const menu of menus) {
        if ((await button(page).getAttribute("aria-expanded")) === "false") await button(page).click();
        await edge(page).press({ [NARROW]: "Home", [WIDE]: "End", rail: "Enter" }[menu]);
        const hrefs = await page.locator(`${APP.entries}[href^="/console"]`).evaluateAll((els) => els.map((el) => el.getAttribute("href")));
        for (const href of hrefs) {
          await page.locator(`${APP.entries}[href="${href}"]`).click();
          await expect(page.locator(`${APP.entries}[href="${href}"]`)).toHaveAttribute("aria-current", "page");
          await expect(page.locator("main h1")).toBeVisible();
          await page.waitForLoadState("networkidle");
          const by = await sideways(page);
          if (by > 0) over.push(`${href}, window ${w}, menu ${menu}: ${by} px`);
        }
        if (menu === WIDE) expect(await width(page), `window ${w}`).toBeCloseTo(Math.max(USUAL, Math.min(WIDE, w / 4)), 0);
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
    /** What stays empty beside the page's content, up to the main column's padding. */
    const empty = async () => {
      await width(page);
      return page.locator("main").evaluate(async (main) => {
        const content = main.firstElementChild;
        await Promise.all(content.getAnimations().map((a) => a.finished.catch(() => {})));
        const { paddingLeft, paddingRight } = getComputedStyle(main);
        return Math.round(main.getBoundingClientRect().width - parseFloat(paddingLeft) - parseFloat(paddingRight) - content.getBoundingClientRect().width);
      });
    };
    const usual = await empty();
    if (!frame) expect(usual, "the page is as wide as before beside the usual menu").toBeGreaterThan(0);
    for (const to of [NARROW, 130, RAIL]) {
      await pull(page, to, { hold: true });
      expect(await empty(), `menu held at ${to} px`).toBeLessThanOrEqual(usual + 1);
      await page.mouse.up();
      expect(await empty(), `menu of ${to} px`).toBeLessThanOrEqual(usual + 1);
    }
  });
}

for (const long of [false, true]) {
  test(`in Italian every name is on one line at every width, and no row moves while the edge is pulled${long ? ", with a long name of the person and of the organisation" : ""}`, async ({ page, request }) => {
    test.slow();
    await setFrame(request, false);
    if (long) await withLongNames(page);
    await page.addInitScript((k) => localStorage.setItem(k, "it"), APP.lang);
    await signIn(page);
    for (const [w, h] of [[1526, 790], [1366, 768]]) {
      await page.setViewportSize({ width: w, height: h });
      expect(await width(page)).toBe(USUAL);
      await expectRowsStay(page, APP, { label: `${w}x${h}` });
      await button(page).click();
      expect(await width(page)).toBe(USUAL);
    }
  });
}

for (const lang of ["it", "en", "zh"]) {
  test(`at the smallest width every name is on one line: ${lang}`, async ({ page, request }) => {
    await setFrame(request, false);
    await page.addInitScript(([k, l]) => localStorage.setItem(k, l), [APP.lang, lang]);
    await signIn(page, { width: 200 });
    expect(await width(page)).toBe(NARROW);
    expect((await menuRows(page, APP)).broken).toEqual([]);
  });
}

for (const text of [1, 1.25]) {
  test(`a menu nobody has pulled is as wide as before 1.0.57: text of ${text * 100} %`, async ({ page, request }) => {
    await setFrame(request, false);
    await textAt(page, text);
    await signIn(page);
    for (const [w, h] of [[1526, 790], [1366, 768]]) {
      await page.setViewportSize({ width: w, height: h });
      expect(await width(page), `${w}x${h}`).toBe(text * USUAL);
      expect(await wordsRoom(page, APP)).toEqual([]);
    }
    expect(await kept(page)).toBeNull();
  });
}

test("a hand that trembles near the middle neither folds the menu nor opens it", async ({ page, request }) => {
  await setFrame(request, false);
  await signIn(page);
  await width(page);
  await expectNoTrembling(page, APP);
});

/** How far down each window the picture's middle was on the rail before the card went straight there (1.0.57), with the usual names and with long ones. */
const ON_RAIL = [
  [[1526, 790], [757, 787.5]],
  [[1366, 768], [750.4, 787.5]],
  [[1280, 720], [750.4, 787.5]],
];
for (const [[w, h], places] of ON_RAIL)
  test(`folded or opened, by its button or pulled at any speed, the menu takes the account's card straight to its place, and its picture is no lower than it was: ${w}x${h}`, async ({ page, request }) => {
    test.setTimeout(90_000);
    await setFrame(request, false);
    await page.setViewportSize({ width: w, height: h });
    // In Italian: the Inbox's name is as long as a narrow menu.
    await page.addInitScript((k) => localStorage.setItem(k, "it"), APP.lang);
    await signIn(page);
    await width(page);
    await expectCardGoesStraight(page, APP, { speeds: h === 790 ? [12, 24, 400] : [24], rail: places[0] });
    // Beside a page that gets longer, or shorter, as the menu opens.
    for (const as of ["longer", "shorter"]) {
      await page.reload();
      await width(page);
      await livelyPage(page, APP, as);
      await expectCardGoesStraight(page, APP, { speeds: [], rail: places[0], label: `a page that gets ${as}, ` });
    }
    // A line for the organization under the role: on the rail the picture is where it is with two lines.
    await withPerson(page);
    await page.reload();
    await expect(page.locator(APP.card)).toContainText("Comune di Esempio");
    await width(page);
    await expectCardGoesStraight(page, APP, { rail: places[0] });
    // A name on two lines, and the organization under the role.
    await withLongNames(page);
    await page.reload();
    await expect(page.locator(APP.card)).toContainText("Unione dei Comuni della Val Lunga");
    await width(page);
    await expectCardGoesStraight(page, APP, { rail: places[1] });
    await page.emulateMedia({ reducedMotion: "reduce" });
    await expectCardGoesStraight(page, APP, { speeds: [], rail: places[1] });
  });

for (const text of [1, 1.25])
  test(`the account's card is whole once the page has moved, with two lines, three and a long organization, the menu open and folded: text of ${text * 100} %`, async ({ page, request }) => {
    test.slow();
    await setFrame(request, false);
    await textAt(page, text);
    await page.addInitScript((k) => localStorage.setItem(k, "it"), APP.lang);
    await signIn(page);
    let tall;
    for (const person of [null, {}, { tenantName: "Unione dei Comuni della Val Lunga" }]) {
      if (person) {
        await withPerson(page, person);
        await page.reload();
        await expect(page.locator(APP.card)).toContainText(person.tenantName ?? "Comune di Esempio");
      }
      await longPage(page, APP);
      for (const [w, h] of [[1366, 768], [1280, 720]]) {
        await page.setViewportSize({ width: w, height: h });
        const label = `${w}x${h}, ${person ? (person.tenantName ?? "three lines") : "two lines"}`;
        await expectCardReached(page, APP, { label: `${label}, open` });
        await button(page).click();
        await width(page);
        tall = await expectCardReached(page, APP, { folded: true, tall, label: `${label}, folded` });
        await button(page).click();
        await width(page);
      }
    }
  });

test("a double click on the button folds the menu, or opens it, and presses nothing else", async ({ page, request }) => {
  await setFrame(request, false);
  await page.setViewportSize({ width: 1526, height: 790 });
  await page.addInitScript((k) => localStorage.setItem(k, "it"), APP.lang);
  await signIn(page);
  await width(page);
  await expectOnePressOfTwo(page, APP);
});

/** Entries at the menu's head, in its middle and at its foot, as `expectNextPressWorks` takes them. */
const ENTRIES = ["knowledge", "overview", "settings", "conversations", "usage"].map((name) => [`${APP.entries}[href="/console/${name}"]`, new RegExp(`/console/${name}`)]);
for (const [how, options] of [["the mouse", {}], ["the keyboard", { keys: true }]])
  test(`the menu folded or opened, the next press works at once on any entry: ${how}`, async ({ page, request }) => {
    test.slow();
    await setFrame(request, false);
    await page.addInitScript((k) => localStorage.setItem(k, "it"), APP.lang);
    await signIn(page);
    await width(page);
    await expectNextPressWorks(page, APP, ENTRIES, options);
  });

for (const as of [undefined, "longer", "shorter"])
  test(`with less motion the menu folds and opens in one step, to where it goes with motion: the page ${as ?? "as it is"}`, async ({ page, request }) => {
    test.setTimeout(120_000);
    await setFrame(request, false);
    await page.addInitScript((k) => localStorage.setItem(k, "it"), APP.lang);
    await signIn(page);
    await width(page);
    await expectOneStep(page, APP, { as });
  });

test("the menu comes to rest where it was to go, whatever the browser tells of first and whatever the page beside it does", async ({ page, request }) => {
  test.setTimeout(90_000);
  await setFrame(request, false);
  await page.addInitScript((k) => localStorage.setItem(k, "it"), APP.lang);
  await signIn(page);
  await width(page);
  await expectSamePlaceInAnyOrder(page, APP);
});

test("the menu turned back as it is about to arrive comes to rest where it has to be", async ({ page, request }) => {
  test.setTimeout(60_000 + 1_500 * Number(process.env.E2E_TWICE ?? 12));
  await setFrame(request, false);
  await page.addInitScript((k) => localStorage.setItem(k, "it"), APP.lang);
  await signIn(page);
  await width(page);
  await expectPlaceAfterTurningBack(page, APP);
});

test("the menu stays where it is while its edge is pulled beside a long text, also with the keys", async ({ page, request }) => {
  await setFrame(request, false);
  await page.addInitScript((k) => localStorage.setItem(k, "it"), APP.lang);
  await signIn(page);
  await width(page);
  await expectStaysWhilePulled(page, APP);
});

test("folded and opened beside a page that has moved, the menu keeps its foot where it is, and the account's card whole", async ({ page, request }) => {
  test.setTimeout(120_000);
  await setFrame(request, false);
  await withPerson(page);
  await page.addInitScript((k) => localStorage.setItem(k, "it"), APP.lang);
  await signIn(page);
  await width(page);
  await expectFootStays(page, APP, { key: "Control+b" });
});

test("with a browser that is busy as the menu folds or opens, the account's card still goes straight to its place", async ({ page, request }) => {
  await setFrame(request, false);
  await withLongNames(page);
  await page.addInitScript((k) => localStorage.setItem(k, "it"), APP.lang);
  await signIn(page);
  await width(page);
  await expectStraightWhenBusy(page, APP);
});

test("while the menu folds or opens the person goes on: the wheel moves it with the page, an entry the keyboard comes to is in sight", async ({ page, request }) => {
  await setFrame(request, false);
  await page.addInitScript((k) => localStorage.setItem(k, "it"), APP.lang);
  await signIn(page);
  await width(page);
  await expectPersonGoesFirst(page, APP);
});

test("whatever is done with the menu and the page, however quickly, the menu comes to rest where it has to be", async ({ page, request }) => {
  test.setTimeout(60_000 + 4_000 * Number(process.env.E2E_ROUNDS ?? 10));
  await page.setViewportSize({ width: 1280, height: 768 });
  await setFrame(request, false);
  await page.addInitScript((k) => localStorage.setItem(k, "it"), APP.lang);
  await signIn(page);
  await width(page);
  await expectPlaceWhateverIsDone(page, APP);
});

test("after a pull with the pointer the next key is not the edge's", async ({ page, request }) => {
  await setFrame(request, false);
  await signIn(page);
  await width(page);
  await expectNoFocusOnEdge(page, APP);
});

test("Escape gives a pull up", async ({ page, request }) => {
  await setFrame(request, false);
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
});

test("as the button folds the menu its words fade", async ({ page, request }) => {
  await setFrame(request, false);
  await page.addInitScript((k) => localStorage.setItem(k, "it"), APP.lang);
  await signIn(page);
  await width(page);
  await expectWordsFade(page, APP);
});

test("the menu is drawn with its fonts: nothing in it moves once it is there", async ({ page, request }) => {
  await setFrame(request, false);
  await signIn(page);
  // Slower than a font: the menu is drawn once the person is known.
  await page.route("**/v1/admin/me", async (route) => {
    await new Promise((ok) => setTimeout(ok, 400));
    await route.continue();
  });
  await page.addInitScript(([entries, card]) => {
    const seen = (window.drawn = []);
    const loaded = () => [...document.fonts].filter((f) => f.status === "loaded").map((f) => `${f.family} ${f.weight}`).sort().join();
    requestAnimationFrame(function step() {
      const parts = [entries, card].map((s) => document.querySelector(s));
      if (parts.every(Boolean)) seen.push(`${parts.map((el) => Math.round(el.getBoundingClientRect().top)).join()} with ${loaded()}`);
      requestAnimationFrame(step);
    });
  }, [APP.entries, APP.card]);
  await page.reload();
  await page.locator(APP.card).waitFor();
  await page.waitForTimeout(800);
  const drawn = [...new Set(await page.evaluate(() => window.drawn))];
  expect(drawn, drawn.join(" | ")).toHaveLength(1);
  expect(drawn[0]).toContain("Poppins");
});

test("folding takes about 180 ms, and none for a person who asked for less motion", async ({ page, request }) => {
  await setFrame(request, false);
  await signIn(page);
  const widths = () =>
    page.evaluate(async (column) => {
      const col = document.querySelector(column);
      const seen = [];
      const from = performance.now();
      document.querySelector('[data-slot="sidebar-fold"]').click();
      while (performance.now() - from < 400) {
        await new Promise(requestAnimationFrame);
        seen.push([Math.round(performance.now() - from), col.getBoundingClientRect().width]);
      }
      const end = seen.at(-1)[1];
      return { takes: seen.find(([, w]) => w === end)[0], steps: new Set(seen.map(([, w]) => w)).size, end };
    }, COLUMN);
  const moving = await widths();
  expect(moving.end).toBe(RAIL);
  expect(moving.steps, JSON.stringify(moving)).toBeGreaterThan(4);
  expect(moving.takes, JSON.stringify(moving)).toBeGreaterThan(100);
  expect(moving.takes, JSON.stringify(moving)).toBeLessThan(330);
  await page.emulateMedia({ reducedMotion: "reduce" });
  const still = await widths();
  expect(still.end).toBe(USUAL);
  expect(still.steps, JSON.stringify(still)).toBeLessThanOrEqual(2);
});

test("under 1024 px the menu is the phone's drawer, whatever was chosen; wider again it is the rail", async ({ page, request }) => {
  await setFrame(request, false);
  await signIn(page);
  await button(page).click();
  expect(await width(page)).toBe(RAIL);
  await page.setViewportSize({ width: 1000, height: 768 });
  await expect(page.locator(COLUMN)).toHaveCount(0);
  await page.getByRole("button", { name: /^(Open the menu|Apri il menu)$/ }).click();
  const drawer = page.getByRole("dialog");
  await expect(drawer.locator("nav a").nth(1).locator("span").first()).toBeInViewport({ ratio: 1 });
  await expect(drawer.locator('[data-slot="sidebar-fold"], [data-slot="sidebar-edge"]')).toHaveCount(0);
  await page.keyboard.press("Escape");
  await page.setViewportSize({ width: 1024, height: 768 });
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
    await longPage(page, APP);
    await finger(page, [283, 600], [283, 300]);
    await expect.poll(() => page.evaluate(() => scrollY)).toBeGreaterThan(100);
    expect(await width(page)).toBe(280);
    expect(await kept(page)).toEqual({ width: 280 });
  });

  test("two taps on the button fold the menu, or open it, and press nothing else; the next tap works at once on any entry", async ({ page, request }) => {
    test.slow();
    await page.setViewportSize({ width: 1024, height: 1366 });
    await setFrame(request, false);
    await page.addInitScript((k) => localStorage.setItem(k, "it"), APP.lang);
    await signIn(page);
    await width(page);
    await expectOnePressOfTwo(page, APP, { touch: true });
    await expectNextPressWorks(page, APP, ENTRIES, { touch: true });
  });

  test("the menu stays where it is while its edge is pulled beside a long text", async ({ page, request }) => {
    await setFrame(request, false);
    await page.addInitScript((k) => localStorage.setItem(k, "it"), APP.lang);
    await signIn(page);
    await width(page);
    await expectStaysWhilePulled(page, APP, { touch: true });
  });

  test("whatever is done with taps, however quickly, the menu comes to rest where it has to be", async ({ page, request }) => {
    test.setTimeout(60_000 + 4_000 * Number(process.env.E2E_ROUNDS ?? 10));
    await page.setViewportSize({ width: 1280, height: 768 });
    await setFrame(request, false);
    await page.addInitScript((k) => localStorage.setItem(k, "it"), APP.lang);
    await signIn(page);
    await width(page);
    await expectPlaceWhateverIsDone(page, APP, { touch: true });
  });

  test("everything in the menu is big enough, and the edge lies over no control, of the menu or of a page", async ({ page, request }) => {
    test.slow();
    await setFrame(request, true);
    await page.addInitScript((k) => localStorage.setItem(k, "it"), APP.lang);
    await signIn(page);
    await page.setViewportSize({ width: 1024, height: 768 });
    expect(await page.evaluate(() => matchMedia("(pointer:coarse)").matches)).toBe(true);
    const found = [];
    for (const menu of ["open", "folded"]) {
      if (menu === "folded") await button(page).tap();
      await expect(button(page)).toHaveAttribute("aria-expanded", String(menu === "open"));
      await width(page);
      const hrefs = await page.locator(`${APP.entries}[href^="/console"]`).evaluateAll((els) => els.map((el) => el.getAttribute("href")));
      for (const href of hrefs) {
        await page.locator(`${APP.entries}[href="${href}"]`).click();
        await expect(page.locator(`${APP.entries}[href="${href}"]`)).toHaveAttribute("aria-current", "page");
        await expect(page.locator("main h1")).toBeVisible();
        await page.waitForLoadState("networkidle");
        for (const fault of await fingerFaults(page, APP)) found.push(`${href}, menu ${menu}: ${fault}`);
      }
    }
    expect(found).toEqual([]);
  });
});
