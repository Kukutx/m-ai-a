// The frame's bar at the top on a phone or a narrow window (1.0.55): its button's focus ring and hover, read on the band
// in WCAG's terms (1.4.11: 3:1 for a focus ring and an icon), with a picture of each state for the reviewer.
import { expect } from "./helpers.js";

/** sRGB from OKLab (Björn Ottosson's matrices), each channel 0-255. */
function fromOklab(L, a, b) {
  const [l, m, s] = [L + 0.3963377774 * a + 0.2158037573 * b, L - 0.1055613458 * a - 0.0638541728 * b, L - 0.0894841775 * a - 1.291485548 * b].map((v) => v ** 3);
  const lin = [4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s, -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s, -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s];
  return lin.map((v) => 255 * Math.min(1, Math.max(0, v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055)));
}

/** A computed CSS colour as [r, g, b, a] (0-255, alpha 0-1): rgb(), rgba(), color(srgb …), oklab() or oklch(). */
export function rgba(css) {
  const m = /^(rgba?|color|oklab|oklch)\(([^)]+)\)$/.exec(css);
  if (!m) throw new Error(`a colour this test does not read: ${css}`);
  const parts = m[2].split(/[\s,/]+/).filter(Boolean);
  if (m[1] === "color" && parts.shift() !== "srgb") throw new Error(`a colour this test does not read: ${css}`);
  const p = parts.map((v) => (v === "none" ? 0 : v.endsWith("%") ? parseFloat(v) / 100 : Number(v)));
  const alpha = p[3] ?? 1;
  if (m[1] === "color") return [p[0] * 255, p[1] * 255, p[2] * 255, alpha];
  if (m[1] === "oklab") return [...fromOklab(p[0], p[1], p[2]), alpha];
  if (m[1] === "oklch") return [...fromOklab(p[0], p[1] * Math.cos((p[2] * Math.PI) / 180), p[1] * Math.sin((p[2] * Math.PI) / 180)), alpha];
  return [p[0], p[1], p[2], alpha];
}

/** Waits for the element's transitions (and its icon's) to end, so a state is read as it settles, not halfway. */
const settled = (el) =>
  el.evaluate((node) => Promise.all(node.getAnimations({ subtree: true }).filter((a) => a.effect?.getComputedTiming().iterations !== Infinity).map((a) => a.finished.catch(() => {}))));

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
  await settled(button);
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
  // The whole ring on the bar: none of it above or below (on a touch screen the bar is barely taller than its buttons).
  const fits = await button.evaluate((el) => {
    const s = getComputedStyle(el);
    const out = Math.max(0, parseFloat(s.outlineOffset) + parseFloat(s.outlineWidth));
    const b = el.getBoundingClientRect();
    const bar = el.closest(".mobilebar, .cf-phone-bar").getBoundingClientRect();
    return { top: b.top - out - bar.top, bottom: bar.bottom - (b.bottom + out), barTop: bar.top };
  });
  expect(fits.barTop, `${name}: the bar at the top of the window`).toBeGreaterThanOrEqual(0);
  expect(fits.top, `${name}: the ring below the bar's top edge`).toBeGreaterThanOrEqual(-0.5);
  expect(fits.bottom, `${name}: the ring above the bar's bottom edge`).toBeGreaterThanOrEqual(-0.5);
  const ring = contrast(over(rgba(focused.outline), barColour), barColour);
  await bar.screenshot({ path: testInfo.outputPath(`${name}-focus.png`) });

  await page.evaluate(() => document.activeElement?.blur());
  await button.hover();
  await settled(button);
  const hovered = await read();
  const icon = contrast(over(rgba(hovered.color), barColour), over(rgba(hovered.background), barColour));
  await bar.screenshot({ path: testInfo.outputPath(`${name}-hover.png`) });
  await page.mouse.move(0, 400);
  testInfo.annotations.push({ type: "contrast", description: `${name}: ring ${ring.toFixed(2)}:1, icon on hover ${icon.toFixed(2)}:1, bar ${focused.bar}` });
  expect(ring, `${name}: the focus ring on the bar`).toBeGreaterThanOrEqual(3);
  expect(icon, `${name}: the icon on the hover`).toBeGreaterThanOrEqual(3);
  return { ring, icon };
}
