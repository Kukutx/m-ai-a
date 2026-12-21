// A list's footnote on a wide screen (1.0.55): the line above it goes across the card, as a divider does, while its
// text keeps the reading width (66 characters, from 1600 px), not a line that stops in the middle of the card.
import { expect, openPage, signInAs, test } from "./helpers.js";

for (const width of [1920, 2576]) {
  test(`the owner-only footnote's line spans its card at ${width} px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 1000 });
    await signInAs(page, "admin");
    for (const view of ["assistants", "widgets"]) {
      await openPage(page, view);
      const note = page.locator("main .card .owner-note").first();
      await expect(note).toBeVisible();
      const m = await note.evaluate((p) => {
        const card = p.closest(".card");
        const c = getComputedStyle(card);
        const inner = card.getBoundingClientRect().width - parseFloat(c.paddingLeft) - parseFloat(c.paddingRight) - parseFloat(c.borderLeftWidth) - parseFloat(c.borderRightWidth);
        const s = getComputedStyle(p);
        const probe = document.createElement("span");
        probe.style.cssText = "display:inline-block;width:66ch";
        p.append(probe);
        const reading = probe.getBoundingClientRect().width;
        probe.remove();
        return { line: p.getBoundingClientRect().width, inner, words: p.clientWidth - parseFloat(s.paddingLeft) - parseFloat(s.paddingRight), reading };
      });
      expect(Math.abs(m.line - m.inner), `${view}: line ${m.line} px, card ${m.inner} px`).toBeLessThanOrEqual(1);
      expect(m.words, `${view}: words ${m.words} px, reading width ${m.reading} px`).toBeLessThanOrEqual(m.reading + 1);
    }
  });
}
