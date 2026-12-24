// The side menu of either console beside a long page: where its parts are in the window at the page's top, middle and end,
// and whether anything moves by itself.
import { expect } from "./helpers.js";

/** Where the parts are, in each console. */
export const CLASSIC = { side: ".side", edge: ".side-edge", fold: ".side .side-fold", column: ".side-col", head: ".brand", entries: ".side .nav .nav-item", icon: ".icon", card: ".side .account > .who", help: ".side .help-open", menu: ".side .account-menu", role: ".side .who .role", words: [".side .nav .nav-item>span:not(.nav-count)", ".side .brand-text", ".side .who-text"], lang: "m-ai-a-admin-lang", box: "#app > .layout", main: "main", low: [1280, 720] };
export const APP = {
  side: '[data-slot="sidebar-container"]',
  edge: '[data-slot="sidebar-edge"]',
  fold: '[data-slot="sidebar-fold"]',
  column: '[data-slot="sidebar"]:not([data-mobile])',
  head: "[data-sidebar=header]",
  entries: '[data-slot="sidebar-container"] nav a',
  // The entry's own, not the sign beside the name of one that opens the classic console.
  icon: "svg:not(.lucide-arrow-up-right)",
  card: '[data-slot="sidebar-footer"] button[aria-haspopup]',
  help: '[data-slot="sidebar-footer"] button:not([aria-haspopup], [data-slot="sidebar-fold"])',
  menu: '[role="menu"]',
  role: '[data-slot="sidebar-footer"] button[aria-haspopup] [dir="auto"] >> nth=0',
  words: ['[data-slot="sidebar-container"] nav a > span:last-child', "[data-sidebar=header] .grid", '[data-slot="sidebar-footer"] button[aria-haspopup] > span:last-child'],
  lang: "m-ai-a-console-lang",
  box: ".cf-box",
  main: "main",
  // A window the menu of one who signed in with the key is taller than, by another height open than folded.
  low: [1526, 790],
};

/** Makes the page, and those opened after it, 2400 px longer, so it scrolls at every window size. */
export const longPage = (page, { main }) => page.locator(main).last().evaluate((el) => void (el.style.paddingBottom = "2400px"));

/**
 * Makes the page, and those opened after it, longer (text) or shorter (pictures) as the menu beside it takes more room, by some
 * hundred px at its head and at its foot: the browser then moves the page, to keep what is read or because it ends earlier.
 */
export const livelyPage = (page, { main }, as) =>
  page.locator(main).last().evaluate((el, as) => {
    const part = document.createElement("div");
    if (as === "longer") part.textContent = "A page with much to read has more lines where it is narrower. ".repeat(100);
    else part.style.aspectRatio = "1 / 1.2";
    el.prepend(part);
    el.append(part.cloneNode(true));
  }, as);

/** Before the sign-in: a person of an organisation, as the server could send them: their card has a line for each. */
export const withPerson = (page, { name = "Maria Example", tenantName = "Comune di Esempio", ...rest } = {}) =>
  page.route("**/v1/admin/me", async (route) => {
    const res = await route.fetch();
    const me = await res.json();
    await route.fulfill({ response: res, json: { ...me, type: "user", name, email: "maria@example.com", tenantName, tenantNameFromSetup: false, ...rest, brand: { ...me.brand, ...rest.brand } } });
  });

/** The same with long names. */
export const withLongNames = (page) =>
  withPerson(page, {
    name: "Maria Antonietta Example",
    tenantName: "Unione dei Comuni della Val Lunga",
    brand: { name: "Comune di Esempio della Val Lunga", subtitle: "Portale dei servizi digitali al cittadino" },
  });

/** Where every row of the menu stands in the window and how tall it is, and the entries whose name is not whole on one line. */
export const menuRows = (page, where) =>
  page.evaluate((at) => {
    const half = (n) => Math.round(n * 2) / 2;
    const all = [...document.querySelectorAll(`${at.entries}, ${at.help}, ${at.fold}, ${at.card}`)];
    const rows = Object.fromEntries(all.map((el, i) => { const r = el.getBoundingClientRect(); return [i, `${half(r.top)}, ${half(r.height)} high`]; }));
    const range = document.createRange();
    const count = document.querySelector(`${at.side} .nav-count`)?.getBoundingClientRect();
    const broken = [...document.querySelectorAll(`${at.entries}, ${at.help}`)].flatMap((el) => {
      const words = el.querySelector(":scope > span:not(.nav-count)");
      range.selectNodeContents(words);
      const [r, parts] = [range.getBoundingClientRect(), [...range.getClientRects()]];
      // A line has room over its letters, a fifth of its height.
      const under = count && r.right > count.left && r.left < count.right && r.bottom > count.top && r.top + r.height / 5 < count.bottom;
      const lines = new Set(parts.map((p) => Math.round(p.top))).size;
      return lines > 1 || r.right > el.getBoundingClientRect().right - 4 || under ? [`${words.textContent}: ${lines} lines, to ${r.right}${under ? ", under the number" : ""}`] : [];
    });
    return { rows, broken };
  }, where);

/**
 * The edge pulled from the largest width to near the rail: each name stays whole on one line, and no row of the menu moves or
 * changes its height. Folding, the entries keep their height and the first its place; only where a group's title gives way to a
 * line do those under it come nearer.
 */
export async function expectRowsStay(page, where, { label }) {
  // A menu taller than the window may have gone up with the page (a press on its button brings it in sight); folded, it fits.
  await page.evaluate(() => scrollTo(0, 0));
  const usual = await menuRows(page, where);
  expect(usual.broken, label).toEqual([]);
  const box = await page.locator(where.column).boundingBox();
  const at = box.x + box.width - 1;
  const hold = async (to) => {
    await page.mouse.move(at + to - box.width, 500);
    await page.evaluate(() => new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(ok))));
  };
  await page.mouse.move(at, 500);
  await page.mouse.down();
  for (const to of [320, 290, 260, 247, 243, 240, 232, 226, 218, 211, 210, 209, 190, 160, 130]) {
    await hold(to);
    expect(await page.locator(where.column).evaluate((el) => Math.round(el.getBoundingClientRect().width)), `${label}, ${to} px`).toBe(to);
    expect(await menuRows(page, where), `${label}, ${to} px`).toEqual(usual);
  }
  const entries = () => page.locator(where.entries).evaluateAll((els) => els.map((el) => el.getBoundingClientRect()).map(({ top, height }) => ({ top, height })));
  const open = await entries();
  await hold(110);
  await expect(page.locator(where.fold)).toHaveAttribute("aria-expanded", "false");
  await page.waitForTimeout(300);
  const rail = await entries();
  expect(rail.map((r) => Math.round(r.height)), `${label}, folded`).toEqual(open.map((r) => Math.round(r.height)));
  expect(Math.abs(rail[0].top - open[0].top), `${label}, folded`).toBeLessThanOrEqual(1);
  const [was, now] = [open, rail].map((all) => all.slice(1).map((r, i) => r.top - all[i].top - all[i].height));
  const moved = was.map((gap, i) => (gap < 4 ? Math.abs(now[i] - gap) <= 1 : now[i] > 4 && now[i] <= gap));
  expect(moved, `${label}, folded: gaps ${was.map(Math.round)} then ${now.map(Math.round)}`).not.toContain(false);
  await page.mouse.up();
}

/**
 * The account's card and the picture in it go, as the menu is folded and opened, by its button and pulled, from their first
 * place to their last and never past either, in every frame the browser draws; pulled narrower they stay where they are.
 * `speeds`: the pulls', in px at a time. `rail`: how far down the window the picture's middle is on the rail, at most, with
 * the page at its top. The same on a page that has moved, in its middle and at its end. `label`: of the page beside it.
 */
