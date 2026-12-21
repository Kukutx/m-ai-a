// The frame's bar at the top on a phone or a narrow window (1.0.55): its button's focus ring and hover, read on the band
// in WCAG's terms (1.4.11: 3:1 for a focus ring and an icon), with a picture of each state for the reviewer.
import { expect } from "./helpers.js";

/** A computed CSS colour as [r, g, b, a] (0-255, alpha 0-1): rgb(), rgba() or color(srgb …). */
export function rgba(css) {
  let m = /^rgba?\(([^)]+)\)$/.exec(css);
  if (m) {
    const p = m[1].split(/[\s,/]+/).filter(Boolean).map(Number);
    return [p[0], p[1], p[2], p[3] ?? 1];
  }
  m = /^color\(srgb ([^)]+)\)$/.exec(css);
  if (m) {
    const p = m[1].split(/[\s/]+/).filter(Boolean).map(Number);
    return [p[0] * 255, p[1] * 255, p[2] * 255, p[3] ?? 1];
  }
  throw new Error(`a colour this test does not read: ${css}`);
}

/** `top` painted over the opaque `bottom`. */
const over = (top, bottom) => [...[0, 1, 2].map((i) => top[i] * top[3] + bottom[i] * (1 - top[3])), 1];
const luminance = (c) => {
  const lin = (v) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4);
  return 0.2126 * lin(c[0]) + 0.7152 * lin(c[1]) + 0.0722 * lin(c[2]);
};
/** WCAG contrast of two opaque colours. */
export const contrast = (a, b) => {
  const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
};

/**
 * Focuses `button` in `bar` by the keyboard (as :focus-visible needs), then hovers it with the focus gone: the ring on
 * the bar and the icon on the hover each read at 3:1 or more. A picture of the bar in each state goes to the test's
 * output (`name`-focus.png, `name`-hover.png). Returns the ratios.
 */
export async function barStates(page, bar, button, testInfo, name) {
  await page.evaluate(() => document.activeElement?.blur());
  for (let i = 0; i < 20 && !(await button.evaluate((el) => el === document.activeElement)); i++) await page.keyboard.press("Tab");
  expect(await button.evaluate((el) => el.matches(":focus-visible")), "the button has the keyboard's focus").toBe(true);
  const read = () =>
    button.evaluate((el) => {
      const s = getComputedStyle(el);
      const bar = el.closest(".mobilebar, .cf-phone-bar");
      return { outline: s.outlineColor, outlineStyle: s.outlineStyle, outlineWidth: parseFloat(s.outlineWidth), background: s.backgroundColor, color: s.color, bar: getComputedStyle(bar).backgroundColor };
    });
  const focused = await read();
  const barColour = rgba(focused.bar);
  expect(focused.outlineStyle, "a ring, not none").not.toBe("none");
  expect(focused.outlineWidth).toBeGreaterThanOrEqual(2);
  const ring = contrast(over(rgba(focused.outline), barColour), barColour);
  await bar.screenshot({ path: testInfo.outputPath(`${name}-focus.png`) });

  await page.evaluate(() => document.activeElement?.blur());
  await button.hover();
  const hovered = await read();
  const icon = contrast(over(rgba(hovered.color), barColour), over(rgba(hovered.background), barColour));
  await bar.screenshot({ path: testInfo.outputPath(`${name}-hover.png`) });
  await page.mouse.move(0, 400);
  testInfo.annotations.push({ type: "contrast", description: `${name}: ring ${ring.toFixed(2)}:1, icon on hover ${icon.toFixed(2)}:1, bar ${focused.bar}` });
  expect(ring, `${name}: the focus ring on the bar`).toBeGreaterThanOrEqual(3);
  expect(icon, `${name}: the icon on the hover`).toBeGreaterThanOrEqual(3);
  return { ring, icon };
}
