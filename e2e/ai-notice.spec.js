// The AI notice (1.0.56): where it shows (theme.aiNotice), its one short line, the privacy link reachable at every moment,
// and its setting in the widget editor.
import { answeringAssistant, expect, expectAccessible, openCategory, openPage, seed, signIn, test } from "./helpers.js";

const ORIGIN = `http://localhost:${process.env.E2E_PORT ?? 8788}`;
const PRIVACY = `${ORIGIN}/privacy-notice`;
const OWN = "Experimental service based on artificial intelligence: the answers do not replace the official documents.";
const headers = () => ({ authorization: `Bearer ${seed().adminKey}` });

let town;
test.beforeAll(async ({ request }) => {
  town = await answeringAssistant(request);
});
test.afterAll(async ({ request }) => {
  await town?.remove(request);
});

async function open(page, widget, query = "") {
  await page.goto(`/demo?widget=${widget.id}${query}`);
  await page.locator(".ga-launcher").click();
  await expect(page.locator(".ga-panel")).toHaveClass(/ga-open/);
}
async function ask(page) {
  await page.locator(".ga-suggestion").first().click();
  await expect(page.locator(".ga-msg-assistant .ga-actions").first()).toBeVisible();
}
const footer = (page) => page.locator(".ga-footer .ga-disclaimer");
const start = (page) => page.locator(".ga-body .ga-disclaimer");
const menuLink = async (page) => {
  await page.locator(".ga-menu-wrap > button").click();
  return page.locator(".ga-menu").getByRole("menuitem", { name: /^Privacy notice/ });
};

for (const welcomeStyle of ["bubble", "hero"]) {
  test(`start (${welcomeStyle}), a new widget's own: once under the greeting, nothing under the input box, the privacy notice in the menu too`, async ({ page }) => {
    const w = await town.widget(page.request, { privacyUrl: PRIVACY, welcomeStyle });
    expect(w.theme.aiNotice).toBe("start");
    await open(page, w);
    await expect(start(page)).toHaveCount(1);
    await expect(start(page).getByRole("button", { name: "AI can make mistakes" })).toBeVisible();
    await expect(start(page).getByRole("link", { name: /Privacy notice/ })).toHaveAttribute("href", PRIVACY);
    // Under the greeting, above the suggested questions.
    const [greeting, line, question] = await Promise.all([page.locator(".ga-welcome h2, .ga-greet > .ga-content").first(), start(page), page.locator(".ga-suggestion").first()].map((l) => l.boundingBox()));
    expect(line.y).toBeGreaterThanOrEqual(greeting.y + greeting.height - 1);
    expect(question.y).toBeGreaterThanOrEqual(line.y + line.height - 1);
    await expect(footer(page)).toBeHidden();
    await expectAccessible(page);
    await ask(page);
    await expect(start(page)).toHaveCount(1);
    await expect(footer(page)).toBeHidden();
    await expect(page.locator(".ga-msg-assistant .ga-ai").first()).toBeVisible();
    const link = await menuLink(page);
    await expect(link).toBeVisible();
    await expect(link).toHaveAttribute("href", PRIVACY);
    await expect(link).toHaveAttribute("target", "_blank");
    await expectAccessible(page);
  });
}

test("start: a page reloaded on a conversation has the notice as its first line, once", async ({ page }) => {
  const w = await town.widget(page.request, { privacyUrl: PRIVACY, resumeConversation: "continue" });
  await open(page, w);
  await ask(page);
  await page.reload();
  if (!(await page.locator(".ga-panel.ga-open").isVisible())) await page.locator(".ga-launcher").click();
  await expect(page.locator(".ga-msg-assistant .ga-actions").first()).toBeVisible();
  await expect(start(page)).toHaveCount(1);
  expect(await page.locator(".ga-body").evaluate((b) => b.firstElementChild.classList.contains("ga-disclaimer"))).toBe(true);
});

test("always: one short line with the privacy link under the input box before and after an answer; a press shows the whole text", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const w = await town.widget(page.request, { privacyUrl: PRIVACY, aiNotice: "always", preset: "institutional" });
  await open(page, w);
  const short = footer(page).getByRole("button", { name: "AI can make mistakes" });
  const oneLine = async () => {
    await expect(short).toBeVisible();
    const [a, b] = await Promise.all([short.boundingBox(), footer(page).getByRole("link").boundingBox()]);
    expect(Math.abs(a.y + a.height / 2 - (b.y + b.height / 2))).toBeLessThan(4);
    // The words alone, no mark that could stand alone at the end of a line.
    expect(await footer(page).evaluate((p) => [...p.children].filter((el) => el.checkVisibility()).map((el) => el.tagName))).toEqual(["BUTTON", "A"]);
  };
  await oneLine();
  await expect(start(page)).toHaveCount(0);
  await ask(page);
  await oneLine();
  await expect(await menuLink(page)).toBeHidden();
  await page.keyboard.press("Escape");
  await short.click();
  await expect(footer(page)).toContainText("AI answers can be wrong. Check important information.");
  await expect(short).toBeHidden();
  await expect(footer(page).getByRole("link", { name: /Privacy notice/ })).toBeVisible();
  await expectAccessible(page);
});

