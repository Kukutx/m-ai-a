import { addOverlays, bilingualWidget, expect, expectAccessible, openPage, seed, signIn, test, title, widgetOnTop } from "./helpers.js";
import { withTestDatabase } from "./helpers.js";
import { menuSeen, openHistory, openWithHeader, titleSeen } from "./header-parts.js";
import {
  answerWithReplies,
  ask,
  BUTTONS,
  endAnswer,
  expectInOrder,
  expectTextRating,
  frames,
  heldAnswer,
  LONG_ANSWER,
  leftUnder,
  lineSeen,
  motionEnded,
  partsOf,
  questionEnds,
  scriptedAnswer,
  settledScroll,
  streamedAnswer,
  withSettings,
} from "./answer-parts.js";

test("uses the menu drawer on a phone", async ({ page }) => {
  await signIn(page);
  const menu = page.locator(".mobilebar button[aria-label='Menu']");
  await expect(menu).toBeVisible();
  await expect(page.locator(".side")).not.toBeInViewport();

  await menu.click();
  await expect(menu).toHaveAttribute("aria-expanded", "true");
  await expect(page.locator(".side")).toBeInViewport();
  await page.keyboard.press("Escape");
  await expect(menu).toHaveAttribute("aria-expanded", "false");

  await menu.click();
  await openPage(page, "conversations");
  // Picking a page closes the drawer.
  await expect(menu).toHaveAttribute("aria-expanded", "false");
  await expect(title(page)).toBeVisible();
  // Nothing on the page is wider than the screen.
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(0);
});

test("Conversations on a phone: the filters and the formats behind a button each, the list on the first screen", async ({ page }) => {
  await signIn(page);
  // One conversation at least, whatever ran before: without any, a phone shows no filters.
  await page.evaluate(async (widgetId) => {
    const post = async (path, body, token) => {
      const res = await fetch(path, { method: "POST", headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body) });
      if (!res.ok) throw new Error(`${path}: ${res.status}`);
      return res.json();
    };
    const { token } = await post("/v1/sessions", { widgetId, anonymousId: `e2e-filters-visitor-${Date.now()}` });
    await post("/v1/conversations", {}, token);
  }, seed().widgetId);
  // From the menu drawer, as on a phone.
  await page.locator(".mobilebar button[aria-label='Menu']").click();
  await openPage(page, "conversations");
  const filters = page.getByRole("button", { name: /^Filters/ });
  const period = page.getByRole("combobox", { name: "Last activity" });
  await expect(filters).toHaveAttribute("aria-expanded", "false");
  await expect(period).toBeHidden();
  await expect(page.getByRole("group", { name: "Export the last 30 days:" })).toBeHidden();
  // The list's card starts in the upper half of the screen.
  const top = await page.locator("section.page:not(.pending) .card").first().evaluate((el) => el.getBoundingClientRect().top / innerHeight);
  expect(top).toBeLessThan(0.45);
  await filters.click();
  await expect(filters).toHaveAttribute("aria-expanded", "true");
  await period.selectOption("7");
  await expect(filters).toHaveText("Filters (1)");
  const exporter = page.getByRole("button", { name: "Export", exact: true });
  await exporter.click();
  await expect(page.getByRole("menu").getByRole("menuitem", { name: "CSV" })).toBeFocused();
  await expect(page.getByRole("menu").getByRole("menuitem", { name: /^NDJSON/ })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(exporter).toBeFocused();
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(0);
});

test("the full-screen chat covers accessibility and cookie buttons, and closes from its own button", async ({ page }) => {
  await page.goto(`/demo?widget=${seed().widgetId}`);
  const launcher = page.getByRole("button", { name: "Virtual assistant" });
  await launcher.click();
  const panel = page.locator(".ga-panel");
  await expect(panel).toHaveClass(/ga-open/);
  // An accessibility button in a corner and a cookie badge, both later in the page than the widget.
  const spots = await addOverlays(page, [
    { z: 999999999, right: "10px", bottom: "100px", width: "56px", height: "56px" },
    { z: 99999, left: "10px", bottom: "10px", width: "48px", height: "48px" },
    { z: 2147483645, right: "0", top: "0", width: "60%", height: "120px" },
  ]);
  for (const spot of spots) expect(await widgetOnTop(page, spot)).toBe(true);
  // Full screen: the panel's close button replaces the floating button.
  await expect(launcher).toBeHidden();
  await panel.getByRole("button", { name: "Close chat" }).click();
  await expect(panel).not.toHaveClass(/ga-open/);
  await expect(launcher).toBeVisible();
  await expect(launcher).toHaveAttribute("aria-expanded", "false");
});

test("a question sent with the phone keyboard's Enter: the focus moves to Send without a second ring beside the box's, and a key brings its ring back", async ({ page }) => {
  await page.goto(`/demo?widget=${seed().widgetId}`);
  await page.getByRole("button", { name: "Virtual assistant" }).click();
  const panel = page.locator(".ga-panel");
  await expect(panel).toHaveClass(/ga-open/);
  await send(page, "Which documents do I need?");
  const button = panel.locator(".ga-send");
  await expect(button).toBeFocused();
  const ring = () => button.evaluate((b) => (b.matches(":focus-visible") ? getComputedStyle(b).outlineStyle : "not focused"));
  expect(await ring()).toBe("none");
  // The answer over, Send again and not Stop: still none.
  await expect(panel.locator(".ga-msg-assistant .ga-actions").last()).toBeAttached();
  expect(await ring()).toBe("none");
  await page.keyboard.press("Shift");
  expect(await ring()).toBe("solid");
});

