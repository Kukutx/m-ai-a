/**
 * Pairs that must contrast (WCAG 2.2 AA): text on its background 4.5:1; borders of controls and the focus
 * ring 3:1. Pairs below their ratio today are listed with the ratio measured, as known defects: fixing one
 * changes how the product looks, so it goes through a look review (design §4.5 rules 4 and 5), and the test
 * fails if one gets worse or a new one appears.
 */
import { HOVER_ALPHA } from "./accent.ts";
import { contrast, mix, toHex } from "./color.ts";
import { floatColors, floatContrast, type FloatKind } from "./float.ts";
import { THEME_NAMES, THEMES, themeColors, worstOnGradient, type ThemeName } from "./themes.ts";
import { widgetDark, widgetLight, widgetProfiles, type ProfileName } from "./widget.ts";

export interface Pair {
  fg: string;
  bg: string;
  min: 4.5 | 3;
  /** The surface under `bg` when `bg` is drawn translucent: on hover (HOVER_ALPHA) or at `alpha`. */
  over?: string;
  alpha?: number;
  /** Measured in this scheme only. */
  scheme?: "light" | "dark";
}

const text = (fg: string, bg: string): Pair => ({ fg, bg, min: 4.5 });
const ui = (fg: string, bg: string): Pair => ({ fg, bg, min: 3 });

export const consolePairs: readonly Pair[] = [
  text("foreground", "background"),
  text("foreground", "card"),
  text("card-foreground", "card"),
  text("popover-foreground", "popover"),
  text("heading", "background"),
  text("heading", "card"),
  text("primary-foreground", "primary"),
  // A control filled with the primary under the pointer (a chosen option, a checkbox): `hover:bg-primary-hover`.
  text("primary-foreground", "primary-hover"),
  // The main button's text on each stop of its fill, at rest and under the pointer (the whole gradient: gradientPairs).
  text("button-foreground", "button-from"),
  text("button-foreground", "button-via"),
  text("button-foreground", "button-to"),
  text("button-foreground", "button-hover-from"),
  text("button-foreground", "button-hover-via"),
  text("button-foreground", "button-hover-to"),
  // The main button and a switch that is on stand apart from the card and the page they sit on.
  ui("button-from", "card"),
  ui("button-via", "card"),
  ui("button-to", "card"),
  ui("button-from", "background"),
  ui("button-via", "background"),
  ui("button-to", "background"),
  text("secondary-foreground", "secondary"),
  text("muted-foreground", "background"),
  text("muted-foreground", "card"),
  text("muted-foreground", "muted"),
  text("muted-foreground", "sidebar"),
  // Hints inside a field, and the placeholder of an empty one.
  text("muted-foreground", "field"),
  text("placeholder", "field"),
  text("foreground", "field"),
  text("accent-foreground", "accent"),
  text("primary", "background"),
  text("primary", "card"),
  // Links and icons in the primary on a tinted well (an assistant's message, an icon's circle).
  text("primary", "accent"),
  text("destructive", "background"),
  text("destructive", "card"),
  // A destructive button or badge: solid, and under the pointer.
  text("destructive-foreground", "destructive"),
  text("destructive-foreground", "destructive-hover"),
  // An error's message on its soft surface (an alert).
  text("destructive", "destructive-soft"),
  // State colours as text on the page and on cards (a delta, a note), besides their own soft surfaces below.
  text("success", "card"),
  text("success", "background"),
  text("warning", "card"),
  text("warning", "background"),
  text("attention", "card"),
  text("attention", "background"),
  text("sidebar-foreground", "sidebar"),
  text("sidebar-accent-foreground", "sidebar-accent"),
  text("sidebar-primary-foreground", "sidebar-primary"),
  // The chosen menu entry: its text in the primary on both ends of its tint, and a hovered entry.
  text("sidebar-primary", "tint-from"),
  text("sidebar-primary", "tint-to"),
  text("sidebar-primary", "sidebar-accent"),
  text("sidebar-primary", "sidebar"),
  // Status labels on their soft surface; a neutral one is muted-foreground on muted.
  text("success", "success-soft"),
  text("warning", "warning-soft"),
  text("attention", "attention-soft"),
  text("count-foreground", "count"),
  // A chosen segment is a card with a primary border on the track; the others are text on the track.
  text("foreground", "track"),
  ui("primary", "track"),
  ui("input", "background"),
  ui("input", "card"),
  ui("input", "field"),
  ui("ring", "background"),
  ui("ring", "card"),
  ui("sidebar-ring", "sidebar"),
  // Chart lines and segments, and the parts of a chart that carry meaning (WCAG 1.4.11).
  ui("chart-1", "card"),
  ui("chart-2", "card"),
  ui("chart-3", "card"),
];

