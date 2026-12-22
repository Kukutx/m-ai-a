// What can be done with a row of a list (1.0.56, lib/ui.js rowAction): a word on a large screen, an icon on a small laptop
// (on a phone: row-actions-phone.spec.js), always with the word as its name; what deletes keeps its word. The row looks
// the same whether it is pointed at or not.
import { expect, fromSources, openPage, seed, signIn, signInAs, test } from "./helpers.js";

const PAGE = "section.page:not(.pending)";
const shown = (page) => page.locator(PAGE);
const headers = () => ({ authorization: `Bearer ${seed().adminKey}` });

/** Each action of the rows shown: its name, whether its word and its icon are seen, its box. */
const actions = (page) =>
  page.evaluate((sel) =>
    [...document.querySelectorAll(`${sel} tbody>tr>td.row`)].map((cell) =>
      [...cell.querySelectorAll("button")]
        .filter((b) => b.checkVisibility() && !b.closest(".row-menu"))
        .map((b) => {
          const word = b.querySelector(".row-act-name") ?? b;
          const style = getComputedStyle(word);
          const box = b.getBoundingClientRect();
          // A shorter word (rowAction's `short`) is a word too; the name is the whole text.
          const short = b.querySelector(".row-act-short")?.checkVisibility() ?? false;
          return { name: b.getAttribute("aria-label") ?? word.textContent, menu: b.matches(".row-more"), word: short || (b.textContent.trim() !== "" && style.opacity !== "0"), icon: !!b.querySelector(".icon")?.checkVisibility(), drawn: [...b.querySelectorAll(".icon path")].every((path) => path.getAttribute("d")), width: box.width, height: box.height, top: box.top };
        }),
    ), PAGE);

/** The admin API, as the seeded key. */
async function admin(page, method, path, data) {
  const res = await page.request.fetch(`/v1/admin${path}`, { method, headers: headers(), data });
  expect(res.ok(), `${method} ${path}: ${res.status()} ${await res.text()}`).toBe(true);
  return res.status() === 204 ? null : res.json();
}

/** Two webhooks, one with a long address and a description, one switched off; removed after the test. */
async function withWebhooks(page, run) {
  const made = [];
  try {
    const add = async (data) => made.push((await admin(page, "POST", "/webhooks", data)).webhook);
    await add({ url: "https://hooks.example.com/integrations/citizen-requests/new-request-for-a-person", description: "The requests of the citizens, to the register", events: ["handoff.requested"] });
    await add({ url: "https://hooks.example.com/b", events: ["handoff.requested", "source.synced"] });
    await admin(page, "PATCH", `/webhooks/${made[1].id}`, { enabled: false });
    await run();
  } finally {
    for (const { id } of made) await admin(page, "DELETE", `/webhooks/${id}`);
  }
}

/** A question as long as people write them (200 characters). */
const QUESTION = "Good morning, I have to renew the electronic identity card of my underage son, who lives abroad: how much is it, which documents do I need and can I book an appointment during the Christmas holidays, please?";

/**
 * A row of real size in every list a test can fill, removed after it: long names, a long address, two models. Runs `run`
 * with the pages that have one.
 */