test("the language menu on a phone: inside the screen, and the choice applies at once", async ({ page, request }) => {
  const { widget, remove } = await bilingualWidget(request);
  try {
    await page.goto(`/demo?widget=${widget.id}`);
    await page.getByRole("button", { name: "Virtual assistant" }).click();
    const panel = page.locator(".ga-panel");
    await expect(panel.locator(".ga-welcome h2")).toHaveText("Good morning, how can I help?");
    await panel.getByRole("button", { name: "More actions" }).click();
    const italiano = panel.getByRole("menuitemradio", { name: "Italiano" });
    await expect(italiano).toBeVisible();
    // The menu fits the screen: nothing of it is cut at either side.
    const box = await panel.locator(".ga-menu").boundingBox();
    const width = page.viewportSize().width;
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(width);
    await expectAccessible(page);
    await italiano.click();
    await expect(panel.locator(".ga-welcome h2")).toHaveText("Buongiorno, come posso aiutarti?");
    await expect(panel.getByRole("button", { name: "Chiudi la chat" })).toBeVisible();
  } finally {
    await remove();
  }
});

test("a tap on an answer shows its line beside its icons, not under its quick replies; a second tap hides it, a tap on another message moves it", async ({ page }) => {
  const answer = await answerWithReplies(page);
  const meta = answer.locator(".ga-meta");
  await expect(meta).toHaveCSS("opacity", "0");
  const before = await partsOf(answer);
  await answer.locator(".ga-content p").first().tap({ position: { x: 4, y: 4 } });
  await expect(meta).toHaveCSS("opacity", "1");
  const shown = await partsOf(answer);
  expect(shown).toEqual(before);
  expectInOrder(shown);
  // A second tap hides it again (no hover left behind by the tap keeps it), a third shows it.
  await answer.locator(".ga-content p").first().tap({ position: { x: 4, y: 4 } });
  await expect(meta).toHaveCSS("opacity", "0");
  await answer.locator(".ga-content p").first().tap({ position: { x: 4, y: 4 } });
  await expect(meta).toHaveCSS("opacity", "1");
  // The visitor's question shows its own line, under its bubble; the answer's goes.
  const question = page.locator(".ga-msg-user").last();
  await question.locator(".ga-bubble").tap();
  await expect(meta).toHaveCSS("opacity", "0");
  await expect(question.locator(".ga-meta")).toHaveCSS("opacity", "1");
  const [bubble, line] = await Promise.all([question.locator(".ga-bubble").boundingBox(), question.locator(".ga-meta").boundingBox()]);
  expect(line.y).toBeGreaterThanOrEqual(bubble.y + bubble.height);
  expect(line.y - (bubble.y + bubble.height)).toBeLessThan(12);
  expect(Math.round(line.x + line.width)).toBe(Math.round(bubble.x + bubble.width));
  expect(await questionEnds(question)).toBeLessThan(1);
});

for (const messageMetaShow of ["hover", "always"]) {
  test(`rating as text on a phone: the line at the start of the copy button's part, nothing moves when a tap shows it (${messageMetaShow})`, async ({ page }) => {
    const answer = await answerWithReplies(page, { theme: { messageMetaShow, feedbackStyle: "text" } });
    await expectTextRating(answer);
    if (messageMetaShow === "hover") {
      const before = await partsOf(answer);
      await answer.locator(".ga-content p").first().tap({ position: { x: 4, y: 4 } });
      await expect(answer.locator(".ga-meta")).toHaveCSS("opacity", "1");
      expect(await partsOf(answer)).toEqual(before);
    }
  });
}

// A long question and an answer that together are taller than the conversation's view, the answer alone not (with its
// buttons and quick replies, and the room under it: two paragraphs in the 1.0.54 look, which is taller).
const QUESTION = Array.from({ length: 6 }, (_, i) => `Point ${i + 1}: how do I change the colours, the button and the texts so that they match my website?`).join(" ");
const ANSWER = Array.from({ length: 2 }, (_, i) => `Paragraph ${i + 1}. Open the console, choose the widget and change its colours, its button and its texts in Appearance; the website shows them at once.`).join("\n\n");
// Shorter: with ANSWER, still in the view.
const SHORTER_QUESTION = `${QUESTION.split("? ").slice(0, 2).join("? ")}?`;

