// Who reads in the chat is never moved, cut off or left without what was said before (1.0.58): the first suggested question
// of a sideways row, a message from the team while reading further up, the start of a long conversation, a host page with
// CSS zoom, a selection in an answer still being written, and what another tab added. A real browser, server and database.
import { randomUUID } from "node:crypto";
import { allowConsoleError, answeringAssistant, expect, seed, test, withTestDatabase } from "./helpers.js";
import { handoffWidget, openChat } from "./handoff-widget.js";

const NEW_ONE = "1 nuovo messaggio";

/** Adds `count` messages to conversation `id`, the visitor's and the assistant's in turn, `ago` seconds in the past. */
const addMessages = (id, count, { ago = 3600, text = (i) => `Messaggio ${i + 1} della conversazione.` } = {}) =>
  withTestDatabase(async (sql) => {
    const [{ tenant_id }] = await sql`SELECT tenant_id FROM conversations WHERE id = ${id}`;
    const from = Date.now() - ago * 1000;
    for (let i = 0; i < count; i++)
      await sql`INSERT INTO messages ${sql({ id: `msg_${randomUUID().replaceAll("-", "")}`, tenant_id, conversation_id: id, role: i % 2 ? "assistant" : "user", content: text(i), status: "complete", created_at: new Date(from + i * 1000) })}`;
  });

const bodyOf = (page) => page.locator(".ga-body");
const scrollTo = (page, top) =>
  bodyOf(page).evaluate(
    (b, t) =>
      new Promise((done) => {
        b.style.scrollBehavior = "auto";
        const before = b.scrollTop;
        // The chat has seen the scroll too (its listener is older): on a slow machine a message could come before that.
        b.addEventListener("scroll", () => done(), { once: true, passive: true });
        b.scrollTop = t;
        if (b.scrollTop === before) done();
      }),
    top,
  );
/** How far the end of the conversation is below the view. */
const belowEnd = (page) => bodyOf(page).evaluate((b) => b.scrollHeight - b.scrollTop - b.clientHeight);
/** Where the element that holds `text` starts, on screen. */
const topOf = (page, text) => page.locator(".ga-msg", { hasText: text }).first().evaluate((e) => Math.round(e.getBoundingClientRect().top));

/** The notice that the team closed the request, in the chat: the same words are read out too, in a line of their own. */
const closedLine = (panel) => panel.locator(".ga-system").filter({ hasText: "Richiesta chiusa." });

/** The tab left for another one (`hidden`), or shown again. */
const turn = (page, hidden) =>
  page.evaluate((value) => {
    Object.defineProperty(document, "hidden", { value, configurable: true });
    document.dispatchEvent(new Event("visibilitychange"));
  }, hidden);
/** The tab left for another one and shown again. */
const showAgain = async (page) => (await turn(page, true), await turn(page, false));

/** A conversation with a first question and its answer, on the demo page; its id. */
async function talk(page, w, question = "Quali sono gli orari dell'ufficio?") {
  const { panel } = await openChat(page, w.widget.id);
  await panel.getByRole("textbox").fill(question);
  await panel.getByRole("textbox").press("Enter");
  await expect(panel.locator(".ga-msg-assistant .ga-meta time")).toBeAttached({ timeout: 15_000 });
  return { panel, id: await w.conversation(page) };
}

let w;
test.afterEach(async () => {
  await w?.remove();
  w = undefined;
});

test.describe("on a touch screen", () => {
  test.use({ hasTouch: true, isMobile: true });
  for (const [width, height] of [[320, 568], [360, 560], [360, 800]])
    for (const preset of ["institutional", "default"])
      test(`the first suggested question is in view from its first letter (${preset}, ${width}x${height})`, async ({ page, request }) => {
        await page.setViewportSize({ width, height });
        const town = await answeringAssistant(request);
        try {
          const widget = await town.widget(request, { preset });
          await page.goto(`/demo?widget=${widget.id}`);
          await page.getByRole("button", { name: "Virtual assistant" }).click();
          const row = page.locator(".ga-start .ga-suggestions");
          const first = row.locator(".ga-suggestion").first();
          await expect(first).toBeVisible();
          await row.evaluate((r) => (r.scrollLeft = 0));
          const [q, body] = await Promise.all([first.boundingBox(), bodyOf(page).boundingBox()]);
          expect(q.x).toBeGreaterThanOrEqual(body.x);
          expect(q.x).toBeLessThan(body.x + body.width / 2);
        } finally {
          await town.remove(request);
        }
      });
});