async function withLongRows(page, run) {
  const made = [];
  const add = async (path, data, id = (x) => x.id) => {
    const x = await admin(page, "POST", path, data);
    made.push(`${path}/${id(x)}`);
    return x;
  };
  const tag = Date.now().toString(36);
  try {
    const assistant = await add("/assistants", { name: "Assistant of the registry office and of the services to families" });
    await add("/widgets", { name: "Portal of the online services, with a long name", assistantId: assistant.id, allowedOrigins: ["https://services.municipality.example.org", "https://bookings.municipality.example.org"] }, (x) => x.widget.id);
    await add("/widgets", { kind: "channel", name: "Messages of the registry office on the phone", assistantId: assistant.id, defaultLocale: "en" }, (x) => x.widget.id);
    await add("/sources", { name: "Pages of the municipality's website about identity documents", type: "manual", url: null, access: ["public"], maxPages: 1 });
    await add("/actions", { name: `rows_${tag}`, title: "State of a building permit handed in at the front desk", description: "Finds a permit by its number.", method: "GET", url: "https://api.example.com/permits/state" });
    await add("/playbooks", { name: `rows-${tag}`, title: "Enrolment in the school canteen and its reductions", description: "When someone asks about the canteen.", instructions: "1. Ask for the school." });
    await add("/mcp-servers", { name: `rows${tag.slice(-5)}`, title: "Land register and building permits", url: "http://127.0.0.1:9/mcp" });
    await add("/users", { email: `rows-${tag}@municipality.example.com`, name: "Maria Giovanna Bonaventura of the registry office", role: "agent" });
    for (const name of ["Office for relations with the public and registry", "Taxes"]) await add("/teams", { name: `${name} ${tag}`, description: "Requests of the front desk", memberIds: [] });
    for (const title of ["Opening hours of the front desk during the holidays", "What to bring"]) await add("/saved-replies", { title: `${title} ${tag}`, body: "The front desk is open from Monday to Friday.", personal: false });
    const suite = await add("/evals", { name: `Rows ${tag}`, assistantId: assistant.id });
    await admin(page, "POST", `/evals/${suite.id}/cases`, { cases: [{ question: QUESTION }, { question: "When is it open?" }] });
    const at = "2026-12-20T08:00:00Z";
    const insights = await admin(page, "GET", "/insights?days=7");
    await page.route("**/v1/admin/insights?*", (route) => route.fulfill({ json: { ...insights, knowledgeGaps: [{ question: QUESTION, count: 1234, gapKey: "gap-1", lastAskedAt: at, assistantIds: [] }], topQuestions: [{ question: QUESTION, count: 9 }], downvoted: [{ messageId: "m-1", question: QUESTION, answer: QUESTION, comment: QUESTION, createdAt: at, assistantId: null, corrected: null }] } }));
    const model = (n, name, id, aliases) => ({ id: `00000000-0000-4000-8000-00000000000${n}`, name, provider: "openai-compatible", preset: null, model: id, baseUrl: "https://models.region.example.org/v1", aliases, enabled: true, hasApiKey: true, apiKeyHint: "a1b2", vision: true, inputPricePerMillion: 0.4, outputPricePerMillion: 1.6, createdAt: at });
    await page.route(/\/v1\/admin\/model-connections(\?|$)/, (route) => (route.request().method() === "GET" ? route.fulfill({ json: [model(1, "Main model", "large-model-5.2-mini", ["standard"]), model(2, "Spare model in the data centre of the organization", "spare-model-4-5-20261001", ["standard", "fast", "private"])] }) : route.fallback()));
    await withWebhooks(page, () => run(["assistants", "widgets", "channels", "knowledge", "actions", "playbooks", "mcp", "team", "teams", "replies", `evals/${suite.id}`, "insights", "models", "webhooks"]));
  } finally {
    for (const path of made.reverse()) await admin(page, "DELETE", path);
  }
}

/**
 * The rows of the page that offer more than one action, in a table or not: whether their actions stand on one line, as
 * those of lib/ui.js rowAction have to (`ruled`), and are as tall as each other; and how each of these is drawn.
 */
const actionRows = (page) =>
  page.evaluate((sel) => {
    const rows = [];
    const looks = new Set();
    for (const cell of document.querySelectorAll(`${sel} :is(td.row, .row-acts)`)) {
      const buttons = [...cell.children].map((el) => (el.matches(".menu-box") ? el.querySelector("button") : el)).filter((el) => el?.matches("button, a.btn") && el.checkVisibility());
      for (const b of buttons.filter((el) => el.matches(".row-act:not(:disabled)"))) {
        const s = getComputedStyle(b);
        looks.add(JSON.stringify({ color: s.color, background: s.backgroundColor, border: s.borderTopColor, text: s.fontSize, height: Math.round(b.getBoundingClientRect().height) }));
      }
      if (buttons.length < 2) continue;
      const boxes = buttons.map((b) => b.getBoundingClientRect());
      const apart = (of) => Math.max(...boxes.map(of)) - Math.min(...boxes.map(of));
      const name = cell.closest("tr, [data-row]")?.textContent.trim().slice(0, 30);
      const ruled = cell.matches(".keep-line, .row-acts") || buttons.some((b) => b.matches(".row-act"));
      rows.push({ name, ruled, oneLine: apart((b) => b.top + b.height / 2) < 1.5, oneHeight: apart((b) => b.height) < 1.5 });
    }
    return { rows, looks: [...looks] };
  }, PAGE);