// The answer at once (one part), or as a model writes it (in parts, 80 ms apart) with the view at its end meanwhile (a
// shorter question): once written, what comes under it is followed, past the question where the whole answer then shows.
for (const delivery of ["at once", "streamed"]) {
  for (const feedbackStyle of ["icons", "text"]) {
    for (const messageMetaShow of ["hover", "always"]) {
      test(`at the end of the conversation it stays at its end once an answer's buttons and quick replies come (${delivery}, ${feedbackStyle}, ${messageMetaShow})`, async ({ page }) => {
        await page.setViewportSize({ width: 412, height: 700 });
        await withSettings(page, { theme: { messageMetaShow, feedbackStyle } });
        await (delivery === "streamed" ? streamedAnswer : scriptedAnswer)(page, ANSWER);
        await page.goto(`/demo?widget=${seed().widgetId}`);
        await page.getByRole("button", { name: "Virtual assistant" }).click();
        if (delivery === "streamed") {
          await heldAnswer(page, SHORTER_QUESTION, ANSWER);
          // Its words all written, the view still at the conversation's end.
          expect(await leftUnder(page)).toBe(0);
          await endAnswer(page);
        } else await send(page, QUESTION);
        const answer = page.locator(".ga-msg-assistant").last();
        await expect(answer.locator(".ga-followup")).toHaveCount(3);
        await expect.poll(() => leftUnder(page)).toBe(0);
        // Measured and tapped with the panel still: the answer at once can come while it still slides in.
        await motionEnded(page);
        // The answer's first words are still in view, and the whole conversation was more than the view holds.
        const [body, start] = await Promise.all([page.locator(".ga-body").boundingBox(), answer.boundingBox()]);
        expect(start.y).toBeGreaterThanOrEqual(body.y);
        expect(await page.locator(".ga-body").evaluate((b) => b.scrollTop)).toBeGreaterThan(0);
        // A tap shows the line in full above the message box.
        if (messageMetaShow === "hover") await answer.locator(".ga-content p").first().tap({ position: { x: 4, y: 4 } });
        const meta = answer.locator(".ga-meta");
        await expect(meta).toHaveCSS("opacity", "1");
        const line = await meta.boundingBox();
        expect(line.y + line.height).toBeLessThanOrEqual(body.y + body.height);
        expect(await leftUnder(page)).toBe(0);
      });
    }
  }
}

test("a visitor who scrolls up while an answer is written stays where they are once it is written", async ({ page }) => {
  await page.setViewportSize({ width: 412, height: 700 });
  await streamedAnswer(page, ANSWER);
  await page.goto(`/demo?widget=${seed().widgetId}`);
  await page.getByRole("button", { name: "Virtual assistant" }).click();
  await page.evaluate(() => (window.__gaHold = true));
  await send(page, QUESTION);
  await page.waitForFunction(() => window.__gaWritten === true);
  const answer = page.locator(".ga-msg-assistant").last();
  await expect(answer.locator(".ga-content")).toContainText("Paragraph 2");
  // The view stopped with the question at its top; the answer goes on under it.
  const body = page.locator(".ga-body");
  const scrollTop = () => body.evaluate((b) => b.scrollTop);
  await expect.poll(() => leftUnder(page)).toBeGreaterThan(0);
  const stopped = await scrollTop();
  // The visitor goes back up a little, to the question.
  const box = await body.boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.wheel(0, -120);
  await expect.poll(scrollTop).toBeLessThan(stopped);
  let read = await scrollTop();
  await expect.poll(async () => read === (read = await scrollTop())).toBe(true);
  // The answer is written, its buttons and quick replies come: the view stays where the visitor put it.
  await page.evaluate(() => (window.__gaHold = false));
  await expect(answer.locator(".ga-followup")).toHaveCount(3);
  // The run's end too (two frames for the widget to draw what came).
  await page.waitForFunction(() => window.__gaSent === true);
  await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
  expect(await scrollTop()).toBe(read);
  expect(await leftUnder(page)).toBeGreaterThan(0);
});

// While it is written the view stops with the question at its top; once written the answer does not move, its end still
// under the view: the visitor reads it from its start (a long answer, a phone with large text, a common phone; an answer
// that fits the view alone, with a long question).
for (const [width, height, question, words] of [
  [312, 675, SHORTER_QUESTION, LONG_ANSWER],
  [412, 700, SHORTER_QUESTION, LONG_ANSWER],
  [412, 700, QUESTION, ANSWER],
]) {
  test(`an answer written past its question's place does not move once written (${width}×${height}, ${words.length} letters)`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await streamedAnswer(page, words);
    await page.goto(`/demo?widget=${seed().widgetId}`);
    await page.getByRole("button", { name: "Virtual assistant" }).click();
    await heldAnswer(page, question, words);
    await expect.poll(() => leftUnder(page)).toBeGreaterThan(0);
    const stopped = await settledScroll(page);
    expect(stopped).toBeGreaterThan(0);
    await endAnswer(page);
    expect(await page.locator(".ga-body").evaluate((b) => b.scrollTop)).toBe(stopped);
    expect(await leftUnder(page)).toBeGreaterThan(0);
  });
}

test("the view grown while an answer is written (the keyboard closed): once written, its end comes into view", async ({ page }) => {
  await page.setViewportSize({ width: 412, height: 700 });
  await streamedAnswer(page, ANSWER);
  await page.goto(`/demo?widget=${seed().widgetId}`);
  await page.getByRole("button", { name: "Virtual assistant" }).click();
  await heldAnswer(page, QUESTION, ANSWER);
  await expect.poll(() => leftUnder(page)).toBeGreaterThan(0);
  // Taller: the whole conversation fits, the view is at its end.
  await page.setViewportSize({ width: 412, height: 900 });
  await expect.poll(() => leftUnder(page)).toBe(0);
  await endAnswer(page);
  await expect.poll(() => leftUnder(page)).toBe(0);
  const [body, start] = await Promise.all([page.locator(".ga-body").boundingBox(), page.locator(".ga-msg-assistant").last().boundingBox()]);
  expect(start.y).toBeGreaterThanOrEqual(body.y);
});

