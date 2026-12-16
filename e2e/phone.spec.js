import { addOverlays, bilingualWidget, expect, expectAccessible, openPage, seed, signIn, test, title, widgetOnTop } from "./helpers.js";
import { answerWithReplies, expectInOrder, partsOf, questionEnds } from "./answer-parts.js";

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

test("a tap on an answer shows its line right under the words, not under its quick replies; a second tap hides it, a tap on another message moves it", async ({ page }) => {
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
