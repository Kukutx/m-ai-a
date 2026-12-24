import { addOverlays, allowConsoleError, bilingualWidget, expect, expectAccessible, seed, test, widgetOnTop } from "./helpers.js";
import {
  answerWithReplies,
  ask,
  endAnswer,
  expectInOrder,
  expectPanelStill,
  expectTextRating,
  heightWithoutLine,
  heldAnswer,
  LONG_ANSWER,
  leftUnder,
  lineSeen,
  partsOf,
  questionEnds,
  settledScroll,
  streamedAnswer,
  withSettings,
} from "./answer-parts.js";

// The widget as a visitor meets it on a website: the demo page embeds the seeded widget with the
// real loader. The server has no model provider, so answers quote the seeded knowledge.
for (const colorScheme of ["light", "dark"]) {
  test(`answers a visitor's question with sources (${colorScheme} theme)`, async ({ page }) => {
    await page.emulateMedia({ colorScheme });
    await page.goto(`/demo?widget=${seed().widgetId}`);
    // The launcher is a toggle: one name, its state in aria-expanded.
    const launcher = page.getByRole("button", { name: "Virtual assistant" });
    await expect(launcher).toHaveAttribute("aria-expanded", "false");
    await launcher.click();
    await expect(launcher).toHaveAttribute("aria-expanded", "true");
    const input = page.getByRole("textbox").last();
    await expect(input).toBeVisible();
    await input.fill("How do I add the assistant to my website?");
    await input.press("Enter");
    await expect(page.locator(".ga-msg-user").last()).toContainText("add the assistant");
    const answer = page.locator(".ga-msg-assistant").last();
    await expect(answer).toContainText(/script/i, { timeout: 15_000 });
    await expect(answer.locator(".ga-cite").first()).toBeVisible();
    await expectAccessible(page);
    // Closed and opened again: a new conversation, nothing of the last one asked about or shown (resumeConversation
    // unset, 1.0.54); one quiet row of the start, or History, leads back to it.
    await page.getByRole("button", { name: "Close chat" }).first().click();
    await page.getByRole("button", { name: "Virtual assistant" }).click();
    await expect(page.locator(".ga-welcome")).toBeVisible();
    await expect(page.getByRole("group", { name: "Continue your previous conversation?" })).toHaveCount(0);
    await expect(page.locator(".ga-msg")).toHaveCount(0);
    const back = page.getByRole("button", { name: "Continue the previous conversation" });
    await expect(back).toBeVisible();
    await expectAccessible(page);
    if (colorScheme === "light") await back.click();
    else {
      await page.locator("[aria-haspopup=menu]").click();
      await page.getByRole("menuitem", { name: "Conversations" }).click();
      await page.locator(".ga-history-open").first().click();
    }
    await expect(page.locator(".ga-msg-assistant").last()).toContainText(/script/i);
    await expect(back).toHaveCount(0);
  });
}

test("the line under an answer shows beside its copy and rating icons, taking no room; the quick replies end at the visitor's edge", async ({ page }) => {
  const answer = await answerWithReplies(page);
  const meta = answer.locator(".ga-meta");
  const question = page.locator(".ga-msg-user").last();
  // messageMetaShow "hover", the default: away from the answer the line is not seen, and it takes no room.
  await page.mouse.move(0, 0);
  await expect(meta).toHaveCSS("opacity", "0");
  const away = await partsOf(answer);
  expectInOrder(away);
  for (const message of [answer, question]) {
    const [height, without] = await heightWithoutLine(message);
    expect(height).toBe(without);
  }
  expect(await questionEnds(question)).toBeLessThan(1);
  // The pointer on the words shows it where it was: nothing moves.
  await answer.locator(".ga-content p").first().hover({ position: { x: 4, y: 4 } });
  await expect(meta).toHaveCSS("opacity", "1");
  expect(await partsOf(answer)).toEqual(away);
  // The same for the keyboard: the focus in the answer shows it.
  await page.mouse.move(0, 0);
  await expect(meta).toHaveCSS("opacity", "0");
  await answer.locator(".ga-actions button").first().focus();
  await expect(meta).toHaveCSS("opacity", "1");
  // Quick replies on the visitor's side: one right edge, none wider than the visitor's own message may be (85 %).
  const { replies, width } = away;
  expect(new Set(replies.map((r) => r.right)).size).toBe(1);
  for (const r of replies) expect(r.right - r.left).toBeLessThanOrEqual(Math.ceil(width * 0.85));
});