/**
 * By how many pixels the page's widest list is wider than its card: as it is, and with every row's actions free to wrap.
 * What does not fit lies under the actions, which stay in view on the right.
 */
const beyondCard = (page) =>
  page.evaluate((sel) => {
    const widest = () => Math.max(0, ...[...document.querySelectorAll(`${sel} .card:has(td.row)`)].filter((card) => card.checkVisibility()).map((card) => card.scrollWidth - card.clientWidth));
    const cells = document.querySelectorAll(`${sel} td.row`);
    const asIs = widest();
    for (const cell of cells) cell.style.setProperty("white-space", "normal", "important");
    const free = widest();
    for (const cell of cells) cell.style.removeProperty("white-space");
    return { asIs, free };
  }, PAGE);

const LISTS = {
  assistants: ["Edit", "History", "Delete"],
  // Both lists begin with Edit (1.0.56).
  widgets: ["Edit", "Embed", "Pause"],
  webhooks: ["Edit", "Send test", "Deliveries", "Delete"],
};

for (const [width, height, small] of [
  [1366, 768, true],
  [1526, 790, false],
  [2576, 1300, false],
]) {
  test.describe(`${width} px`, () => {
    test.use({ viewport: { width, height } });

    test(`a row's actions are ${small ? "icons that say their word on focus and on hover" : "words"}, on one line and as tall as each other`, async ({ page }) => {
      await signIn(page);
      await withWebhooks(page, async () => {
        for (const [view, names] of Object.entries(LISTS)) {
          await openPage(page, view);
          const rows = await actions(page);
          expect(rows.length, view).toBeGreaterThan(0);
          for (const row of rows) {
            const own = row.filter((a) => !a.menu);
            // A widget another test left paused offers the way back.
            expect(own.map((a) => a.name.replace("Resume", "Pause")), view).toEqual(names);
            for (const a of own) {
              const keepsWord = a.name === "Delete";
              expect({ name: a.name, word: a.word, icon: a.icon }, view).toEqual({ name: a.name, word: keepsWord || !small, icon: small && !keepsWord });
              expect(a.drawn, `${view} ${a.name}: its icon has a drawing`).toBe(true);
              expect(a.width, `${view} ${a.name}`).toBeGreaterThanOrEqual(32);
            }
            expect(Math.max(...row.map((a) => a.top)) - Math.min(...row.map((a) => a.top)), `${view}: one line`).toBeLessThan(1);
            expect(Math.max(...row.map((a) => a.height)) - Math.min(...row.map((a) => a.height)), `${view}: one height`).toBeLessThan(1);
          }
        }
      });
    });

    test("a row pointed at looks like the others: only the action pointed at is drawn as a button", async ({ page }) => {
      await signIn(page);
      await openPage(page, "widgets");
      const row = shown(page).locator("tbody>tr").first();
      const look = () => row.locator("td.row button:not(.row-menu button)").evaluateAll((els) => els.filter((b) => b.checkVisibility()).map((b) => { const s = getComputedStyle(b); return [s.borderColor, s.backgroundColor, s.color, s.width].join(" "); }));
      await page.mouse.move(0, 0);
      const still = await look();
      await row.locator("td").first().hover();
      // Longer than the buttons' own transition.
      await page.waitForTimeout(300);
      expect(await look()).toEqual(still);
      const edit = row.getByRole("button", { name: "Edit", exact: true });
      await edit.hover();
      await page.waitForTimeout(300);
      const now = await look();
      expect(now.filter((l, i) => l !== still[i])).toHaveLength(1);
      // The word on hover: the browser's tip, over the icon only.
      await expect(edit).toHaveAttribute("title", small ? "Edit" : "");
    });
  });
}