test("off: no AI notice, the privacy link at the start and in the menu, the AI tag on answers", async ({ page }) => {
  const w = await town.widget(page.request, { privacyUrl: PRIVACY, aiNotice: "off" });
  await open(page, w);
  await expect(start(page)).toHaveText(/^\s*Privacy notice\s*$/);
  await ask(page);
  await expect(page.locator(".ga-disclaimer-text, .ga-disclaimer-short")).toHaveCount(0);
  await expect(footer(page)).toBeHidden();
  await expect(page.locator(".ga-msg-assistant .ga-ai").first()).toBeVisible();
  await expect(await menuLink(page)).toHaveAttribute("href", PRIVACY);
});

test("a text of the site is shown word for word, not folded, at the start and under the input box", async ({ page }) => {
  const [assistant] = await (await page.request.get("/v1/admin/assistants", { headers: headers() })).json();
  const made = await page.request.post("/v1/admin/assistants", { headers: headers(), data: { name: "Own notice", sourceIds: assistant.sourceIds, disclaimer: OWN } });
  const own = await made.json();
  try {
    for (const [aiNotice, line] of [["start", start], ["always", footer]]) {
      const w = await town.widget(page.request, { privacyUrl: PRIVACY, aiNotice }, { assistantId: own.id });
      await open(page, w);
      await expect(line(page).getByText(OWN, { exact: true })).toBeVisible();
      await expect(line(page).getByRole("button")).toHaveCount(0);
      await expect(page.locator(".ga-disclaimer:visible")).toHaveCount(1);
    }
  } finally {
    await page.request.delete(`/v1/admin/assistants/${own.id}`, { headers: headers() });
  }
});

test("the console: where the AI notice shows, saved; «Not shown» says what the site must then do; a widget of before has «Always»", async ({ page }) => {
  const theme = async (id) => (await (await page.request.get(`/v1/admin/widgets/${id}`, { headers: headers() })).json()).theme;
  const w = await town.widget(page.request, { privacyUrl: PRIVACY }, { name: "AI notice e2e" });
  await signIn(page);
  await openPage(page, "widgets");
  const edit = async () => {
    await page.locator("tr", { hasText: "AI notice e2e" }).getByRole("button", { name: "Edit" }).click();
    await openCategory(page, "Texts for visitors");
  };
  const form = page.locator("dialog[open]").last();
  const field = form.getByLabel("AI notice", { exact: true });
  const must = form.getByText("Visitors must still be told that they are talking to an AI, for example in the greeting.");
  await edit();
  await expect(field).toHaveValue("start");
  await expect(field.locator("option")).toHaveText(["At the start of the conversation", "Always, under the input box", "Not shown"]);
  await expect(must).toBeHidden();
  await field.selectOption("off");
  await expect(must).toBeVisible();
  await expect(field).toHaveAccessibleDescription(/Visitors must still be told/);
  await form.getByRole("button", { name: "Save" }).click();
  await expect.poll(async () => (await theme(w.id)).aiNotice).toBe("off");
  // The check before publication warns, and does not block.
  const check = (await (await page.request.get(`/v1/admin/widgets/${w.id}/readiness`, { headers: headers() })).json()).items.find((i) => i.id === "ai_disclosure");
  expect(check).toMatchObject({ state: "todo", severity: "advice", reason: "notice_off" });
  // A theme sent without the setting, as a widget saved before 1.0.56 has it: under the input box, kept by a save.
  const { aiNotice: _, ...before } = await theme(w.id);
  expect((await page.request.patch(`/v1/admin/widgets/${w.id}`, { headers: headers(), data: { theme: before } })).status()).toBe(200);
  await page.reload();
  await edit();
  await expect(field).toHaveValue("always");
  await form.getByRole("button", { name: "Save" }).click();
  await expect.poll(async () => (await theme(w.id)).aiNotice).toBe("always");
  await page.reload();
  await page.getByRole("button", { name: "New widget" }).click();
  await openCategory(page, "Texts for visitors");
  await expect(field).toHaveValue("start");
});
