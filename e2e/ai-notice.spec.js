// The AI notice (1.0.56): where it shows (theme.aiNotice), its one short line, the AI tag beside the assistant's name where it
// is off (a new widget), the privacy notice always in the menu, and its setting in the widget editor.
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
  // The time under an answer comes and goes with a fade: measured at rest.
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto(`/demo?widget=${widget.id}${query}`);
  await page.locator(".ga-launcher").click();
  await expect(page.locator(".ga-panel")).toHaveClass(/ga-open/);
}
async function ask(page) {
  await page.locator(".ga-suggestion").first().click();
  await expect(page.locator(".ga-msg-assistant .ga-actions").first()).toBeVisible();
}
const tag = (page) => page.locator(".ga-header h2[data-ai=AI]");
const footer = (page) => page.locator(".ga-footer .ga-disclaimer");
const start = (page) => page.locator(".ga-body .ga-disclaimer");
const menuLink = async (page) => {
  await page.locator(".ga-menu-wrap > button").click();
  return page.locator(".ga-menu").getByRole("menuitem", { name: /^Privacy notice/ });
};

for (const welcomeStyle of ["bubble", "hero"]) {
  test(`start (${welcomeStyle}): one quiet line once, under the greeting; nothing under the input box; the privacy notice in the menu`, async ({ page }) => {
    const w = await town.widget(page.request, { privacyUrl: PRIVACY, welcomeStyle, aiNotice: "start" });
    await open(page, w);
    await expect(tag(page)).toHaveCount(0);
    await expect(start(page)).toHaveCount(1);
    await expect(start(page).getByRole("button", { name: "AI can make mistakes" })).toBeVisible();
    await expect(start(page).getByRole("link")).toHaveCount(0);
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
    // A page of this site opens here, as the widget's other links do.
    await expect(link).not.toHaveAttribute("target");
    await expectAccessible(page);
  });
}

test("start: a page reloaded on a conversation has the notice as its first line, once", async ({ page }) => {
  const w = await town.widget(page.request, { privacyUrl: PRIVACY, resumeConversation: "continue", aiNotice: "start", preset: "institutional" });
  await open(page, w);
  await ask(page);
  await page.reload();
  if (!(await page.locator(".ga-panel.ga-open").isVisible())) await page.locator(".ga-launcher").click();
  await expect(page.locator(".ga-msg-assistant .ga-actions").first()).toBeVisible();
  await expect(start(page)).toHaveCount(1);
  expect(await page.locator(".ga-body").evaluate((b) => b.firstElementChild.classList.contains("ga-disclaimer"))).toBe(true);
  // Clear of the visitor's question under it.
  const [line, asked] = await Promise.all([start(page).locator("button"), page.locator(".ga-msg-user .ga-bubble")].map((l) => l.first().boundingBox()));
  expect(asked.y - (line.y + line.height)).toBeGreaterThanOrEqual(8);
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
  await expect(await menuLink(page)).toHaveAttribute("href", PRIVACY);
  await page.keyboard.press("Escape");
  await short.click();
  await expect(footer(page)).toContainText("AI answers can be wrong. Check important information.");
  await expect(short).toBeHidden();
  await expect(footer(page).getByRole("link", { name: /Privacy notice/ })).toBeVisible();
  await expectAccessible(page);
});

test("off, a new widget's own: no line at all; the AI tag beside the name before the first answer, and on answers; the privacy notice in the menu", async ({ page }) => {
  const w = await town.widget(page.request, { privacyUrl: PRIVACY });
  expect(w.theme.aiNotice).toBe("off");
  await open(page, w);
  await expect(start(page)).toHaveCount(0);
  await expect(tag(page)).toBeVisible();
  // Seen, and read out once in full: in the panel's description, not with the name.
  expect(await tag(page).evaluate((el) => getComputedStyle(el, "::before").content)).toMatch(/^"AI"/);
  await expect(page.locator(".ga-panel")).toHaveAccessibleDescription("Assistant powered by artificial intelligence");
  await expectAccessible(page);
  await ask(page);
  await expect(page.locator(".ga-full, .ga-brief, .ga-disclaimer:visible")).toHaveCount(0);
  await expect(footer(page)).toBeHidden();
  await expect(tag(page)).toBeVisible();
  await expect(page.locator(".ga-msg-assistant .ga-ai").first()).toBeVisible();
  await expect(await menuLink(page)).toHaveAttribute("href", PRIVACY);
});

