// What a person reads and presses in the classic console on a phone, with the text at 125 % (1.0.59): a long name shows from
// its start when its window opens, a visitor's code goes on to the next line at the edge, and the actions beside a message
// are words on one low line, as in the Inbox, with a finger's 44 px around each. A newer version of the console is offered in the bar at
// the top, which keeps its height and its buttons' places.
import { goTo } from "./dialog-actions.js";
import { expect, seed, signIn, test } from "./helpers.js";
import { dotOffTheArrows, namedAsSeen, offerMovesNothing, upgradable } from "./upgrade.js";

const auth = () => ({ authorization: `Bearer ${seed().adminKey}` });
const larger = async (page) => (await page.context().newCDPSession(page)).send("Page.setFontSizes", { fontSizes: { standard: 20, fixed: 16 } });

/** One conversation at most in the list, whatever the tests before have left: a tap well under it is on the page, not on a row that opens. */
const shortList = (page) =>
  page.route(/\/v1\/admin\/conversations\?/, async (route) => {
    if (route.request().method() !== "GET") return route.fallback();
    const response = await route.fetch();
    const json = await response.json();
    await route.fulfill({ response, json: { ...json, items: json.items.slice(0, 1), nextCursor: null } });
  });

/** The words of each line of an element's text, as they are drawn. */
const linesOf = (el) =>
  el.evaluate((node) => {
    const lines = new Map();
    const walk = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
    while (walk.nextNode())
      for (const { 0: word, index } of walk.currentNode.data.matchAll(/\S+/g)) {
        const range = document.createRange();
        range.setStart(walk.currentNode, index);
        range.setEnd(walk.currentNode, index + word.length);
        const top = Math.round(range.getBoundingClientRect().top);
        lines.set(top, [...(lines.get(top) ?? []), word]);
      }
    return [...lines.values()].map((words) => words.join(" "));
  });

/** A conversation with an answered question of a visitor whose code is as long as a site's may be. */
async function conversation(page, question) {
  await page.evaluate(
    async ([widgetId, content]) => {
      const post = (path, body, token) =>
        fetch(path, { method: "POST", headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body) }).then((r) => r.json());
      const { token } = await post("/v1/sessions", { widgetId, anonymousId: `e2e-visitor-3f0c2a9d41b84e6fa7d5${Date.now()}` });
      const conv = await post("/v1/conversations", {}, token);
      const { run } = await post(`/v1/conversations/${conv.id}/runs`, { content }, token);
      for (let i = 0; i < 100; i++) {
        const { status } = await fetch(`/v1/runs/${run.id}`, { headers: { authorization: `Bearer ${token}` } }).then((x) => x.json());
        if (status !== "queued" && status !== "running") return;
        await new Promise((ok) => setTimeout(ok, 100));
      }
      throw new Error(`run ${run.id} did not end`);
    },
    [seed().widgetId, question],
  );
}

