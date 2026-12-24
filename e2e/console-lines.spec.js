// The console's small lines (1.0.56): the values of a table's row stand on one line, whatever they are (text, code, a pill,
// a choice); every table goes from edge to edge of its card, its first words where the card's own begin (1.0.60); two pills never touch; and the focus ring is for
// who moves with the keys, never left on the last thing clicked by a key that moves nothing (Shift, a screenshot's keys);
// in a Windows contrast theme, which drops shadows, fields and rows show it too.
import { allowConsoleError, expect, openPage, seed, signIn, test } from "./helpers.js";
import { openCards, openRow } from "./dialog-actions.js";

test.describe.configure({ timeout: 120_000 });

const auth = () => ({ authorization: `Bearer ${seed().adminKey}` });
const VIEWS = ["assistants", "models", "knowledge", "widgets", "webhooks", "team", "teams", "audit", "conversations", "settings"];

/** People, a webhook, a group and a second pill in a row, so the lists have what they are read for; returns how to undo it. */
async function fill(request) {
  const made = [];
  const post = async (path, data) => {
    const res = await request.post(`/v1/admin${path}`, { headers: auth(), data });
    expect(res.ok(), `${path}: ${await res.text()}`).toBe(true);
    const saved = await res.json();
    made.push(`${path}/${(saved.webhook ?? saved).id}`);
    return saved;
  };
  const t = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  await post("/users", { email: `lines-${t}@example.com`, name: `Lines ${t}`, role: "editor" });
  await post("/users", { email: `lines-no-name-${t}@example.com`, name: null, role: "agent" });
  await post("/webhooks", { url: `https://hooks.example.com/${t}`, description: "", enabled: true, events: ["handoff.requested", "conversation.created"] });
  await post("/teams", { name: `Lines ${t}`, description: "Everything about lines", topics: ["identity card", "change of address", "certificates", "local taxes", "school meals"] });
  return async () => {
    for (const path of made) expect((await request.delete(`/v1/admin${path}`, { headers: auth() })).status(), path).toBe(204);
  };
}

/** What is off in the tables shown: values of a row not on one line, tables whose words do not start with their card's, pills that touch. */
const wrong = (page) =>
  page.evaluate(() => {
    const out = [];
    const shown = (el) => el.checkVisibility() && el.getClientRects().length > 0;
    /** The line a cell's first text stands on: the bottom of an empty inline box put before it. A choice: its middle, as text's. */
    const line = (cell) => {
      const walk = document.createTreeWalker(cell, NodeFilter.SHOW_TEXT, { acceptNode: (n) => (n.textContent.trim() && shown(n.parentElement) && !n.parentElement.closest(".visually-hidden,.sr-only,option,svg") ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP) });
      const text = walk.nextNode();
      const choice = cell.querySelector("select");
      if (choice && shown(choice) && (!text || choice.compareDocumentPosition(text) & Node.DOCUMENT_POSITION_FOLLOWING)) return null;
      if (!text) return null;
      const probe = document.createElement("span");
      probe.style.cssText = "display:inline-block;width:0;height:0;margin:0;padding:0";
      text.before(probe);
      const y = probe.getBoundingClientRect().bottom;
      probe.remove();
      return { y, text: text.textContent.trim().slice(0, 24) };
    };
    for (const table of document.querySelectorAll("section.page:not(.pending) .card table")) {
      if (!shown(table)) continue;
      const card = table.closest(".card");
      const style = getComputedStyle(card);
      const inner = card.getBoundingClientRect();
      const box = table.getBoundingClientRect();
      const edge = box.left - inner.left - parseFloat(style.borderLeftWidth);
      const head = table.tHead?.rows[0]?.cells[0];
      const start = head && shown(head) ? parseFloat(getComputedStyle(head).paddingLeft) - parseFloat(style.paddingLeft) : 0;
      if (table.parentElement === card && Math.abs(edge) > 1) out.push(`a table starts ${edge.toFixed(1)} px off its card's edge`);
      if (table.parentElement === card && Math.abs(edge + start) > 1) out.push(`a table's words start ${(edge + start).toFixed(1)} px off its card's`);
      for (const tr of table.tBodies[0]?.rows ?? []) {
        // The actions are buttons: their own test measures them (row-actions-line.spec.js).
        const values = [...tr.cells].filter((cell) => !cell.matches(".row")).map(line).filter(Boolean);
        const tops = values.map((v) => v.y);
        // A code's typeface may stand up to 1 px off (its own metrics).
        if (values.length > 1 && Math.max(...tops) - Math.min(...tops) > 1.1) out.push(values.map((v) => `${v.text}: ${(v.y - Math.min(...tops)).toFixed(1)}`).join(" | "));
      }
    }
    for (const pill of document.querySelectorAll("section.page:not(.pending) .badge+.badge")) {
      const before = pill.previousElementSibling;
      if (!shown(pill) || !shown(before)) continue;
      const a = before.getBoundingClientRect();
      const b = pill.getBoundingClientRect();
      const [beside, under] = [b.left - a.right, b.top - a.bottom];
      if (Math.abs(a.top - b.top) < 2 ? beside < 5 : under < 3) out.push(`two pills ${(Math.abs(a.top - b.top) < 2 ? beside : under).toFixed(1)} px apart: ${before.textContent} ${pill.textContent}`);
    }
    return out;
  });