// The case of a municipality's site on a narrow phone with large text: the institutional preset at its largest text, in
// Italian (the line reads "Assistente del Comune · IA · 09:31"), 312 px (a 390 px phone at 125 % text).
const MUNICIPALITY = { theme: { preset: "institutional", textSize: "xlarge" }, name: "Assistente del Comune" };
const MUNICIPALITY_REPLIES = ["Come prenoto un appuntamento all'anagrafe?", "Posso fare il cambio di residenza online con lo SPID?", "Quali sono gli orari dell'Ufficio Anagrafe?"];
const IT = { locale: "it" };

test("on a narrow phone with large text, the line beside the icons shows no stub of the name: «IA · time», the name read out whole", async ({ page }) => {
  await page.setViewportSize({ width: 312, height: 675 });
  const answer = await answerWithReplies(page, MUNICIPALITY, IT);
  const seen = await lineSeen(answer);
  expect(seen.text).toMatch(/^IA · \d{2}:\d{2}$/);
  // A tap shows it as it is laid out.
  await answer.locator(".ga-content p").first().tap({ position: { x: 4, y: 4 } });
  await expect(answer.locator(".ga-meta")).toHaveCSS("opacity", "1");
  expect(await lineSeen(answer)).toEqual(seen);
  expectInOrder(await partsOf(answer));
  expect(await answer.locator(":scope > .ga-sr").first().textContent()).toBe("Assistente del Comune:");
  // The name left out cannot be brought into view (find-in-page, a screen reader moving there): the line stays as it is.
  await answer.locator(".ga-meta b").evaluate((b) => b.scrollIntoView());
  expect(await answer.locator(".ga-meta").evaluate((m) => m.scrollTop)).toBe(0);
  expect(await lineSeen(answer)).toEqual(seen);
  // Where the name fits, it stays (a large phone, the same text; on a common one it fits or not by a few pixels, as the
  // default font goes).
  await page.setViewportSize({ width: 480, height: 700 });
  await expect.poll(async () => (await lineSeen(answer)).text).toMatch(/^Assistente del Comune · IA · \d{2}:\d{2}$/);
});

// Whole or not at all, decided by the room alone: every width from a small phone to a wide one, in Italian (24-hour
// time) and English (12-hour), each mode; with rating as text the copy button stays on the line's row. Rating as text
// in English with large text: at the default size its line and copy button fit even a 240 px phone.
const IT_LINE = { locale: "it", name: "Assistente del Comune", tag: "IA", time: "\\d{2}:\\d{2}" };
const EN_LINE = { locale: "en", name: "Town Hall Assistant", tag: "AI", time: "\\d{1,2}:\\d{2}\\s[AP]M" };
const SWEEP = [
  { label: "it, institutional, large text", ...IT_LINE, settings: MUNICIPALITY, feedbackStyle: "icons", messageMetaShow: "hover" },
  { label: "it, institutional, large text", ...IT_LINE, settings: MUNICIPALITY, feedbackStyle: "text", messageMetaShow: "always" },
  { label: "en", ...EN_LINE, settings: { name: EN_LINE.name }, feedbackStyle: "icons", messageMetaShow: "hover" },
  { label: "en, institutional, large text", ...EN_LINE, settings: { ...MUNICIPALITY, name: EN_LINE.name }, feedbackStyle: "text", messageMetaShow: "always" },
];
for (const { label, locale, settings, name, tag, time, feedbackStyle, messageMetaShow } of SWEEP) {
  test(`the name in the line under an answer shows whole or not at all, at every width (${label}, ${feedbackStyle}, ${messageMetaShow})`, async ({ page }) => {
    await page.setViewportSize({ width: 312, height: 675 });
    const theme = { ...settings.theme, feedbackStyle, messageMetaShow };
    const answer = await answerWithReplies(page, { ...settings, theme }, { locale });
    const line = new RegExp(`^(${name} · )?${tag} · ${time}$`);
    const seen = new Set();
    for (let width = 240; width <= 480; width += 8) {
      await page.setViewportSize({ width, height: 675 });
      await frames(page);
      const at = await lineSeen(answer);
      expect(at.cut, `${width} px`).toBe(false);
      expect(at.text, `${width} px`).toMatch(line);
      expect(at.gap, `${width} px`).toBeLessThan(7);
      expect(at.overlap, `${width} px`).toBe(false);
      seen.add(at.text.startsWith(name));
      if (feedbackStyle === "text") await expectTextRating(answer, { named: at.text.startsWith(name) });
    }
    // Both: the name where it fits, "IA · 10:49" where it does not.
    expect([...seen].sort()).toEqual([false, true]);
  });
}