export async function expectCardGoesStraight(page, { card, fold, edge }, { speeds = [24], rail, label = "" }) {
  // As a frame begins: between a press and the next frame the places are not yet those that are drawn.
  const press = () => page.evaluate((fold) => new Promise((ok) => requestAnimationFrame(() => ok(document.querySelector(fold).click()))), fold);
  // `by` px at a time, each drawn before the next.
  const pull = (to, by) => async () => {
    const { x, width } = await page.locator(edge).boundingBox();
    const from = x + width / 2;
    await page.mouse.move(from, 300);
    await page.mouse.down();
    for (let i = 1, n = Math.ceil(Math.abs(to - from) / by); i <= n; i++) {
      await page.mouse.move(from + ((to - from) * i) / n, 300);
      await page.evaluate(() => new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(ok))));
    }
    await page.mouse.up();
  };
  const pulls = speeds.flatMap((by) => [[`pulled to the rail, ${by} px at a time`, pull(20, by), "rail"], [`pulled open, ${by} px at a time`, pull(400, by), "open"]]);
  const still = speeds.length > 1 ? [["pulled narrower", pull(225, 100)], ["pulled wider", pull(400, 100)]] : [];
  const presses = [["folded", press, "rail"], ["opened", press, "open"]];
  const ways = (share, where, all) => all.map(([way, ...rest]) => [share, `${way}${where}`, ...rest]);
  const every = [...ways(0, "", [...presses, ...pulls, ...still]), ...ways(0.5, ", the page at its middle", presses), ...ways(1, ", the page at its end", [...presses, ...pulls.slice(-2)])];
  // (Less of the page is left there than the menu grows by. A page not much longer than the window has no such place.)
  every.push(...ways("near", ", the page 12 px from its end", presses));
  for (const [share, way, act, to] of every) {
    const most = await page.evaluate(async (share) => {
      const most = document.documentElement.scrollHeight - innerHeight;
      // (Coming down, the menu's foot is at the window's bottom.)
      if (share === "near") scrollTo(0, 0), await new Promise((ok) => setTimeout(ok, 100));
      scrollTo(0, share === "near" ? most - 12 : share * most);
      return most;
    }, share);
    if (share === "near" && most < 200) continue;
    await page.waitForTimeout(100);
    await page.evaluate((card) => {
      const seen = [];
      const places = () => {
        const [whole, picture] = [document.querySelector(card), document.querySelector(card).firstElementChild].map((el) => el.getBoundingClientRect());
        return [whole.top, picture.top + picture.height / 2];
      };
      window.cardPlaces = seen;
      requestAnimationFrame(function step() {
        if (window.cardPlaces !== seen) return;
        // Once the frame is drawn: what follows the menu's height is set between the layout and the paint.
        const drawn = new MessageChannel();
        drawn.port1.onmessage = () => seen.push(places());
        drawn.port2.postMessage(0);
        requestAnimationFrame(step);
      });
      seen.push(places());
    }, card);
    await act();
    await page.waitForTimeout(300);
    const places = await page.evaluate(() => window.cardPlaces.splice(0));
    await page.evaluate(() => (window.cardPlaces = null));
    for (const [i, part] of ["the card's top", "the picture's middle"].entries()) {
      const at = places.map((p) => p[i]);
      const [first, last] = [at[0], at.at(-1)];
      const said = `${label}${way}, ${part}: ${at.map((t) => Math.round(t * 10) / 10).join(" ")}`;
      if (!to) expect(last, said).toBeCloseTo(first, 0);
      // (The browser moves a page by whole px: where it ends, the menu's foot is up to half a one higher in some frames.)
      const within = share === 1 || share === "near" ? 0.75 : 0.5;
      expect(Math.min(...at), said).toBeGreaterThanOrEqual(Math.min(first, last) - within);
      expect(Math.max(...at), said).toBeLessThanOrEqual(Math.max(first, last) + within);
      if (to === "rail" && i && !share) expect(last, said).toBeLessThanOrEqual(rail + 0.5);
    }
    // Where the page ended the card is whole, though the page may have got longer.
    const foot = await page.evaluate((card) => document.querySelector(card).getBoundingClientRect().bottom - innerHeight, card);
    if (share === 1 || share === "near") expect(foot, `${label}${way}: the card under the window's bottom, px`).toBeLessThanOrEqual(0.5);
  }
}

/**
 * The account's card is whole in the window once the page has moved, at its middle and at its end, however many lines it has;
 * folded it is as tall as `tall`, and so in the same place, with any words. Returns that height.
 */
export async function expectCardReached(page, where, { folded, tall, label }) {
  // Downwards: a page that goes back up shows the menu's head first.
  await menuAt(page, where, 0);
  for (const share of [0.5, 1]) {
    const at = await menuAt(page, where, share);
    const said = `${label}, the page at ${share}: ${JSON.stringify(at)}`;
    expect(at.cardInside, said).toBe(true);
    expect(Math.abs(at.gap), said).toBeLessThanOrEqual(1.5);
    expect(at.covered, said).toEqual([]);
  }
  const { height } = await page.locator(where.card).boundingBox();
  if (folded && tall) expect(height, label).toBeCloseTo(tall, 0);
  return height;
}

/** Presses the window at a place, with the mouse or with a finger. */
const pressAt = (page, { x, y }, touch) => (touch ? page.touchscreen.tap(x, y) : page.mouse.click(x, y));

/**
 * Where a person presses a part of the menu, also on its way: on its picture, and where the part is now as well as at the end of
 * its way, so that it is still there when the press comes. Nothing while something covers it.
 */
const spot = (selector) => {
  const part = document.querySelector(selector);
  const picture = part.querySelector("svg, .avatar, [data-slot=avatar]") ?? part;
  const boxes = () => [picture, part].map((el) => el.getBoundingClientRect());
  const now = boxes();
  const ends = (a) => a.effect.getComputedTiming().endTime;
  const going = document.getAnimations().filter((a) => a.playState === "running" && Number.isFinite(ends(a))).map((a) => [a, a.currentTime]);
  for (const [a] of going) a.currentTime = ends(a);
  const end = boxes();
  for (const [a, t] of going) a.currentTime = t;
  const [left, right] = [Math.max(now[0].left, end[0].left), Math.min(now[0].right, end[0].right)];
  const [top, bottom] = [Math.max(now[1].top, end[1].top), Math.min(now[1].bottom, end[1].bottom)];
  const at = { x: (left + right) / 2, y: (top + bottom) / 2 };
  return right - left >= 4 && bottom - top >= 4 && part.contains(document.elementFromPoint(at.x, at.y)) && at;
};
const place = async (page, selector) => (await page.waitForFunction(spot, selector, { timeout: 2000 })).jsonValue();

/**
 * Two presses in the same place, with the mouse or with a finger, on the button that folds the menu and on the one that opens
 * it, do that alone, and so do three or four, each 0.22 s after the one before: what comes under the pointer is not pressed.
 */
export async function expectOnePressOfTwo(page, where, { touch = false } = {}) {
  const url = page.url();
  const button = page.locator(where.fold);
  for (const [does, open, run] of [["folds", "false"], ["opens", "true"], ["folds", "false", 3], ["opens", "true", 4]]) {
    await button.scrollIntoViewIfNeeded();
    const { x, y } = await place(page, where.fold);
    if (run)
      for (let i = 0; i < run; i++) {
        await pressAt(page, { x: x + 2 * i, y: y - i }, touch);
        await page.waitForTimeout(220);
      }
    else if (touch) {
      await page.touchscreen.tap(x, y);
      await page.waitForTimeout(110);
      // A finger does not come back to the same point.
      await page.touchscreen.tap(x + 7, y - 6);
    } else await page.mouse.dblclick(x, y, { delay: 40 });
    await page.waitForTimeout(500);
    await expect(button, does).toHaveAttribute("aria-expanded", open);
    expect(page.url(), does).toBe(url);
    await expect(page.locator(where.help), `${does}, Help`).not.toHaveAttribute("aria-expanded", "true");
    await expect(page.locator(where.menu), `${does}, the account's menu`).toBeHidden();
    expect(await page.evaluate(() => String(getSelection())), `${does}, no word selected`).toBe("");
  }
  // The button's next press works, at once where it has gone; and the keyboard's is never taken.
  await pressAt(page, await place(page, where.fold), touch);
  await expect(button, "folds").toHaveAttribute("aria-expanded", "false");
  await pressAt(page, await place(page, where.fold), touch);
  await expect(button, "a press at once where the button is now").toHaveAttribute("aria-expanded", "true");
  await page.waitForTimeout(450);
  await button.click();
  await page.keyboard.press("Enter");
  await expect(button, "Enter at once").toHaveAttribute("aria-expanded", "true");
}

/**
 * After the press that folds the menu, or opens it, the next one works at once wherever it lands but there, also while the
 * menu moves: an entry opens its page (`entries`: selector and address of each), the account's card its menu. `touch`: with a
 * finger; `keys`: the next one is Enter on the entry. The whole menu is in the window.
 */
export async function expectNextPressWorks(page, where, entries, { touch = false, keys = false } = {}) {
  // (A press on the button just before is over.)
  await page.waitForTimeout(450);
  let turn = 0;
  for (const wait of [0, 60, 150, 300])
    for (const does of ["folded", "opened"]) {
      const [entry, address] = entries[turn++ % entries.length];
      const said = `${does}, then ${wait} ms later ${entry}`;
      await expect(page.locator(where.fold), said).toHaveAttribute("aria-expanded", String(does === "folded"));
      await pressAt(page, await place(page, where.fold), touch);
      if (wait) await page.waitForTimeout(wait);
      if (keys) await page.locator(entry).press("Enter");
      else await pressAt(page, await place(page, entry), touch);
      await expect(page, said).toHaveURL(address, { timeout: 2500 });
      await page.waitForTimeout(450);
    }
  if (keys) return;
  for (const does of ["folded", "opened"]) {
    await pressAt(page, await place(page, where.fold), touch);
    await pressAt(page, await place(page, where.card), touch);
    await expect(page.locator(where.menu), `${does}, the account's menu`).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.locator(where.menu)).toBeHidden();
    await page.waitForTimeout(450);
  }
}