for (const width of [1024, 1526, 1920, 2576]) {
  test(`${width} px: a row's values stand on one line, tables start with their card's text, pills do not touch`, async ({ page, request }) => {
    const undo = await fill(request);
    try {
      await page.setViewportSize({ width, height: 900 });
      await signIn(page);
      const found = [];
      let rows = 0;
      for (const view of VIEWS) {
        await openPage(page, view);
        await page.evaluate(() => document.fonts.ready);
        rows += await page.locator("section.page:not(.pending) tbody tr").count();
        found.push(...(await wrong(page)).map((x) => `${view}: ${x}`));
      }
      expect(rows).toBeGreaterThan(8);
      expect(found).toEqual([]);
    } finally {
      await undo();
    }
  });
}

test("pills that go to the next line do not touch the ones above, on a laptop and on a phone", async ({ page }) => {
  await page.route(/\/v1\/admin\/webhooks$/, async (route) => {
    const hook = { id: "whk_pills", url: "https://hooks.example.com/pills", description: "", enabled: true, events: ["handoff.requested", "conversation.created", "audit.recorded"], createdAt: new Date().toISOString() };
    await route.fulfill({ json: [hook] });
  });
  await signIn(page, { lang: "it" });
  await openPage(page, "webhooks");
  const pills = page.locator("section.page:not(.pending) tbody td .badge+.badge");
  await expect(pills).toHaveCount(2);
  let lower = 0;
  for (const width of [1526, 1024, 390]) {
    await page.setViewportSize({ width, height: 844 });
    await openRow(page.locator("section.page:not(.pending) tbody tr").first());
    lower += await pills.evaluateAll((all) => all.filter((el) => el.getBoundingClientRect().top - el.previousElementSibling.getBoundingClientRect().top > 5).length);
    expect((await wrong(page)).filter((x) => x.startsWith("two pills")), `${width} px`).toEqual([]);
  }
  // Some did go to the next line.
  expect(lower).toBeGreaterThan(0);
});

test("the title of every page stands at one place, with the frame around the console and without", async ({ page }) => {
  let frame = false;
  await page.route(/\/v1\/admin\/me(\?|$)/, async (route) => {
    const response = await route.fetch();
    const me = await response.json();
    await route.fulfill({ response, json: { ...me, brand: { ...me.brand, frame: frame ? { enabled: true, footerText: "Example" } : null } } });
  });
  await signIn(page);
  for (frame of [false, true]) {
    await page.setViewportSize({ width: 1526, height: 790 });
    if (frame) await page.reload();
    await expect(page.locator("html[data-console-frame]")).toHaveCount(frame ? 1 : 0);
    const seen = {};
    for (const view of ["overview", "inbox", "knowledge", "teams", "settings", "account", "replies"]) {
      await page.evaluate((to) => (location.hash = `#/${to}`), view);
      const title = page.locator(`section.page:not(.pending)[data-route^="#/${view}"] #page-title`);
      for (const [width, height] of [[1526, 790], [1366, 768], [390, 844]]) {
        await page.setViewportSize({ width, height });
        await expect(title).toBeVisible();
        await page.evaluate(() => window.scrollTo(0, 0));
        ((seen[width] ??= {})[Math.round(await title.evaluate((el) => el.getBoundingClientRect().top))] ??= []).push(view);
      }
    }
    for (const [width, places] of Object.entries(seen)) expect(Object.keys(places), `${width} px, frame ${frame}: ${JSON.stringify(places)}`).toHaveLength(1);
  }
});

test("on a phone with a text twice as large a tick box's or a choice's words on two lines do not print over each other", async ({ page, request }) => {
  const undo = await fill(request);
  try {
    await signIn(page, { lang: "it" });
    let two = 0;
    for (const view of ["settings", "teams"]) {
      await page.setViewportSize({ width: 1366, height: 844 });
      await openPage(page, view);
      await page.evaluate(() => (document.documentElement.style.fontSize = "200%"));
      await page.setViewportSize({ width: 390, height: 844 });
      if (view === "settings") await openCards(page);
      const lines = await page.locator("section.page:not(.pending) .fm-check-label>span").evaluateAll((all) =>
        all
          .filter((el) => el.checkVisibility())
          .map((el) => {
            const range = document.createRange();
            range.selectNodeContents(el);
            const tops = [...new Set([...range.getClientRects()].map((r) => Math.round(r.top)))].sort((a, b) => a - b);
            return { words: el.textContent.slice(0, 30), apart: tops.length > 1 ? Math.min(...tops.slice(1).map((t, i) => t - tops[i]).filter((d) => d > 8)) : null, size: parseFloat(getComputedStyle(el).fontSize) };
          })
          .filter((x) => x.apart !== null),
      );
      two += lines.length;
      expect(lines.filter((x) => x.apart < x.size * 1.2), view).toEqual([]);
    }
    expect(two).toBeGreaterThan(0);
  } finally {
    await undo();
  }
});