for (const width of [360, 390]) {
  test(`a conversation at ${width} px: the visitor's code whole, and the actions beside the answer words on one low line, each with 44 px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    await larger(page);
    // An answer whose run and source have the widest codes there can be: how wide a real one is changes with its letters.
    await page.route("**/v1/admin/conversations/*/runs", async (route) => {
      const response = await route.fetch();
      const traces = await response.json();
      const wide = "W".repeat(40);
      for (const t of traces.items) Object.assign(t, { runId: `run_${wide}`, sources: [{ title: "Hours", url: `https://example.org/${wide}`, snippet: "Monday" }] });
      await route.fulfill({ response, json: traces });
    });
    await signIn(page, { lang: "it" });
    const question = `Until when is the office open? ${Date.now()}`;
    await conversation(page, question);
    await goTo(page, "conversations");
    await page.getByRole("button", { name: question }).first().click();
    const dialog = page.getByRole("dialog");
    const code = dialog.locator("p .mono");
    await expect(code).toHaveText(/e2e-visitor-3f0c2a9d41b84e6fa7d5\d+$/);
    // Whole within the window, and the window has nothing to the side.
    const seen = await code.evaluate((el) => {
      const body = el.closest(".dlg-body");
      const room = body.getBoundingClientRect().right - parseFloat(getComputedStyle(body).paddingRight);
      return { past: Math.max(...[...el.getClientRects()].map((r) => r.right)) - room, aside: body.scrollWidth - body.clientWidth };
    });
    expect(seen.past).toBeLessThanOrEqual(0.5);
    expect(seen.aside).toBeLessThanOrEqual(0);
    // Underlined, as in the Inbox: without a frame nothing else says that they can be pressed.
    const who = dialog.locator(".msg .who", { has: page.getByRole("button", { name: "Dettagli" }) });
    const words = ["Dettagli", "Correggi questa risposta"].map((name) => who.getByRole("button", { name }));
    for (const word of words) expect(await word.evaluate((el) => ((s) => [s.borderTopWidth, s.backgroundColor, s.textDecorationLine])(getComputedStyle(el)))).toEqual(["0px", "rgba(0, 0, 0, 0)", "underline"]);
    // Side by side right under the name, at the text's edge, and the answer right under them.
    const [details, correct, line, answer] = await Promise.all([...words, who, who.locator("xpath=following-sibling::*[1]")].map((el) => el.boundingBox()));
    expect(details.y).toBe(correct.y);
    expect(Math.abs(details.x - line.x)).toBeLessThanOrEqual(0.5);
    expect(correct.x + correct.width).toBeLessThanOrEqual(line.x + line.width + 0.5);
    expect(details.height).toBeLessThanOrEqual(28);
    expect(answer.y - (details.y + details.height)).toBeLessThanOrEqual(8);
    // A finger has 44 px around each, which end where the other's begin and before the texts above and under them.
    const areas = await Promise.all(
      words.map((word) =>
        word.evaluate((el) => {
          const [r, s] = [el.getBoundingClientRect(), getComputedStyle(el, "::after")];
          const [top, right, bottom, left] = [r.top + parseFloat(s.top), r.right - parseFloat(s.right), r.bottom - parseFloat(s.bottom), r.left + parseFloat(s.left)];
          const hit = [top + 1, bottom - 1].map((y) => el === document.elementFromPoint((left + right) / 2, y));
          return { top, right, bottom, left, hit };
        }),
      ),
    );
    for (const area of areas) {
      expect(area.hit).toEqual([true, true]);
      expect(Math.min(area.right - area.left, area.bottom - area.top)).toBeGreaterThanOrEqual(43.9);
      expect(area.bottom).toBeLessThanOrEqual(answer.y + 0.5);
      expect(area.top).toBeGreaterThanOrEqual(line.y);
    }
    expect(areas[0].right).toBeLessThanOrEqual(areas[1].left + 0.5);
    // What the answer was made with: nothing to the side there either.
    await words[0].click();
    const made = page.locator("dialog[open]").last();
    await expect(made).toContainText("run_WWW");
    await expect(made).toContainText("https://example.org/WWW");
    expect(await made.locator(".dlg-body").evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
  });
}

test("the actions beside an answer have a finger's 44 px in Chinese too, whose words are short", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 800 });
  await signIn(page, { lang: "zh" });
  const question = `Where is the office? ${Date.now()}`;
  await conversation(page, question);
  await goTo(page, "conversations");
  await page.getByRole("button", { name: question }).first().click();
  const acts = page.getByRole("dialog").locator(".msg-acts .btn");
  await expect(acts).toHaveText(["详情", "改正这个回答"]);
  const areas = await acts.evaluateAll((all) =>
    all.map((el) => {
      const [r, s] = [el.getBoundingClientRect(), getComputedStyle(el, "::after")];
      return { left: r.left + parseFloat(s.left), right: r.right - parseFloat(s.right), height: r.height - parseFloat(s.top) - parseFloat(s.bottom) };
    }),
  );
  for (const a of areas) expect(Math.min(a.right - a.left, a.height)).toBeGreaterThanOrEqual(43.9);
  expect(areas[0].right).toBeLessThanOrEqual(areas[1].left + 0.5);
});

test("an assistant's save is said without a word or a number alone on its last line", async ({ page, request }) => {
  await page.setViewportSize({ width: 390, height: 800 });
  await larger(page);
  const r = await request.post("/v1/admin/assistants", { headers: auth(), data: { name: `Desk ${Date.now()}` } });
  expect(r.ok(), await r.text()).toBe(true);
  const a = await r.json();
  try {
    await signIn(page, { lang: "it" });
    // No widget uses it: no window follows, and the message says the save.
    await page.goto(`/admin/#/assistants?open=${a.id}`);
    const dialog = page.locator("dialog[open]");
    await dialog.getByRole("textbox", { name: "Nome", exact: true }).fill(`Desk b ${Date.now()}`);
    await dialog.getByRole("button", { name: "Salva", exact: true }).click();
    const said = page.locator(".toast-host:popover-open .toast-text");
    await expect(said).toHaveText(/^Salvato alle \d\d:\d\d \(versione \d+\)$/);
    const lines = await linesOf(said);
    expect(lines.length, lines.join(" / ")).toBe(2);
    expect(lines[1]).toBe(lines[1].match(/^\(versione \d+\)$/)?.[0]);
  } finally {
    await request.delete(`/v1/admin/assistants/${a.id}`, { headers: auth() });
  }
});