// The AI tag and the time are one part, never cut, at every width: also with a date in the time, in Arabic and with
// the browser's text at 200 %. Where they do not fit beside the icons, the line goes under them; only where even the
// whole line is narrower than they are (text at 200 % in a narrow column, in a wide font) they wrap inside it, the
// time onto the next line, within the answer and with nothing to scroll sideways.
const STAMP_SWEEP = [
  { label: "en, the day before, text at 200 %", locale: "en", settings: { name: "Town Hall Assistant" }, text: 2 },
  { label: "ar, the day before", locale: "ar", settings: { name: "مساعد البلدية" }, text: 1 },
  { label: "it, institutional, large text, the day before", locale: "it", settings: MUNICIPALITY, text: 1 },
];
for (const { label, locale, settings, text } of STAMP_SWEEP) {
  test(`the AI tag and the time stay together and whole under an answer, at every width (${label})`, async ({ page, context }) => {
    if (text !== 1) await (await context.newCDPSession(page)).send("Page.setFontSizes", { fontSizes: { standard: 16 * text, fixed: 13 * text } });
    await page.setViewportSize({ width: 312, height: 675 });
    const answer = await answerWithReplies(page, settings, { locale, daysAgo: 1 });
    const stampSeen = () =>
      answer.evaluate((a) => {
        const line = a.querySelector(".ga-meta");
        const stamp = line.querySelector(".ga-stamp");
        const body = a.closest(".ga-body");
        const [l, s, msg] = [line, stamp, a].map((e) => e.getBoundingClientRect());
        const inside = (r, box) => r.top >= box.top - 0.5 && r.bottom <= box.bottom + 0.5 && r.left >= box.left - 0.5 && r.right <= box.right + 0.5;
        // Its width on one line: it wraps only where the whole line is narrower than that.
        stamp.style.maxWidth = "none";
        const oneLine = stamp.getBoundingClientRect().width;
        stamp.style.maxWidth = "";
        const wrapped = s.height > parseFloat(getComputedStyle(line).lineHeight) * 1.5;
        return {
          parts: [...stamp.children].map((e) => e.className || e.tagName),
          // In its line, within the answer's width, nothing to scroll sideways, and on one line where the line has the room.
          shown: inside(s, l) && s.left >= msg.left - 0.5 && s.right <= msg.right + 0.5 && body.scrollWidth <= body.clientWidth,
          oneLine: !wrapped || oneLine > l.width + 0.5,
          time: !!stamp.querySelector("time")?.textContent.trim(),
        };
      });
    for (let width = 240; width <= 480; width += 8) {
      await page.setViewportSize({ width, height: 675 });
      await frames(page);
      expect(await stampSeen(), `${width} px`).toEqual({ parts: ["ga-ai", "SPAN", "TIME"], shown: true, oneLine: true, time: true });
      const at = await lineSeen(answer);
      expect(at.cut, `${width} px`).toBe(false);
      expect(at.overlap, `${width} px`).toBe(false);
    }
  });
}

/**
 * Lays the widget out as a browser without overflow:clip does (Safari 15): every overflow:clip read as hidden, the rules
 * under @supports not (overflow:clip) in force.
 */
const withoutClip = (answer) =>
  answer.evaluate((a) => {
    const root = a.getRootNode();
    for (const sheet of [...root.styleSheets, ...(root.adoptedStyleSheets ?? [])]) {
      for (let i = sheet.cssRules.length - 1; i >= 0; i--) {
        const rule = sheet.cssRules[i];
        if (rule instanceof CSSSupportsRule && /overflow:\s*clip/.test(rule.conditionText)) {
          const inner = [...rule.cssRules].map((r) => r.cssText);
          sheet.deleteRule(i);
          if (/^not/.test(rule.conditionText.trim())) inner.reverse().forEach((text) => sheet.insertRule(text, i));
        } else if (rule instanceof CSSStyleRule && rule.style.overflow === "clip") rule.style.overflow = "hidden";
      }
    }
  });

for (const [clip, messageMetaShow] of [[true, "hover"], [false, "hover"], [false, "always"]]) {
  test(`a long unbroken assistant name and a date in the time at 200 % text never run past the answer (${clip ? "overflow:clip" : "without overflow:clip"}, ${messageMetaShow})`, async ({ page, context }) => {
    await (await context.newCDPSession(page)).send("Page.setFontSizes", { fontSizes: { standard: 32, fixed: 26 } });
    await page.setViewportSize({ width: 312, height: 675 });
    const answer = await answerWithReplies(page, { name: "Assistentevirtualedelcomunediesempiodivaldoria", theme: { messageMetaShow } }, { daysAgo: 1 });
    if (!clip) await withoutClip(answer);
    for (const width of [240, 280, 320, 400]) {
      await page.setViewportSize({ width, height: 675 });
      await frames(page);
      const seen = await answer.evaluate((a) => {
        const line = a.querySelector(".ga-meta");
        const [l, s, msg] = [line, line.querySelector(".ga-stamp"), a].map((e) => e.getBoundingClientRect());
        const body = a.closest(".ga-body");
        return {
          clip: getComputedStyle(line).overflowX,
          inside: l.left >= msg.left - 0.5 && l.right <= msg.right + 0.5 && s.left >= msg.left - 0.5 && s.right <= msg.right + 0.5,
          scroll: body.scrollWidth > body.clientWidth,
          time: s.top >= l.top - 0.5 && s.bottom <= l.bottom + 0.5,
        };
      });
      expect(seen, `${width} px`).toEqual({ clip: clip ? "clip" : "hidden", inside: true, scroll: false, time: true });
    }
  });
}