/** A row's icon under the pointer, with the focus or its menu open: on its own colour at 12 % (Button, `action`). */
const ROW_ICON = 0.12;
export const rowIconPairs: readonly Pair[] = [
  { ...ui("primary", "primary"), over: "card", alpha: ROW_ICON },
  { ...ui("destructive", "destructive"), over: "card", alpha: ROW_ICON },
];

/** What is written on a floating surface (float.ts); on the entry with the focus, the icon before its word, and a delete. */
export const floatTexts: readonly { fg: string; kind: FloatKind }[] = [
  { fg: "popover-foreground", kind: "tooltip" },
  { fg: "popover-foreground", kind: "menu" },
  { fg: "popover-muted", kind: "menu" },
  { fg: "popover-destructive", kind: "menu" },
];
export const floatPairs: readonly Pair[] = [ui("popover-muted", "accent"), text("popover-destructive", "destructive-soft")];

/** Text on a gradient, measured at its worst point (themes.ts, worstOnGradient). */
export interface GradientPair {
  fg: string;
  stops: readonly [string, string, string];
  /** Where the middle stop sits, in percent; the theme's when not given (0: a two-stop gradient, from the first). */
  via?: number;
}

export const gradientPairs: readonly GradientPair[] = [
  { fg: "button-foreground", stops: ["button-from", "button-via", "button-to"] },
  { fg: "button-foreground", stops: ["button-hover-from", "button-hover-via", "button-hover-to"] },
  // The chosen menu entry's text on its tint (--tint-fill: from one stop to the other).
  { fg: "sidebar-primary", stops: ["tint-from", "tint-from", "tint-to"], via: 0 },
];

export const widgetPairs: readonly Pair[] = [
  text("--ga-fg", "--ga-bg"),
  text("--ga-muted", "--ga-bg"),
  text("--ga-faint", "--ga-bg"),
  text("--ga-fg", "--ga-surface"),
  text("--ga-accent-text", "--ga-accent"),
  text("--ga-accent-link", "--ga-bg"),
  text("--ga-danger", "--ga-bg"),
  ui("--ga-focus", "--ga-bg"),
  // The border of the question field (a control).
  ui("--ga-border", "--ga-bg"),
];

/** Known defects: `surface/profile/scheme fg|bg` → the ratio measured on 2026-12-14. */
export const knownBelow: Readonly<Record<string, number>> = {
  "widget/default/light --ga-border|--ga-bg": 1.24,
  "widget/default/dark --ga-border|--ga-bg": 1.3,
  "widget/institutional/light --ga-border|--ga-bg": 1.39,
  "widget/institutional/dark --ga-border|--ga-bg": 1.63,
  "widget/minimal/light --ga-border|--ga-bg": 1.24,
  "widget/minimal/dark --ga-border|--ga-bg": 1.3,
  "widget/rounded/light --ga-border|--ga-bg": 1.24,
  "widget/rounded/dark --ga-border|--ga-bg": 1.3,
  "widget/mascot/light --ga-border|--ga-bg": 1.24,
  "widget/mascot/dark --ga-border|--ga-bg": 1.3,
};

/**
 * Worked out when the widget's theme is applied, from the colours then in effect (theme.ts): in dark the stored
 * default is never shown, so it is measured in light only.
 */