for (const messageMetaShow of ["hover", "always"]) {
  test(`an answer without sources or quick replies: its line beside its icons takes no room (${messageMetaShow})`, async ({ page }) => {
    const answer = await answerWithReplies(page, { theme: { messageMetaShow } }, { replies: [], sources: false });
    await page.mouse.move(0, 0);
    await expect(answer.locator(".ga-meta")).toHaveCSS("opacity", messageMetaShow === "hover" ? "0" : "1");
    const [height, without] = await heightWithoutLine(answer);
    expect(height).toBe(without);
    // Its last part is the row with the icons and the line: nothing after it to run into.
    const p = await partsOf(answer);
    expect(p.meta.top).toBeGreaterThanOrEqual(p.actions.top);
    expect(p.meta.bottom).toBeLessThanOrEqual(p.actions.bottom);
    expect(p.meta.left).toBeGreaterThanOrEqual(Math.max(...p.icons.map((i) => i.right)));
  });
}

test("on a 320 px screen a long assistant name keeps the icons' row on one line: the name left out whole, the AI tag and the time whole", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  const name = "Assistente virtuale dello Sportello unico per le attività produttive del Comune";
  const answer = await answerWithReplies(page, { name });
  const row = answer.locator(".ga-actions");
  const [height, without] = await heightWithoutLine(answer);
  expect(height).toBe(without);
  const fit = await row.evaluate((r) => {
    const line = r.querySelector(".ga-meta");
    const b = line.querySelector("b");
    const box = r.getBoundingClientRect();
    const icons = [...r.querySelectorAll("button")].map((e) => e.getBoundingClientRect());
    return {
      oneLine: [...r.children].every((c) => Math.abs(c.getBoundingClientRect().top + c.getBoundingClientRect().height / 2 - (box.top + box.height / 2)) < 2),
      rowHeight: box.height,
      iconHeight: icons[0].height,
      cut: b.scrollWidth > b.clientWidth,
      // In the line's one line, not left out on the second line it hides.
      shown: b.getBoundingClientRect().top >= line.getBoundingClientRect().top - 0.5 && b.getBoundingClientRect().bottom <= line.getBoundingClientRect().bottom + 0.5,
      rest: [line.querySelector(".ga-ai"), line.querySelector("time")].every((e) => e.scrollWidth <= e.clientWidth),
      inside: line.getBoundingClientRect().right <= r.closest(".ga-msg").getBoundingClientRect().right + 0.5,
      name: b.textContent,
    };
  });
  expect(fit).toEqual({ oneLine: true, rowHeight: fit.iconHeight, iconHeight: fit.iconHeight, cut: false, shown: false, rest: true, inside: true, name });
  expect((await lineSeen(answer)).text).toMatch(/^AI · \d{1,2}:\d{2}\s[AP]M$/);
  // On a laptop the same name is left out beside the icons too: it does not fit there either.
  await page.setViewportSize({ width: 1366, height: 768 });
  await expect.poll(async () => (await lineSeen(answer)).text).toMatch(/^AI · /);
  expect((await lineSeen(answer)).cut).toBe(false);
});

// A keyboard's focus ring on a button of the row stays clear of the line's words beside it.
for (const [feedbackStyle, messageMetaShow] of [["icons", "hover"], ["icons", "always"], ["text", "always"]]) {
  test(`a button's focus ring in the row under an answer keeps clear of the line (${feedbackStyle}, ${messageMetaShow})`, async ({ page }) => {
    await page.setViewportSize({ width: 1366, height: 768 });
    const answer = await answerWithReplies(page, { name: "Assistente del Comune", theme: { feedbackStyle, messageMetaShow } }, { locale: "it" });
    const buttons = answer.locator(".ga-actions button");
    const n = await buttons.count();
    expect(n).toBe(3);
    for (let i = 0; i < n; i++) {
      // Reached with the keyboard, as a keyboard user does.
      await buttons.nth(i).focus();
      await page.keyboard.press("Shift+Tab");
      await page.keyboard.press("Tab");
      const gap = await buttons.nth(i).evaluate((b) => {
        if (!b.matches(":focus-visible")) return "no ring";
        const s = getComputedStyle(b);
        const out = parseFloat(s.outlineOffset) + parseFloat(s.outlineWidth);
        const r = b.getBoundingClientRect();
        const ring = { left: r.left - out, right: r.right + out, top: r.top - out, bottom: r.bottom + out };
        const line = b.closest(".ga-msg").querySelector(".ga-meta");
        const box = line.getBoundingClientRect();
        // The line's parts in view, beside the ring (on its rows).
        const parts = [...line.children].map((p) => p.getBoundingClientRect()).filter((p) => p.width > 0 && p.top >= box.top - 0.5 && p.bottom <= box.bottom + 0.5);
        const beside = parts.filter((p) => p.bottom > ring.top && p.top < ring.bottom);
        return Math.min(Infinity, ...beside.map((p) => (p.left >= ring.right ? p.left - ring.right : p.right <= ring.left ? ring.left - p.right : -1)));
      });
      expect(gap, `button ${i + 1}`).toBeGreaterThanOrEqual(6);
    }
  });
}