// A person on the team: their dot and their name stay under their reply, the name cut with "…" where it is long (whole
// on hover), never "· 11:39" alone.
const PERSON = "Maria Cristina dell'Ufficio Relazioni con il Pubblico";
/** A reply by a person on the team named `name` after the visitor's question, the conversation `daysAgo` days back. */
async function personReply(page, { locale = "it", name = PERSON, daysAgo = 0 } = {}) {
  const { widgetId } = seed();
  const names = BUTTONS[locale];
  await withSettings(page, { ...MUNICIPALITY, theme: { ...MUNICIPALITY.theme, resumeConversation: "ask" } });
  await page.goto(`/demo?widget=${widgetId}&locale=${locale}`);
  const launcher = page.getByRole("button", { name: names.launcher });
  await launcher.click();
  await ask(page, ["How do I add the assistant to my website?"]);
  const id = await page.evaluate((w) => localStorage.getItem(`m-ai-a:${w}:conversation`), widgetId);
  await withTestDatabase(async (sql) => {
    await sql`INSERT INTO messages (id, tenant_id, conversation_id, role, content, status, author_name)
      SELECT ${`msg_e2eperson${Date.now()}`}, tenant_id, conversation_id, 'assistant', 'Buongiorno, la aiuto io.', 'complete', ${name}
      FROM messages WHERE conversation_id = ${id} ORDER BY created_at DESC LIMIT 1`;
    if (daysAgo) await sql`UPDATE messages SET created_at = created_at - make_interval(days => ${daysAgo}) WHERE conversation_id = ${id}`;
  });
  await page.getByRole("button", { name: names.close }).first().click();
  await launcher.click();
  await page.getByRole("button", { name: names.resume, exact: true }).click();
  const reply = page.locator(".ga-msg-person").last();
  await expect(reply).toContainText("Buongiorno, la aiuto io.");
  return reply;
}
/** The dot, the name (more than 40 px of it) and the time in the line, the line within the reply, nothing to scroll sideways. */
const personSeen = (reply) =>
  reply.locator(".ga-meta").evaluate((line) => {
    const box = line.getBoundingClientRect();
    const inLine = (e) => {
      const r = e.getBoundingClientRect();
      return r.width > 0 && r.top >= box.top - 0.5 && r.bottom <= box.bottom + 0.5 && r.left >= box.left - 0.5 && r.right <= box.right + 0.5;
    };
    const b = line.querySelector("b");
    const msg = line.closest(".ga-msg").getBoundingClientRect();
    const body = line.closest(".ga-body");
    return {
      dot: inLine(line.querySelector(".ga-author-dot")),
      name: inLine(b) && b.getBoundingClientRect().width > 40,
      cut: b.scrollWidth > b.clientWidth,
      time: inLine(line.querySelector("time")),
      inside: box.left >= msg.left - 0.5 && box.right <= msg.right + 0.5 && body.scrollWidth <= body.clientWidth,
    };
  });

test("under a reply by a person on the team with a long name, their dot and name stay, cut where long, whole on hover", async ({ page }) => {
  await page.setViewportSize({ width: 312, height: 675 });
  const reply = await personReply(page);
  expect(await personSeen(reply)).toEqual({ dot: true, name: true, cut: true, time: true, inside: true });
  await reply.locator(".ga-meta b").hover();
  await expect(reply.locator(".ga-meta b")).toHaveAttribute("title", PERSON);
  expect(await reply.locator(":scope > .ga-sr").first().textContent()).toBe(`${PERSON}:`);
  // Where it fits, whole: the panel made wider (Espandi) on a wide window, where the name and the time take less than
  // the line (measured, whatever the font).
  await page.setViewportSize({ width: 1280, height: 760 });
  await page.getByRole("button", { name: "Espandi" }).click();
  await expect
    .poll(() => reply.locator(".ga-meta").evaluate((line) => line.querySelector("b").scrollWidth + line.querySelector(".ga-stamp").offsetWidth + 40 < line.clientWidth))
    .toBe(true);
  await expect.poll(async () => (await personSeen(reply)).cut).toBe(false);
  expect(await personSeen(reply)).toEqual({ dot: true, name: true, cut: false, time: true, inside: true });
});

// With the browser's text at 200 % in a narrow column and a date in the time, the name keeps about six letters with its
// dot and the time goes onto the next line, in both directions.
for (const locale of ["it", "ar"]) {
  test(`under a person's reply the day before, with text at 200 % at 240 px, the dot, the name and the time all stay (${locale})`, async ({ page, context }) => {
    await (await context.newCDPSession(page)).send("Page.setFontSizes", { fontSizes: { standard: 32, fixed: 26 } });
    await page.setViewportSize({ width: 312, height: 675 });
    const reply = await personReply(page, { locale, daysAgo: 1 });
    await page.setViewportSize({ width: 240, height: 675 });
    await frames(page);
    await reply.locator(".ga-meta").scrollIntoViewIfNeeded();
    expect(await personSeen(reply)).toEqual({ dot: true, name: true, cut: true, time: true, inside: true });
  });
}

