/**
 * What floats over the page (a tooltip, a menu): a panel the page shows through a little, blurred, with a thin edge and
 * the theme's large shadow, the same in both consoles. Radix Themes' translucent panels, Fluent's acrylic and Apple's
 * materials are made the same way, and like them it is solid where the person or the browser asks for it (the kit's
 * `float-surface`, packages/ui/src/styles.css). Every value of it is here.
 *
 * What lies behind is not known (a picture, a coloured button, black text), so the filter also evens it out and brings
 * it near the panel's own tone, light or dark, and the text is measured over every colour that can lie there (contrast.ts, FLOAT_BACKDROPS). A colour of
 * the theme that would not read is moved towards the panel's own text (floatColors).
 */
import { contrast, mix } from "./color.ts";
import { THEMES, type Scheme, type ThemeName } from "./themes.ts";

export const FLOAT = {
  /** How much of the panel's colour covers the page, in percent. A tooltip is a few words; a menu is read. */
  share: { tooltip: 66, menu: 80 },
  /** The edge: this share, in percent, of the colour of the controls' border (`input`). */
  edge: 45,
  /** What is done to the page behind it. Drawn in CSS pixels on purpose, as the shadows. */
  blur: 14,
  contrast: 0.4,
  brightness: { light: 1.4, dark: 0.45 },
  saturate: 1.8,
  /** It fades in from a little lower, and is gone at once. */
  enter: "120ms",
  /** A tooltip's wait under the pointer, in ms; none for the neighbour of one just left within `skip`. */
  delay: 400,
  skip: 400,
  /** A tooltip's distance from its button and from the window's edges, in CSS pixels. */
  gap: 6,
  margin: 8,
} as const;

export const floatFilter = (scheme: Scheme): string =>
  `blur(${FLOAT.blur}px) contrast(${FLOAT.contrast}) brightness(${FLOAT.brightness[scheme]}) saturate(${FLOAT.saturate})`;

export type FloatKind = keyof typeof FLOAT.share;

const channels = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255) as [number, number, number];
const clamp = (v: number) => Math.min(1, Math.max(0, v));
const toHexOf = (rgb: readonly number[]) => "#" + rgb.map((v) => Math.round(clamp(v) * 255).toString(16).padStart(2, "0")).join("");

/** `behind` as the filter leaves it (CSS Filter Effects: contrast(), brightness(), the saturate() matrix, on sRGB). */
export function filtered(behind: string, scheme: Scheme): string {
  const [r, g, b] = channels(behind).map((v) => clamp(clamp((v - 0.5) * FLOAT.contrast + 0.5) * FLOAT.brightness[scheme])) as [number, number, number];
  const s = FLOAT.saturate;
  return toHexOf([
    (0.213 + 0.787 * s) * r + (0.715 - 0.715 * s) * g + (0.072 - 0.072 * s) * b,
    (0.213 - 0.213 * s) * r + (0.715 + 0.285 * s) * g + (0.072 - 0.072 * s) * b,
    (0.213 - 0.213 * s) * r + (0.715 - 0.715 * s) * g + (0.072 + 0.928 * s) * b,
  ]);
}

/** The surface's colour over one that fills the page behind it. */
export const floatOver = (panel: string, behind: string, kind: FloatKind, scheme: Scheme): string => mix(panel, filtered(behind, scheme), FLOAT.share[kind] / 100);

/**
 * The colours measured behind it: the corners of the colour space and the points between them. A blur only averages
 * colours, so whatever it makes lies among them.
 */
export const FLOAT_BACKDROPS: readonly string[] = [0, 0.25, 0.5, 0.75, 1].flatMap((r, _i, steps) => steps.flatMap((g) => steps.map((b) => toHexOf([r, g, b]))));

/** The lowest contrast of a text on the surface, whatever is behind it. */
export const floatContrast = (text: string, panel: string, kind: FloatKind, scheme: Scheme): number =>
  Math.min(...FLOAT_BACKDROPS.map((c) => contrast(text, floatOver(panel, c, kind, scheme))));

/** How much of the danger colour stays where the theme's own does not read on the surface. */
const DANGER = 0.78;

/**
 * The colours of a theme that differ on the surface: its quiet text (a second line, a shortcut), as quiet as it can be,
 * and the word of a dangerous entry; and the scheme's filter. As CSS custom properties without their "--".
 */
export function floatColors(name: ThemeName, scheme: Scheme): Record<"popover-muted" | "popover-destructive" | "float-filter", string> {
  const c = THEMES[name][scheme];
  const reads = (text: string) => floatContrast(text, c.popover, "menu", scheme) >= 4.5;
  let quiet = c["muted-foreground"];
  for (let w = 0.95; !reads(quiet) && w > 0; w -= 0.05) quiet = mix(c["muted-foreground"], c["popover-foreground"], w);
  return {
    "popover-muted": quiet,
    "popover-destructive": reads(c.destructive) ? c.destructive : mix(c.destructive, c["popover-foreground"], DANGER),
    "float-filter": floatFilter(scheme),
  };
}

/** The surface's values that do not depend on the theme, as CSS custom properties without their "--". */
export const floatShape: Readonly<Record<string, string>> = {
  "float-tooltip": `${FLOAT.share.tooltip}%`,
  "float-menu": `${FLOAT.share.menu}%`,
  "float-edge": `${FLOAT.edge}%`,
  "float-enter": FLOAT.enter,
};