test("every list of every page, with long names and questions: a row's actions stand on one line, as tall as each other, look the same wherever the row is, and make no list wider than its card", async ({ page }) => {
  test.setTimeout(300_000);
  const cdp = await page.context().newCDPSession(page);
  const textSize = (px) => cdp.send("Page.setFontSizes", { fontSizes: { standard: px, fixed: Math.round(px * 0.8) } });
  await withLongRows(page, async (filled) => {
    await fromSources(page);
    await signIn(page);
    const pages = await page.evaluate(async () => Object.keys((await import("/admin/lib/pages.js")).VIEWS));
    expect(pages.length).toBeGreaterThan(15);
    const [wrong, wide, looks, seen] = [[], [], new Map(), new Set()];
    for (const view of [...pages, ...filled.filter((v) => !pages.includes(v))]) {
      await page.evaluate((v) => (location.hash = `#/${v}`), view);
      await expect(shown(page)).toHaveAttribute("data-route", new RegExp(`^#/${view}(?:[/?]|$)`));
      await expect(shown(page).locator(".loading")).toHaveCount(0);
      await expect(page.locator("section.page[aria-busy]")).toHaveCount(0);
      for (const [width, height] of [[1093, 614], [1366, 768], [1526, 790], [2576, 1300]]) {
        await page.setViewportSize({ width, height });
        await page.mouse.move(0, 0);
        const found = await actionRows(page);
        if (found.rows.length) seen.add(view);
        for (const row of found.rows) if ((row.ruled && !row.oneLine) || !row.oneHeight) wrong.push({ view, width, ...row });
        for (const look of found.looks) looks.set(`${width >= 1440 ? "word" : "icon"} ${look}`, [...(looks.get(`${width >= 1440 ? "word" : "icon"} ${look}`) ?? []), view]);
      }
      // One line is worth no column: with large text in a small window the actions wrap.
      if (!seen.has(view)) continue;
      for (const text of [16, 20, 32]) {
        await textSize(text);
        for (const [width, height] of [[1366, 768], [1093, 614], [768, 1024]]) {
          await page.setViewportSize({ width, height });
          const { asIs, free } = await beyondCard(page);
          // Up to 4 px lie in the padding of the column before the actions, over no text.
          if (asIs > Math.max(4, free)) wide.push(`${view} at ${width} px, text at ${text} px: ${asIs} px, ${free} px with the actions free to wrap`);
        }
      }
      await textSize(16);
    }
    expect(filled.filter((view) => !seen.has(view)), "lists without a row to look at").toEqual([]);
    expect(wrong).toEqual([]);
    expect(wide, "lists wider than their card for their actions").toEqual([]);
    expect([...looks].map(([look, views]) => `${look}: ${[...new Set(views)].join(", ")}`), "one look for words, one for icons").toHaveLength(2);
  });
});

for (const [width, small] of [
  [1366, true],
  [1526, false],
])
  test(`an action with a shorter word is named by its whole text at ${width} px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 790 });
    await fromSources(page);
    await signIn(page);
    await openPage(page, "assistants");
    await page.evaluate(async (sel) => {
      const { rowAction } = await import("/admin/lib/ui.js");
      document.querySelector(`${sel} td.row`).prepend(rowAction("upload", "Upload files", { short: "Upload" }));
    }, PAGE);
    const button = shown(page).getByRole("button", { name: "Upload files", exact: true });
    const [name, short] = [button.locator(".row-act-name"), button.locator(".row-act-short")];
    await expect(short).toBeVisible({ visible: !small });
    await expect(button.locator(".icon")).toBeVisible({ visible: small });
    await expect(name).toHaveCSS("opacity", "0");
    const [box, beside] = [await button.boundingBox(), await shown(page).locator("tbody>tr").first().getByRole("button", { name: "Edit", exact: true }).boundingBox()];
    expect(Math.abs(box.height - beside.height)).toBeLessThan(1);
    expect(Math.abs(box.y - beside.y)).toBeLessThan(1);
    await button.hover();
    await expect(button).toHaveAttribute("title", "Upload files");
    await page.keyboard.press("Tab");
    await page.keyboard.press("Tab");
    await button.focus();
    await expect(name).toHaveCSS("opacity", "1");
  });

for (const [width, small] of [
  [1366, true],
  [1526, false],
])
  test(`Insights: every question's actions have their icon and their word at ${width} px`, async ({ page }) => {
    const insights = await (await page.request.get("/v1/admin/insights?days=7", { headers: headers() })).json();
    const at = "2026-12-20T08:00:00Z";
    await page.route("**/v1/admin/insights?*", (route) => route.fulfill({ json: {
      ...insights,
      knowledgeGaps: [{ question: "Where do I pay the waste tax?", count: 4, gapKey: "gap-1", lastAskedAt: at, assistantIds: [] }],
      topQuestions: [{ question: "When is the office open?", count: 9 }],
      downvoted: [{ messageId: "m-1", question: "Can I book online?", answer: "I could not find it.", comment: null, createdAt: at, assistantId: null, corrected: null }],
    } }));
    await page.setViewportSize({ width, height: 790 });
    await signIn(page);
    await openPage(page, "insights");
    const rows = (await actions(page)).filter((row) => row.length);
    expect(rows.map((row) => row.map((a) => a.name))).toEqual([["Write the answer", "Add to a test set"], ["Correct this answer"], ["Add to suggested questions"]]);
    for (const a of rows.flat()) expect({ name: a.name, icon: a.icon, word: a.word, drawn: a.drawn }).toEqual({ name: a.name, icon: small, word: !small, drawn: true });
  });

