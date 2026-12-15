/**
 * Pairs that must contrast (WCAG 2.2 AA): text on its background 4.5:1; borders of controls and the focus
 * ring 3:1. Pairs below their ratio today are listed with the ratio measured, as known defects: fixing one
 * changes how the product looks, so it goes through a look review (design §4.5 rules 4 and 5), and the test
 * fails if one gets worse or a new one appears.
 */
import { HOVER_ALPHA } from "./accent.ts";
import { contrast, mix, toHex } from "./color.ts";
import { consoleDark, consoleLight } from "./console.ts";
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
const hover = (fg: string, bg: string, over: string): Pair => ({ fg, bg, min: 4.5, over });
const onAlpha = (fg: string, bg: string, over: string, alpha: number, scheme: "light" | "dark"): Pair => ({ fg, bg, min: 4.5, over, alpha, scheme });

export const consolePairs: readonly Pair[] = [
  text("foreground", "background"),
  text("card-foreground", "card"),
  text("popover-foreground", "popover"),
  text("primary-foreground", "primary"),
  // A main button under the pointer (`hover:bg-primary/90`).
  hover("primary-foreground", "primary", "background"),
  hover("primary-foreground", "primary", "card"),
  text("secondary-foreground", "secondary"),
  text("muted-foreground", "background"),
  text("muted-foreground", "card"),
  text("muted-foreground", "muted"),
  text("muted-foreground", "sidebar"),
  text("accent-foreground", "accent"),
  text("primary", "background"),
  text("primary", "card"),
  text("destructive", "background"),
  text("destructive", "card"),
  // The destructive button: solid in light (90 % under the pointer), 60 % in dark (50 % under the pointer).
  { ...text("destructive-foreground", "destructive"), scheme: "light" },
  { ...hover("destructive-foreground", "destructive", "background"), scheme: "light" },
  { ...hover("destructive-foreground", "destructive", "card"), scheme: "light" },
  onAlpha("destructive-foreground", "destructive", "background", 0.6, "dark"),
  onAlpha("destructive-foreground", "destructive", "card", 0.6, "dark"),
  onAlpha("destructive-foreground", "destructive", "background", 0.5, "dark"),
  onAlpha("destructive-foreground", "destructive", "card", 0.5, "dark"),
  text("sidebar-foreground", "sidebar"),
  text("sidebar-accent-foreground", "sidebar-accent"),
  text("sidebar-primary-foreground", "sidebar-primary"),
  ui("input", "background"),
  ui("input", "card"),
  ui("ring", "background"),
  ui("ring", "card"),
  ui("sidebar-ring", "sidebar"),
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

/** Every pair of every surface, profile and scheme, measured. */
export function measureAll(): Measured[] {
  const out: Measured[] = [];
  out.push(...measure("console/default/light", consoleLight, consolePairs));
  out.push(...measure("console/default/dark", consoleDark, consolePairs));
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
