import { addOverlays, bilingualWidget, expect, expectAccessible, openPage, seed, signIn, test, title, widgetOnTop } from "./helpers.js";
import {
  answerWithReplies,
  expectInOrder,
  expectTextRating,
  leftUnder,
  lineSeen,
  partsOf,
  questionEnds,
  scriptedAnswer,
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

// A long question and an answer that together are taller than the conversation's view, the answer alone not.
const QUESTION = Array.from({ length: 6 }, (_, i) => `Point ${i + 1}: how do I change the colours, the button and the texts so that they match my website?`).join(" ");
const ANSWER = Array.from({ length: 3 }, (_, i) => `Paragraph ${i + 1}. Open the console, choose the widget and change its colours, its button and its texts in Appearance; the website shows them at once.`).join("\n\n");

// The answer at once (one part), or as a model writes it (in parts, 80 ms apart): while it is written the view stops with
// the question at its top; once written, what comes under it is followed.
for (const delivery of ["at once", "streamed"]) {
  for (const feedbackStyle of ["icons", "text"]) {
    for (const messageMetaShow of ["hover", "always"]) {
      test(`at the end of the conversation it stays at its end once an answer's buttons and quick replies come (${delivery}, ${feedbackStyle}, ${messageMetaShow})`, async ({ page }) => {
        await page.setViewportSize({ width: 412, height: 700 });
        await withSettings(page, { theme: { messageMetaShow, feedbackStyle } });
        await (delivery === "streamed" ? streamedAnswer : scriptedAnswer)(page, ANSWER);
        await page.goto(`/demo?widget=${seed().widgetId}`);
        await page.getByRole("button", { name: "Virtual assistant" }).click();
        await send(page, QUESTION);
        const answer = page.locator(".ga-msg-assistant").last();
        await expect(answer.locator(".ga-followup")).toHaveCount(3);
        await expect.poll(() => leftUnder(page)).toBe(0);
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
  await expect(answer.locator(".ga-content")).toContainText("Paragraph 3");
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
  // Where the name fits, it stays (a common phone, the same text).
  await page.setViewportSize({ width: 412, height: 700 });
  await expect.poll(async () => (await lineSeen(answer)).text).toMatch(/^Assistente del Comune · IA · \d{2}:\d{2}$/);
});

test("rating as text shown always, on a narrow phone with large text: the line keeps the whole name, the copy button under it where both do not fit", async ({ page }) => {
  await page.setViewportSize({ width: 312, height: 675 });
  const answer = await answerWithReplies(page, { ...MUNICIPALITY, theme: { ...MUNICIPALITY.theme, feedbackStyle: "text", messageMetaShow: "always" } }, IT);
  const expectWhole = async () => {
    const seen = await lineSeen(answer);
    expect(seen.text).toMatch(/^Assistente del Comune · IA · \d{2}:\d{2}$/);
    expect(seen.cut).toBe(false);
    await expectTextRating(answer);
  };
  // The row's width, the line's own (its name whole) and the copy button's with the gap before it.
  const { row, line, copy } = await answer.evaluate((a) => {
    const meta = a.querySelector(".ga-meta");
    const whole = meta.cloneNode(true);
    Object.assign(whole.style, { position: "absolute", visibility: "hidden", width: "max-content", height: "auto" });
    meta.after(whole);
    const width = whole.getBoundingClientRect().width;
    whole.remove();
    return { row: a.querySelector(".ga-actions").clientWidth, line: width, copy: a.querySelector(".ga-copy").getBoundingClientRect().width + 6 };
  });
  // At 312 px the name is whole wherever the line alone fits the row (in the fonts of this machine it does; a wider
  // default font may not hold it at this size).
  if (line <= row) await expectWhole();
  // Then a row where the line alone fits and the line with the copy button does not, whatever the font and the time:
  // halfway between the two.
  await page.setViewportSize({ width: Math.round(312 - row + line + copy / 2), height: 675 });
  await expect.poll(() => answer.locator(".ga-actions").evaluate((r) => r.clientWidth)).toBeLessThan(line + copy);
  await expectWhole();
});

test("rating as text on hover, on a narrow phone with large text: the copy button stays beside the line, a long name cut there", async ({ page }) => {
  await page.setViewportSize({ width: 312, height: 675 });
  const name = "Assistente virtuale dello Sportello unico per le attività produttive del Comune";
  const answer = await answerWithReplies(page, { name, theme: { ...MUNICIPALITY.theme, feedbackStyle: "text" } }, IT);
  const seen = await lineSeen(answer);
  expect(seen.text).toMatch(/^Assistente virtuale .+ · IA · \d{2}:\d{2}$/);
  expect(seen.cut).toBe(true);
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