// On a laptop: an answer longer than the panel does not move once written; the panel made larger meanwhile (its expand
// button) brings its end into view once written.
for (const expand of [false, true]) {
  test(`a long answer written in parts on a laptop: ${expand ? "the panel made larger meanwhile, its end in view once written" : "it does not move once written"}`, async ({ page }) => {
    await page.setViewportSize({ width: 1366, height: 768 });
    // Expanded, the panel holds the conversation with a shorter answer whole.
    const words = expand ? LONG_ANSWER.split("\n\n").slice(0, 4).join("\n\n") : LONG_ANSWER;
    await streamedAnswer(page, words);
    await page.goto(`/demo?widget=${seed().widgetId}`);
    await page.getByRole("button", { name: "Virtual assistant" }).click();
    const question = Array.from({ length: 6 }, (_, i) => `Point ${i + 1}: how do I change the colours, the button and the texts so that they match my website?`).join(" ");
    await heldAnswer(page, question, words);
    await expect.poll(() => leftUnder(page)).toBeGreaterThan(0);
    const stopped = await settledScroll(page);
    if (expand) {
      await page.locator(".ga-expand").first().click();
      await expect.poll(() => leftUnder(page)).toBe(0);
    }
    await endAnswer(page);
    if (expand) {
      await expect.poll(() => leftUnder(page)).toBe(0);
      const [body, start] = await Promise.all([page.locator(".ga-body").boundingBox(), page.locator(".ga-msg-assistant").last().boundingBox()]);
      expect(start.y).toBeGreaterThanOrEqual(body.y);
    } else {
      expect(await page.locator(".ga-body").evaluate((b) => b.scrollTop)).toBe(stopped);
      expect(await leftUnder(page)).toBeGreaterThan(0);
    }
  });
}

test("shown always, on a 320 px screen a name that does not fit beside the icons goes under them, whole", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  const name = "Assistente virtuale del Comune";
  const answer = await answerWithReplies(page, { name, theme: { messageMetaShow: "always" } });
  const fit = await answer.locator(".ga-actions").evaluate((r) => {
    const line = r.querySelector(".ga-meta");
    const b = line.querySelector("b");
    const icons = [...r.querySelectorAll("button")].map((e) => e.getBoundingClientRect());
    const box = line.getBoundingClientRect();
    return {
      under: box.top >= Math.max(...icons.map((i) => i.bottom)) - 0.5,
      whole: b.scrollWidth <= b.clientWidth,
      shown: b.getBoundingClientRect().top >= box.top - 0.5 && b.getBoundingClientRect().bottom <= box.bottom + 0.5,
      inside: box.right <= r.closest(".ga-msg").getBoundingClientRect().right + 0.5,
      name: b.textContent,
    };
  });
  expect(fit).toEqual({ under: true, whole: true, shown: true, inside: true, name });
  const p = await partsOf(answer);
  expect(p.actions.bottom).toBeLessThanOrEqual(p.followups.top);
});

for (const messageMetaShow of ["hover", "always"]) {
  test(`rating as text: the line at the start of the copy button's part, the copy button at the row's end (${messageMetaShow})`, async ({ page }) => {
    const answer = await answerWithReplies(page, { theme: { messageMetaShow, feedbackStyle: "text" } });
    await page.mouse.move(0, 0);
    await expectTextRating(answer);
    // On hover it shows where it is: nothing moves.
    if (messageMetaShow === "hover") {
      const away = await partsOf(answer);
      await answer.locator(".ga-content p").first().hover({ position: { x: 4, y: 4 } });
      await expect(answer.locator(".ga-meta")).toHaveCSS("opacity", "1");
      expect(await partsOf(answer)).toEqual(away);
    }
  });
}