test("off: with the AI tag before it, a long name that is whole without the tag stays whole, and the header's buttons stay in their places, down to 320 px and with large text", async ({ page }) => {
  test.setTimeout(120_000); // twenty page loads
  const [assistant] = await (await page.request.get("/v1/admin/assistants", { headers: headers() })).json();
  const named = async (name) => (await (await page.request.post("/v1/admin/assistants", { headers: headers(), data: { name, sourceIds: assistant.sourceIds, handoff: { enabled: true, message: "A person will answer.", url: null, label: null } } })).json()).id;
  const [long, two] = [await named("Virtual assistant of the public relations office of the municipality"), await named("Virtual assistant of the tax office")];
  const heads = () =>
    page.evaluate(() => {
      const root = document.querySelector("[data-m-ai-a]").shadowRoot;
      const box = (el) => el.getBoundingClientRect();
      const panel = box(root.querySelector(".ga-panel"));
      const name = root.querySelector(".ga-title h2");
      const buttons = [...root.querySelectorAll(".ga-header .ga-icon-btn")].filter((b) => b.checkVisibility());
      const drawnName = getComputedStyle(name);
      const drawn = getComputedStyle(name, "::before");
      // Where the name's first letter stands: after the tag on its line, or on the next one.
      const letter = document.createRange();
      letter.setStart(name.lastChild, 0);
      letter.setEnd(name.lastChild, 1);
      const [first, own] = [letter.getBoundingClientRect(), box(name)];
      return {
        buttons: buttons.map((b) => Math.round(panel.right - box(b).right)),
        inside: buttons.every((b) => box(b).right <= panel.right && box(b).left >= panel.left),
        name: [Math.round(own.left - panel.left), Math.round(own.width)],
        head: Math.round(box(root.querySelector(".ga-header")).height),
        line: parseFloat(drawnName.lineHeight),
        whole: name.scrollHeight <= name.clientHeight + 1,
        tag: name.dataset.ai ? { word: name.dataset.ai, drawn: drawn.display, room: first.left - own.left >= 18 || first.top - own.top >= 12 } : null,
      };
    });
  try {
    for (const [preset, assistantId] of [["institutional", long], ["default", long], ["institutional", two], ["default", two]]) {
      const [off, always] = [await town.widget(page.request, { preset }, { assistantId }), await town.widget(page.request, { preset, aiNotice: "always" }, { assistantId })];
      for (const [width, height, textScale] of [[320, 640, 1], ...(assistantId === long ? [[390, 844, 1.3]] : []), [1366, 768, 1]]) {
        await page.setViewportSize({ width, height });
        const seen = [];
        for (const w of [always, off]) {
          await open(page, w);
          await page.locator("[data-m-ai-a]").evaluate((el, x) => el.style.setProperty("--ga-text-scale", x), String(textScale));
          await page.waitForTimeout(300);
          seen.push(await heads());
        }
        const at = `${preset} ${width} px, text ${textScale}, ${assistantId === long ? "a very long name" : "a name of two lines"}`;
        expect(seen[0].tag, at).toBeNull();
        expect(seen[1].tag, at).toEqual({ word: "AI", drawn: "inline-block", room: true });
        expect(seen[1].inside, at).toBe(true);
        for (const same of ["buttons", "name"]) expect(seen[1][same], `${at}: ${same}`).toEqual(seen[0][same]);
        expect(seen[1].whole || !seen[0].whole, `${at}: the name is whole as without the tag`).toBe(true);
        // At most a third line of the smaller name.
        expect(seen[1].head, `${at}: head`).toBeLessThanOrEqual(seen[0].head + Math.ceil(seen[1].line));
        if (assistantId === two && width === 1366) expect([seen[0].whole, seen[1].whole, seen[1].head], at).toEqual([true, true, seen[0].head]);
      }
    }
  } finally {
    for (const id of [long, two]) await page.request.delete(`/v1/admin/assistants/${id}`, { headers: headers() });
  }
});

