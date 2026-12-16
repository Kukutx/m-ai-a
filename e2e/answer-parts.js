import { expect, seed, withTestDatabase } from "./helpers.js";

// An answer as visitors usually see the last one: its words, the line under them, its sources, its buttons and its quick
// replies. The test server has no model, so the quick replies a model would add are stored on the answer, and the chat
// is opened again to read it back.
export const REPLIES = [
  "What does it cost?",
  "How can I change the colours and the button so that they match the look of my website?",
  "Can the assistant hand the conversation over to a person on our team when it does not know the answer?",
];

export async function answerWithReplies(page) {
  const { widgetId } = seed();
  await page.goto(`/demo?widget=${widgetId}`);
  const launcher = page.getByRole("button", { name: "Virtual assistant" });
  await launcher.click();
  const input = page.getByRole("textbox").last();
  await input.fill("How do I add the assistant to my website?");
  await input.press("Enter");
  const answer = page.locator(".ga-msg-assistant").last();
  await expect(answer.locator(".ga-sources")).toBeVisible({ timeout: 15_000 });
  await expect(answer.locator(".ga-actions")).toBeVisible();
  const id = await page.evaluate((w) => localStorage.getItem(`m-ai-a:${w}:conversation`), widgetId);
  await withTestDatabase(
    (sql) => sql`UPDATE messages SET suggestions = ${sql.json(REPLIES)}
      WHERE id = (SELECT id FROM messages WHERE conversation_id = ${id} AND role = 'assistant' ORDER BY created_at DESC LIMIT 1)`,
  );
  await page.getByRole("button", { name: "Close chat" }).first().click();
  await launcher.click();
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  await expect(answer.locator(".ga-followup")).toHaveCount(REPLIES.length);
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
      width: Math.round(a.querySelector(".ga-followups").getBoundingClientRect().width),
      content: part(".ga-content"),
      meta: part(".ga-meta"),
      sources: part(".ga-sources"),
      actions: part(".ga-actions"),
      followups: part(".ga-followups"),
      replies: [...a.querySelectorAll(".ga-followup")].map(box),
    };
  });

/** The line right under the words, then the sources, the buttons and the quick replies, each after the one before. */
export function expectInOrder(p) {
  expect(p.meta.top).toBeGreaterThanOrEqual(p.content.bottom);
  expect(p.meta.top - p.content.bottom).toBeLessThan(12);
  expect(p.meta.bottom).toBeLessThanOrEqual(p.sources.top);
  expect(p.sources.bottom).toBeLessThanOrEqual(p.actions.top);
  expect(p.actions.bottom).toBeLessThanOrEqual(p.followups.top);
}