for (const messageMetaShow of ["hover", "always"]) {
  test(`the panel never scrolls itself out of place: three exchanges, a screen reader moving to an answer (${messageMetaShow})`, async ({ page }) => {
    await withSettings(page, { theme: { messageMetaShow } });
    await page.goto(`/demo?widget=${seed().widgetId}`);
    await page.getByRole("button", { name: "Virtual assistant" }).click();
    await ask(page, ["How do I add the assistant to my website?", "How do signed-in users work?", "Which AI models are supported?"]);
    // What a screen reader moving to a node, or find-in-page, does, from the end of the conversation: the header stays
    // at the panel's top. The words, and the labels only read out (the speakers', a link's "opens in a new tab").
    const targets = [...(await page.locator(".ga-msg-assistant .ga-content p").all()), ...(await page.locator(".ga-body .ga-sr").all())];
    await expectPanelStill(page, targets);
  });
}

// Links that open in a new tab carry a label only read out; six of them on a small screen.
const LINKS = Array.from({ length: 6 }, (_, i) => ({ label: `Office ${i + 1}`, description: "Opening hours and contacts", url: `https://www.example.com/office-${i + 1}` }));

test("the panel never scrolls itself out of place: the start screen's links on a small screen", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 520 });
  await withSettings(page, { theme: { links: LINKS } });
  await page.goto(`/demo?widget=${seed().widgetId}`);
  await page.getByRole("button", { name: "Virtual assistant" }).click();
  await expect(page.locator(".ga-links .ga-link-card")).toHaveCount(LINKS.length);
  const links = page.locator(".ga-links .ga-link-card");
  await expectPanelStill(page, [...(await links.all()), ...(await links.locator(".ga-sr").all())]);
});

test("the panel never scrolls itself out of place: a paused chat, its links under the conversation", async ({ page }) => {
  await withSettings(page, { theme: { links: LINKS } });
  await page.goto(`/demo?widget=${seed().widgetId}`);
  await page.getByRole("button", { name: "Virtual assistant" }).click();
  await ask(page, ["How do I add the assistant to my website?", "How do signed-in users work?", "Which AI models are supported?"]);
  // Paused by its administrators: the next question is refused, the paused view comes under the conversation.
  allowConsoleError(page, /status of 403 .*\/v1\/conversations\/[^/]+\/runs/);
  await page.route(/\/v1\/conversations\/[^/]+\/runs$/, (route) =>
    route.request().method() === "POST" ? route.fulfill({ status: 403, json: { error: { code: "widget_paused", message: "paused" } } }) : route.fallback(),
  );
  const input = page.getByRole("textbox").last();
  await input.fill("Is the office open today?");
  await input.press("Enter");
  const under = page.locator(".ga-paused-under");
  await expect(under.locator(".ga-link-card")).toHaveCount(LINKS.length);
  await expectPanelStill(page, [...(await under.locator(".ga-link-card").all()), ...(await under.locator(".ga-sr").all())]);
});

test("shows a person taking over while the chat is open, with no request and no reload", async ({ page, request }) => {
  const { widgetId, adminKey } = seed();
  await page.goto(`/demo?widget=${widgetId}`);
  await page.getByRole("button", { name: "Virtual assistant" }).click();
  const input = page.getByRole("textbox").last();
  await input.fill("How do I add the assistant to my website?");
  await input.press("Enter");
  await expect(page.locator(".ga-msg-assistant").last()).toContainText(/script/i, { timeout: 15_000 });
  // The team takes the conversation over from the inbox (the same admin API) and writes.
  const id = await page.evaluate((w) => localStorage.getItem(`m-ai-a:${w}:conversation`), widgetId);
  const headers = { authorization: `Bearer ${adminKey}` };
  expect((await request.post(`/v1/admin/conversations/${id}/assign`, { headers, data: { displayName: "Maria Rossi" } })).status()).toBe(200);
  await expect(page.locator(".ga-title h2").first()).toHaveText("You're talking to Maria Rossi");
  await expect(page.locator(".ga-system").last()).toHaveText("Maria Rossi joined the conversation");
  expect((await request.post(`/v1/admin/conversations/${id}/reply`, { headers, data: { content: "Hello, I can help with that." } })).status()).toBe(201);
  await expect(page.locator(".ga-msg-assistant").last()).toContainText("Hello, I can help with that.");
});

