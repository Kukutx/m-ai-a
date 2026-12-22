import { expect, seed, withTestDatabase } from "./helpers.js";

// An answer as visitors usually see the last one: its words, its sources, its buttons with the line beside them and its
// quick replies. The test server has no model, so the quick replies a model would add are stored on the answer, and the chat
// is opened again to read it back.
export const REPLIES = [
  "What does it cost?",
  "How can I change the colours and the button so that they match the look of my website?",
  "Can the assistant hand the conversation over to a person on our team when it does not know the answer?",
];

/**
 * Settings as the console would save them, for this page only: theme values (`messageMetaShow`, `feedbackStyle`, …) and
 * the assistant's name. The seeded widget stays as it is for the other tests.
 */
export async function withSettings(page, { theme = {}, name } = {}) {
  await page.route(/\/v1\/widgets\/[^/]+\/config(\?.*)?$/, async (route) => {
    const res = await route.fetch();
    const body = await res.json();
    body.theme = { ...body.theme, ...theme };
    if (name) body.assistant = { ...body.assistant, name };
    await route.fulfill({ response: res, json: body });
  });
}

/** Asks `questions` in turn, each answer waited for to its copy and rating row. */
export async function ask(page, questions) {
  const input = page.getByRole("textbox").last();
  for (const q of questions) {
    const n = await page.locator(".ga-msg-assistant .ga-actions").count();
    await input.fill(q);
    await input.press("Enter");
    await expect(page.locator(".ga-msg-assistant .ga-actions")).toHaveCount(n + 1, { timeout: 15_000 });
  }
}

/** The widget's buttons that `answerWithReplies` uses, in the languages it opens the widget in. */
export const BUTTONS = {
  en: { launcher: "Virtual assistant", close: "Close chat", resume: "Continue" },
  it: { launcher: "Assistente virtuale", close: "Chiudi la chat", resume: "Continua" },
  ar: { launcher: "المساعد الافتراضي", close: "إغلاق المحادثة", resume: "متابعة" },
};

/**
 * `replies` the quick replies stored on the answer; `sources: false` takes its sources away; `locale` the widget's
 * language (`it`: the line reads "Name · IA · 09:31"); `daysAgo` dates the answer that many days back (its time with a
 * date: "20 Dec, 11:39 PM").
 */
export async function answerWithReplies(page, settings, { replies = REPLIES, sources = true, locale = "en", daysAgo = 0 } = {}) {
  const { widgetId } = seed();
  const names = BUTTONS[locale];
  // Asked whether to continue when the chat opens again (the default since 1.0.54 starts a new conversation).
  await withSettings(page, { ...settings, theme: { resumeConversation: "ask", ...settings?.theme } });
  await page.goto(`/demo?widget=${widgetId}${locale === "en" ? "" : `&locale=${locale}`}`);
  const launcher = page.getByRole("button", { name: names.launcher });
  await launcher.click();
  await ask(page, ["How do I add the assistant to my website?"]);
  const answer = page.locator(".ga-msg-assistant").last();
  await expect(answer.locator(".ga-sources")).toBeVisible();
  const id = await page.evaluate((w) => localStorage.getItem(`m-ai-a:${w}:conversation`), widgetId);
  await withTestDatabase(
    async (sql) => {
      await sql`UPDATE messages SET suggestions = ${sql.json(replies)}, citations = ${sources ? sql`citations` : sql`'[]'::jsonb`}
        WHERE id = (SELECT id FROM messages WHERE conversation_id = ${id} AND role = 'assistant' ORDER BY created_at DESC LIMIT 1)`;
      if (daysAgo) await sql`UPDATE messages SET created_at = created_at - make_interval(days => ${daysAgo}) WHERE conversation_id = ${id}`;
    },
  );
  await page.getByRole("button", { name: names.close }).first().click();
  await launcher.click();
  await page.getByRole("button", { name: names.resume, exact: true }).click();
  await expect(answer.locator(".ga-followup")).toHaveCount(replies.length);
  await expect(answer.locator(".ga-sources")).toHaveCount(sources ? 1 : 0);
  // The question at the top, so the whole answer is on screen.
  await page.locator(".ga-msg-user").last().evaluate((m) => m.scrollIntoView({ block: "start" }));
  return answer;
}