// The header's buttons on a touch screen: each its own box, 44 px high and 44 px wide (36 px on a narrow phone with
// large text), none over its neighbour: a touch anywhere in one reaches that one.
for (const [width, wide] of [
  [412, 44],
  [312, 36],
]) {
  test(`the header's buttons each answer a touch in a box of their own, ${wide} × 44 px at ${width} px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    await answerWithReplies(page, MUNICIPALITY, IT);
    const boxes = await page.locator(".ga-header").evaluate((header) => {
      const root = header.getRootNode();
      return [...header.querySelectorAll("button")]
        .filter((b) => b.getClientRects().length)
        .map((b) => {
          const r = b.getBoundingClientRect();
          // Every point of the box, 2 px in from its edges, reaches this button and no other.
          const own = [];
          for (let x = r.left + 2; x <= r.right - 2; x += 2) for (const y of [r.top + 2, r.top + r.height / 2, r.bottom - 2]) own.push(root.elementFromPoint(x, y)?.closest("button") === b);
          return { label: b.getAttribute("aria-label"), left: r.left, right: r.right, width: Math.round(r.width), height: Math.round(r.height), own: own.every(Boolean) };
        });
    });
    expect(boxes.length).toBeGreaterThanOrEqual(3);
    for (const b of boxes) expect(b, b.label).toMatchObject({ width: wide, height: 44, own: true });
    for (let i = 1; i < boxes.length; i++) expect(boxes[i].left).toBeGreaterThanOrEqual(boxes[i - 1].right - 0.5);
  });
}

// The institutional header on a phone with text at 125 % (390 px seen as 312 px): the buttons close together, the
// picture's ring and the name a size smaller, so the name has the room for two lines (at least 140 px, the header's
// alone, whatever the font) and is never cut where two lines hold it. History has no person or expand button: its title
// on one line.
test("on a phone with large text the institutional header gives the assistant's name two lines; History's title one line", async ({ page }) => {
  await page.setViewportSize({ width: 312, height: 675 });
  await openWithHeader(page, { name: "Assistente del Comune di Valdoria", theme: { preset: "institutional" } });
  const name = await titleSeen(page);
  expect(name.room).toBeGreaterThanOrEqual(140);
  if (name.needs <= 2) expect(name).toMatchObject({ shown: name.needs, cut: false });
  const buttons = await openHistory(page);
  expect(buttons).not.toContain("Parla con un operatore");
  expect(buttons).not.toContain("Espandi");
  expect(await titleSeen(page)).toMatchObject({ needs: 1, shown: 1, cut: false });
});

// The "More" menu as wide as its longest item (Nuova conversazione on one line), within the room left of its button on
// a phone; the round button to the newest content at the conversation's end corner, never over the open menu.
for (const preset of ["institutional", "default"]) {
  test(`the menu's items keep one line and the round button keeps out of the open menu (${preset}, 312 px)`, async ({ page }) => {
    await page.setViewportSize({ width: 312, height: 675 });
    await answerWithReplies(page, { theme: preset === "default" ? {} : { preset }, name: "Assistente del Comune" }, IT);
    const toLatest = page.locator(".ga-to-latest");
    await page.locator(".ga-body").evaluate((b) => {
      b.style.scrollBehavior = "auto";
      b.scrollTop = 0;
    });
    await expect(toLatest).toBeVisible();
    const [button, body] = await Promise.all([toLatest.boundingBox(), page.locator(".ga-body").boundingBox()]);
    expect(button.x + button.width).toBeGreaterThan(body.x + body.width - 24);
    await page.locator(".ga-header [aria-haspopup=menu]").click();
    await expect(page.locator(".ga-menu")).toBeVisible();
    await expect(toLatest).toBeHidden();
    const menu = await menuSeen(page);
    expect(menu.width).toBe(312 - 64);
    for (const [item, oneLine] of menu.items) expect(oneLine, item).toBe(true);
    await page.keyboard.press("Escape");
    await expect(page.locator(".ga-menu")).toBeHidden();
    await expect(toLatest).toBeVisible();
  });
}

// The start screen taller than the panel (the hero's list and links): a shadow at the body's foot says there is more,
// gone at the end.
test("a start screen taller than the panel shows a shadow at its foot until its end", async ({ page }) => {
  await page.setViewportSize({ width: 312, height: 560 });
  await openWithHeader(page, { name: "Assistente del Comune", theme: { preset: "institutional", welcomeStyle: "hero", textSize: "xlarge" } });
  const shadow = () => page.locator(".ga-latest-wrap").evaluate((w) => getComputedStyle(w, "::before").opacity);
  const body = page.locator(".ga-body");
  expect(await body.evaluate((b) => b.scrollHeight - b.clientHeight)).toBeGreaterThan(40);
  await expect.poll(shadow).toBe("1");
  await body.evaluate((b) => {
    b.style.scrollBehavior = "auto";
    b.scrollTop = b.scrollHeight;
  });
  await expect.poll(shadow).toBe("0");
});

// Touch screens: the copy and rating buttons under an answer in 44 px boxes side by side, each its own; a source number
// in the text answers a touch a little above and below its digits too.
test("under an answer the copy and rating buttons answer touches in 44 px boxes of their own; a source number around it", async ({ page }) => {
  await page.setViewportSize({ width: 412, height: 800 });
  const answer = await answerWithReplies(page, { theme: { feedbackStyle: "icons" }, name: "Assistente del Comune" }, IT);
  await answer.locator(".ga-actions").scrollIntoViewIfNeeded();
  const boxes = await answer.locator(".ga-actions").evaluate((row) => {
    const root = row.getRootNode();
    return [...row.querySelectorAll(":scope > button.ga-icon-btn")].map((b) => {
      const r = b.getBoundingClientRect();
      const own = [];
      // Across its middle and down its middle, 2 px in from its edges (a round button answers within its circle).
      const [cx, cy] = [r.left + r.width / 2, r.top + r.height / 2];
      for (let x = r.left + 2; x <= r.right - 2; x += 2) own.push(root.elementFromPoint(x, cy)?.closest("button") === b);
      for (let y = r.top + 2; y <= r.bottom - 2; y += 2) own.push(root.elementFromPoint(cx, y)?.closest("button") === b);
      return { label: b.getAttribute("aria-label"), left: r.left, right: r.right, width: Math.round(r.width), height: Math.round(r.height), own: own.every(Boolean) };
    });
  });
  expect(boxes.length).toBe(3);
  for (const b of boxes) expect(b, b.label).toMatchObject({ width: 44, height: 44, own: true });
  for (let i = 1; i < boxes.length; i++) expect(boxes[i].left).toBeGreaterThanOrEqual(boxes[i - 1].right - 0.5);
  const cite = answer.locator(".ga-cite").first();
  await cite.scrollIntoViewIfNeeded();
  const reach = await cite.evaluate((c) => {
    const r = c.getBoundingClientRect();
    const x = r.left + r.width / 2;
    return [r.top - 4, r.bottom + 4].map((y) => c.getRootNode().elementFromPoint(x, y)?.closest(".ga-cite") === c);
  });
  expect(reach).toEqual([true, true]);
});