test("a widget and an assistant with a long name open on its start, and what is typed goes on at its end", async ({ page, request }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await larger(page);
  const name = `Citizens' desk of the seaside town, opening hours and appointments ${Date.now() % 100000}`;
  const make = async (path, data) => {
    const r = await request.post(`/v1/admin/${path}`, { headers: auth(), data });
    expect(r.ok(), await r.text()).toBe(true);
    const body = await r.json();
    return body.widget ?? body;
  };
  const a = await make("assistants", { name });
  const w = await make("widgets", { assistantId: a.id, name, allowedOrigins: [] });
  try {
    await signIn(page);
    for (const [view, id] of [
      ["widgets", w.id],
      ["assistants", a.id],
    ]) {
      await page.goto(`/admin/#/${view}?open=${id}`);
      const field = page.locator("dialog[open]").getByRole("textbox", { name: "Name", exact: true });
      await expect(field).toBeFocused();
      // Longer than its field, so its start is something to see; and it stays there once drawn.
      expect(await field.evaluate((el) => el.scrollWidth > el.clientWidth + 1)).toBe(true);
      expect(await field.evaluate((el) => new Promise((seen) => requestAnimationFrame(() => requestAnimationFrame(() => seen(el.scrollLeft)))))).toBe(0);
      await page.keyboard.type(" b");
      await expect(field).toHaveValue(`${name} b`);
      expect(await field.evaluate((el) => el.scrollLeft)).toBeGreaterThan(0);
      await field.fill(name);
      await page.keyboard.press("Escape");
      await expect(page.locator("dialog[open]")).toHaveCount(0);
    }
  } finally {
    await request.delete(`/v1/admin/widgets/${w.id}`, { headers: auth() });
    await request.delete(`/v1/admin/assistants/${a.id}`, { headers: auth() });
  }
});

for (const width of [360, 390])
  test(`a newer console on a phone of ${width} px: an icon in the bar, for which only the name gives way`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    await larger(page);
    const server = await upgradable(page);
    await shortList(page);
    await signIn(page, { lang: "it" });
    await goTo(page, "conversations");
    await page.evaluate(() => scrollTo(0, 40));
    const icon = page.locator(".mobilebar .update-open");
    await offerMovesNothing(
      page,
      async () => {
        server.version = "99.0.0";
        await server.later();
      },
      icon,
    );
    await dotOffTheArrows(icon);
    // Every button of the bar has a finger's 44 px, none reaches into the next, and the first and last icon stay where they were.
    const buttons = await page.locator(".mobilebar button").evaluateAll((all) =>
      all.map((el) => {
        const [r, i] = [el, el.querySelector("svg")].map((x) => x.getBoundingClientRect());
        return { left: r.left, right: r.right, height: r.height, icon: i.left + i.width / 2 };
      }),
    );
    expect(buttons).toHaveLength(3);
    for (const [i, b] of buttons.entries()) {
      expect(Math.min(b.right - b.left, b.height)).toBeGreaterThanOrEqual(43.9);
      if (i) expect(b.left).toBeGreaterThanOrEqual(buttons[i - 1].right - 0.1);
    }
    expect(Math.abs(buttons[0].icon - 28)).toBeLessThanOrEqual(0.5);
    expect(Math.abs(buttons[2].icon - (width - 28))).toBeLessThanOrEqual(0.5);
    expect((await page.locator(".mobilebar .brand").boundingBox()).x).toBeGreaterThanOrEqual(buttons[0].right);
    // With the keyboard, each one's ring is whole within the window.
    await page.keyboard.press("Tab");
    for (const button of await page.locator(".mobilebar button").all()) {
      await button.focus();
      expect(await button.evaluate((el) => (({ outlineStyle, outlineWidth, outlineOffset }) => outlineStyle === "solid" && el.getBoundingClientRect().top - parseFloat(outlineWidth) - parseFloat(outlineOffset) >= -0.5)(getComputedStyle(el)))).toBe(true);
    }
    await icon.tap();
    const panel = page.locator(".update-panel");
    await expect(panel).toBeVisible();
    await namedAsSeen(page, 0);
    await expect(panel).toContainText("È disponibile una versione aggiornata della console.");
    const [at, bar] = [await panel.boundingBox(), await page.locator(".mobilebar").boundingBox()];
    expect(at.x).toBeGreaterThanOrEqual(0);
    expect(at.x + at.width).toBeLessThanOrEqual(width);
    expect(at.y).toBeGreaterThanOrEqual(bar.y + bar.height - 1);
    for (const name of ["Ricarica", "Più tardi"]) expect((await panel.getByRole("button", { name }).boundingBox()).height).toBeGreaterThanOrEqual(44);
    await page.touchscreen.tap(width / 2, 700);
    await expect(panel).toBeHidden();
    await expect(icon).toBeFocused();
    await icon.tap();
    await panel.getByRole("button", { name: "Più tardi" }).click();
    await expect(icon).toHaveCount(0);
  });