test("My account: a passkey's actions are as tall as each other, with words and with icons", async ({ page }) => {
  const at = "2026-12-20T08:00:00Z";
  // An account that signs in with a password and has two passkeys, so that Remove is offered.
  await page.route("**/v1/admin/me/security", async (route) => {
    const res = await route.fetch();
    const passkeys = ["Laptop", "Phone"].map((name) => ({ id: name.toLowerCase(), name, createdAt: at, lastUsedAt: null }));
    await route.fulfill({ response: res, json: { ...(await res.json()), password: true, localPasswords: true, secondFactors: ["passkey"], recoveryCodesLeft: 8, passkeys } });
  });
  await fromSources(page);
  const id = await signInAs(page, "agent");
  try {
    await page.evaluate(() => (location.hash = "#/account"));
    const rename = shown(page).locator(".row-act");
    await expect(rename).toHaveCount(2);
    for (const [width, small] of [[1526, false], [1366, true]]) {
      await page.setViewportSize({ width, height: 790 });
      for (const button of await rename.all()) {
        await expect(button).toHaveAccessibleName("Rename");
        await expect(button.locator(".icon")).toBeVisible({ visible: small });
        const [box, next] = await button.evaluate((el) => [el, el.nextElementSibling].map((b) => { const r = b.getBoundingClientRect(); return { top: r.top, height: r.height, text: getComputedStyle(b).fontSize }; }));
        expect(next.text, `${width} px`).toBe(box.text);
        // As the actions of a table's row.
        const [here, there] = await button.evaluate(async (el) => {
          const { rowAction } = await import("/admin/lib/ui.js");
          const cell = Object.assign(document.createElement("td"), { className: "row" });
          const other = rowAction("edit", "Rename");
          cell.append(other);
          el.closest(".card").append(Object.assign(document.createElement("table"), { className: "probe" }));
          document.querySelector("table.probe").append(cell);
          const look = (b) => { const s = getComputedStyle(b); return [s.color, s.backgroundColor, s.borderTopColor, s.fontSize, Math.round(b.getBoundingClientRect().height)]; };
          const looks = [look(el), look(other)];
          document.querySelector("table.probe").remove();
          return looks;
        });
        expect(here, `${width} px`).toEqual(there);
        expect(next.height, `${width} px`).toBeCloseTo(box.height, 0);
        expect(next.top, `${width} px`).toBeCloseTo(box.top, 0);
      }
    }
  } finally {
    await page.request.delete(`/v1/admin/users/${id}`, { headers: headers() });
  }
});