/** Where each part of the answer is, in CSS px from the answer's top, and each quick reply's box. */
export const partsOf = (answer) =>
  answer.evaluate((a) => {
    const top = a.getBoundingClientRect().top;
    const box = (e) => {
      const r = e.getBoundingClientRect();
      return { top: Math.round(r.top - top), bottom: Math.round(r.bottom - top), left: Math.round(r.left), right: Math.round(r.right) };
    };
    const part = (s) => (a.querySelector(s) ? box(a.querySelector(s)) : null);
    return {
      width: Math.round((a.querySelector(".ga-followups") ?? a).getBoundingClientRect().width),
      content: part(".ga-content"),
      sources: part(".ga-sources"),
      actions: part(".ga-actions"),
      icons: [...a.querySelectorAll(".ga-actions > button")].map(box),
      meta: part(".ga-meta"),
      followups: part(".ga-followups"),
      replies: [...a.querySelectorAll(".ga-followup")].map(box),
    };
  });

/**
 * The words, the sources, the copy and rating row and the quick replies, each after the one before; the line in the
 * row, after the icons (on the left of them right to left), within its height.
 */
export function expectInOrder(p) {
  expect(p.content.bottom).toBeLessThanOrEqual(p.sources.top);
  expect(p.sources.bottom).toBeLessThanOrEqual(p.actions.top);
  expect(p.actions.bottom).toBeLessThanOrEqual(p.followups.top);
  expect(p.meta.top).toBeGreaterThanOrEqual(p.actions.top);
  expect(p.meta.bottom).toBeLessThanOrEqual(p.actions.bottom);
  expect(p.meta.left).toBeGreaterThanOrEqual(Math.max(...p.icons.map((i) => i.right)));
}

/** A message's height, and its height with its line taken out: the line takes no room of its own when these agree. */
export const heightWithoutLine = (message) =>
  message.evaluate((m) => {
    const line = m.querySelector(".ga-meta");
    const height = m.getBoundingClientRect().height;
    line.style.display = "none";
    const without = m.getBoundingClientRect().height;
    line.style.display = "";
    return [Math.round(height * 10) / 10, Math.round(without * 10) / 10];
  });

/**
 * Rating as text: the line at the start of the copy button's part, the copy button at the row's end, on one line (never
 * alone on a row of its own), the name whole (`named`) or not shown, never cut; that part beside the rating, or, where it
 * does not fit there, under it at the row's start. In both modes: on hover the line is laid out the same, only not seen.
 */
export async function expectTextRating(answer, { named = true } = {}) {
  const p = await answer.evaluate((a) => {
    const box = (s) => {
      const r = a.querySelector(s).getBoundingClientRect();
      return { top: r.top, bottom: r.bottom, left: r.left, right: r.right, middle: r.top + r.height / 2 };
    };
    const b = a.querySelector(".ga-meta b");
    const [line, name] = [a.querySelector(".ga-meta"), b].map((e) => e.getBoundingClientRect());
    return {
      row: box(".ga-actions"),
      rate: box(".ga-rate"),
      meta: box(".ga-meta"),
      copy: box(".ga-copy"),
      followups: box(".ga-followups"),
      cut: b.scrollWidth > b.clientWidth,
      shown: name.top >= line.top - 0.5 && name.bottom <= line.bottom + 0.5,
    };
  });
  expect(Math.abs(p.meta.middle - p.copy.middle)).toBeLessThan(2);
  expect(p.meta.right).toBeLessThanOrEqual(p.copy.left);
  expect(Math.abs(p.copy.right - p.row.right)).toBeLessThan(1);
  expect(p.row.bottom).toBeLessThanOrEqual(p.followups.top);
  expect({ cut: p.cut, shown: p.shown }).toEqual({ cut: false, shown: named });
  const under = p.meta.top >= p.rate.bottom && Math.abs(p.meta.left - p.row.left) < 1;
  const beside = Math.abs(p.meta.middle - p.rate.middle) < 2 && p.meta.left >= p.rate.right;
  expect(under || beside).toBe(true);
}

/** Scroll height left under the conversation's view: 0 at its end. */
export const leftUnder = (page) => page.locator(".ga-body").evaluate((b) => Math.round(b.scrollHeight - b.scrollTop - b.clientHeight));

/**
 * Answers the next question with `answer` and three quick replies, as a model would write them (the test server has no
 * model): the run is the server's, its events these.
 */
