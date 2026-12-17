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

/** `replies` the quick replies stored on the answer; `sources: false` takes its sources away. */
export async function answerWithReplies(page, settings, { replies = REPLIES, sources = true } = {}) {
  const { widgetId } = seed();
  if (settings) await withSettings(page, settings);
  await page.goto(`/demo?widget=${widgetId}`);
  const launcher = page.getByRole("button", { name: "Virtual assistant" });
  await launcher.click();
  await ask(page, ["How do I add the assistant to my website?"]);
  const answer = page.locator(".ga-msg-assistant").last();
  await expect(answer.locator(".ga-sources")).toBeVisible();
  const id = await page.evaluate((w) => localStorage.getItem(`m-ai-a:${w}:conversation`), widgetId);
  await withTestDatabase(
    (sql) => sql`UPDATE messages SET suggestions = ${sql.json(replies)}, citations = ${sources ? sql`citations` : sql`'[]'::jsonb`}
      WHERE id = (SELECT id FROM messages WHERE conversation_id = ${id} AND role = 'assistant' ORDER BY created_at DESC LIMIT 1)`,
  );
  await page.getByRole("button", { name: "Close chat" }).first().click();
  await launcher.click();
  await page.getByRole("button", { name: "Continue", exact: true }).click();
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

/** A question's line takes no room of its own on hover: its message ends at its bubble. */
export const questionEnds = (question) =>
  question.evaluate((m) => Math.abs(m.getBoundingClientRect().bottom - m.querySelector(".ga-bubble").getBoundingClientRect().bottom));