test("the open chat stacks above overlays that cover the button", async ({ page }) => {
  await page.goto(`/demo?widget=${seed().widgetId}`);
  const launcher = page.getByRole("button", { name: "Virtual assistant" });
  await expect(launcher).toBeVisible();
  const at = await launcher.boundingBox();
  // A tooltip at 2147483645 over the right side of the window, button and panel included.
  const [, tooltip] = await addOverlays(page, [
    { z: 1050, left: "0", top: "0", width: "200px", height: "200px" },
    { z: 2147483645, right: "0", bottom: "0", width: "520px", height: "100%" },
  ]);
  // Closed: the button stays where it was, under the overlay.
  expect(await widgetOnTop(page, { x: at.x + at.width / 2, y: at.y + at.height / 2 })).toBe(false);
  await page.evaluate(() => window.MAiA.open());
  const panel = page.locator(".ga-panel");
  await expect(panel).toHaveClass(/ga-open/);
  expect(await panel.evaluate((el) => getComputedStyle(el).zIndex)).toBe("2147483646");
  expect(await widgetOnTop(page, tooltip)).toBe(true);
  // Its controls take clicks: the close button is not covered.
  await panel.getByRole("button", { name: "Close chat" }).click();
  await expect(panel).not.toHaveClass(/ga-open/);
  expect(await widgetOnTop(page, tooltip)).toBe(false);
});

test("an English page gets the English version; Italiano in the menu switches the interface and the texts, also after a reload", async ({ page, request }) => {
  const { widget, remove } = await bilingualWidget(request);
  try {
    // The demo page is in English (<html lang="en">); the widget's own language is Italian.
    await page.goto(`/demo?widget=${widget.id}`);
    await page.getByRole("button", { name: "Virtual assistant" }).click();
    const panel = page.locator(".ga-panel");
    await expect(panel.locator(".ga-welcome h2")).toHaveText("Good morning, how can I help?");
    await expect(panel.locator(".ga-suggestion")).toHaveText(["How do I renew my identity card?"]);
    await expect(panel.locator(".ga-subtitle")).toHaveText("Services for residents");
    await expect(panel.getByRole("textbox")).toHaveAttribute("placeholder", "Ask a question…");
    await expect(panel).toHaveAttribute("lang", "en");

    // The languages in the header menu, each by its own name.
    await panel.getByRole("button", { name: "More actions" }).click();
    const group = panel.getByRole("group", { name: "Language" });
    await expect(group.getByRole("menuitemradio")).toHaveText(["Italiano", "English"]);
    await expect(group.getByRole("menuitemradio", { name: "English" })).toHaveAttribute("aria-checked", "true");
    await expectAccessible(page);
    await group.getByRole("menuitemradio", { name: "Italiano" }).click();
    await expect(panel.locator(".ga-welcome h2")).toHaveText("Buongiorno, come posso aiutarti?");
    await expect(panel.locator(".ga-suggestion")).toHaveText(["Come si rinnova la carta d'identità?"]);
    await expect(panel.locator(".ga-subtitle")).toHaveText("Servizi al cittadino");
    await expect(panel.getByRole("textbox")).toHaveAttribute("placeholder", "Scrivi una domanda…");
    await expect(panel).toHaveAttribute("lang", "it");
    await expect(panel.getByRole("button", { name: "Altre azioni" })).toBeFocused();
    await expectAccessible(page);

    // Still chosen on the next page view, the button included.
    await page.reload();
    await page.getByRole("button", { name: "Assistente virtuale" }).click();
    await expect(panel.locator(".ga-welcome h2")).toHaveText("Buongiorno, come posso aiutarti?");
    await panel.getByRole("button", { name: "Altre azioni" }).click();
    await expect(panel.getByRole("group", { name: "Lingua" }).getByRole("menuitemradio", { name: "Italiano" })).toHaveAttribute("aria-checked", "true");
    // Keyboard: Escape closes the menu, not the chat.
    await page.keyboard.press("Escape");
    await expect(panel.getByRole("group", { name: "Lingua" })).toBeHidden();
    await expect(panel).toHaveClass(/ga-open/);
  } finally {
    await remove();
  }
});

test("a widget without versions offers no language", async ({ page }) => {
  await page.goto(`/demo?widget=${seed().widgetId}`);
  await page.getByRole("button", { name: "Virtual assistant" }).click();
  const panel = page.locator(".ga-panel");
  await expect(panel.getByRole("textbox")).toBeVisible();
  await panel.getByRole("button", { name: "More actions" }).click();
  await expect(panel.getByRole("menuitem").first()).toBeVisible();
  await expect(panel.getByRole("menuitemradio")).toHaveCount(0);
  await expect(panel.getByRole("group", { name: "Language" })).toHaveCount(0);
});