/**
 * With less motion the menu goes to its other place in one step: every frame drawn after a press, at whatever moment between two
 * frames it comes, has the card where it stays, which is where it is with motion too. The page at its top, middle and end, as it
 * is and longer or shorter as the menu opens. `times` (E2E_TIMES): how often each, after the first time with motion.
 */
export async function expectOneStep(page, where, { as, times = Number(process.env.E2E_TIMES ?? 1) }) {
  if (as) await livelyPage(page, where, as);
  for (const [width, height] of [where.low, [1366, 768]]) {
    await page.setViewportSize({ width, height });
    for (const share of [0, 0.5, 1]) {
      const ends = { false: [], true: [] };
      for (let i = 0; i <= times; i++)
        for (const open of [false, true]) {
          // The first time with motion.
          await page.emulateMedia({ reducedMotion: i ? "reduce" : "no-preference" });
          // Always from the page's top: where a tall menu is depends on the way the page has come.
          for (const to of [0, share]) {
            await page.evaluate((share) => scrollTo({ top: share * (document.documentElement.scrollHeight - innerHeight), behavior: "instant" }), to);
            await page.waitForTimeout(to ? 250 : 80);
          }
          const tops = await page.evaluate(
            async ([fold, card, late]) => {
              const [drawn, frame] = [[], () => new Promise((ok) => requestAnimationFrame(ok))];
              let [frames, pressed, on] = [0, Infinity, true];
              requestAnimationFrame(function step() {
                if (!on) return;
                const [mine, after] = [++frames, new MessageChannel()];
                // Read once the frame is drawn; one that had begun before the press shows what was before it.
                after.port1.onmessage = () => mine > pressed && drawn.push(document.querySelector(card).getBoundingClientRect().top);
                after.port2.postMessage(0);
                requestAnimationFrame(step);
              });
              await frame();
              await new Promise((ok) => setTimeout(ok, late));
              document.querySelector(fold).click();
              pressed = frames;
              await new Promise((ok) => setTimeout(ok, 500));
              on = false;
              return drawn;
            },
            [where.fold, where.card, (i * 5) % 16],
          );
          const said = `${width}x${height}, the page ${as ?? "as it is"}, at ${share}, ${open ? "opened" : "folded"}, time ${i}: ${tops.map((t) => Math.round(t * 10) / 10).join(" ")}`;
          const last = tops.at(-1);
          if (i) for (const top of tops) expect(Math.abs(top - last), said).toBeLessThanOrEqual(0.6);
          ends[open].push(last);
          expect(Math.abs(last - ends[open][0]), `${said}; the times before ${ends[open]}`).toBeLessThanOrEqual(1);
        }
    }
  }
}

/**
 * Where the menu comes to rest is decided by how it was before the press, and by nothing that comes in the same moment: the
 * browser moves the page as its text gets other lines, and tells of it (scroll, scrollend) before the menu is measured or
 * after; the page beside it may get longer or shorter by itself. Each forced at each moment, at the page's end, where one
 * frame decides whether the card is whole; as many places as there are forms, with motion and without.
 */
export async function expectSamePlaceInAnyOrder(page, where) {
  await livelyPage(page, where, "longer");
  await page.setViewportSize({ width: where.low[0], height: where.low[1] });
  const orders = [["nothing", "at once"]];
  for (const when of ["at once", "before the frame is laid out", "once it is drawn"]) for (const what of ["told", "longer", "shorter"]) orders.push([what, when]);
  for (const reducedMotion of ["reduce", "no-preference"]) {
    await page.emulateMedia({ reducedMotion });
    const places = { folded: new Map(), opened: new Map() };
    for (const [what, when] of orders)
      for (const does of ["folded", "opened"]) {
        const top = await page.evaluate(
          async ([fold, card, main, what, when]) => {
            const [wait, root] = [(ms) => new Promise((ok) => setTimeout(ok, ms)), document.documentElement];
            const part = [...document.querySelectorAll(main)].at(-1);
            for (const to of [0, 1]) {
              scrollTo({ top: to * (root.scrollHeight - innerHeight), behavior: "instant" });
              await wait(80);
            }
            const does = () => {
              // (Laid out here, so the browser has moved the page already.)
              void part.offsetHeight;
              if (what === "told") for (const type of ["scroll", "scrollend"]) dispatchEvent(new Event(type));
              if (what === "longer") part.style.paddingBottom = "400px";
              if (what === "shorter") part.style.paddingBottom = "0";
              void part.offsetHeight;
            };
            document.querySelector(fold).click();
            // (The new console's menu changes its form as the press is over.)
            await null;
            if (when === "at once") does();
            else
              requestAnimationFrame(() => {
                if (when === "before the frame is laid out") return does();
                const after = new MessageChannel();
                after.port1.onmessage = does;
                after.port2.postMessage(0);
              });
            await wait(450);
            const { top } = document.querySelector(card).getBoundingClientRect();
            part.style.paddingBottom = "";
            return top;
          },
          [where.fold, where.card, where.main, what, when],
        );
        places[does].set(`${what}, ${when}`, Math.round(top));
      }
    for (const [does, all] of Object.entries(places)) expect(new Set(all.values()).size, `${does}, ${reducedMotion}: ${JSON.stringify([...all])}`).toBe(1);
  }
}

/** Numbers in a row, the same for the same seed. */
const numbers = (seed) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
};

/** Once the menu is let go of and nothing of it, nor the page, has moved for five frames: however slow the browser is, but within five seconds. */
const atRest = (page, { side, column }) =>
  page.evaluate(
    async ([side, column]) => {
      const [menu, all] = [side, column].map((el) => document.querySelector(el));
      const goes = (a) => a.playState === "running" && all.contains(a.effect.target) && Number.isFinite(a.effect.getComputedTiming().endTime);
      const until = performance.now() + 5000;
      for (let still = 0, was = ""; still < 5 && performance.now() < until; ) {
        await new Promise(requestAnimationFrame);
        const { top, height } = menu.getBoundingClientRect();
        const now = [top, height, all.getBoundingClientRect().width, scrollY].join();
        still = now === was && !menu.parentElement.hasAttribute("data-turns") && !document.getAnimations().some(goes) ? still + 1 : 0;
        was = now;
      }
    },
    [side, column],
  );

/** The menu's top and foot, the card's foot and the page's place, before `act` and in every frame drawn from then until the menu is at rest. */
async function drawnWhile(page, where, act) {
  await page.evaluate(([side, card]) => {
    const seen = (window.menuPlaces = []);
    const read = () => {
      const [menu, one] = [side, card].map((el) => document.querySelector(el).getBoundingClientRect());
      seen.push({ top: menu.top, foot: menu.bottom, card: one.bottom, page: scrollY });
    };
    read();
    requestAnimationFrame(function step() {
      if (window.menuPlaces !== seen) return;
      const drawn = new MessageChannel();
      drawn.port1.onmessage = read;
      drawn.port2.postMessage(0);
      requestAnimationFrame(step);
    });
  }, [where.side, where.card]);
  await act();
  await atRest(page, where);
  return page.evaluate(() => {
    const seen = window.menuPlaces;
    window.menuPlaces = null;
    return seen;
  });
}

/** Where the menu is, and what is not as it has to be once nothing moves. */
const restingPlace = (page, where) =>
  page.evaluate(({ side, card }) => {
    const menu = document.querySelector(side);
    const column = menu.parentElement;
    const [m, c, k] = [menu, column, document.querySelector(card)].map((el) => el.getBoundingClientRect());
    const values = [...column.style].filter((name) => name.startsWith("--")).map((name) => `${name}: ${column.style.getPropertyValue(name)}`);
    const wrong = values.filter((v) => !/: (-?[\d.]+(e-?\d+)?px|[\d.]+)$/.test(v));
    if (column.hasAttribute("data-turns")) wrong.push("still on its way");
    // Its foot never over the window's bottom, its top never under the window's; and always in its column.
    const lowest = c.bottom - m.height;
    const [least, most] = [innerHeight - m.height, Math.max(0, innerHeight - m.height)].map((at) => Math.max(c.top, Math.min(at, lowest)));
    if (!(m.top >= least - 1 && m.top <= most + 1)) wrong.push(`its top at ${m.top}, not from ${least} to ${most}`);
    const end = scrollY > 0 && scrollY >= document.documentElement.scrollHeight - innerHeight - 1;
    if (end && !(k.bottom <= innerHeight + 1)) wrong.push(`the card's foot at ${k.bottom}, the window's at ${innerHeight}`);
    return { top: m.top, foot: m.bottom, page: scrollY, wrong, values };
  }, where);

/**
 * Whatever a person does with the menu and the page, however quickly, the menu comes to rest where it has to be: rounds of a few
 * things done at random (E2E_ROUNDS, E2E_SEED). Then a new measure moves nothing; and where the page has come down to a place
 * and only the menu is folded and opened, a few times, it is where a page that comes down there has it: the same one, or, every
 * third round, one loaded anew. `touch`: with a finger.
 */
