// The chat is never stuck when the server does not answer (1.0.58): Stop works at once while the question is on its way,
// the next question is answered, a request without an answer ends by itself, and Try again asks the same question again.
// The requests are held back in the browser; what they reach is the real server.
import { expect, seed, test } from "./helpers.js";

const NEVER = new Promise(() => {});
const isAsk = (request) => request.method() === "POST" && /\/v1\/conversations\/[^/]+\/runs$/.test(new URL(request.url()).pathname);

/** The chat open on the demo page; each question's request goes to `onAsk(route, n)` (n from 1); the keys they carried. */
async function openChat(page, onAsk) {
  const keys = [];
  await page.route("**/v1/conversations/*/runs", (route) => {
    if (!isAsk(route.request())) return route.fallback();
    keys.push(route.request().postDataJSON().idempotencyKey);
    return onAsk(route, keys.length);
  });
  await page.goto(`/demo?widget=${seed().widgetId}`);
  await page.getByRole("button", { name: "Virtual assistant" }).click();
  const input = page.getByRole("textbox").last();
  await expect(input).toBeVisible();
  const ask = async (question) => {
    await input.fill(question);
    await input.press("Enter");
  };
  return { keys, input, ask, stop: page.getByRole("button", { name: "Stop generating" }), answers: page.locator(".ga-msg-assistant"), questions: page.locator(".ga-msg-user") };
}

for (const taken of [false, true]) {
  test(`Stop while the question is on its way works at once, and the next question is answered (${taken ? "the server has the question, its answer is lost" : "the question never arrives"})`, async ({ page }) => {
    const { keys, ask, stop, answers, questions } = await openChat(page, async (route, n) => {
      if (n > 1) return route.fallback();
      if (taken) await route.fetch();
      return NEVER;
    });
    await ask("How do I add the assistant to my website?");
    await expect.poll(() => keys.length).toBe(1);
    await stop.click();
    await expect(answers.last()).toContainText("Stopped.", { timeout: 1000 });
    await expect(stop).toHaveCount(0);

    await ask("How do I add the assistant to my website?");
    await expect(answers.last()).toContainText(/script/i, { timeout: 15_000 });
    await expect(answers).toHaveCount(2);
    await expect(questions).toHaveCount(2);
    // The first one stays stopped: no words of an answer come to it later.
    await expect(answers.first()).toContainText("Stopped.");
    await expect(answers.first()).not.toContainText(/script/i);
  });
}

test("a question whose answer never comes: said after a while, sent once more by itself, then a plain sentence; Try again brings its one answer", async ({ page }) => {
  await page.clock.install();
  // The server has the question from the first request; the browser hears nothing until Try again.
  const { keys, ask, stop, answers, questions } = await openChat(page, async (route, n) => {
    if (n > 2) return route.fallback();
    await route.fetch();
    return NEVER;
  });
  await ask("How do I add the assistant to my website?");
  await expect.poll(() => keys.length).toBe(1);
  await page.clock.fastForward(16_000);
  await expect(answers.last()).toContainText("This is taking longer than usual…");
  await expect(stop).toBeVisible();
  await page.clock.fastForward(15_000);
  await expect.poll(() => keys.length).toBe(2);
  await page.clock.fastForward(41_000);
  await expect(answers.last()).toContainText("No answer came in time.");
  await expect(stop).toHaveCount(0);
  await expect(questions).toHaveText([/How do I add the assistant to my website\?/]);

  await answers.last().getByRole("button", { name: "Try again" }).click();
  await expect(answers.last()).toContainText(/script/i, { timeout: 15_000 });
  await expect(answers).toHaveCount(1);
  await expect(questions).toHaveCount(1);
  // One question all along: every request carried its key.
  expect(keys).toHaveLength(3);
  expect(new Set(keys).size).toBe(1);
});

test("a double click on Send asks once, and the answer is not stopped", async ({ page }) => {
  let answer;
  const held = new Promise((r) => (answer = r));
  const { keys, input, stop, answers, questions } = await openChat(page, async (route) => {
    await held;
    return route.fallback();
  });
  await input.fill("How do I add the assistant to my website?");
  await page.getByRole("button", { name: "Send", exact: true }).dblclick();
  await expect.poll(() => keys.length).toBe(1);
  await expect(stop).toBeVisible();
  answer();
  await expect(answers.last()).toContainText(/script/i, { timeout: 15_000 });
  await expect(answers.last()).not.toContainText("Stopped.");
  await expect(questions).toHaveCount(1);
  expect(keys).toHaveLength(1);
});