test("fields, lists and buttons have one height on every page, a table's actions theirs", async ({ page, request }) => {
  const undo = await fill(request);
  try {
    await signIn(page);
    const heights = new Map();
    for (const view of ["overview", "insights", "hours", "evals", ...VIEWS]) {
      await openPage(page, view);
      const controls = "input:not([type=checkbox],[type=radio],[type=file],[type=range],[type=hidden]),select,.btn:not(.small,.icon-btn,.cell-btn,.row-act,td.row *)";
      for (const [height, name] of await page.locator("section.page:not(.pending)").evaluate((el, css) => [...el.querySelectorAll(css)].filter((x) => x.checkVisibility()).map((x) => [x.getBoundingClientRect().height, x.name || x.textContent.trim().slice(0, 30)]), controls)) {
        const at = Math.round(height * 10) / 10;
        heights.set(at, [...(heights.get(at) ?? []), `${view}: ${name}`]);
      }
    }
    expect([...heights].map(([height, who]) => `${height} px: ${who.slice(0, 5).join(", ")}`)).toHaveLength(1);
    // The scroll bar's room is kept on every page, the one that fits the window too: going from one to another moves nothing.
    for (const view of ["overview", "inbox"]) {
      await openPage(page, view);
      expect(await page.evaluate(() => getComputedStyle(document.documentElement).scrollbarGutter), view).toBe("stable");
    }
  } finally {
    await undo();
  }
});

test("the focus ring: none on a click, nor when a key that moves nothing goes down; back with Tab and the arrows", async ({ page }) => {
  await signIn(page);
  await openPage(page, "assistants");
  const button = page.locator("section.page:not(.pending) .btn.primary").first();
  /** Whether the element with the focus shows a ring: an outline that has a colour. */
  const ring = () =>
    page.evaluate(() => {
      const style = getComputedStyle(document.activeElement);
      return parseFloat(style.outlineWidth) > 0 && style.outlineStyle !== "none" && !/^(transparent|rgba\(.*, 0\))$/.test(style.outlineColor);
    });
  // Pressed and let go elsewhere: the button has the focus and nothing opens.
  const box = await button.boundingBox();
  await page.mouse.move(box.x + 10, box.y + 10);
  await page.mouse.down();
  await page.mouse.move(box.x + 10, box.y + 200);
  await page.mouse.up();
  await button.evaluate((el) => el.focus());
  expect(await ring()).toBe(false);
  for (const key of ["Shift", "Control", "Alt", "Meta", "PrintScreen"]) {
    await page.keyboard.press(key);
    expect(await ring(), key).toBe(false);
  }
  await page.keyboard.press("Tab");
  expect(await ring()).toBe(true);
  await page.keyboard.press("Shift+Tab");
  expect(await ring()).toBe(true);
  // A letter chooses in a list, which may ask to confirm: the keys lead, and the question's button shows its ring.
  await openPage(page, "conversations");
  const list = page.locator("section.page:not(.pending) .source-filters select, section.page:not(.pending) .toolbar select, section.page:not(.pending) select").first();
  const pointerLeads = () => page.evaluate(() => document.documentElement.hasAttribute("data-pointer"));
  await page.mouse.click(5, 5);
  await list.focus();
  expect(await pointerLeads()).toBe(true);
  await page.keyboard.press("Control+c");
  expect(await pointerLeads()).toBe(true);
  await page.keyboard.press("t");
  expect(await pointerLeads()).toBe(false);
});

test("in a contrast theme the focus shows on the sign-in fields, a page's fields and choices, and a row", async ({ page, request }) => {
  const undo = await fill(request);
  try {
    await page.emulateMedia({ forcedColors: "active" });
    /** Fields shown whose outline is missing while they have the focus from the keyboard. */
    const missing = (selector) =>
      page.locator(selector).evaluateAll((all) =>
        all
          .filter((el) => el.checkVisibility() && !el.disabled)
          .filter((el) => {
            el.focus({ focusVisible: true });
            const style = getComputedStyle(el);
            return document.activeElement === el && !(parseFloat(style.outlineWidth) >= 2 && style.outlineStyle === "solid");
          })
          .map((el) => el.name || el.getAttribute("aria-label") || el.tagName),
      );
    await page.goto("/admin/");
    await expect(page.locator(".login input").first()).toBeVisible();
    await page.keyboard.press("Tab");
    expect(await missing(".login :is(input,select,button)")).toEqual([]);
    await signIn(page);
    for (const view of ["settings", "team", "inbox"]) {
      await openPage(page, view);
      await page.keyboard.press("Tab");
      const fields = "section.page:not(.pending) :is(input:not([type=hidden],[type=file]),select,textarea)";
      expect(await page.locator(fields).count()).toBeGreaterThan(0);
      expect(await missing(fields), view).toEqual([]);
    }
    await openPage(page, "team");
    await page.keyboard.press("Tab");
    expect(await missing("section.page:not(.pending) tbody tr[tabindex]")).toEqual([]);
  } finally {
    await undo();
  }
});