export async function expectPlaceWhateverIsDone(page, where, { touch = false, rounds = Number(process.env.E2E_ROUNDS ?? 10), seed = Number(process.env.E2E_SEED ?? 412) } = {}) {
  const next = numbers(seed);
  const one = (of) => of[Math.floor(next() * of.length)];
  const now = { text: 100, window: [1280, 768], length: 0, row: 0 };
  const scroll = (share) => page.evaluate((share) => scrollTo({ top: share * (document.documentElement.scrollHeight - innerHeight), behavior: "instant" }), share);
  const does = {
    press: async () => {
      const at = await page.evaluate(spot, where.fold);
      if (at) await pressAt(page, at, touch);
      else await does.click();
    },
    click: () => page.evaluate((fold) => document.querySelector(fold).click(), where.fold),
    key: async () => {
      await page.evaluate((fold) => document.querySelector(fold).focus({ preventScroll: true }), where.fold);
      await page.keyboard.press("Enter");
    },
    text: (to = one([100, 118, 125, 150])) => page.evaluate((to) => void (document.documentElement.style.fontSize = to === 100 ? "" : `${to}%`), (now.text = to)),
    motion: () => page.emulateMedia({ reducedMotion: one(["reduce", "no-preference"]) }),
    window: ([width, height] = one([[1280, 420], [1280, 560], [1280, 720], [1366, 768], [1526, 790], [1280, 1100]])) => page.setViewportSize({ width, height }).then(() => (now.window = [width, height])),
    length: (to = one([0, 700, 2400])) => page.locator(where.main).last().evaluate((el, to) => void (el.style.paddingBottom = to ? `${to}px` : ""), (now.length = to)),
    // Over «Help», as a notice that comes and goes by itself.
    row: (tall = one([0, 34, 60])) =>
      page.evaluate(([help, tall]) => {
        document.querySelector("[data-row]")?.remove();
        const line = document.querySelector(help).closest(".help-entry, [data-sidebar=menu]");
        // (The classic console's line goes on under itself.)
        const at = line.matches(".help-entry") ? "afterbegin" : "beforebegin";
        if (tall) line.insertAdjacentHTML(at, `<div data-row style="flex:none;width:100%;height:${tall}px"></div>`);
      }, [where.help, (now.row = tall)]),
    scroll: (to = one([0, 0.3, 0.5, 1])) => scroll(to),
    wheel: () => page.mouse.wheel(0, one([-900, -200, 200, 900])),
  };
  // A finger has no wheel; folding and opening come more often than the rest.
  const all = [...["press", "press", "click", "key", "key"], ...Object.keys(does).filter((name) => !touch || name !== "wheel")];
  const said = [];
  for (let round = 1; round <= rounds; round++) {
    const done = [];
    for (let i = 0, n = 2 + Math.floor(next() * 5); i < n; i++) {
      const [name, pause] = [one(all), one([0, 4, 16, 50, 90, 120, 200, 500])];
      done.push(`${name}, ${pause} ms`);
      await does[name]();
      if (pause) await page.waitForTimeout(pause);
    }
    // (A wheel's turn may begin a little later.)
    await page.waitForTimeout(300);
    await atRest(page, where);
    said.push(done.join("; "));
    const about = () => `seed ${seed}, round ${round}, ${JSON.stringify(now)}, after: ${said.slice(-3).join(" | ")}`;
    const at = await restingPlace(page, where);
    expect(at.wrong, `${about()}; ${at.values.join(", ")}`).toEqual([]);
    await page.evaluate(() => dispatchEvent(new Event("resize")));
    expect((await restingPlace(page, where)).top, `${about()}: measured again`).toBeCloseTo(at.top, 0);
    // The menu alone. Its page long enough to come down to the menu's foot in every window and at every text size.
    const { length } = now;
    await does.length(2400);
    const down = async (to) => {
      for (const top of [0, to]) {
        await page.evaluate((top) => scrollTo({ top, behavior: "instant" }), top);
        await atRest(page, where);
      }
    };
    await down((await page.evaluate(() => document.documentElement.scrollHeight - innerHeight)) * one([0.4, 0.7, 1]));
    const alone = [];
    for (let i = 0, n = 1 + Math.floor(next() * 3); i < n; i++) {
      const [name, pause] = [one(["press", "click", "key"]), one([0, 50, 120, 400])];
      alone.push(`${name}, ${pause} ms`);
      await does[name]();
      if (pause) await page.waitForTimeout(pause);
    }
    await atRest(page, where);
    const left = await restingPlace(page, where);
    if (round % 3 === 0) {
      await page.reload();
      await page.locator(where.fold).waitFor();
      for (const name of ["text", "length", "row"]) await does[name](now[name]);
      // (Its page is drawn by then.)
      await page.waitForTimeout(700);
    }
    await down(left.page);
    const anew = await restingPlace(page, where);
    const both = `${about()}, then the menu alone, ${alone.join("; ")}: ${JSON.stringify([left, anew])}`;
    expect([...left.wrong, ...anew.wrong], both).toEqual([]);
    for (const part of ["top", "foot"]) expect(Math.abs(left[part] - anew[part]), both).toBeLessThanOrEqual(1);
    await does.length(length);
  }
  console.log(`${rounds} rounds of the menu at random${touch ? " with a finger" : ""}: seed ${seed}`);
}

/**
 * The menu folded, or opened, and turned back 0.12 to 0.17 s later, as it is about to arrive: `rounds` times (E2E_TWICE,
 * E2E_SEED), on a page loaded anew every twentieth; every fourth time the page is then scrolled and the menu folds and opens.
 */
export async function expectPlaceAfterTurningBack(page, where, { rounds = Number(process.env.E2E_TWICE ?? 12), seed = Number(process.env.E2E_SEED ?? 412) } = {}) {
  const next = numbers(seed);
  const press = () => page.evaluate((fold) => document.querySelector(fold).click(), where.fold);
  for (let round = 1; round <= rounds; round++) {
    const [first, apart] = [next() * 16, 120 + next() * 50];
    const about = `seed ${seed}, round ${round}, ${Math.round(apart)} ms apart`;
    const right = async (after) => {
      await atRest(page, where);
      const at = await restingPlace(page, where);
      expect(at.wrong, `${about}${after}: ${at.values.join(", ")}`).toEqual([]);
    };
    await page.evaluate(
      async ([fold, first, apart]) => {
        const wait = (ms) => new Promise((ok) => setTimeout(ok, ms));
        await new Promise(requestAnimationFrame);
        await wait(first);
        const start = performance.now();
        document.querySelector(fold).click();
        await wait(apart - 6);
        while (performance.now() - start < apart);
        document.querySelector(fold).click();
      },
      [where.fold, first, apart],
    );
    await right("");
    if (round % 4 === 0) {
      await page.evaluate((share) => scrollTo({ top: share * (document.documentElement.scrollHeight - innerHeight), behavior: "instant" }), next());
      await page.waitForTimeout(100);
      for (const time of ["once more", "and back"]) {
        await press();
        await right(`, the page scrolled, ${time}`);
      }
    }
    if (round % 20) continue;
    await page.reload();
    await page.locator(where.fold).waitFor();
    await page.waitForTimeout(500);
  }
  console.log(`${rounds} times the menu turned back on its way: seed ${seed}`);
}

/**
 * A menu taller than the window made narrower and wider, pulled and with the keys, beside a long text at its middle: the text
 * gets other lines and the browser moves the page to follow, and the menu stays where it is, in every frame drawn. `touch`:
 * pulled with a finger.
 */
export async function expectStaysWhilePulled(page, where, { touch = false } = {}) {
  // A window lower than the menu: there it can go up and down.
  await page.setViewportSize({ width: 1280, height: 640 });
  await livelyPage(page, where, "longer");
  for (const to of [0, 0.5]) {
    await page.evaluate((share) => scrollTo({ top: share * (document.documentElement.scrollHeight - innerHeight), behavior: "instant" }), to);
    await page.waitForTimeout(200);
  }
  // The page moved by a line, up and back, in each frame that has another width of the menu, once all is laid out: as the
  // browser does it where the text over the window gets another line. (Where it does is up to the fonts.)
  await page.evaluate((side) => {
    let by = 24;
    new ResizeObserver(() => scrollBy({ top: (by = -by), behavior: "instant" })).observe(document.querySelector(side));
  }, where.side);
  await page.waitForTimeout(100);
  const at = async () => {
    const { x, width } = await page.locator(where.edge).boundingBox();
    return x + width / 2;
  };
  const does = {
    pulled: async () => {
      const x = await at();
      await page.mouse.move(x, 300);
      await page.mouse.down();
      for (const by of [-30, 60, 0, 72, -36, 10]) await page.mouse.move(x + by, 300, { steps: 12 });
      await page.mouse.up();
    },
    "with a finger": async () => {
      for (const by of [-34, 60, -40, 50]) {
        const x = await at();
        await finger(page, [x, 300], [x + by, 300]);
        await page.waitForTimeout(80);
      }
    },
    "with the keys": async () => {
      await page.locator(`${where.edge} [role=separator]`).focus();
      for (const key of ["ArrowLeft", "ArrowLeft", "Home", "End", "ArrowLeft"]) {
        await page.keyboard.press(key);
        await page.waitForTimeout(200);
      }
    },
  };
  for (const how of touch ? ["with a finger"] : ["pulled", "with the keys"]) {
    const seen = await drawnWhile(page, where, does[how]);
    const tops = seen.map(({ top }) => top);
    expect(new Set(seen.map(({ page }) => page)).size, `${how}: the page moves`).toBeGreaterThan(1);
    expect(Math.max(...tops) - Math.min(...tops), `${how}, the menu's top: ${[...new Set(tops.map((t) => Math.round(t * 10) / 10))].join(" ")}`).toBeLessThanOrEqual(0.6);
  }
}