const COMPUTED = "--ga-accent-link";
const viaComputed = (map: Readonly<Record<string, string>>, name: string) => name === COMPUTED || (map[name] ?? "").includes(`var(${COMPUTED})`);

/** Follows `var(--x)` references inside one map; undefined when the value is not a plain colour. */
export function resolveColor(map: Readonly<Record<string, string>>, name: string, depth = 0): string | undefined {
  const v = map[name];
  if (v === undefined || depth > 8) return undefined;
  const ref = /^var\((--[a-z0-9-]+)\)$/.exec(v.trim());
  if (ref) return resolveColor(map, ref[1]!, depth + 1);
  return toHex(v);
}

export interface Measured extends Pair {
  key: string;
  ratio: number;
}

const round2 = (n: number) => Math.floor(n * 100) / 100;

function measure(prefix: string, map: Readonly<Record<string, string>>, pairs: readonly Pair[]): Measured[] {
  const out: Measured[] = [];
  for (const p of pairs) {
    if (prefix.endsWith("/dark") && viaComputed(map, p.fg)) continue;
    if (p.scheme && !prefix.endsWith(`/${p.scheme}`)) continue;
    const fg = resolveColor(map, p.fg);
    const solid = resolveColor(map, p.bg);
    const under = p.over ? resolveColor(map, p.over) : undefined;
    const alpha = p.alpha ?? HOVER_ALPHA;
    const bg = solid && p.over ? (under ? mix(solid, under, alpha) : undefined) : solid;
    if (!fg || !bg) continue; // translucent or computed values are not measured here
    const key = `${prefix} ${p.fg}|${p.bg}${p.over ? `@${p.alpha ?? "hover"}/${p.over}` : ""}`;
    out.push({ ...p, key, ratio: round2(contrast(fg, bg)) });
  }
  return out;
}

/** Text on each gradient of a theme's colours (worked out from `accent` when given), at its worst point. */
export function measureGradients(prefix: string, map: Readonly<Record<string, string>>, viaAt: number): Measured[] {
  return gradientPairs.map((g) => {
    const [a, b, c] = g.stops.map((s) => map[s]!) as [string, string, string];
    return { fg: g.fg, bg: g.stops.join(">"), min: 4.5, key: `${prefix} ${g.fg}|${g.stops.join(">")}`, ratio: round2(worstOnGradient(map[g.fg]!, a, b, c, g.via ?? viaAt)) };
  });
}

/** Every console pair of one theme and scheme, with an organisation's colour in the accent's place when given. */
export function measureTheme(name: ThemeName, scheme: "light" | "dark", accent?: string): Measured[] {
  const prefix = `console/${name}/${scheme}${accent ? `/${accent}` : ""}`;
  const map: Record<string, string> = { ...themeColors(name, scheme, accent), ...floatColors(name, scheme) };
  const onFloat = floatTexts.map(({ fg, kind }): Measured => ({ fg, bg: "popover", min: 4.5, key: `${prefix} ${fg}|${kind}`, ratio: round2(floatContrast(map[fg]!, map["popover"]!, kind, scheme)) }));
  return [
    ...measure(prefix, map, [...consolePairs, ...rowIconPairs, ...floatPairs]),
    ...measureGradients(prefix, map, THEMES[name].gradient?.via ?? 50),
    ...onFloat,
  ];
}

/** Every pair of every surface, theme, profile and scheme, measured. */
export function measureAll(): Measured[] {
  const out: Measured[] = [];
  for (const name of THEME_NAMES) for (const scheme of ["light", "dark"] as const) out.push(...measureTheme(name, scheme));
  for (const name of Object.keys(widgetProfiles) as ProfileName[]) {
    const p = widgetProfiles[name];
    const light = { ...widgetLight, ...p.light };
    // Dark: defaults, dark defaults, then the profile's light and dark values (the widget's cascade).
    const dark = { ...widgetLight, ...widgetDark, ...p.light, ...p.dark };
    out.push(...measure(`widget/${name}/light`, light, widgetPairs));
    out.push(...measure(`widget/${name}/dark`, dark, widgetPairs));
  }
  return out;
}