test("off: the same gap between the AI tag and the name, of either direction, in a left-to-right and a right-to-left chat, twice as wide at 200 % text", async ({ page }) => {
  // A name of one line at both text sizes: a full-screen panel, as wide as it gets.
  await page.setViewportSize({ width: 640, height: 900 });
  const cdp = await page.context().newCDPSession(page);
  const [assistant] = await (await page.request.get("/v1/admin/assistants", { headers: headers() })).json();
  const made = [];
  try {
    for (const name of ["Town desk", "مكتب البلدية"]) {
      const { id } = await (await page.request.post("/v1/admin/assistants", { headers: headers(), data: { name, sourceIds: assistant.sourceIds } })).json();
      made.push(id);
      const w = await town.widget(page.request, {}, { assistantId: id });
      for (const [locale, dir, text] of [["en", "ltr", 1], ["ar", "rtl", 1], ["en", "ltr", 2], ["ar", "rtl", 2]]) {
        await cdp.send("Page.setFontSizes", { fontSizes: { standard: 16 * text, fixed: 13 } });
        await open(page, w, `&locale=${locale}`);
        const seen = await page.evaluate(() => {
          const root = document.querySelector("[data-m-ai-a]").shadowRoot;
          const name = root.querySelector(".ga-title h2");
          const [side, at] = [name.getBoundingClientRect(), document.createRange()];
          at.selectNodeContents(name);
          // Beside the icon: at the right in a right-to-left chat, also a name in Latin letters.
          const beside = root.querySelector(".ga-panel").dir !== "rtl" || at.getBoundingClientRect().right > side.right - 60;
          // The gap is measured with the name at its own start, whichever side it stands on.
          name.style.textAlign = "start";
          const [box, tag] = [name.getBoundingClientRect(), getComputedStyle(name, "::before")];
          const px = (...sides) => sides.reduce((sum, side) => sum + parseFloat(tag[side]), 0);
          const wide = px("width") + (tag.boxSizing === "border-box" ? 0 : px("paddingLeft", "paddingRight", "borderLeftWidth", "borderRightWidth"));
          const words = document.createRange();
          words.selectNodeContents(name);
          const text = words.getBoundingClientRect();
          // The name starts at one side of its box, with the tag before it there.
          const left = text.left - box.left < box.right - text.right;
          const gap = left ? text.left - (box.left + px("marginLeft") + wide) : box.right - px("marginRight") - wide - text.right;
          return { dir: root.querySelector(".ga-panel").dir, tag: !!name.dataset.ai, beside, gap: Math.round(gap) };
        });
        expect(seen, `${name}, ${locale}, ${text * 100} %`).toEqual({ dir, tag: true, beside: true, gap: 6 * text });
      }
    }
  } finally {
    for (const id of made) await page.request.delete(`/v1/admin/assistants/${id}`, { headers: headers() });
  }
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

test("the console: where the AI notice shows, saved; «Not shown», a new widget's own, says what visitors see all the same; a widget of before has «Always»", async ({ page }) => {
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
  const seen = form.getByText("Visitors see the “AI” tag beside the assistant's name, at the top of the chat.");
  // The preview beside the form follows the choice at once: the tag, or a line under the greeting or the input box.
  const drawn = async (tag, greeting, box) => {
    const preview = form.locator(".sf-aside .wl");
    await expect(preview.locator(".wl-name .wl-tag")).toHaveText(tag ? ["AI"] : []);
    await expect(preview.locator(".wl-bubbles .wl-told")).toHaveCount(greeting);
    await expect(preview.locator(".wl-ask .wl-told")).toHaveCount(box);
  };
  await edit();
  await expect(field).toHaveValue("off");
  await expect(seen).toBeVisible();
  await drawn(1, 0, 0);
  await expect(field).toHaveAccessibleDescription(/“AI” tag beside the assistant's name/);
  await expect(field.locator("option")).toHaveText(["At the start of the conversation", "Always, under the input box", "Not shown"]);
  await field.selectOption("start");
  await expect(seen).toBeHidden();
  await drawn(0, 1, 0);
  await form.getByRole("button", { name: "Save" }).click();
  await expect.poll(async () => (await theme(w.id)).aiNotice).toBe("start");
  await page.reload();
  await edit();
  await field.selectOption("off");
  await expect(seen).toBeVisible();
  await form.getByRole("button", { name: "Save" }).click();
  await expect.poll(async () => (await theme(w.id)).aiNotice).toBe("off");
  // The check before publication passes on the tag.
  const check = (await (await page.request.get(`/v1/admin/widgets/${w.id}/readiness`, { headers: headers() })).json()).items.find((i) => i.id === "ai_disclosure");
  expect(check).toMatchObject({ state: "ok", reason: "tag" });
  // A theme sent without the setting, by a client that does not know it, keeps it.
  const { aiNotice: _, ...before } = await theme(w.id);
  const send = async (data) => expect((await page.request.patch(`/v1/admin/widgets/${w.id}`, { headers: headers(), data: { theme: data } })).status()).toBe(200);
  await send(before);
  expect((await theme(w.id)).aiNotice).toBe("off");
  // Under the input box, as a widget saved before 1.0.56 has it: kept by a save of another field.
  await send({ ...before, aiNotice: "always" });
  await page.reload();
  await edit();
  await expect(field).toHaveValue("always");
  await drawn(0, 0, 1);
  await form.locator('[name="theme.privacyUrl"]').fill(`${PRIVACY}?v=2`);
  await form.getByRole("button", { name: "Save" }).click();
  await expect.poll(async () => await theme(w.id)).toMatchObject({ aiNotice: "always", privacyUrl: `${PRIVACY}?v=2` });
  await page.reload();
  await page.getByRole("button", { name: "New widget" }).click();
  await openCategory(page, "Texts for visitors");
  await expect(field).toHaveValue("off");
});