test("an address without a page shows the first page as its own address does: marked in the menu, with its period control", async ({ page }) => {
  await signIn(page);
  for (const hash of ["#/no-such-page", "#/toString", "#/"]) {
    await page.evaluate((to) => (location.hash = to), hash);
    await expect(page, hash).toHaveURL(/#\/overview$/);
    await expect(page.locator('.nav [data-view="overview"]')).toHaveAttribute("aria-current", "page");
  }
  // The first page's address without its name keeps the days asked for.
  await page.evaluate(() => (location.hash = "#/?days=30"));
  await expect(page).toHaveURL(/#\/overview\?days=30$/);
  await expect(page.locator("section.page:not(.pending)").getByRole("button", { name: "30 days", pressed: true })).toBeVisible();
  // The days as one control, the same on every page that has it: side by side, the one in force pressed.
  for (const view of ["overview", "insights"]) {
    await openPage(page, view);
    const days = page.locator("section.page:not(.pending)").getByRole("group", { name: "Period" }).getByRole("button");
    await expect(days).toHaveCount(3);
    const boxes = await days.evaluateAll((all) => all.map((el) => el.getBoundingClientRect()).map((b) => [b.left, b.right, b.top]));
    for (const i of [1, 2]) {
      expect(Math.abs(boxes[i][0] - boxes[i - 1][1]), view).toBeLessThan(2);
      expect(boxes[i][2]).toBe(boxes[0][2]);
    }
    await days.nth(2).click();
    await expect(page).toHaveURL(new RegExp(`#/${view}\\?days=90`));
    await expect(page.locator("section.page:not(.pending)").getByRole("button", { name: "90 days", pressed: true })).toBeVisible();
  }
});

test("no page shows code: a function, an object or a missing value written as text", async ({ page, request }) => {
  const undo = await fill(request);
  try {
    // A question without an answer and a rated one, whatever the other specs left: their rows have actions of their own.
    await page.route(/\/v1\/admin\/insights\?/, async (route) => {
      const response = await route.fetch();
      const json = await response.json();
      const at = new Date().toISOString();
      const question = { question: "Where is the office?", count: 2, lastAt: at };
      await route.fulfill({ response, json: { ...json, knowledgeGaps: [question, ...(json.knowledgeGaps ?? [])], topQuestions: [question, ...(json.topQuestions ?? [])] } });
    });
    await signIn(page);
    const found = [];
    for (const view of ["overview", "insights", "hours", "actions", "playbooks", "mcp", "channels", "evals", "settings", ...VIEWS]) {
      await openPage(page, view);
      const text = await page.locator("section.page:not(.pending)").evaluate((el) =>
        [...el.querySelectorAll("*")]
          .filter((x) => !x.matches("pre,code,textarea,pre *,code *") && x.checkVisibility())
          .flatMap((x) => [...x.childNodes].filter((n) => n.nodeType === Node.TEXT_NODE).map((n) => n.textContent.trim()).concat(x.getAttribute("aria-label") ?? "", x.getAttribute("title") ?? ""))
          .filter((t) => /=>|\[object |\bundefined\b|\bnull(null)*\b|\bNaN\b/.test(t)),
      );
      found.push(...text.map((t) => `${view}: ${t}`));
    }
    await openPage(page, "insights");
    await expect(page.locator("section.page:not(.pending)").getByRole("button", { name: /Add to a test set/ }).first()).toBeAttached();
    expect(found).toEqual([]);
  } finally {
    await undo();
  }
});

test("a fault of the console itself is a plain sentence; what broke, in code, is folded away and goes to the browser's log", async ({ page }) => {
  allowConsoleError(page, /TypeError/);
  const logged = [];
  page.on("console", (msg) => msg.type() === "error" && logged.push(msg.text()));
  await page.route(/\/v1\/admin\/webhooks$/, (route) => route.fulfill({ json: [null] }));
  await signIn(page);
  await openPage(page, "webhooks");
  const said = page.locator("section.page:not(.pending)").getByRole("alert");
  await expect(said).toContainText("This part of the console did not work. Reload the page");
  await expect(said.locator("code")).toBeHidden();
  await said.getByText("Technical details").click();
  await expect(said.locator("code")).toContainText(/^TypeError: /);
  expect(logged.some((line) => line.includes("TypeError"))).toBe(true);
});

test("in a window the first line, the choices and the boxes under them stand on the lines of the rest, with no second ring under the pointer", async ({ page, request }) => {
  const undo = await fill(request);
  // A person's sites are chosen only where there is more than one.
  const [assistant] = await (await request.get("/v1/admin/assistants", { headers: auth() })).json();
  const site = await request.post("/v1/admin/widgets", { headers: auth(), data: { name: "Lines site", assistantId: assistant.id, allowedOrigins: ["https://lines.example.com"] } });
  expect(site.ok(), await site.text()).toBe(true);
  try {
    await page.setViewportSize({ width: 1526, height: 900 });
    await signIn(page);
    const dlg = page.locator("dialog[open]");
    /** The window's first text: how far under the title's part it stands, and how far from where the title starts. */
    const first = () =>
      dlg.evaluate((el) => {
        const top = el.querySelector(":scope>.top");
        const walk = document.createTreeWalker(el.querySelector(".dlg-body"), NodeFilter.SHOW_TEXT);
        while (walk.nextNode()) {
          if (!walk.currentNode.textContent.trim() || !walk.currentNode.parentElement.checkVisibility()) continue;
          const range = document.createRange();
          range.selectNodeContents(walk.currentNode);
          const box = range.getBoundingClientRect();
          return { under: box.top - top.getBoundingClientRect().bottom, aside: box.left - top.querySelector("h2").getBoundingClientRect().left };
        }
        return null;
      });
    const seen = {};
    for (const [view, name] of [["webhooks", "New webhook"], ["assistants", "Quick setup"], ["widgets", "Embed"], ["team", "Invite"], ["inbox", "Unanswered after"], ["team", /^Sites of Lines/]]) {
      await openPage(page, view);
      const main = page.locator("section.page:not(.pending)");
      // «Embed» is a word in its row's menu.
      if (name === "Embed") {
        await main.getByRole("button", { name: /^More actions for / }).first().click();
        await page.getByRole("menuitem", { name }).click();
      } else await main.getByRole("button", { name }).first().click();
      await expect(dlg).toHaveCount(1);
      seen[name] = await first();
      if (view !== "team" || name === "Invite") await dlg.getByRole("button", { name: "Close" }).click();
    }
    const under = Object.values(seen).map((x) => x.under);
    expect(Math.max(...under) - Math.min(...under), JSON.stringify(seen)).toBeLessThan(2.5);
    for (const [name, x] of Object.entries(seen)) expect(Math.abs(x.aside), name).toBeLessThan(1.1);

    // The sites of a person, still open: a choice starts where the text over it starts, a site's box where the choice's words start.
    const left = (locator) => locator.evaluate((el) => (el.matches("input") ? el.getBoundingClientRect() : (() => { const r = document.createRange(); r.selectNodeContents(el); return r.getBoundingClientRect(); })()).left);
    const title = await left(dlg.locator(".top h2"));
    const some = dlg.locator("label.check", { hasText: "Only these sites" });
    expect(Math.abs((await left(some.locator("input"))) - title)).toBeLessThan(1.1);
    const words = await some.evaluate((el) => { const r = document.createRange(); r.selectNodeContents(el.lastChild); return r.getBoundingClientRect().left; });
    expect(Math.abs((await left(dlg.locator(".scope-sites input").first())) - words)).toBeLessThan(1.6);
    await some.hover();
    expect(await some.locator("input").evaluate((el) => getComputedStyle(el).outlineStyle), "a second ring around the choice pointed at").toBe("none");
  } finally {
    await request.delete(`/v1/admin/widgets/${(await site.json()).widget.id}`, { headers: auth() });
    await undo();
  }
});

test("every form of Settings has nothing to press until something changes, then saves from the same place: at the end of its card", async ({ page }) => {
  await signIn(page);
  await openPage(page, "settings");
  const forms = await page.locator("section.page:not(.pending) .card form:visible").evaluateAll(async (all) => {
    const read = [];
    for (const form of all) {
      const button = form.querySelector("button[type=submit]");
      if (!button || form.matches(":has([name=subjectId])")) continue;
      const atRest = button.getClientRects().length;
      form.dataset.dirty = "1";
      await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
      const card = form.closest(".card").getBoundingClientRect();
      read.push({ title: form.closest(".card").querySelector("h2")?.textContent, atRest, text: button.textContent, bar: !!button.closest(".save-bar"), end: Math.round(card.right - button.getBoundingClientRect().right) });
    }
    return read;
  });
  expect(forms.length).toBeGreaterThan(3);
  expect(forms.filter((f) => !f.bar || f.atRest || f.text !== "Save")).toEqual([]);
  expect(Math.max(...forms.map((f) => f.end)) - Math.min(...forms.map((f) => f.end))).toBeLessThanOrEqual(2);
});

test("a page that takes its time is drawn once: nothing on it moves when what it loads arrives", async ({ page }) => {
  await page.addInitScript(() => {
    window.moved = [];
    new PerformanceObserver((list) => {
      for (const e of list.getEntries()) window.moved.push([Number(e.value.toFixed(4)), e.sources.map((s) => `${s.node?.className ?? s.node?.nodeName} ${Math.round(s.previousRect.y)} → ${Math.round(s.currentRect.y)}`)]);
    }).observe({ type: "layout-shift", buffered: true });
  });
  await signIn(page);
  // Longer than the 200 ms after which a page says «Loading…».
  await page.route("**/v1/admin/**", async (route) => {
    await new Promise((done) => setTimeout(done, 350));
    await route.fallback().catch(() => {});
  });
  for (const view of ["conversations", "audit", "insights", "knowledge", "webhooks"]) {
    await openPage(page, "playbooks");
    await page.evaluate(() => { window.moved.length = 0; });
    await openPage(page, view);
    await expect(page.locator("section.page .loading")).toHaveCount(0);
    await page.waitForTimeout(400);
    // Less than this is not a line of text that moves by its own height.
    expect((await page.evaluate(() => window.moved)).filter(([value]) => value > 0.005), view).toEqual([]);
  }
});

test("an assistant with many sources stays a row: two names and how many more, which a press shows and hides again", async ({ page }) => {
  const names = Array.from({ length: 12 }, (_, i) => `Pages of the portal, part ${i + 1}`);
  const list = (path, change) =>
    page.route(`**/v1/admin/${path}`, async (route) => {
      if (route.request().method() !== "GET") return route.continue();
      const response = await route.fetch();
      await route.fulfill({ response, json: change(await response.json()) });
    });
  await list("sources", (all) => [...all, ...names.map((name, i) => ({ ...all[0], id: `src_made_${i}`, name }))]);
  await list("assistants", ([first, ...others]) => [{ ...first, sourceIds: names.map((_, i) => `src_made_${i}`) }, { ...first, id: "ast_three", name: "Three sources", sourceIds: names.slice(0, 3).map((_, i) => `src_made_${i}`) }, ...others]);
  await page.setViewportSize({ width: 1526, height: 790 });
  await signIn(page);
  await openPage(page, "assistants");
  const cell = (text) => page.locator("section.page:not(.pending) tbody tr", { hasText: text }).locator("td[data-label='Knowledge sources']");
  await expect(cell("+10")).toContainText(`${names[0]}, ${names[1]} +10`);
  await expect(cell("+10").getByRole("button", { name: "+10 Show all" })).toHaveAttribute("title", names.slice(2).join(", "));
  const long = page.locator("section.page:not(.pending) tbody tr").first().locator("td[data-label='Knowledge sources']");
  await expect(long).not.toContainText(names[11]);
  expect((await long.boundingBox()).height).toBeLessThan(75);
  // With the keys as with the pointer or a finger; the focus stays on it, and no column moves.
  const columns = () => page.locator("section.page:not(.pending) thead th").evaluateAll((all) => all.map((th) => Math.round(th.getBoundingClientRect().width)));
  const before = await columns();
  await long.getByRole("button", { name: "+10 Show all" }).press("Enter");
  await expect(long).toContainText(names.join(", "));
  expect(await columns()).toEqual(before);
  await expect(long.getByRole("button", { name: "Show less" })).toBeFocused();
  await long.getByRole("button", { name: "Show less" }).press("Enter");
  await expect(long).not.toContainText(names[2]);
  // Up to three are all in sight.
  await expect(cell("Three sources")).toHaveText(names.slice(0, 3).join(", "));
});

/** Two conversations of the seeded widget, one with a request that ended, and more to load. */
const twoConversations = (page) =>
  page.route(/\/v1\/admin\/conversations(\?|$)/, async (route) => {
    const response = await route.fetch();
    const json = await response.json();
    const at = new Date().toISOString();
    const row = (id, more) => ({ ...(json.items?.[0] ?? {}), id, widgetId: seed().widgetId, assistantId: null, title: `Good morning ${id}`, messageCount: 2, createdAt: at, updatedAt: at, lastMessageAt: at, subjectId: `anon:${id}`, subjectKind: "anonymous", channel: null, handoffRequestedAt: null, handoffEnded: null, ...more });
    await route.fulfill({ response, json: { ...json, items: [row("conv_made_1"), row("conv_made_2", { handoffRequestedAt: at, handoffEnded: "resolved" })], nextCursor: "older" } });
  });

test("conversations: a filter moves neither the list nor the export, and in a narrow window every line starts with the title", async ({ page }) => {
  await twoConversations(page);
  // More than one channel and one assistant: every filter the page has is there.
  await page.route(/\/v1\/admin\/(widgets|assistants)$/, async (route) => {
    const response = await route.fetch();
    const all = await response.json();
    await route.fulfill({ response, json: [...all, { ...all[0], id: "another_one", name: "Another one of them, with a longer name" }] });
  });
  await signIn(page, { lang: "it" });
  const main = page.locator("section.page:not(.pending)");
  await openPage(page, "conversations");
  await expect(main.getByRole("combobox")).toHaveCount(3);
  const places = () => main.evaluate((el) => [".card", ".head-word"].map((css) => el.querySelector(css).getBoundingClientRect()).flatMap((r) => [Math.round(r.left), Math.round(r.top)]));
  for (const width of [1526, 1920, 1366]) {
    await page.setViewportSize({ width, height: 790 });
    const period = main.getByRole("combobox", { name: "Ultima attività" });
    const before = await places();
    await period.selectOption("30");
    await expect(main.getByText(/^Conversazioni mostrate: 2 su 2/)).toBeVisible();
    expect(await places(), `${width} px, a period`).toEqual(before);
    await period.selectOption("");
    // A search in the address, with «Clear filters» for it.
    await page.evaluate(() => (location.hash = "#/conversations?q=morning"));
    await expect(main.getByRole("button", { name: "Azzera filtri" })).toBeVisible();
    expect(await places(), `${width} px, a search`).toEqual(before);
    await main.getByRole("button", { name: "Azzera filtri" }).click();
    await expect(main.getByRole("button", { name: "Azzera filtri" })).toHaveCount(0);
  }
  await page.setViewportSize({ width: 700, height: 900 });
  const at = await main.locator("tbody tr", { hasText: "conv_made_1" }).evaluate((tr) => {
    const left = (el) => { const r = document.createRange(); r.selectNodeContents(el); return Math.round(r.getBoundingClientRect().left); };
    return { over: getComputedStyle(tr.cells[0], "::before").content, title: left(tr.querySelector(".cell-btn .clamp")), channel: Math.round(tr.cells[1].firstElementChild.getBoundingClientRect().left) };
  });
  expect(at.over).toBe("none");
  expect(Math.abs(at.channel - at.title), JSON.stringify(at)).toBeLessThanOrEqual(1);
  // Its answers still on their way end before the test does.
  await page.unrouteAll({ behavior: "wait" });
});

test("a conversation's state stands on the line of its title, and the rows with and without one are one height", async ({ page }) => {
  await twoConversations(page);
  await page.setViewportSize({ width: 1526, height: 790 });
  await signIn(page);
  await openPage(page, "conversations");
  // The line for an empty list is a row too, out of sight while there are conversations.
  const rows = page.locator("section.page:not(.pending) tbody tr:not([hidden])");
  await expect(rows).toHaveCount(2);
  const at = await rows.nth(1).evaluate((tr) => {
    const [title, state] = [tr.querySelector(".cell-btn"), tr.querySelector("td .badge")].map((el) => el.getBoundingClientRect());
    return { line: title.top + title.height / 2 - state.top - state.height / 2, gap: state.left - title.right };
  });
  expect(Math.abs(at.line), JSON.stringify(at)).toBeLessThan(1.1);
  expect(at.gap, JSON.stringify(at)).toBeGreaterThan(5);
  // Without the line under a row: the last one has none.
  const [plain, stated] = await rows.evaluateAll((all) => all.map((tr) => tr.cells[0].clientHeight));
  expect(Math.abs(plain - stated)).toBeLessThan(0.6);
  // The title, the channel and the numbers of a row stand on one line.
  expect(await wrong(page)).toEqual([]);
  // Its answers still on their way end before the test does.
  await page.unrouteAll({ behavior: "wait" });
});

test("with a text twice as large no name of a figure is cut", async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  await signIn(page);
  await openPage(page, "insights");
  await page.addStyleTag({ content: "html{font-size:200%!important}" });
  const figures = page.locator("section.page:not(.pending) .grid>.stat");
  await expect(figures.first()).toBeVisible();
  for (const width of [480, 1024, 1366, 1920]) {
    await page.setViewportSize({ width, height: 768 });
    await expect.poll(() => figures.evaluateAll((all) => all.filter((el) => el.scrollWidth > el.clientWidth + 1).map((el) => el.textContent)), `${width} px`).toEqual([]);
  }
});

test("on a phone in Italian with a text twice as large the periods, the lists to choose from, the fields and the long buttons stay inside the page", async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  // Two channels, one with a long name: Insights has its list to choose from, wider than the page if nothing holds it.
  await page.route(/\/v1\/admin\/widgets$/, async (route) => {
    const response = await route.fetch();
    const all = await response.json();
    await route.fulfill({ response, json: [...all, { ...all[0], id: "wgt_long_name", name: "The portal of the services for the public of the whole area, with its news" }] });
  });
  await signIn(page, { lang: "it" });
  await page.addStyleTag({ content: "html{font-size:200%!important}" });
  for (const view of ["overview", "insights", "settings", "audit"]) {
    await openPage(page, view);
    await page.setViewportSize({ width: 390, height: 844 });
    if (view === "settings") await openCards(page);
    // What stands past the page's edge, unless its own box scrolls (a table).
    const past = () => page.evaluate(() => {
      const edge = document.documentElement.getBoundingClientRect().width;
      const held = (el) => { for (let a = el.parentElement; a && a !== document.body; a = a.parentElement) if (getComputedStyle(a).overflowX !== "visible" && a.getBoundingClientRect().right <= edge + 1) return true; return false; };
      return [...document.querySelectorAll("section.page:not(.pending) :is(button,select,input,textarea,.btn,.period)")].filter((el) => el.checkVisibility() && el.getBoundingClientRect().right > edge + 1 && !held(el)).map((el) => `${el.tagName} ${el.className} ${el.textContent.trim().slice(0, 30)}`);
    });
    await expect.poll(past, view).toEqual([]);
    // Nor is a figure's name cut in its tile: two to a row only where the words fit.
    expect(await page.locator("section.page:not(.pending) .grid>.stat").evaluateAll((all) => all.filter((el) => el.scrollWidth > el.clientWidth + 1).map((el) => el.textContent)), view).toEqual([]);
    if (view === "insights") expect(await page.locator("section.page:not(.pending) .source-filters select").count()).toBeGreaterThan(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.getBoundingClientRect().width), view).toBeLessThanOrEqual(0);
    await page.setViewportSize({ width: 1366, height: 768 });
  }
});