/**
 * Folded and opened beside a page that has moved, the menu keeps its foot where it is in every frame, and with it the account's
 * card and the button just pressed; its top goes, one way only, and folding brings it back. Where the page has come down the
 * card is whole, as on a page loaded anew there; where the page has then gone back up, a little or to the menu's top, the foot
 * under the window is no lower than it was and nothing is left empty over the menu or under it. By the button, with the keys
 * (`key`: pressed anywhere; else Enter on the edge) and pulled. Three lines in the card: one of the windows is filled by the folded menu
 * and lower than the open one.
 */
export async function expectFootStays(page, where, { key } = {}) {
  await longPage(page, where);
  const go = async (...places) => {
    for (const top of places) {
      await page.evaluate((top) => scrollTo({ top, behavior: "instant" }), top);
      await atRest(page, where);
    }
  };
  const pull = async (to) => {
    const { x, width } = await page.locator(where.edge).boundingBox();
    await page.mouse.move(x + width / 2, 300);
    await page.mouse.down();
    await page.mouse.move(to, 300, { steps: 10 });
    await page.mouse.up();
    await page.mouse.move(900, 300);
  };
  const ways = {
    "by the button": () => page.evaluate((fold) => document.querySelector(fold).click(), where.fold),
    "with the keys": async () => {
      if (key) return page.keyboard.press(key);
      await page.locator(`${where.edge} [role=separator]`).evaluate((el) => el.focus({ preventScroll: true }));
      await page.keyboard.press("Enter");
    },
    pulled: async () => pull((await page.locator(where.fold).getAttribute("aria-expanded")) === "true" ? 20 : 248),
  };
  const down = { down: [0, 1000], "down, then up a little": [0, 1000, 990], "down, then up to the menu's top": [0, 1000, 700] };
  const every = [["down", "by the button"], ["down, then up to the menu's top", "with the keys"]];
  let filled = 0;
  for (const [width, height] of [[1526, 790], [1366, 750], [1280, 720]]) {
    await page.setViewportSize({ width, height });
    const all = [...every];
    for (const [came, how] of all) {
      await go(...down[came]);
      const tops = [];
      for (const form of ["folded", "opened", "folded again", "opened again"]) {
        const seen = await drawnWhile(page, where, ways[how]);
        const [first, last] = [seen[0], seen.at(-1)];
        const said = `${width}x${height}, the page came ${came}, ${form} ${how}: ${seen.map((at) => [at.top, at.foot].map((n) => Math.round(n * 10) / 10).join("/")).join(" ")}`;
        const [least, most] = [Math.min(first.top, last.top), Math.max(first.top, last.top)];
        for (const at of seen) {
          expect(at.top, `${said}: its top goes one way`).toBeGreaterThanOrEqual(least - 0.6);
          expect(at.top, `${said}: its top goes one way`).toBeLessThanOrEqual(most + 0.6);
          expect(at.foot, `${said}: its foot goes no lower`).toBeLessThanOrEqual(first.foot + 0.6);
          expect(at.top, `${said}: nothing empty over it`).toBeLessThanOrEqual(0.6);
          expect(at.foot, `${said}: nothing empty under it`).toBeGreaterThanOrEqual(height - 0.6);
          if (came === "down") expect(at.card, `${said}: the card is whole`).toBeLessThanOrEqual(height);
        }
        tops.push(last.top);
        // Folded it fills the window, open it is taller: here in every way.
        if (form !== "opened" || filled || Math.abs(tops[0]) > 0.6 || Math.abs(first.foot - height) > 0.6 || last.top > -5) continue;
        filled = height;
        all.push(["down", "pulled"], ["down, then up a little", "pulled"]);
      }
      for (const i of [0, 1]) expect(Math.abs(tops[i + 2] - tops[i]), `${width}x${height}, the page came ${came}, ${how}: its top ${tops}`).toBeLessThanOrEqual(0.6);
    }
  }
  expect(filled, "a window that the folded menu fills and the open one does not fit").toBeGreaterThan(0);
}

/** A browser that is busy as the button is pressed, for longer than the movement takes: the card still goes straight to its place once frames are drawn again. */
export async function expectStraightWhenBusy(page, where) {
  for (const form of ["folded", "opened"]) {
    const seen = await drawnWhile(page, where, () =>
      page.evaluate(
        (fold) =>
          new Promise((ok) =>
            requestAnimationFrame(async () => {
              document.querySelector(fold).click();
              // (The new console's menu changes its form as the press is over.)
              await null;
              for (const start = performance.now(); performance.now() - start < 260; );
              ok();
            }),
          ),
        where.fold,
      ),
    );
    const feet = seen.map(({ card }) => card);
    const said = `${form}, the card's foot: ${feet.map((n) => Math.round(n * 10) / 10).join(" ")}`;
    expect(Math.min(...feet), said).toBeGreaterThanOrEqual(Math.min(feet[0], feet.at(-1)) - 0.6);
    expect(Math.max(...feet), said).toBeLessThanOrEqual(Math.max(feet[0], feet.at(-1)) + 0.6);
  }
}

/**
 * While the menu folds, or opens, the person goes on: with the wheel it moves with the page at once, and an entry the keyboard
 * comes to is in sight at once. In a window lower than the menu in both its forms.
 */
export async function expectPersonGoesFirst(page, where) {
  await longPage(page, where);
  await page.setViewportSize({ width: 1280, height: 420 });
  await page.mouse.move(900, 300);
  const top = () => page.evaluate((side) => document.querySelector(side).getBoundingClientRect().top, where.side);
  for (const [how, does] of [["the wheel", "folds"], ["the wheel", "opens"], ["the keyboard", "folds"], ["the keyboard", "opens"]]) {
    await page.evaluate(() => scrollTo({ top: 0, behavior: "instant" }));
    await atRest(page, where);
    const from = await top();
    await page.evaluate((fold) => document.querySelector(fold).click(), where.fold);
    if (how === "the wheel") {
      await page.mouse.wheel(0, 60);
      // (Held all the same, it would not follow afterwards either.)
      await expect.poll(top, { message: `${how} as the menu ${does}`, timeout: 5000 }).toBeLessThan(from - 40);
    } else {
      // The last entry is under the window's bottom.
      const at = await page.evaluate(async (entries) => {
        const last = [...document.querySelectorAll(entries)].at(-1);
        document.activeElement.blur();
        // (The menu is held for more frames than these, on a slow machine too.)
        await new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(ok)));
        last.focus({ focusVisible: true, preventScroll: true });
        await new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(ok)));
        const { top, bottom } = last.getBoundingClientRect();
        return { top, bottom, window: innerHeight };
      }, where.entries);
      expect(at.top, `${how} as the menu ${does}: ${JSON.stringify(at)}`).toBeGreaterThanOrEqual(0);
      expect(at.bottom, `${how} as the menu ${does}: ${JSON.stringify(at)}`).toBeLessThanOrEqual(at.window + 0.5);
    }
    await page.waitForTimeout(500);
  }
}

/**
 * As the button folds the menu its words fade while the edge closes over them: halfway they are still there, paler and with
 * room, and at the end they are gone. The movement is stopped as it begins and looked at there, however fast frames are drawn.
 */
export async function expectWordsFade(page, where) {
  const seen = await page.evaluate(
    async ([fold, words]) => {
      const now = () => words.map((s) => document.querySelector(s)).map((el) => ({ shown: Number(getComputedStyle(el).opacity), wide: Math.round(el.getBoundingClientRect().width) }));
      const open = now();
      document.querySelector(fold).click();
      // (The new console's menu changes its form as the press is over.)
      await null;
      const going = document.getAnimations().filter((a) => a instanceof CSSTransition);
      for (const a of going) {
        a.pause();
        a.currentTime = 75;
      }
      const halfway = now();
      for (const a of going) a.finish();
      return { open, halfway, folded: now(), going: going.map((a) => a.transitionProperty) };
    },
    [where.fold, where.words],
  );
  for (const [i, word] of where.words.entries()) {
    const said = `${word}: ${JSON.stringify([seen.open[i], seen.halfway[i], seen.folded[i]])}; ${seen.going.join()}`;
    expect(seen.open[i].shown, said).toBe(1);
    expect(seen.halfway[i].shown, said).toBeGreaterThan(0.02);
    expect(seen.halfway[i].shown, said).toBeLessThan(0.98);
    expect(seen.halfway[i].wide, said).toBeGreaterThan(10);
    expect(seen.folded[i].shown, said).toBe(0);
  }
}