export async function scriptedAnswer(page, answer) {
  await page.route(/\/v1\/runs\/([^/?]+)\/events/, (route) => {
    const runId = decodeURIComponent(new URL(route.request().url()).pathname.split("/")[3]);
    const messageId = `msg_${runId}`;
    const ts = new Date().toISOString();
    const message = { id: messageId, role: "assistant", content: answer, citations: [], status: "complete", feedback: null, createdAt: ts };
    const events = [
      ["message.started", { messageId }],
      ["message.delta", { messageId, text: answer }],
      ["message.completed", { message }],
      ["message.suggestions", { messageId, suggestions: REPLIES }],
      ["run.completed", { usage: null }],
    ];
    const body = events.map(([type, data], i) => `id: ${i + 1}\nevent: ${type}\ndata: ${JSON.stringify({ seq: i + 1, runId, ts, type, data })}\n\n`).join("");
    return route.fulfill({ status: 200, headers: { "content-type": "text/event-stream", "cache-control": "no-cache" }, body });
  });
}

/**
 * As `scriptedAnswer`, but the events come as a model writes them: 12 parts, 80 ms apart (the answer's words in eight).
 * Before the answer is complete the stream waits while the page's `__gaHold` is true; `__gaWritten` turns true once all
 * its words are sent, `__gaSent` once the run's end is.
 */
export async function streamedAnswer(page, answer) {
  await page.addInitScript(
    ({ answer, replies }) => {
      const fetchFirst = window.fetch;
      const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
      window.fetch = function (input, init) {
        const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
        const run = /\/v1\/runs\/([^/?]+)\/events/.exec(url);
        if (!run) return fetchFirst.call(this, input, init);
        const runId = decodeURIComponent(run[1]);
        const messageId = `msg_${runId}`;
        const ts = new Date().toISOString();
        const words = answer.split(" ");
        const per = Math.ceil(words.length / 8);
        const deltas = Array.from({ length: 8 }, (_, i) => words.slice(i * per, (i + 1) * per).join(" ") + (i < 7 ? " " : ""));
        const message = { id: messageId, role: "assistant", content: answer, citations: [], status: "complete", feedback: null, createdAt: ts };
        let seq = 0;
        const event = (type, data) => {
          seq += 1;
          return new TextEncoder().encode(`id: ${seq}\nevent: ${type}\ndata: ${JSON.stringify({ seq, runId, ts, type, data })}\n\n`);
        };
        const body = new ReadableStream({
          async start(stream) {
            try {
              stream.enqueue(event("message.started", { messageId }));
              for (const text of deltas) {
                await sleep(80);
                stream.enqueue(event("message.delta", { messageId, text }));
              }
              window.__gaWritten = true;
              while (window.__gaHold) await sleep(20);
              for (const [type, data] of [
                ["message.completed", { message }],
                ["message.suggestions", { messageId, suggestions: replies }],
                ["run.completed", { usage: null }],
              ]) {
                await sleep(80);
                stream.enqueue(event(type, data));
              }
              stream.close();
              window.__gaSent = true;
            } catch {
              // The widget stopped reading (the run ended): nothing more to send.
            }
          },
        });
        return Promise.resolve(new Response(body, { status: 200, headers: { "content-type": "text/event-stream", "cache-control": "no-cache" } }));
      };
    },
    { answer, replies: REPLIES },
  );
}

// An answer longer than the conversation's view on a phone or a laptop.
export const LONG_ANSWER = Array.from({ length: 8 }, (_, i) => `Paragraph ${i + 1}. Open the console, choose the widget and change its colours, its button and its texts in Appearance; the website shows them at once.`).join("\n\n");

/** Two frames: what the widget queued is drawn. */
export const frames = (page) => page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));

/**
 * Sends `question`, answered as `streamedAnswer` (set before the page opened) writes `answer`, and holds the answer once
 * its words are all written and drawn, before it is complete.
 */
export async function heldAnswer(page, question, answer) {
  await page.evaluate(() => (window.__gaHold = true));
  const input = page.getByRole("textbox").last();
  await input.fill(question);
  await input.press("Enter");
  await page.waitForFunction(() => window.__gaWritten === true);
  await expect(page.locator(".ga-msg-assistant").last().locator(".ga-content")).toContainText(answer.split("\n\n").at(-1).slice(0, 12));
  await frames(page);
}