test("a message from the team leaves who reads further up where they are; a button with their number goes to it", async ({ page, request }) => {
  w = await handoffWidget(request);
  const { panel, id } = await talk(page, w);
  await addMessages(id, 30);
  await page.reload();
  await openChat(page, w.widget.id, { goto: false });
  await expect(panel.getByText("Messaggio 30 della")).toBeVisible();
  await w.admin("POST", `/conversations/${id}/reply`, { content: "Buongiorno, la aiuto io." });
  // At the end, a message comes into view as before, and nothing counts it.
  await expect(panel.locator(".ga-msg-person", { hasText: "Buongiorno, la aiuto io." })).toBeInViewport();
  await expect.poll(() => belowEnd(page)).toBeLessThan(2);
  await expect(panel.locator(".ga-to-latest")).toBeHidden();

  await panel.getByRole("textbox").focus();
  await scrollTo(page, 300);
  const reading = await topOf(page, "Messaggio 8 della");
  await w.admin("POST", `/conversations/${id}/reply`, { content: "Serve la carta d'identità.\n\nE una fototessera." });
  const button = panel.getByRole("button", { name: NEW_ONE, exact: true });
  await expect(button).toBeVisible();
  expect(await topOf(page, "Messaggio 8 della")).toBe(reading);
  await expect(panel.getByRole("textbox")).toBeFocused();
  // Read out once: the message itself; the button only names it, and changes in no live region.
  await expect(panel.locator("[aria-live=polite]")).toContainText("Serve la carta d'identità.");
  expect(await button.evaluate((b) => !b.closest("[aria-live]") && !b.title && !b.getAttribute("aria-label"))).toBe(true);
  await w.admin("POST", `/conversations/${id}/reply`, { content: "A presto." });
  const two = panel.getByRole("button", { name: "2 nuovi messaggi", exact: true });
  await expect(two).toBeVisible();
  expect(await topOf(page, "Messaggio 8 della")).toBe(reading);
  // With the keyboard: before the message box.
  await page.keyboard.press("Shift+Tab");
  await expect(two).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(panel.locator(".ga-msg-person", { hasText: "Serve la carta d'identità." })).toBeInViewport();
  await expect(two).toBeHidden();
  // The visitor's own message goes to the end, from wherever they read.
  await scrollTo(page, 300);
  const taken = page.waitForResponse((r) => r.request().method() === "POST" && /\/messages$/.test(r.url()));
  await panel.getByRole("textbox").fill("Grazie mille.");
  await panel.getByRole("textbox").press("Enter");
  await expect(panel.locator(".ga-msg-user", { hasText: "Grazie mille." })).toBeInViewport();
  await expect.poll(() => belowEnd(page)).toBeLessThan(2);
  // On the server before the clean-up deletes the conversation.
  await taken;
});