/** The edge pulled and let go, or given up with Escape, leaves the focus where it was: the next keys neither draw a frame on it nor move it. */
export async function expectNoFocusOnEdge(page, where) {
  const wide = () => page.locator(where.column).evaluate((el) => Math.round(el.getBoundingClientRect().width));
  await page.locator(where.help).focus();
  for (const end of ["let go", "Escape"]) {
    const { x, width } = await page.locator(where.edge).boundingBox();
    await page.mouse.move(x + width / 2, 300);
    await page.mouse.down();
    await page.mouse.move(x + width / 2 + 30, 300, { steps: 4 });
    if (end === "Escape") await page.keyboard.press("Escape");
    await page.mouse.up();
    await page.waitForTimeout(300);
    const before = await wide();
    for (const key of ["ArrowLeft", "Shift"]) await page.keyboard.press(key);
    await page.waitForTimeout(300);
    expect(await wide(), `${end}: an arrow is not the edge's`).toBe(before);
    await expect(page.locator(where.help), end).toBeFocused();
    await expect(page.locator(`${where.edge} :focus`), end).toHaveCount(0);
  }
}

/** Near the middle between the rail and the smallest width a hand that trembles neither folds the menu nor opens it. */
export async function expectNoTrembling(page, where) {
  const box = await page.locator(where.column).boundingBox();
  const at = box.x + box.width - 1;
  await page.mouse.move(at, 500);
  await page.mouse.down();
  const forms = [];
  for (const to of [140, 128, 125, 128, 125, 120, 126, 130, 126, 130, 144, 150, 143, 130, 126]) {
    await page.mouse.move(at + to - box.width, 500);
    await page.evaluate(() => new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(ok))));
    forms.push(`${to} ${(await page.locator(where.fold).getAttribute("aria-expanded")) === "true" ? "open" : "folded"}`);
  }
  await page.mouse.up();
  expect(forms).toEqual(["140 open", "128 open", "125 open", "128 open", "125 open", "120 folded", "126 folded", "130 folded", "126 folded", "130 folded", "144 folded", "150 open", "143 open", "130 open", "126 open"]);
}

/** In a menu of the usual width the brand's and the account card's words have the room they had before they could keep their lines: nothing of them is cut. */
export const wordsRoom = (page, { side }) =>
  page.locator(`${side} :is(.keeps, [data-slot=sidebar-words])`).evaluateAll((els) =>
    els.map((el) => [el.textContent, parseFloat(getComputedStyle(el, "::before").width) - el.getBoundingClientRect().width]).filter(([, over]) => over > 0.1 || over < -1),
  );

/** Text as large as the browser is told to make it: 1.25 for 125 %. */
export async function textAt(page, scale) {
  const session = await page.context().newCDPSession(page);
  await session.send("Page.setFontSizes", { fontSizes: { standard: Math.round(16 * scale), fixed: Math.round(13 * scale) } });
}

/** A finger on the page, moved in eight steps from `from` to `to`; `end`: how it leaves. */
export async function finger(page, from, to, end = "touchEnd") {
  const session = await page.context().newCDPSession(page);
  const touch = (type, at) => session.send("Input.dispatchTouchEvent", { type, touchPoints: at ? [{ x: at[0], y: at[1] }] : [] });
  await touch("touchStart", from);
  for (let i = 1; i <= 8; i++) await touch("touchMove", from.map((v, k) => v + ((to[k] - v) * i) / 8));
  await touch(end, null);
}

/**
 * What a finger would miss: the menu's controls that are not 44 px each way, and the controls, the menu's and the page's,
 * that the menu's edge lies over (a finger on them would pull it).
 */
export const fingerFaults = (page, { side, edge }) =>
  page.evaluate(
    ([side, edge]) => {
      const pull = document.querySelector(edge).getBoundingClientRect();
      const faults = pull.width < 28 ? [`the edge is ${pull.width} px wide`] : [];
      for (const el of document.querySelectorAll("a[href], button, input:not([type=hidden]), select, textarea, summary, [role=tab], [role=combobox]")) {
        const r = el.getBoundingClientRect();
        // Not drawn, or for screen readers only.
        if (!el.checkVisibility({ visibilityProperty: true }) || r.width < 2 || r.height < 2) continue;
        const name = `"${(el.getAttribute("aria-label") ?? el.textContent).trim().slice(0, 30)}"`;
        if (el.closest(side) && Math.min(r.width, r.height) < 43.9) faults.push(`${name} is ${r.width}×${r.height}`);
        if (r.right > pull.left && r.left < pull.right && r.bottom > pull.top && r.top < pull.bottom) faults.push(`${name}, ${r.left}–${r.right}, is under the edge, ${pull.left}–${pull.right}`);
      }
      return faults;
    },
    [side, edge],
  );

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
    const head = side.querySelector(at.head);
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
      // Its first part: its head, which the frame leaves out, or its first entry.
      first: rect(head.getClientRects().length ? head : entries[0]).top,
      /** Its parts' places in it: the first and last entry's and the card's. */
      parts: [entries[0], entries.at(-1), document.querySelector(at.card)].map((el) => Math.round(rect(el).top - s.top)),
      /** What is cut off in the menu itself. */
      over: side.scrollHeight - side.clientHeight,
      // The menu, or parts of it, that scroll by themselves.
      inner: [side, ...side.querySelectorAll("*")].filter((el) => el.scrollHeight > el.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(el).overflowY)).length,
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
 * The menu is one piece at this window size: nothing in it scrolls by itself, its parts stay at the same distance from each
 * other at the page's top (the frame's band in sight), middle and end, and its foot is at the window's bottom, the whole card
 * in sight. `fits`: at the middle its first part is in sight too; `atTop`: all of it is, at the page's top.
 */
export async function expectOnePiece(page, where, { fits, atTop, label }) {
  let parts = null;
  for (const [name, part] of [["top", 0], ["middle", 0.5], ["end", 1]]) {
    const at = await menuAt(page, where, part);
    const said = `${label}, the page at its ${name}: ${JSON.stringify(at)}`;
    expect(at.inner, said).toBe(0);
    expect(at.over, said).toBeLessThanOrEqual(1);
    expect(at.covered, said).toEqual([]);
    expect(at.parts, said).toEqual((parts ??= at.parts));
    if (name === "top" && !atTop) continue;
    // No empty strip under the menu, nor under the card in it.
    expect(Math.abs(at.gap), said).toBeLessThanOrEqual(1.5);
    expect(at.underCard, said).toBeLessThanOrEqual(12);
    expect(at.cardInside, said).toBe(true);
    expect(at.entriesInside, said).toBe(true);
    // (At the page's end the frame's footer takes the window's bottom, and the menu's top has moved on with the page.)
    if (name !== "end") expect(at.first >= -0.5, said).toBe(fits);
  }
}

/**
 * A menu taller than the window moves with the page, step by step the same way and as much, until its foot is at the
 * window's bottom or its top at the window's top; there it stays. From a rest it starts from where it was, at once; a page
 * that turns in the middle of a run may leave it at the edge a little longer, and never makes it jump.
 */
export async function expectMovesWithPage(page, where, { label }) {
  const steps = await page.evaluate(async (at) => {
    const side = document.querySelector(at.side);
    const top = () => side.getBoundingClientRect().top;
    const height = side.offsetHeight;
    const more = height - innerHeight;
    const end = document.documentElement.scrollHeight - innerHeight;
    const wait = (ms) => new Promise((ok) => setTimeout(ok, ms));
    const seen = [];
    const go = async (to, how, turned) => {
      const [y, from] = [scrollY, top()];
      scrollTo(0, to);
      for (let i = 0; i < 2; i++) await new Promise(requestAnimationFrame);
      // With the page, held at the window's two edges; and always inside its column (under the band, over the footer).
      const c = side.parentElement.getBoundingClientRect();
      const due = Math.max(c.top, Math.min(Math.max(-more, Math.min(0, from - (scrollY - y))), c.bottom - height));
      const is = top();
      const holding = turned && (from <= 1 - more || from >= -1) && is >= Math.min(from, due) - 1 && is <= Math.max(from, due) + 1;
      if (Math.abs(is - due) > 1 && !holding) seen.push({ how, y, to: scrollY, from, due, is });
    };
    const run = async (by, times, how, turned = false) => {
      for (let i = 0; i < times; i++) await go(scrollY + by, how, turned);
    };
    scrollTo(0, 0);
    await wait(200);
    const start = top();
    await run(40, Math.ceil((more + start) / 40) + 12, "down");
    const down = Math.abs(Math.round(top() + height - innerHeight));
    await run(-15, 12, "turned back up", true);
    // It may stay at the edge a little longer, as the page was fast; then it leaves it.
    const left = top() + more > Math.min(more, 20) - 1;
    await run(9, 3, "turned back down", true);
    await wait(200);
    await run(-20, 3, "up after a rest");
    await wait(200);
    await run(-40, Math.ceil(more / 40) + 2, "up");
    const up = Math.abs(Math.round(top()));
    await wait(200);
    await run(25, 2, "down from the top edge");
    for (const [to, how] of [[end, "to the end"], [end - 300, "back from the end"], [0, "to the start"], [end / 2, "to the middle"], [end / 2 - 60, "up from the middle"], [0, "to the start again"]]) {
      await wait(200);
      await go(to, how);
    }
    return { seen, more, down, up, left, back: top() === start };
  }, where);
  expect(steps.more, label).toBeGreaterThan(0);
  expect(steps, label).toEqual({ seen: [], more: steps.more, down: 0, up: 0, left: true, back: true });
}