/** Lets the held answer end: its buttons, its quick replies and the run's end come, and are drawn. */
export async function endAnswer(page) {
  await page.evaluate(() => (window.__gaHold = false));
  await expect(page.locator(".ga-msg-assistant").last().locator(".ga-followup")).toHaveCount(REPLIES.length);
  await page.waitForFunction(() => window.__gaSent === true);
  await frames(page);
}

/** The conversation's scroll position, settled (the same in two reads a frame apart). */
export async function settledScroll(page) {
  const body = page.locator(".ga-body");
  let read = await body.evaluate((b) => b.scrollTop);
  await expect.poll(async () => read === (read = await body.evaluate((b) => b.scrollTop))).toBe(true);
  return read;
}

/**
 * What the line under an answer shows: the text of its parts in view (in their order on screen, not those it hides on a
 * second line), and whether its name is cut.
 */
export const lineSeen = (answer) =>
  answer.locator(".ga-meta").evaluate((line) => {
    const box = line.getBoundingClientRect();
    const rtl = getComputedStyle(line).direction === "rtl";
    const seen = [...line.children]
      .map((part) => ({ part, r: part.getBoundingClientRect() }))
      .filter(({ r }) => r.width > 0 && r.top >= box.top - 0.5 && r.bottom <= box.bottom + 0.5 && r.left >= box.left - 0.5 && r.right <= box.right + 0.5)
      .sort((a, b) => (rtl ? b.r.left - a.r.left : a.r.left - b.r.left));
    const words = ({ part }) => {
      const copy = part.cloneNode(true);
      copy.querySelectorAll(".ga-sr").forEach((sr) => sr.remove());
      return [...copy.childNodes].map((n) => n.textContent.trim()).filter(Boolean).join(" ");
    };
    const name = line.querySelector("b");
    // The spaces between two parts in view (the line's gap is 6px): the widest, and none negative (parts overlapping).
    const gaps = seen.slice(1).map(({ r }, i) => (rtl ? seen[i].r.left - r.right : r.left - seen[i].r.right));
    const gap = Math.max(0, ...gaps);
    // Cut: with "…", or running out of its part (over the AI tag).
    const [n, p] = name ? [name.getBoundingClientRect(), name.parentElement.getBoundingClientRect()] : [];
    const out = !!name && (name.scrollWidth > name.clientWidth || n.right > p.right + 0.5 || n.left < p.left - 0.5);
    return { text: seen.map(words).join(" "), cut: !!name && seen.some(({ part }) => part.contains(name)) && out, gap, overlap: gaps.some((g) => g < -0.5) };
  });

/**
 * The panel's motion ended, its opening included (on a phone it slides up 16 px for 0.18 s): what is measured or tapped
 * in it stays where it is. A tap on a message still moving is retried with the message scrolled to the view's bottom.
 */
export const motionEnded = (page) =>
  page.locator(".ga-panel").evaluate((p) =>
    Promise.all(
      [...document.getAnimations(), ...p.getRootNode().getAnimations()].filter((a) => a.effect?.getComputedTiming().endTime !== Infinity).map((a) => a.finished.catch(() => {})),
    ),
  );

/**
 * The panel never scrolls itself out of place: it holds no hidden height, and moving to each of `targets` as a screen
 * reader or find-in-page does (in the middle of the view) leaves the header where it is.
 */
export async function expectPanelStill(page, targets) {
  const panel = page.locator(".ga-panel");
  const sizes = () => panel.evaluate((p) => [p.scrollHeight, p.clientHeight, p.scrollTop]);
  const [scrollHeight, clientHeight] = await sizes();
  expect(scrollHeight).toBe(clientHeight);
  // Once the panel has opened.
  await motionEnded(page);
  const header = page.locator(".ga-header");
  const at = await header.boundingBox();
  expect(targets.length).toBeGreaterThan(0);
  for (const target of targets) {
    await page.locator(".ga-body").evaluate((b) => (b.scrollTop = b.scrollHeight));
    await target.evaluate((e) => e.scrollIntoView({ block: "center" }));
    expect(await header.boundingBox()).toEqual(at);
    expect((await sizes())[2]).toBe(0);
  }
}

/** A question's line takes no room of its own on hover: its message ends at its bubble. */
export const questionEnds = (question) =>
  question.evaluate((m) => Math.abs(m.getBoundingClientRect().bottom - m.querySelector(".ga-bubble").getBoundingClientRect().bottom));