test("a long conversation opened again is at its end at once, without running through all of it", async ({ page, request }) => {
  w = await handoffWidget(request);
  const { panel, id } = await talk(page, w);
  await addMessages(id, 48);
  await page.reload();
  // In every frame from the first with the conversation in it: how far its end is below the view.
  await page.evaluate(() => {
    window.below = [];
    const frame = () => {
      const body = [...document.querySelectorAll("*")].map((e) => e.shadowRoot?.querySelector(".ga-body")).find(Boolean);
      if (body?.clientHeight && body.querySelectorAll(".ga-msg").length > 20) window.below.push(Math.round(body.scrollHeight - body.scrollTop - body.clientHeight));
      if (window.below.length < 60) requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
  });
  await openChat(page, w.widget.id, { goto: false });
  await expect(panel.getByText("Messaggio 48 della")).toBeInViewport();
  await expect.poll(() => page.evaluate(() => window.below.length)).toBe(60);
  expect(Math.max(...(await page.evaluate(() => window.below)))).toBeLessThan(80);
});

test.describe("on a phone", () => {
  test.use({ viewport: { width: 360, height: 640 }, hasTouch: true, isMobile: true });
  test("a question of several lines is not cut by the corners of its box", async ({ page, request }) => {
    w = await handoffWidget(request);
    const { panel } = await openChat(page, w.widget.id);
    /** How far the text's first corner is outside the box's round one. */
    const outside = () =>
      panel.locator(".ga-composer").evaluate((c) => {
        const box = c.getBoundingClientRect();
        const text = c.querySelector("textarea").getBoundingClientRect();
        const r = Math.min(parseFloat(getComputedStyle(c).borderTopLeftRadius), box.height / 2);
        const [x, y] = [r - (text.left - box.left), r - (text.top - box.top)];
        return x > 0 && y > 0 ? Math.hypot(x, y) - r : 0;
      });
    expect(await outside()).toBeLessThanOrEqual(0);
    await panel.getByRole("textbox").fill("Buongiorno, devo rinnovare la carta d'identità di mio figlio minorenne: quali documenti servono, chi deve essere presente e quanto costa?");
    await expect.poll(() => panel.locator(".ga-composer").evaluate((c) => c.offsetHeight)).toBeGreaterThan(90);
    expect(await outside()).toBeLessThanOrEqual(0);
  });
});

// "none": as browsers without scroll anchoring.
for (const anchor of ["auto", "none"]) test(`a long conversation can be read from its beginning after a reload, and what is in view stays there as earlier messages come (overflow-anchor: ${anchor})`, async ({ page, request }) => {
  w = await handoffWidget(request);
  const { panel, id } = await talk(page, w);
  await addMessages(id, 118);
  await page.reload();
  await openChat(page, w.widget.id, { goto: false });
  await expect(panel.getByText("Messaggio 118 della")).toBeVisible();
  await expect(panel.locator(".ga-msg")).toHaveCount(50);
  await expect.poll(() => belowEnd(page)).toBeLessThan(2);
  let give;
  const held = new Promise((r) => (give = r));
  await page.route(/\/messages\?limit=50&cursor=/, async (route) => (await held, route.fallback()));
  await bodyOf(page).evaluate((b, a) => (b.style.overflowAnchor = a), anchor);
  await scrollTo(page, 40);
  const seen = await topOf(page, "Messaggio 71 della");
  give();
  await expect(panel.locator(".ga-msg")).toHaveCount(100);
  expect(Math.abs((await topOf(page, "Messaggio 71 della")) - seen)).toBeLessThanOrEqual(1);
  // With the wheel, up to the first message ever.
  await bodyOf(page).hover();
  await expect(async () => {
    await page.mouse.wheel(0, -3000);
    await expect(panel.getByText("Messaggio 1 della")).toBeInViewport({ timeout: 300 });
  }).toPass();
  await expect(panel.locator(".ga-msg")).toHaveCount(120);
  const order = await panel.locator(".ga-msg").evaluateAll((all) => all.map((m) => Number(/Messaggio (\d+)/.exec(m.textContent)?.[1])).filter(Boolean));
  expect(order).toEqual(Array.from({ length: 118 }, (_, i) => i + 1));
});

test("earlier messages that could not be read are read at the next try, from the very top", async ({ page, request }) => {
  w = await handoffWidget(request);
  const { panel, id } = await talk(page, w);
  await addMessages(id, 60);
  await page.reload();
  await openChat(page, w.widget.id, { goto: false });
  await expect(panel.getByText("Messaggio 60 della")).toBeVisible();
  await expect.poll(() => belowEnd(page)).toBeLessThan(2);
  let asked = 0;
  allowConsoleError(page, /503/);
  await page.route(/\/messages\?limit=50&cursor=/, (route) => (++asked < 2 ? route.fulfill({ status: 503, json: { error: { code: "busy", message: "busy" } } }) : route.fallback()));
  await scrollTo(page, 0);
  await expect.poll(() => asked).toBe(1);
  await bodyOf(page).hover();
  await expect(async () => {
    await page.mouse.wheel(0, -100);
    await expect(panel.locator(".ga-msg")).toHaveCount(62, { timeout: 300 });
  }).toPass();
});

for (const [name, viewport, touch] of [["desktop", { width: 1366, height: 768 }, false], ["phone", { width: 360, height: 800 }, true]])
  test.describe(`a host page with CSS zoom (${name})`, () => {
    test.use({ viewport, hasTouch: touch, isMobile: touch });
    for (const style of ["body{zoom:1.1}", "body{zoom:1.25}", "body{zoom:1.5}", "html{zoom:.8}"])
      test(`${style}: the header and the message box stay on the screen`, async ({ page }) => {
        await page.goto(`/demo?widget=${seed().widgetId}`);
        await page.addStyleTag({ content: style });
        await page.getByRole("button", { name: "Virtual assistant" }).click();
        const panel = page.locator(".ga-panel");
        await expect(panel).toHaveClass(/ga-open/);
        const inside = async () => {
          const boxes = await Promise.all([panel, panel.locator("[data-role=close]"), panel.locator(".ga-composer")].map((x) => x.boundingBox()));
          // The window as the page has it: a phone zooms out where the enlarged page is wider than its screen.
          const [width, height] = await page.evaluate(() => [innerWidth, innerHeight]);
          return boxes.every((b) => b.y >= -1 && b.x >= -1 && b.y + b.height <= height + 1 && b.x + b.width <= width + 1);
        };
        await expect.poll(inside).toBe(true);
        if (touch) await expect.poll(async () => Math.round((await panel.boundingBox()).height)).toBe(viewport.height);
        // The page's own control changes the zoom with the chat open.
        await page.addStyleTag({ content: "html{zoom:1!important}body{zoom:1.4!important}" });
        await expect.poll(inside).toBe(true);
      });
  });

/** Answers come from the test, word by word: `say(type, data)` in the page. */
const scriptedAnswers = (page) =>
  page.addInitScript(() => {
    const real = window.fetch;
    let seq = 0;
    window.fetch = (url, init) => {
      const run = /\/v1\/runs\/([^/]+)\/events/.exec(String(url))?.[1];
      if (!run) return real(url, init);
      const body = new ReadableStream({
        start(c) {
          window.say = (type, data) => c.enqueue(new TextEncoder().encode(`id: ${++seq}\nevent: ${type}\ndata: ${JSON.stringify({ seq, runId: run, ts: new Date().toISOString(), type, data })}\n\n`));
        },
      });
      return Promise.resolve(new Response(body, { headers: { "content-type": "text/event-stream" } }));
    };
  });

for (const down of [0, 150])
  test(`the team's first message leaves in place who reads a long answer ${down ? "further down" : "from its start"}, and counts one`, async ({ page, request }) => {
    w = await handoffWidget(request);
    await scriptedAnswers(page);
    const { panel } = await openChat(page, w.widget.id);
    await panel.getByRole("textbox").fill("Dimmi tutto");
    await panel.getByRole("textbox").press("Enter");
    await page.waitForFunction(() => window.say);
    const say = (type, data) => page.evaluate(([t, d]) => window.say(t, d), [type, data]);
    await say("message.started", { messageId: "msg_scripted" });
    let content = "";
    for (let i = 1; i <= 25; i++) {
      const text = `Paragrafo ${i} della risposta, con abbastanza parole per occupare due righe nel pannello.\n\n`;
      content += text;
      await say("message.delta", { messageId: "msg_scripted", text });
      await expect(panel.getByText(`Paragrafo ${i} della`)).toBeAttached();
    }
    await say("message.completed", { message: { id: "msg_scripted", conversationId: "c", role: "assistant", content, citations: [], status: "complete", feedback: null, createdAt: new Date().toISOString() } });
    await expect(panel.locator(".ga-msg-assistant .ga-copy")).toBeAttached();
    await expect(panel.locator(".ga-msg-user")).toBeInViewport();
    const top = () => bodyOf(page).evaluate((b) => b.scrollTop);
    if (down) {
      const from = await top();
      await bodyOf(page).hover();
      await page.mouse.wheel(0, down);
      await expect.poll(top).toBe(from + down);
    }
    const reading = await top();
    await w.admin("POST", `/conversations/${await w.conversation(page)}/reply`, { content: "Buongiorno, la aiuto io." });
    const button = panel.getByRole("button", { name: NEW_ONE, exact: true });
    await expect(button).toBeVisible();
    await expect(panel.locator(".ga-msg-person")).toBeAttached();
    expect(await top()).toBe(reading);
    await button.click();
    await expect(panel.locator(".ga-msg-person")).toBeInViewport();
    await expect(button).toBeHidden();
  });

test("words selected in an answer still being written stay selected, while it grows and once it is complete", async ({ page }) => {
  await scriptedAnswers(page);
  await page.goto(`/demo?widget=${seed().widgetId}`);
  await page.getByRole("button", { name: "Virtual assistant" }).click();
  const input = page.getByRole("textbox").last();
  await input.fill("How do I renew my card?");
  await input.press("Enter");
  await page.waitForFunction(() => window.say);
  const say = (type, data) => page.evaluate(([t, d]) => window.say(t, d), [type, data]);
  const answer = page.locator(".ga-msg-assistant .ga-content");
  await say("message.started", { messageId: "msg_scripted" });
  await say("message.delta", { messageId: "msg_scripted", text: "Book an appointment first.\n\nBring a photo and the" });
  await expect(answer).toContainText("Bring a photo and the");
  const select = (p, from, to) =>
    answer.locator("p").nth(p).evaluate((el, [a, b]) => {
      const text = el.firstChild;
      const s = el.getRootNode().getSelection?.() ?? document.getSelection();
      s.setBaseAndExtent(text, a, text, b);
    }, [from, to]);
  const selected = () => answer.evaluate((el) => String(el.getRootNode().getSelection?.() ?? document.getSelection()));
  // In a paragraph already whole, then in the one being written.
  await select(0, 0, 19);
  await say("message.delta", { messageId: "msg_scripted", text: " expired card." });
  await expect(answer).toContainText("the expired card.");
  expect(await selected()).toBe("Book an appointment");
  await select(1, 0, 13);
  await say("message.delta", { messageId: "msg_scripted", text: " The office opens at 9." });
  await expect(answer).toContainText("opens at 9.");
  expect(await selected()).toBe("Bring a photo");
  const content = "Book an appointment first.\n\nBring a photo and the expired card. The office opens at 9.";
  await say("message.completed", { message: { id: "msg_scripted", conversationId: "c", role: "assistant", content, citations: [], status: "complete", feedback: null, createdAt: new Date().toISOString() } });
  await expect(page.locator(".ga-msg-assistant .ga-copy")).toBeVisible();
  expect(await selected()).toBe("Bring a photo");
  await expect(answer.locator("p")).toHaveText(["Book an appointment first.", "Bring a photo and the expired card. The office opens at 9."]);
});

test("what another tab asked shows when this one is shown again, and moves nothing", async ({ page, request }) => {
  w = await handoffWidget(request);
  const { panel, id } = await talk(page, w);
  await addMessages(id, 20);
  await page.reload();
  await openChat(page, w.widget.id, { goto: false });
  await expect(panel.getByText("Messaggio 20 della")).toBeVisible();
  await expect.poll(() => belowEnd(page)).toBeLessThan(2);
  const reading = await topOf(page, "Messaggio 20 della");
  await addMessages(id, 2, { ago: -1, text: (i) => (i ? `La risposta nell'altra scheda. ${"Una riga di testo in più. ".repeat(20)}` : "Domanda nell'altra scheda") });
  await showAgain(page);
  await expect(panel.getByText("La risposta nell'altra scheda.")).toBeAttached();
  expect(await topOf(page, "Messaggio 20 della")).toBe(reading);
  await expect(panel.getByRole("button", { name: "2 nuovi messaggi", exact: true })).toBeVisible();
  // Shown again with nothing new: nothing twice.
  const read = page.waitForResponse(/\/messages\?limit=50$/);
  await showAgain(page);
  await read;
  await expect(panel.locator(".ga-msg-user", { hasText: "Domanda nell'altra scheda" })).toHaveCount(1);
  await expect(panel.locator(".ga-msg")).toHaveCount(24);
});

test("two tabs side by side: what one asks shows in the other too, with its answer, and moves nothing there", async ({ page, request }) => {
  w = await handoffWidget(request);
  const { panel, id } = await talk(page, w);
  await addMessages(id, 20);
  await page.reload();
  await openChat(page, w.widget.id, { goto: false });
  await expect(panel.getByText("Messaggio 20 della")).toBeVisible();
  await expect.poll(() => belowEnd(page)).toBeLessThan(2);
  const reading = await topOf(page, "Messaggio 20 della");
  const other = await page.context().newPage();
  const { panel: there } = await openChat(other, w.widget.id);
  await expect(there.getByText("Messaggio 20 della")).toBeVisible();
  await there.getByRole("textbox").fill("Quando apre lo sportello?");
  await there.getByRole("textbox").press("Enter");
  const asked = panel.locator(".ga-msg-user", { hasText: "Quando apre lo sportello?" });
  await expect(asked).toHaveCount(1);
  await expect(panel.locator(".ga-msg-assistant .ga-meta time").last()).toBeAttached();
  await expect.poll(async () => (await panel.locator(".ga-msg").last().textContent()) === (await there.locator(".ga-msg").last().textContent())).toBe(true);
  expect(await topOf(page, "Messaggio 20 della")).toBe(reading);
});

test("a person answered and closed, then another tab asked the assistant: shown again, this one has it all in the same order", async ({ page, request }) => {
  w = await handoffWidget(request);
  const { panel, id } = await talk(page, w);
  await turn(page, true);
  // The person writes after the other tab has read the conversation, before its stream is open.
  const other = await page.context().newPage();
  let open;
  const written = new Promise((r) => (open = r));
  await other.route("**/v1/conversations/*/events", async (route) => (await written, route.continue()));
  const { panel: there } = await openChat(other, w.widget.id);
  await expect(there.locator(".ga-msg-assistant")).toBeVisible();
  const say = async (text) => (await there.getByRole("textbox").fill(text), await there.getByRole("textbox").press("Enter"));
  await w.admin("POST", `/conversations/${id}/reply`, { content: "Buongiorno, sono dell'ufficio." });
  open();
  await expect(there.locator(".ga-msg-person")).toBeVisible();
  const taken = page.context().waitForEvent("response", (r) => r.request().method() === "POST" && /\/messages$/.test(r.url()));
  await say("Grazie mille");
  await taken;
  await w.admin("POST", `/conversations/${id}/release`, { resolve: true });
  await expect(closedLine(there)).toBeVisible();
  await say("Quando apre lo sportello?");
  await expect(there.locator(".ga-msg-assistant:not(.ga-msg-person) .ga-meta time")).toHaveCount(2, { timeout: 15_000 });
  await turn(page, false);
  const order = (p) => p.locator(".ga-msg").allTextContents().then((all) => ["Risponde ", "Buongiorno, sono", "Grazie mille", "Richiesta chiusa.", "Quando apre lo sportello?"].map((x) => all.findIndex((m) => m.includes(x))));
  const stored = await order(there);
  expect(stored).toEqual([2, 3, 4, 5, 6]);
  await expect.poll(() => order(panel)).toEqual(stored);
  await expect(panel.locator(".ga-msg")).toHaveCount(8);
});

test("another tab asked the assistant, then a person answered and closed: shown again, this one has it all in the same order", async ({ page, request }) => {
  w = await handoffWidget(request);
  const { panel, id } = await talk(page, w);
  await turn(page, true);
  const other = await page.context().newPage();
  const { panel: there } = await openChat(other, w.widget.id);
  await expect(there.locator(".ga-msg-assistant")).toBeVisible();
  await there.getByRole("textbox").fill("Quando apre lo sportello?");
  await there.getByRole("textbox").press("Enter");
  await expect(there.locator(".ga-msg-assistant .ga-meta time")).toHaveCount(2, { timeout: 15_000 });
  await w.admin("POST", `/conversations/${id}/reply`, { content: "Buongiorno, sono dell'ufficio." });
  await expect(there.locator(".ga-msg-person")).toBeVisible();
  await w.admin("POST", `/conversations/${id}/release`, { resolve: true });
  await expect(closedLine(there)).toBeVisible();
  // How far the end is below the view, at each frame once all of it is here.
  await bodyOf(page).evaluate((b) => {
    window.seen = [];
    const look = () => {
      if (b.querySelectorAll(".ga-msg").length === 7) window.seen.push(b.scrollHeight - b.scrollTop - b.clientHeight);
      requestAnimationFrame(look);
    };
    look();
  });
  await turn(page, false);
  const order = (p) => p.locator(".ga-msg").allTextContents().then((all) => ["Quando apre lo sportello?", "Risponde ", "Buongiorno, sono", "Richiesta chiusa."].map((x) => all.findIndex((m) => m.includes(x))));
  expect(await order(there)).toEqual([2, 4, 5, 6]);
  await expect.poll(() => order(panel)).toEqual([2, 4, 5, 6]);
  await expect(panel.locator(".ga-msg")).toHaveCount(7);
  await expect(closedLine(panel)).toBeInViewport();
  await page.waitForFunction(() => window.seen.length > 30);
  const seen = await page.evaluate(() => window.seen.map(Math.round));
  // As after a reload: the same order, the same place, from the first frame.
  await page.reload();
  await openChat(page, w.widget.id, { goto: false });
  await expect.poll(() => order(panel)).toEqual([2, 4, 5, 6]);
  await expect.poll(async () => [Math.round(await belowEnd(page))]).toEqual([...new Set(seen)]);
});

test("after a short message of another tab the end is still in view: the team's reply comes into view", async ({ page, request }) => {
  w = await handoffWidget(request);
  const { panel, id } = await talk(page, w);
  await addMessages(id, 20);
  await page.reload();
  await openChat(page, w.widget.id, { goto: false });
  await expect(panel.getByText("Messaggio 20 della")).toBeVisible();
  await expect.poll(() => belowEnd(page)).toBeLessThan(2);
  await addMessages(id, 1, { ago: -1, text: () => "ok" });
  await showAgain(page);
  await expect(panel.locator(".ga-msg-user", { hasText: /ok/ })).toBeAttached();
  await w.admin("POST", `/conversations/${id}/reply`, { content: "Una riga della risposta.\n\n".repeat(6) });
  await expect(panel.locator(".ga-msg-person")).toBeAttached();
  await expect.poll(() => belowEnd(page)).toBeLessThan(2);
  await expect(panel.locator(".ga-to-latest")).toBeHidden();
});

test("what another tab asked while the chat was closed shows when it is opened again", async ({ page, request }) => {
  w = await handoffWidget(request, {}, { theme: { resumeConversation: "continue" } });
  const { panel, id } = await talk(page, w);
  await panel.locator("[data-role=close]").click();
  await expect(panel).not.toHaveClass(/ga-open/);
  await addMessages(id, 2, { ago: -1, text: (i) => (i ? "La risposta nell'altra scheda" : "Domanda nell'altra scheda") });
  await openChat(page, w.widget.id, { goto: false });
  await expect(panel.getByText("La risposta nell'altra scheda")).toBeAttached();
  await expect(panel.locator(".ga-msg")).toHaveCount(4);
});

for (const up of [true, false])
  test(`an answer that comes after the time a question waits goes on by itself: ${up ? "who reads further up stays there" : "at the end it comes into view"}`, async ({ page, request }) => {
    await page.clock.install();
    w = await handoffWidget(request);
    const { panel, id } = await talk(page, w);
    await addMessages(id, 30);
    await page.reload();
    await openChat(page, w.widget.id, { goto: false });
    await expect(panel.getByText("Messaggio 30 della")).toBeVisible();
    await expect.poll(() => belowEnd(page)).toBeLessThan(2);
    let answer;
    let asked = 0;
    const held = new Promise((r) => (answer = r));
    await page.route(/\/conversations\/[^/]+\/runs$/, async (route) => (asked++, await held, route.fallback().catch(() => {})));
    await panel.getByRole("textbox").fill("Quando apre l'ufficio?");
    await panel.getByRole("textbox").press("Enter");
    await expect.poll(() => asked).toBe(1);
    await page.clock.fastForward(31_000);
    await expect.poll(() => asked).toBe(2);
    await page.clock.fastForward(41_000);
    const again = panel.getByRole("button", { name: "Riprova" });
    await expect(again).toBeVisible();
    if (up) await scrollTo(page, 300);
    const reading = up && (await topOf(page, "Messaggio 8 della"));
    answer();
    await expect(again).toHaveCount(0);
    const last = panel.locator(".ga-msg-assistant").last();
    await expect(last.locator(".ga-meta time")).toBeAttached({ timeout: 15_000 });
    await expect(panel.locator(".ga-msg-user", { hasText: "Quando apre l'ufficio?" })).toHaveCount(1);
    if (up) {
      expect(await topOf(page, "Messaggio 8 della")).toBe(reading);
      await expect(panel.getByRole("button", { name: "Vai all'ultimo messaggio" })).toBeVisible();
    } else await expect(panel.locator(".ga-msg-user", { hasText: "Quando apre l'ufficio?" })).toBeInViewport();
  });

test("New conversation while a person is waited for and a question waits for its answer: the way back has the question once, nothing turns", async ({ page, request }) => {
  w = await handoffWidget(request);
  const { panel, id } = await talk(page, w);
  await panel.getByRole("button", { name: "Parla con un operatore" }).first().click();
  await panel.getByRole("button", { name: "Sì, parlare con un operatore" }).click();
  await expect(panel.locator(".ga-wait")).toBeVisible();
  // The server has the question; its answer never comes to this page.
  let asked = 0;
  await page.route(/\/conversations\/[^/]+\/runs$/, async (route) => (await route.fetch(), asked++, new Promise(() => {})));
  await panel.getByRole("textbox").fill("Quando apre l'ufficio?");
  await panel.getByRole("textbox").press("Enter");
  await expect.poll(() => asked).toBe(1);
  await page.unroute(/\/conversations\/[^/]+\/runs$/);
  await panel.locator("[aria-haspopup=menu]").click();
  await panel.getByRole("menuitem", { name: "Nuova conversazione" }).click();
  await panel.getByRole("button", { name: "Continua la conversazione precedente" }).click();
  await expect(panel.locator(".ga-msg-user", { hasText: "Quando apre l'ufficio?" })).toHaveCount(1);
  await expect(panel.locator(".ga-wait")).toBeVisible();
  await expect(panel.locator(".ga-dots")).toHaveCount(0);
  await expect(panel.getByRole("button", { name: "Interrompi" })).toHaveCount(0);
  await w.admin("POST", `/conversations/${id}/assign`, { displayName: "Maria Rossi" });
  await w.admin("POST", `/conversations/${id}/reply`, { content: "Buongiorno, la aiuto io." });
  await expect(panel.locator(".ga-msg-person", { hasText: "Buongiorno, la aiuto io." })).toBeInViewport({ timeout: 15_000 });
  expect(await w.conversation(page)).toBe(id);
});

test("New conversation while a person is waited for, with History off: the start screen leads back to it and to the person's reply", async ({ page, request }) => {
  w = await handoffWidget(request);
  const { features } = await w.admin("GET", `/widgets/${w.widget.id}`);
  await w.admin("PATCH", `/widgets/${w.widget.id}`, { features: { ...features, history: false } });
  const { panel, id } = await talk(page, w);
  const back = panel.getByRole("button", { name: "Continua la conversazione precedente" });
  const fresh = async () => {
    await panel.locator("[aria-haspopup=menu]").click();
    await panel.getByRole("menuitem", { name: "Nuova conversazione" }).click();
    await expect(panel.locator(".ga-welcome")).toBeVisible();
  };
  // Nobody asked for: nothing leads back, as before.
  await fresh();
  await expect(back).toHaveCount(0);

  await panel.getByRole("textbox").fill("Vorrei rinnovare la carta d'identità.");
  await panel.getByRole("textbox").press("Enter");
  await expect(panel.locator(".ga-msg-assistant .ga-meta time")).toBeAttached({ timeout: 15_000 });
  const waiting = await w.conversation(page);
  expect(waiting).not.toBe(id);
  await panel.getByRole("button", { name: "Parla con un operatore" }).first().click();
  await panel.getByRole("button", { name: "Sì, parlare con un operatore" }).click();
  await expect(panel.locator(".ga-wait")).toBeVisible();
  await fresh();
  await expect(back).toBeVisible();

  await w.admin("POST", `/conversations/${waiting}/assign`, { displayName: "Maria Rossi" });
  await w.admin("POST", `/conversations/${waiting}/reply`, { content: "Buongiorno, la aiuto io." });
  await page.reload();
  await openChat(page, w.widget.id, { goto: false });
  await back.click();
  await expect(panel.locator(".ga-msg-person", { hasText: "Buongiorno, la aiuto io." })).toBeVisible({ timeout: 15_000 });
  expect(await w.conversation(page)).toBe(waiting);
  await expect(back).toHaveCount(0);
});