/**
 * Tab goes through every entry to the card and back, from the page's middle: what has the focus is always whole in sight. The
 * first gets it as the page jumps there, before the page has come to rest.
 */
export async function expectFocusInSight(page, where, { label }) {
  const count = await page.locator(where.entries).count();
  const focused = () =>
    page.evaluate(async () => {
      for (let i = 0; i < 2; i++) await new Promise(requestAnimationFrame);
      const el = document.activeElement;
      const r = el.getBoundingClientRect();
      return { name: el.textContent.trim(), whole: r.top >= -0.5 && r.bottom <= innerHeight + 0.5, card: el.matches("summary, button[aria-haspopup]"), top: Math.round(r.top), y: Math.round(scrollY) };
    });
  await page.evaluate(() => scrollTo(0, 0));
  // From here on the keyboard is in use.
  await page.keyboard.press("Tab");
  await focused();
  await page.locator(where.entries).first().evaluate((el) => {
    scrollTo(0, (document.documentElement.scrollHeight - innerHeight) / 2);
    el.focus();
  });
  const seen = [await focused()];
  for (let i = 0; i < count + 3 && !seen.at(-1).card; i++) {
    await page.keyboard.press("Tab");
    seen.push(await focused());
  }
  expect(seen.at(-1).card, label).toBe(true);
  for (let i = seen.length; i > 1; i--) {
    await page.keyboard.press("Shift+Tab");
    seen.push(await focused());
  }
  await expect(page.locator(where.entries).first()).toBeFocused();
  expect(seen.filter((s) => !s.whole), label).toEqual([]);
  // The menu looks at the last one again for a moment (a page still moving): from then on the page is the test's to scroll.
  await page.waitForTimeout(400);
}

/**
 * Tab pressed while the page still moves smoothly, after End, Page Down or the wheel: once the page rests, the entry with the
 * focus is whole in sight. `page` is of a browser that scrolls smoothly, as a person's does (the tests' own one jumps).
 */
export async function expectFocusWhileMoving(page, where) {
  await page.setViewportSize({ width: 1093, height: 614 });
  await longPage(page, where);
  await page.mouse.move(700, 300);
  // From here on the keyboard is in use.
  await page.keyboard.press("Tab");
  const place = () =>
    page.evaluate(() => {
      const r = document.activeElement.getBoundingClientRect();
      return { name: document.activeElement.textContent.trim(), top: Math.round(r.top), whole: r.top >= -0.5 && r.bottom <= innerHeight + 0.5, y: Math.round(scrollY) };
    });
  const lost = [];
  let moving = 0;
  for (const gesture of ["End", "PageDown", "wheel"])
    for (const wait of [20, 70])
      for (const key of ["Tab", "Shift+Tab"]) {
        await page.evaluate(() => {
          document.activeElement.blur();
          scrollTo({ top: 0, behavior: "instant" });
        });
        await page.waitForTimeout(100);
        await page.locator(where.entries).nth(1).evaluate((el) => el.focus({ preventScroll: true }));
        await page.waitForTimeout(100);
        if (gesture === "wheel") await page.mouse.wheel(0, 600);
        else await page.keyboard.press(gesture);
        await page.waitForTimeout(wait);
        const [from, later] = await page.evaluate(async () => {
          const y = scrollY;
          await new Promise(requestAnimationFrame);
          return [y, scrollY];
        });
        if (from !== later) moving++;
        await page.keyboard.press(key);
        await page.waitForTimeout(800);
        const at = await place();
        if (!at.whole) lost.push(`${gesture} +${wait} ms, ${key}: ${JSON.stringify(at)}`);
      }
  // Tab, and at once the wheel: the page goes where the person takes it, and is not brought back to the entry.
  await page.evaluate(() => scrollTo({ top: 0, behavior: "instant" }));
  await page.waitForTimeout(100);
  await page.keyboard.press("Tab");
  for (let i = 0; i < 4; i++) await page.mouse.wheel(0, 500);
  await page.waitForTimeout(900);
  expect((await place()).y, "the wheel right after Tab").toBeGreaterThan(1500);
  expect(moving, "tries in which the page was moving when the key came").toBeGreaterThan(3);
  expect(lost).toEqual([]);
}

/**
 * On a phone: «Help» stands at the end of the bar at the top, however long the name before it is, with nothing past the
 * window. A name too long for one line takes a second one, inside the bar.
 */
export async function expectHelpAtEnd(bar, { label }) {
  const read = (name) =>
    bar.evaluate((el, name) => {
      // The bar's first text is the name: its buttons have none.
      const text = document.createTreeWalker(el, NodeFilter.SHOW_TEXT, (n) => (n.parentElement.closest("button") ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT)).nextNode();
      if (name) text.textContent = name;
      const [box, said, help] = [el, text.parentElement, [...el.querySelectorAll("button")].at(-1)].map((e) => e.getBoundingClientRect());
      return {
        // The button may take part of the bar's own blank: its icon is what stands at the end.
        atEnd: help.right <= box.right && help.right >= box.right - parseFloat(getComputedStyle(el).paddingRight) - 1,
        over: document.documentElement.scrollWidth - innerWidth,
        lines: Math.round(said.height / parseFloat(getComputedStyle(text.parentElement).lineHeight)),
        inside: said.top >= box.top && said.bottom <= box.bottom,
      };
    }, name);
  expect(await read(), label).toEqual({ atEnd: true, over: 0, lines: 1, inside: true });
  expect(await read("Comune di Esempio della Val Lunga e delle Colline di Levante"), `${label}, a long name`).toEqual({ atEnd: true, over: 0, lines: 2, inside: true });
}

/**
 * From page to page nothing moves in the menu and in the frame's band: the places and sizes of the menu, of each entry, of
 * Help, the account card and the logos, read at every frame from before each page is asked for until it is drawn. The
 * frame's footer, which comes after a page however long it is, is as wide and as tall under each.
 * `pages`: [name, open], where open() ends once the page is drawn whole.
 */
export async function expectNothingMoves(page, where, pages, { label }) {
  const start = () =>
    page.evaluate((at) => {
      const places = () => {
        const place = (el) => {
          const r = el.getBoundingClientRect();
          return [r.left, el.matches(".cf-foot") ? "" : r.top, r.width, r.height].map((n) => n && Math.round(n * 4) / 4).join();
        };
        return [...document.querySelectorAll([at.side, at.entries, at.help, at.card, ".cf-band", ".cf-band img", ".cf-foot"].join())].map(place).join(" | ");
      };
      const watch = (window.menuWatch = { on: true, seen: new Set() });
      const run = () => {
        if (!watch.on) return;
        watch.seen.add(places());
        requestAnimationFrame(run);
      };
      run();
    }, where);
  const stop = () => page.evaluate(() => { window.menuWatch.on = false; return [...window.menuWatch.seen]; });
  // The footer says the server's version once it has read it.
  if (await page.locator(".cf-foot").count()) await expect(page.locator(".cf-version")).toBeVisible();
  // As painted: the window may have just changed its size.
  await page.evaluate(async () => { for (let i = 0; i < 3; i++) await new Promise(requestAnimationFrame); });
  await start();
  const [first] = await stop();
  for (const [name, open] of pages) {
    await start();
    await open();
    await page.waitForTimeout(150);
    expect(await stop(), `${label}, to ${name}`).toEqual([first]);
  }
}

/**
 * A page that fills the window (the Inbox) stays where it is while the page scrolls for a menu taller than the window: its
 * top and bottom edges move 0 px, the parts named in `inSight` stay in the window. In the frame the footer comes after the
 * menu's end, and moves it up by what the footer takes.
 */