test("rating as text shown always, on a narrow phone with large text: the copy button stays beside the line, the name there where both fit", async ({ page }) => {
  await page.setViewportSize({ width: 312, height: 675 });
  const answer = await answerWithReplies(page, { ...MUNICIPALITY, theme: { ...MUNICIPALITY.theme, feedbackStyle: "text", messageMetaShow: "always" } }, IT);
  const expectLine = async (named) => {
    expect((await lineSeen(answer)).text).toMatch(named ? /^Assistente del Comune · IA · \d{2}:\d{2}$/ : /^IA · \d{2}:\d{2}$/);
    await expectTextRating(answer, { named });
  };
  // The row's width, the line's own (its name whole) and the copy button's with the gap before it.
  const { row, line, copy } = await answer.evaluate((a) => {
    const meta = a.querySelector(".ga-meta");
    const whole = meta.cloneNode(true);
    Object.assign(whole.style, { position: "absolute", visibility: "hidden", width: "max-content", height: "auto" });
    meta.after(whole);
    const width = whole.getBoundingClientRect().width;
    whole.remove();
    return { row: a.querySelector(".ga-actions").clientWidth, line: width, copy: a.querySelector(".ga-copy").getBoundingClientRect().width + parseFloat(getComputedStyle(a.querySelector(".ga-copy-row")).columnGap) };
  });
  // At 312 px: the name where the line and the copy button fit the row (whatever the font and the time).
  await expectLine(line + copy <= row);
  // A row where the line alone fits and the line with the copy button does not: halfway between the two. The button
  // stays on the line's row, so the name goes.
  await page.setViewportSize({ width: Math.round(312 - row + line + copy / 2), height: 675 });
  await expect.poll(() => answer.locator(".ga-actions").evaluate((r) => r.clientWidth)).toBeLessThan(line + copy);
  await expect.poll(() => answer.locator(".ga-actions").evaluate((r) => r.clientWidth)).toBeGreaterThan(line);
  await expectLine(false);
  // Where both fit, the name is back.
  await page.setViewportSize({ width: Math.round(312 - row + line + copy + 2), height: 675 });
  await expect.poll(async () => (await lineSeen(answer)).text).toMatch(/^Assistente del Comune · IA/);
  await expectLine(true);
});

test("rating as text on hover, on a narrow phone with large text: the copy button stays beside the line, a long name left out", async ({ page }) => {
  await page.setViewportSize({ width: 312, height: 675 });
  const name = "Assistente virtuale dello Sportello unico per le attività produttive del Comune";
  const answer = await answerWithReplies(page, { name, theme: { ...MUNICIPALITY.theme, feedbackStyle: "text" } }, IT);
  const seen = await lineSeen(answer);
  expect(seen.text).toMatch(/^IA · \d{2}:\d{2}$/);
  expect(seen.cut).toBe(false);
  const [line, copy] = await Promise.all([answer.locator(".ga-meta").boundingBox(), answer.locator(".ga-copy").boundingBox()]);
  expect(Math.abs(line.y + line.height / 2 - (copy.y + copy.height / 2))).toBeLessThan(2);
  expect(line.x + line.width).toBeLessThanOrEqual(copy.x);
});

test("on a narrow phone with large text, quick replies take the room they need: one that wraps takes the whole width, one right edge", async ({ page }) => {
  await page.setViewportSize({ width: 312, height: 675 });
  const answer = await answerWithReplies(page, MUNICIPALITY, { ...IT, replies: MUNICIPALITY_REPLIES });
  const replies = await answer.locator(".ga-followup").evaluateAll((all) =>
    all.map((r) => {
      const s = getComputedStyle(r);
      const inner = r.getBoundingClientRect().height - parseFloat(s.paddingTop) - parseFloat(s.paddingBottom) - parseFloat(s.borderTopWidth) - parseFloat(s.borderBottomWidth);
      return { lines: Math.round(inner / parseFloat(s.lineHeight)), width: r.getBoundingClientRect().width, room: r.parentElement.clientWidth };
    }),
  );
  // Where a reply wraps, it has the whole width (not the 85 % of a wider panel), so each of its lines keeps more words.
  const wrapped = replies.filter((r) => r.lines > 1);
  expect(wrapped.length).toBeGreaterThan(0);
  for (const r of wrapped) expect(r.width).toBeGreaterThan(r.room - 1);
  const { replies: boxes } = await partsOf(answer);
  expect(new Set(boxes.map((r) => r.right)).size).toBe(1);
});

/** Sends a question from the composer. */
async function send(page, question) {
  const input = page.getByRole("textbox").last();
  await input.fill(question);
  await input.press("Enter");
}
