/**
 * The console's primary colour from an accent: the product's own or an organisation's (Settings, branding).
 * shadcn's components draw `--primary` as text and focus ring on the page, and under `--primary-foreground` in
 * buttons, where hovering shows it at 90 % over the page (`hover:bg-primary/90`). The result is the accent itself
 * when all of these reach WCAG AA (4.5:1), otherwise the closest darker (light pages) or lighter (dark pages)
 * shade that does, so the brand's hue is kept.
 */
import { contrast, contrastText, luminance, mix, toHex } from "./color.ts";

/** How opaque shadcn's buttons draw the primary colour on hover. */
export const HOVER_ALPHA = 0.9;

export interface ConsoleAccent {
  primary: string;
  foreground: string;
}

/**
 * `surfaces`: the colours the primary sits on (page, card); `text`: a fixed text colour for buttons, otherwise
 * white or near-black, whichever reads better; `hoverAlpha`: how opaque a hovered button draws the primary over
 * those surfaces, or null where hovering darkens it instead (the themes' `primary-hover`, themes.ts).
 */
export function consoleAccent(accent: string, surfaces: readonly string[], text?: string, hoverAlpha: number | null = HOVER_ALPHA): ConsoleAccent {
  const hex = toHex(accent);
  const base = surfaces.map((s) => toHex(s)).filter((s): s is string => Boolean(s));
  if (!hex || base.length === 0) return { primary: accent, foreground: text ?? contrastText(accent) };
  const towards = luminance(base[0]!) > 0.5 ? "#000000" : "#ffffff";
  const fits = (c: string, fg: string) =>
    contrast(fg, c) >= 4.5 && base.every((s) => contrast(c, s) >= 4.5 && (hoverAlpha === null || contrast(fg, mix(c, s, hoverAlpha)) >= 4.5));
  for (let w = 1; w >= 0; w -= 0.02) {
    const c = w === 1 ? hex : mix(hex, towards, w);
    const fg = text ?? contrastText(c);
    if (fits(c, fg)) return { primary: c, foreground: fg };
  }
  return { primary: towards, foreground: contrastText(towards) };
}