test("a browser without what the pages are drawn with is told so on the sign-in page, a current one is not", async ({ page, context }) => {
  await page.goto("/admin/");
  await expect(page.locator(".login input").first()).toBeVisible();
  const old = (p) => p.locator(".login .notice", { hasText: "This browser is too old for the console" });
  await expect(old(page)).toHaveCount(0);
  for (const without of [() => delete HTMLElement.prototype.popover, () => delete window.CSSPropertyRule, () => (CSS.supports = (need) => !need.includes("subgrid"))]) {
    const other = await context.newPage();
    await other.addInitScript(without);
    await other.goto("/admin/");
    await expect(old(other)).toBeVisible();
    await other.close();
  }
});

test("on a phone a list's card starts with the name of its row, as far from the card's top and bottom as from its sides", async ({ page, request }) => {
  const made = await request.post("/v1/admin/playbooks", {
    headers: auth(),
    data: { name: `lines_${Date.now().toString(36)}`, title: "Lines of a card", description: "When someone asks about the lines of a card.", instructions: "1. Look.", enabled: false },
  });
  expect(made.status(), await made.text()).toBe(201);
  try {
    await signIn(page);
    await openPage(page, "playbooks");
    await page.setViewportSize({ width: 390, height: 844 });
    const card = page.locator("section.page:not(.pending) .card", { has: page.locator("table.stacked") }).first();
    await expect(card.locator("tr", { hasText: "Lines of a card" })).toBeVisible();
    const at = await card.evaluate((el) => {
      const box = el.getBoundingClientRect();
      const rows = [...el.querySelectorAll("tbody>tr")];
      const range = document.createRange();
      range.selectNodeContents(rows[0].querySelector("strong"));
      const name = range.getBoundingClientRect();
      return { top: name.top - box.top, side: name.left - box.left, bottom: box.bottom - rows.at(-1).querySelector(".row-head").lastElementChild.getBoundingClientRect().bottom };
    });
    expect(Math.abs(at.top - at.side), JSON.stringify(at)).toBeLessThan(6);
    expect(Math.abs(at.bottom - at.side), JSON.stringify(at)).toBeLessThan(6);
    // So it does under the actions of the last row once that is open.
    const last = await openRow(card.locator("tbody>tr").last());
    const under = await last.evaluate((tr) => tr.closest(".card").getBoundingClientRect().bottom - tr.querySelector("td:last-child .btn:last-child").getBoundingClientRect().bottom);
    expect(Math.abs(under - at.side), `${under}`).toBeLessThan(6);
    const row = card.locator("tr", { hasText: "Lines of a card" });
    expect(await row.locator("td").first().evaluate((td) => getComputedStyle(td, "::before").content)).toBe("none");
    // The state stands under the name, from the same edge, and does not touch it.
    const state = await row.locator("td").first().evaluate((td) => {
      const [name, badge] = [td.querySelector("strong").getBoundingClientRect(), td.querySelector(".row-head-line .badge").getBoundingClientRect()];
      return { under: badge.top - name.bottom, left: Math.round(badge.left - name.left) };
    });
    expect(state.under, JSON.stringify(state)).toBeGreaterThan(0);
    expect(state.left, JSON.stringify(state)).toBe(0);
  } finally {
    await request.delete(`/v1/admin/playbooks/${(await made.json()).id}`, { headers: auth() });
  }
});