test("in a long dialog on a large screen, an action's word passes under the dialog's foot with its button", async ({ page }) => {
  await page.setViewportSize({ width: 1920, height: 1080 });
  await fromSources(page);
  await signIn(page);
  await openPage(page, "webhooks");
  await shown(page).getByRole("button", { name: "New webhook" }).first().click();
  const dialog = page.getByRole("dialog", { name: "New webhook" });
  const over = await dialog.evaluate(async (dlg) => {
    const { rowAction } = await import("/admin/lib/ui.js");
    const foot = dlg.querySelector(".form-actions");
    for (let i = 0; i < 60; i++) foot.before(Object.assign(document.createElement("p"), { className: "row" }));
    dlg.querySelectorAll("form>p.row").forEach((p, i) => p.append(rowAction("plus", `Add row ${i}`)));
    const body = dlg.querySelector(".dlg-body");
    body.scrollTo(0, 0);
    const middle = (el) => { const r = el.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; };
    // The first word below the dialog's edge, scrolled to the middle of the foot. It takes no pointer; here it must, to
    // tell what is drawn on top.
    const word = [...dlg.querySelectorAll(".row-act-name")].find((w) => middle(w).y > foot.getBoundingClientRect().bottom);
    body.scrollBy(0, middle(word).y - middle(foot).y);
    word.style.pointerEvents = "auto";
    const at = middle(word);
    return { apart: Math.round(Math.abs(at.y - middle(foot).y)), top: document.elementFromPoint(at.x, at.y)?.closest(".form-actions, .row-act")?.className };
  });
  expect(over.apart).toBeLessThan(2);
  expect(over.top).toMatch(/form-actions/);
});

test.describe("with the keyboard on a small laptop", () => {
  test.use({ viewport: { width: 1366, height: 768 } });

  test("an icon shows its word over it while it has the focus, whole and inside the window, until Escape", async ({ page }) => {
    await signIn(page);
    await openPage(page, "assistants");
    const row = shown(page).locator("tbody>tr").first();
    const edit = row.getByRole("button", { name: "Edit", exact: true });
    const word = edit.locator(".row-act-name");
    await expect(word).toHaveCSS("opacity", "0");
    await row.getByRole("button", { name: "History", exact: true }).focus();
    await page.keyboard.press("Shift+Tab");
    await expect(edit).toBeFocused();
    await expect(word).toHaveCSS("opacity", "1");
    const [w, b] = [await word.boundingBox(), await edit.boundingBox()];
    expect(w.y + w.height).toBeLessThanOrEqual(b.y + 1);
    expect(w.x).toBeGreaterThan(0);
    expect(w.x + w.width).toBeLessThanOrEqual(1366);
    // Nothing drawn over it: not cut by its cell, its card or the row above.
    expect(await word.evaluate((el) => { el.style.pointerEvents = "auto"; const r = el.getBoundingClientRect(); const hit = [0.1, 0.5, 0.9].map((x) => document.elementFromPoint(r.left + r.width * x, r.top + r.height / 2) === el); el.style.pointerEvents = ""; return hit; })).toEqual([true, true, true]);
    await page.keyboard.press("Escape");
    await expect(word).toHaveCSS("opacity", "0");
    await expect(edit).toBeFocused();
  });
});

for (const [width, height] of [
  [1093, 614],
  [1366, 768],
  [1920, 1080],
  [2576, 1300],
]) {
  test.describe(`API keys, ${width} px`, () => {
    test.use({ viewport: { width, height } });

    test("a key's actions are on one line, each under the same action of the row above", async ({ page }) => {
      await page.route("**/v1/admin/keys", (route) =>
        route.request().method() === "GET"
          ? route.fulfill({ json: ["Website", "A key with quite a long name for reports", "Chat"].map((name, i) => ({ id: `0000000${i}`, name, prefix: `key_${i}`, scopes: ["chat:write"], access: ["public"], createdAt: "2026-12-01T08:00:00Z", lastUsedAt: i ? null : "2026-12-20T08:00:00Z" })) })
          : route.continue());
      await signIn(page, { lang: "it" });
      await page.evaluate(() => (location.hash = "#/settings"));
      const keys = shown(page).locator(".set-keys");
      await expect(keys.locator("tbody>tr")).toHaveCount(3);
      await expect(page.locator("section.page[aria-busy]")).toHaveCount(0);
      const boxes = await keys.locator("tbody>tr").evaluateAll((rows) => rows.map((tr) => [...tr.querySelectorAll("td.row button")].map((b) => { const r = b.getBoundingClientRect(); return { name: b.textContent, left: Math.round(r.left), top: Math.round(r.top) }; })));
      for (const row of boxes) {
        expect(row.map((b) => b.name)).toEqual(["Rinomina", "Revoca"]);
        expect(row[0].top).toBe(row[1].top);
        expect(row.map((b) => b.left)).toEqual(boxes[0].map((b) => b.left));
      }
      expect(await keys.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
    });
  });
}