/** Opens `panel` with `icon` and closes it with a tap at `x`, `y`, three times. */
const closesWith = async (page, icon, panel, [x, y], then) => {
  for (let i = 0; i < 3; i++) {
    await icon.tap();
    await expect(panel).toBeVisible();
    await expect(icon).toHaveAttribute("aria-expanded", "true");
    await page.touchscreen.tap(x, y);
    await expect(panel).toBeHidden();
    await expect(icon).toHaveAttribute("aria-expanded", "false");
    await then();
  }
};
/** The page takes the focus once the panel has told of its closing, and only then the press ends: played, as no tap here comes in that order. */
const takenAsThePressEnds = async (page, icon, panel) => {
  await icon.tap();
  await expect(panel).toBeVisible();
  await page.evaluate(
    () =>
      new Promise((done) => {
        const open = document.querySelector(":popover-open");
        open.addEventListener("toggle", () => {
          document.activeElement.blur();
          dispatchEvent(new MouseEvent("mouseup"));
          done();
        }, { once: true });
        open.hidePopover();
      }),
  );
  await expect(icon).toBeFocused();
};

test("a tap on the page closes the new version's panel, or a menu, and the focus is back on its button, also when the page takes it as the press ends", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 800 });
  const server = await upgradable(page);
  await shortList(page);
  await signIn(page);
  await conversation(page, "Where is the office?");
  await goTo(page, "conversations");
  const menu = page.getByRole("button", { name: "Export", exact: true });
  await closesWith(page, menu, page.locator(".row-menu:popover-open"), [195, 780], () => expect(menu).toBeFocused());
  await takenAsThePressEnds(page, menu, page.locator(".row-menu:popover-open"));

  server.version = "99.0.0";
  await server.later();
  const [icon, panel] = [page.locator(".mobilebar .update-open"), page.locator(".update-panel")];
  await closesWith(page, icon, panel, [195, 780], () => expect(icon).toBeFocused());
  await takenAsThePressEnds(page, icon, panel);
  // Another button, or a field: what was tapped keeps the focus.
  await page.evaluate(() => {
    const box = document.createElement("div");
    box.style.cssText = "position:fixed;left:20px;bottom:20px;display:flex;gap:20px";
    box.innerHTML = '<button type="button" id="other" style="width:120px;height:48px">Other</button><input id="field" aria-label="Field" style="width:160px;height:48px">';
    document.querySelector("main").append(box);
  });
  for (const id of ["#other", "#field"]) {
    const { x, y, width, height } = await page.locator(id).boundingBox();
    await closesWith(page, icon, panel, [x + width / 2, y + height / 2], () => expect(page.locator(id)).toBeFocused());
  }
});

for (const width of [360, 390, 1526])
  test(`at ${width} px no line ends on one word alone: the formats of «Esporta», and the line of whoever signs in at the wrong console, with «Accedi» in sight`, async ({ page }) => {
    await page.setViewportSize({ width, height: 780 });
    if (width < 900) await larger(page);
    await page.route(/\/auth\/methods/, async (route) => {
      const response = await route.fetch();
      await route.fulfill({ response, json: { ...(await response.json()), keyFirst: false, password: { enabled: true, forgotPassword: true } } });
    });
    await page.addInitScript(() => window.origin !== "null" && localStorage.setItem("m-ai-a-admin-lang", "it"));
    await page.goto("/admin/#/sign-in-here");
    const here = page.locator("#login-here");
    await expect(here).toHaveText("Accedi qui: è la console della tua organizzazione.");
    const said = await linesOf(here);
    expect(said.length).toBeLessThanOrEqual(2);
    expect(said.at(-1)).toMatch(/\S \S/);
    await expect(page.getByRole("button", { name: "Accedi", exact: true })).toBeInViewport({ ratio: 1 });

    await signIn(page, { lang: "it" });
    await goTo(page, "conversations");
    await page.getByRole("button", { name: "Esporta", exact: true }).click();
    const menu = page.locator(".row-menu:popover-open");
    await expect(menu).toBeVisible();
    for (const item of await menu.getByRole("menuitem").all()) {
      const lines = await linesOf(item);
      if (lines.length > 1) expect(lines.at(-1), lines.join(" / ")).toMatch(/\S \S/);
    }
  });
