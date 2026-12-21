// A field's placeholder is an example, not a value: the regular weight in the theme's placeholder colour, readable on the
// field (AA, 4.5:1) in light and dark. A typed value has the regular weight too (form.css, as Stripe and GOV.UK), so the
// placeholder is never heavier than it and differs from it by its colour.
import { expect, openPage, signIn, test } from "./helpers.js";

test.use({ viewport: { width: 1366, height: 768 } });

/** Each placeholder of the open dialog that does not read as an example, with why. */
const wrong = (page) =>
  page.getByRole("dialog").evaluate((dialog) => {
    const rgb = (color) => {
      const ctx = document.createElement("canvas").getContext("2d");
      ctx.fillStyle = color;
      ctx.fillRect(0, 0, 1, 1);
      return [...ctx.getImageData(0, 0, 1, 1).data].slice(0, 3);
    };
    const lum = (c) => {
      const [r, g, b] = c.map((v) => ((v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    const ratio = (a, b) => (Math.max(lum(a), lum(b)) + 0.05) / (Math.min(lum(a), lum(b)) + 0.05);
    const out = [];
    for (const el of dialog.querySelectorAll("input[placeholder]:placeholder-shown, textarea[placeholder]:placeholder-shown")) {
      if (!el.checkVisibility()) continue;
      const own = getComputedStyle(el);
      const ph = getComputedStyle(el, "::placeholder");
      const name = `«${el.placeholder.slice(0, 30)}»`;
      if (Number(ph.fontWeight) !== 400) out.push(`${name}: weight ${ph.fontWeight}`);
      if (Number(ph.fontWeight) > Number(own.fontWeight)) out.push(`${name}: heavier than a value (${own.fontWeight})`);
      if (rgb(ph.color).join() === rgb(own.color).join()) out.push(`${name}: in a value's colour (${own.color})`);
      const contrast = ratio(rgb(ph.color), rgb(own.backgroundColor));
      if (Number(ph.opacity) < 1 || contrast < 4.5) out.push(`${name}: ${contrast.toFixed(2)}:1 at opacity ${ph.opacity}`);
    }
    return out;
  });

for (const scheme of ["light", "dark"]) {
  test(`placeholders read as examples, in ${scheme}`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: scheme });
    await signIn(page);
    for (const [view, button] of [
      ["actions", "New action"],
      ["playbooks", "New playbook"],
    ]) {
      await openPage(page, view);
      await page.getByRole("button", { name: button }).click();
      await expect(page.getByRole("dialog")).toBeVisible();
      expect((await wrong(page)).map((w) => `${view} ${w}`)).toEqual([]);
      await page.keyboard.press("Escape");
      await expect(page.getByRole("dialog")).toHaveCount(0);
    }
  });
}