export async function expectPageStays(page, shown, { inSight, list, label }) {
  const at = async (part) => {
    await page.evaluate((p) => scrollTo(0, (document.documentElement.scrollHeight - innerHeight) * p), part);
    return shown.evaluate(async (el, { inSight }) => {
      for (let i = 0; i < 3; i++) await new Promise(requestAnimationFrame);
      const { top, bottom } = el.getBoundingClientRect();
      const out = inSight.filter((s) => { const r = el.querySelector(s)?.getBoundingClientRect(); return !r || r.top < 0 || r.bottom > innerHeight; });
      return { y: scrollY, top, bottom, out, end: document.querySelector(".side").parentElement.getBoundingClientRect().bottom, foot: document.querySelector(".cf-foot") !== null, more: document.documentElement.scrollHeight - innerHeight, window: innerHeight };
    }, { inSight });
  };
  const start = await at(0);
  expect(start.out, `${label}: in sight at the page's top`).toEqual([]);
  expect(start.bottom, `${label}: it ends in the window`).toBeLessThanOrEqual(start.window);
  // What the menu travels: its column goes on that much under the window's bottom.
  const travel = Math.max(0, start.end - start.window);
  if (!start.foot) expect(start.more, `${label}: the page scrolls for the menu alone`).toBeLessThanOrEqual(Math.ceil(travel));
  const stays = (now, when) => {
    const said = `${label}, ${when}: ${JSON.stringify({ start, now, travel })}`;
    const up = Math.max(0, now.y - travel);
    expect(Math.abs(now.top - (start.top - up)), said).toBeLessThanOrEqual(1);
    expect(Math.abs(now.bottom - (start.bottom - up)), said).toBeLessThanOrEqual(1);
    if (!up) expect(now.out, said).toEqual([]);
  };
  for (const part of [0.25, 0.5, 1]) stays(await at(part), `scrolled ${part * 100} %`);
  if (start.more) stays(await at(Math.min(1, travel / start.more)), "at the menu's end");
  // The wheel at the end of the list goes on to the page.
  await at(0);
  await shown.locator(list).evaluate((el) => (el.scrollTop = el.scrollHeight));
  await shown.locator(list).hover();
  for (let i = 0; i < 4; i++) { await page.mouse.wheel(0, 120); await page.waitForTimeout(60); }
  const y = await page.evaluate(() => scrollY);
  stays(await at(start.more ? y / start.more : 0), "with the wheel at the end of the list");
  await at(0);
}

/** Where the page's title stands from before `act` until it has rested, read at every frame: each place, in order. */
export async function titlePlaces(page, { main }, act) {
  // At rest from what came before, a window made wider for one.
  await page.waitForTimeout(300);
  await page.evaluate((at) => {
    const place = () => Math.round(document.querySelector(`${at} h1`).getBoundingClientRect().left);
    const watch = (window.titleWatch = { on: true, seen: [place()] });
    const run = () => {
      if (!watch.on) return;
      if (place() !== watch.seen.at(-1)) watch.seen.push(place());
      requestAnimationFrame(run);
    };
    run();
  }, main);
  await act();
  // Longer than any of the menu's own moves.
  await page.waitForTimeout(500);
  return page.evaluate(() => { window.titleWatch.on = false; return window.titleWatch.seen; });
}

/** Where a part of the menu stands in the window from before `act` until the menu has rested, in every frame drawn: each place, in order. */
export async function placesDuring(page, selector, act) {
  await page.evaluate((selector) => {
    const watch = (window.placeWatch = { on: true, seen: [] });
    const place = () => {
      const at = document.querySelector(selector).getBoundingClientRect().top;
      if (!watch.seen.length || Math.abs(at - watch.seen.at(-1)) > 0.75) watch.seen.push(at);
    };
    const run = () => {
      if (!watch.on) return;
      // Once the frame is drawn: what follows the menu's height is set between the layout and the paint.
      const drawn = new MessageChannel();
      drawn.port1.onmessage = place;
      drawn.port2.postMessage(0);
      requestAnimationFrame(run);
    };
    place();
    run();
  }, selector);
  await act();
  await page.waitForTimeout(400);
  return page.evaluate(() => { window.placeWatch.on = false; return window.placeWatch.seen; });
}

/** Once what was just done is on the screen: what follows a new size is set between the layout and the paint. */
export const painted = (page) => page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));

/** The page beside a panel that starts at `from`: whether it is wider than the window, or ends under the panel, and what of it to press is past the panel's edge, but where it scrolls by itself (a table). */
export const pageBeside = (page, main, from) =>
  page.locator(main).evaluate((el, from) => {
    const right = (x) => x.getBoundingClientRect().right;
    const scrolls = (x) => x && x !== el && (/auto|scroll/.test(getComputedStyle(x).overflowX) && x.scrollWidth > x.clientWidth ? right(x) <= from + 1 : scrolls(x.parentElement));
    const past = [...el.querySelectorAll("a, button, input, select, textarea, summary")].filter((x) => x.checkVisibility({ opacityProperty: true, visibilityProperty: true }) && right(x) > from + 1 && !scrolls(x.parentElement));
    return { wider: document.documentElement.scrollWidth > innerWidth, under: right(el) > from + 1, past: past.map((x) => `${x.className || x.tagName} «${x.textContent.trim().slice(0, 30)}» ${Math.round(right(x))}`) };
  }, from);

/** A phone's Back, as Chromium tells a page of it (CloseWatcher): the browser of these tests has no such key. */
export const watchBack = (page) =>
  page.addInitScript(() => {
    window.CloseWatcher = class extends window.CloseWatcher {
      constructor(...args) {
        super(...args);
        window.lastWatcher = this;
      }
    };
  });
export const goBack = (page) => page.evaluate(() => window.lastWatcher.requestClose());

/** The menu's look, light, dark and in a contrast theme: every entry's icon, the menu's ground, the entry of the page open now, one under the pointer. */
export async function menuLook(page, where) {
  const look = {};
  for (const colorScheme of ["light", "dark"]) {
    await page.emulateMedia({ colorScheme, reducedMotion: "reduce" });
    await page.locator(where.entries).nth(2).hover();
    look[colorScheme] = await page.evaluate(async (at) => {
      // Colours that change with a transition are read once it is over.
      await new Promise((done) => setTimeout(done, 400));
      const entry = (el) => ({ ground: getComputedStyle(el).backgroundColor, text: getComputedStyle(el).color, icon: getComputedStyle(el.querySelector(at.icon)).color });
      const entries = [...document.querySelectorAll(at.entries)];
      return {
        ground: getComputedStyle(document.querySelector(at.side).parentElement).backgroundColor,
        current: entry(entries.find((el) => el.getAttribute("aria-current") === "page")),
        hovered: entry(entries[2]),
        other: entry(entries[3]),
      };
    }, where);
  }
  // A contrast theme drops the tints: the page open now is told by the theme's own highlight colour.
  await page.emulateMedia({ colorScheme: null, reducedMotion: null, forcedColors: "active" });
  look.contrast = await page.evaluate(async (at) => {
    await new Promise((done) => setTimeout(done, 400));
    const entries = [...document.querySelectorAll(at.entries)];
    const seen = (el) => [getComputedStyle(el).backgroundColor, getComputedStyle(el).color, getComputedStyle(el.querySelector(at.icon)).color];
    const current = seen(entries.find((el) => el.getAttribute("aria-current") === "page"));
    return { current, told: current[0] !== seen(entries[3])[0] };
  }, where);
  await page.emulateMedia({ forcedColors: null });
  look.icons = await page.locator(where.entries).evaluateAll(
    (els, icon) => els.map((el) => [el.querySelector("span").textContent.trim(), el.querySelector(`${icon} path`).getAttribute("d"), el.querySelector(icon).getBoundingClientRect().width]),
    where.icon,
  );
  return look;
}

/** A page shorter than the menu is as tall as the menu, so all of it can be reached there too. */
export async function expectShortPageHoldsMenu(page, where) {
  await page.addStyleTag({ content: "main { padding-bottom: 0 !important; } main > * { display: none !important; }" });
  const at = await menuAt(page, where, 1);
  expect(at.cardInside, JSON.stringify(at)).toBe(true);
  expect(at.inner).toBe(0);
}

/**
 * The account card with a 40-character name and the longest role: whole, on as many lines as they take, inside the card;
 * with short words it keeps its height, 51 to 53 px, 47 to 48 in a low window (at least 44 to press). The long words stay for what the test measures next.
 */
export async function expectCardWhole(page, where, { label }) {
  const seen = await page.locator(where.card).evaluate((card, [name, role]) => {
    const [first, second] = card.querySelectorAll(".keeps, [data-slot=sidebar-words]");
    const read = () => {
      const c = card.getBoundingClientRect();
      const cut = [first, second].filter((el) => {
        const r = el.getBoundingClientRect();
        const words = el.querySelector(":scope > span > span");
        return words.scrollHeight > words.clientHeight + 1 || words.scrollWidth > words.clientWidth + 1 || el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1 || r.left < c.left || r.right > c.right || r.top < c.top || r.bottom > c.bottom;
      });
      return { height: c.height, cut: cut.map((el) => el.textContent) };
    };
    // The words, and the copy beside them that keeps their lines (`data-text`).
    const say = (el, text) => ((el.dataset.text = text), (el.querySelector(":scope > span > span").textContent = text));
    say(first, "Sam"), say(second, "Owner");
    const short = read();
    say(first, name), say(second, role);
    const long = read();
    return { short, long };
  }, ["Maria Example Long-Surname Of-The-Office", "Proprietario della piattaforma"]);
  expect(seen.short.cut, label).toEqual([]);
  expect(seen.short.height, label).toBeGreaterThan(44);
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
    page.evaluate(async (at) => {
      // As it is painted, a new window size included.
      for (let i = 0; i < 2; i++) await new Promise(requestAnimationFrame);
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
