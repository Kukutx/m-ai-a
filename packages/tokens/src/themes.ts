/**
 * The consoles' themes as data. A theme is a full set of values: its fixed colours (neutrals, states, charts) light
 * and dark, an accent colour from which the primary colour, the gradients and the tints are worked out, whether the
 * gradient is on, its shape (radius, density), its fonts and its text sizes. Components and pages never hold any of
 * these; they read the CSS variables generated from here (generate.ts), so an installation changes its whole look by
 * choosing another theme (the `console-theme` setting, written on <html> as `data-console-theme`), and a new theme is
 * new data here, not a change to a component.
 *
 * "m-ai-a" is the product's own look (the designer's console of 2026-12-15, with the contrast fixes); "institutional"
 * is a neutral public-administration look: blue, the platform's fonts, flat buttons, small corners.
 * An organisation's colour replaces the accent on top of either theme (brand.ts), following that theme's rules.
 */
import { consoleAccent } from "./accent.ts";
import { contrast, luminance, mix, toHex } from "./color.ts";
import { HEADING_FONT, TEXT_FONT } from "./fonts.ts";
import { applyStep, hexToOklch, oklchToHex, stepBetween, type OklchStep } from "./oklch.ts";
import { DEFAULT_ACCENT, MONO_FONT, SYSTEM_FONT } from "./roles.ts";

export type ThemeName = "m-ai-a" | "institutional";
export type Scheme = "light" | "dark";

/** The theme on :root, which every installation gets unless it chooses another. */
export const DEFAULT_THEME: ThemeName = "m-ai-a";

/** The attribute on <html> that names the installation's theme (absent: the default). */
export const THEME_ATTRIBUTE = "data-console-theme";

/** Colours a theme writes itself. The shadcn names first (shadcn's naming: `accent` is a quiet hover surface). */
export type ThemeColor =
  | "background" | "foreground"
  | "card" | "card-foreground"
  | "popover" | "popover-foreground"
  | "secondary" | "secondary-foreground"
  | "muted" | "muted-foreground"
  | "accent" | "accent-foreground"
  | "destructive" | "destructive-foreground"
  /** An error's message on its soft surface (an alert). */
  | "destructive-soft"
  | "border" | "input"
  /** The hint inside an empty field. */
  | "placeholder"
  | "overlay"
  | "sidebar" | "sidebar-foreground"
  | "sidebar-accent" | "sidebar-accent-foreground"
  | "sidebar-border"
  /** Titles and figures. */
  | "heading"
  /** Icons beside a text that says the same (menu entries): decoration, never the only cue. */
  | "icon"
  /** The inside of a text field. */
  | "field"
  /** The groove of segmented choices, switches when off, progress bars and rings. */
  | "track"
  /** Lines between rows inside a card (the card's own edge is `border`). */
  | "divider"
  /** Status labels, text on its soft surface: done or fine; waiting; needs a person; (neutral: muted). */
  | "success" | "success-soft"
  | "warning" | "warning-soft"
  /** The edge of a warning message (decoration: the message's text says it). */
  | "warning-line"
  | "attention" | "attention-soft"
  /** Counters (unread, waiting): a solid dot with a number. */
  | "count" | "count-foreground"
  /** Chart series after the first (which is the primary): a person took over; no answer; the grid. */
  | "chart-2" | "chart-3" | "chart-grid";

/** Colours worked out from the accent (the theme's, or the organisation's in its place). */
export type AccentColor =
  | "primary" | "primary-foreground" | "ring"
  /** A control filled with the primary under the pointer: darker under light text, lighter under dark text. */
  | "primary-hover"
  /** The quiet tinted surface (shadcn's `accent`) when the theme tints it from the accent. */
  | "accent"
  | "sidebar-primary" | "sidebar-primary-foreground" | "sidebar-ring"
  | "chart-1"
  /** The main button's fill, text-safe under primary-foreground at every stop, and under the pointer. */
  | "button-foreground" | "button-from" | "button-via" | "button-to"
  | "button-hover-from" | "button-hover-via" | "button-hover-to"
  /** The decoration gradient: chart areas and decorative shapes only, never under text. */
  | "decor-from" | "decor-via" | "decor-to"
  /** The chosen menu entry's surface (opaque, so its text can be measured). */
  | "tint-from" | "tint-to";

/** Colours worked out from the theme's own (not from the accent). */
export type DerivedColor =
  /** A destructive control under the pointer: away from its text, so it stays readable. */
  | "destructive-hover";

export type ConsoleColor = ThemeColor | AccentColor | DerivedColor;

/** 4xl: the sign-in pages' display heading. */
export type TextStep = "2xs" | "xs" | "sm" | "base" | "lg" | "xl" | "2xl" | "3xl" | "4xl";
/** xl: a panel standing on the page (the sign-in card). */
export type ShadowStep = "2xs" | "xs" | "sm" | "md" | "lg" | "xl";

export interface Gradient {
  /** Direction, in degrees (CSS linear-gradient). */
  angle: number;
  /** Where the middle stop sits, in percent. */
  via: number;
  /**
   * The main button's three stops as steps from the accent in OKLCH. Another accent (an organisation's colour)
   * takes the first one only, a darker shade of itself, and is itself in the middle and at the end: the designer's
   * rule for customers, whose second colour is optional and is the primary when not given.
   */
  button: readonly [OklchStep, OklchStep, OklchStep];
  /**
   * The decoration's three stops as steps from the accent. Another accent takes their lightness and chroma but not
   * their turn of hue, so it stays in its own family (her teal turns 39° towards green; a red would end in magenta).
   */
  decor: readonly [OklchStep, OklchStep, OklchStep];
}

export interface ConsoleTheme {
  /** The colour the primary, the gradients and the tints are worked out from; an organisation's colour replaces it. */
  accent: string;
  /** Text on the primary colour (a checkbox, a chosen option), per scheme. */
  onAccent: Readonly<Record<Scheme, string>>;
  /** Text on main buttons, per scheme: every stop of their fill is made readable under it. */
  buttonText: Readonly<Record<Scheme, string>>;
  /** null: off. Main buttons, chart areas and the chosen menu entry are then flat. */
  gradient: Gradient | null;
  /**
   * The share of the accent in quiet tinted surfaces (`accent`: hover, icon wells): per scheme, or null to keep
   * the theme's own neutral `accent`.
   */
  tint: Readonly<Record<Scheme, number>> | null;
  /** The share of the accent (and of the gradient's end) in the chosen menu entry; null: `sidebar-accent`. */
  activeTint: Readonly<Record<Scheme, readonly [number, number]>> | null;
  light: Readonly<Record<ThemeColor, string>>;
  dark: Readonly<Record<ThemeColor, string>>;
  /** The base corner radius (the others are in proportion), the ends of pills, one step of space. */
  radius: string;
  radiusPill: string;
  spacing: string;
  /** The border width of fields and outlined buttons (CSS pixels, like the focus line). */
  controlBorder: string;
  fonts: { text: string; heading: string; mono: string };
  /** Text sizes and line heights, in rem (nothing under 0.6875rem, 11 px at the default size). */
  text: Readonly<Record<TextStep, { size: string; leading: string }>>;
  /** Letter spacing of small upper-case labels (menu sections, the line above a page title, table headings). */
  trackingLabel: string;
  /** Depth: cards (sm), a raised choice (md), floating panels (lg). The main button's shadow follows the gradient. */
  shadow: Readonly<Record<ShadowStep, string>>;
}

/** The designer's primary, from which her gradients are steps: the product's accent. */
const MAIA_ACCENT = DEFAULT_ACCENT;
const maiaGradient: Gradient = {
  angle: 120,
  via: 55,
  // Her accessible button (sign-in pages of 2026-12-15): #0A6A71 → #0B7F86 at 55 % → #0E7F62, white on every point
  // at 4.78:1 or more.
  button: [stepBetween(MAIA_ACCENT, "#0a6a71"), stepBetween(MAIA_ACCENT, MAIA_ACCENT), stepBetween(MAIA_ACCENT, "#0e7f62")],
  // Her console's gradient, #0B6F7A → #0E8F86 → #22B27F: white on its end is 2.71:1, so it is decoration only.
  decor: [stepBetween(MAIA_ACCENT, "#0b6f7a"), stepBetween(MAIA_ACCENT, "#0e8f86"), stepBetween(MAIA_ACCENT, "#22b27f")],
};

export const THEMES: Readonly<Record<ThemeName, ConsoleTheme>> = {
  "m-ai-a": {
    accent: MAIA_ACCENT,
    onAccent: { light: "#ffffff", dark: "#03191a" },
    // Her buttons keep white text on the gradient in dark mode too, as saturated brand buttons usually do.
    buttonText: { light: "#ffffff", dark: "#ffffff" },
    gradient: maiaGradient,
    tint: { light: 0.09, dark: 0.2 },
    activeTint: { light: [0.14, 0.11], dark: [0.24, 0.16] },
    light: {
      background: "#f3f6f6",
      foreground: "#2b3f42",
      card: "#ffffff",
      "card-foreground": "#2b3f42",
      popover: "#ffffff",
      "popover-foreground": "#2b3f42",
      secondary: "#eef3f3",
      "secondary-foreground": "#12302f",
      muted: "#eef3f3",
      "muted-foreground": "#5d7275", // her secondary text; also her pale labels (#8ea3a5, 2.65:1)
      accent: "#eaf6f4",
      "accent-foreground": "#12302f",
      destructive: "#b3261e", // her error colour (sign-in pages): 5.72:1 on her error surface
      "destructive-foreground": "#ffffff",
      "destructive-soft": "#fdecea",
      border: "#dde8e8",
      // Her field border #7F9395 is 3.23:1 on white but 2.96 on her page background; her console's #dde8e8 was 1.3.
      input: "#809092",
      placeholder: "#5f7376", // hers (sign-in pages): 4.76:1 on the field
      overlay: "rgba(18,48,47,.45)",
      sidebar: "#ffffff",
      "sidebar-foreground": "#2b3f42",
      "sidebar-accent": "#f3f6f6",
      "sidebar-accent-foreground": "#12302f",
      "sidebar-border": "#dde8e8",
      heading: "#12302f",
      icon: "#7c9396",
      field: "#f7fafa",
      track: "#e5eded",
      divider: "#edf3f3",
      success: "#13795b",
      "success-soft": "#e1f5ec",
      warning: "#7a4a00", // hers (sign-in pages): 6.86:1 on her warning surface
      "warning-soft": "#fff4e0",
      "warning-line": "#e7b24a", // hers (sign-in pages)
      attention: "#b4441c",
      "attention-soft": "#fdebe4",
      count: "#c8352a", // hers (sign-in pages): white on it 5.25:1; her console's #ef5a4c was 3.37:1
      "count-foreground": "#ffffff",
      "chart-2": "#d48210", // her #f0a43a as a line: 2.08:1
      "chart-3": "#ef5a4c",
      "chart-grid": "#e7efef",
    },
    dark: {
      background: "#0e1718",
      foreground: "#d5e3e3",
      card: "#152122",
      "card-foreground": "#d5e3e3",
      popover: "#1a2829",
      "popover-foreground": "#d5e3e3",
      secondary: "#1f2f30",
      "secondary-foreground": "#e6f0f0",
      muted: "#1f2f30",
      "muted-foreground": "#9ab0b2",
      accent: "#173331",
      "accent-foreground": "#f0f7f7",
      destructive: "#f27a6e",
      "destructive-foreground": "#2a0905", // a light red carries dark text, as the dark primary does
      "destructive-soft": "#3a1714",
      border: "#263a3b",
      input: "#6a8587",
      placeholder: "#8aa0a3",
      overlay: "rgba(0,0,0,.6)",
      sidebar: "#121d1e",
      "sidebar-foreground": "#d5e3e3",
      "sidebar-accent": "#1c2b2c",
      "sidebar-accent-foreground": "#f0f7f7",
      "sidebar-border": "#263a3b",
      heading: "#f0f7f7",
      icon: "#7f9799",
      field: "#111c1d",
      track: "#213334",
      divider: "#1d2e2f",
      success: "#5fd3a6",
      "success-soft": "#11342a",
      warning: "#f0b45c",
      "warning-soft": "#352812",
      "warning-line": "#a8741c",
      attention: "#f79a7a",
      "attention-soft": "#3b2119",
      count: "#c8473b",
      "count-foreground": "#ffffff",
      "chart-2": "#f0a43a",
      "chart-3": "#ff7a6e",
      "chart-grid": "#22393a",
    },
    radius: "0.625rem",
    radiusPill: "9999rem",
    spacing: "0.25rem",
    controlBorder: "1.5px",
    fonts: { text: TEXT_FONT, heading: HEADING_FONT, mono: MONO_FONT },
    text: {
      "2xs": { size: "0.6875rem", leading: "1rem" },
      xs: { size: "0.75rem", leading: "1rem" },
      sm: { size: "0.84375rem", leading: "1.25rem" },
      base: { size: "1rem", leading: "1.5rem" },
      lg: { size: "1.0625rem", leading: "1.5rem" },
      xl: { size: "1.25rem", leading: "1.75rem" },
      "2xl": { size: "1.75rem", leading: "2.25rem" },
      "3xl": { size: "2rem", leading: "2.5rem" },
      "4xl": { size: "2.5rem", leading: "2.75rem" },
    },
    trackingLabel: "0.13em",
    // Her soft shadows, tinted with her darkest teal: cards 0 1px 2px at 4 %, a chosen segment 0 1px 3px at 14 %,
    // floating panels 0 8px 20px at 14 %.
    shadow: {
      "2xs": "0 1px rgb(18 48 47 / 0.04)",
      xs: "0 1px 2px 0 rgb(18 48 47 / 0.05)",
      sm: "0 1px 2px 0 rgb(18 48 47 / 0.04)",
      md: "0 1px 3px 0 rgb(18 48 47 / 0.14)",
      lg: "0 8px 20px 0 rgb(4 60 66 / 0.14)",
      // Her sign-in card on the page.
      xl: "0 30px 60px 0 rgb(4 60 66 / 0.12), 0 4px 14px 0 rgb(4 60 66 / 0.06)",
    },
  },
  institutional: {
    accent: "#0066cc",
    onAccent: { light: "#ffffff", dark: "#0b1530" },
    buttonText: { light: "#ffffff", dark: "#0b1530" },
    gradient: null,
    tint: null,
    activeTint: null,
    light: {
      background: "#ffffff",
      foreground: "#0a0a0a",
      card: "#ffffff",
      "card-foreground": "#0a0a0a",
      popover: "#ffffff",
      "popover-foreground": "#0a0a0a",
      secondary: "#f5f5f5",
      "secondary-foreground": "#171717",
      muted: "#f5f5f5",
      "muted-foreground": "#5c6f82",
      accent: "#f2f4f6",
      "accent-foreground": "#171717",
      destructive: "#c6314b",
      "destructive-foreground": "#ffffff",
      "destructive-soft": "#fdeef0",
      border: "#e5e5e5",
      input: "#8a8a8a",
      placeholder: "#5c6f82",
      overlay: "rgba(0,0,0,.5)",
      sidebar: "#fafafa",
      "sidebar-foreground": "#0a0a0a",
      "sidebar-accent": "#eef0f2",
      "sidebar-accent-foreground": "#171717",
      "sidebar-border": "#e5e5e5",
      heading: "#17324d",
      icon: "#5c6f82",
      field: "#ffffff",
      track: "#eef0f2",
      divider: "#ececec",
      success: "#00704a",
      "success-soft": "#e3f4ec",
      warning: "#8a5300",
      "warning-soft": "#fff3dc",
      "warning-line": "#e9a93a",
      attention: "#b3261e",
      "attention-soft": "#fdecea",
      count: "#c42a3d",
      "count-foreground": "#ffffff",
      "chart-2": "#b86e00",
      "chart-3": "#d9364f",
      "chart-grid": "#e5e5e5",
    },
    dark: {
      background: "#0a0a0a",
      foreground: "#fafafa",
      card: "#171717",
      "card-foreground": "#fafafa",
      popover: "#171717",
      "popover-foreground": "#fafafa",
      secondary: "#262626",
      "secondary-foreground": "#fafafa",
      muted: "#262626",
      "muted-foreground": "#a1a1a1",
      accent: "#262626",
      "accent-foreground": "#fafafa",
      destructive: "#ff6467",
      "destructive-foreground": "#2a0508",
      "destructive-soft": "#3b1418",
      border: "#2e2e2e",
      input: "#6b6b6b",
      placeholder: "#a1a1a1",
      overlay: "rgba(0,0,0,.6)",
      sidebar: "#171717",
      "sidebar-foreground": "#fafafa",
      "sidebar-accent": "#262626",
      "sidebar-accent-foreground": "#fafafa",
      "sidebar-border": "#2e2e2e",
      heading: "#ffffff",
      icon: "#a1a1a1",
      field: "#1c1c1c",
      track: "#2a2a2a",
      divider: "#242424",
      success: "#4cc38a",
      "success-soft": "#10301f",
      warning: "#f2b45a",
      "warning-soft": "#33260f",
      "warning-line": "#a06a14",
      attention: "#ff8a80",
      "attention-soft": "#3a1a18",
      count: "#c42a3d",
      "count-foreground": "#ffffff",
      "chart-2": "#f2a33a",
      "chart-3": "#ff7a85",
      "chart-grid": "#2e2e2e",
    },
    radius: "0.25rem",
    radiusPill: "9999rem",
    spacing: "0.25rem",
    controlBorder: "1px",
    fonts: { text: SYSTEM_FONT, heading: SYSTEM_FONT, mono: MONO_FONT },
    text: {
      "2xs": { size: "0.6875rem", leading: "1rem" },
      xs: { size: "0.75rem", leading: "1rem" },
      sm: { size: "0.875rem", leading: "1.25rem" },
      base: { size: "1rem", leading: "1.5rem" },
      lg: { size: "1.125rem", leading: "1.75rem" },
      xl: { size: "1.25rem", leading: "1.75rem" },
      "2xl": { size: "1.5rem", leading: "2rem" },
      "3xl": { size: "1.875rem", leading: "2.25rem" },
      "4xl": { size: "2.25rem", leading: "2.5rem" },
    },
    trackingLabel: "0.06em",
    // Tailwind's neutral shadows.
    shadow: {
      "2xs": "0 1px rgb(0 0 0 / 0.05)",
      xs: "0 1px 2px 0 rgb(0 0 0 / 0.05)",
      sm: "0 1px 3px 0 rgb(0 0 0 / 0.1), 0 1px 2px -1px rgb(0 0 0 / 0.1)",
      md: "0 4px 6px -1px rgb(0 0 0 / 0.1), 0 2px 4px -2px rgb(0 0 0 / 0.1)",
      lg: "0 10px 15px -3px rgb(0 0 0 / 0.1), 0 4px 6px -4px rgb(0 0 0 / 0.1)",
      xl: "0 20px 25px -5px rgb(0 0 0 / 0.1), 0 8px 10px -6px rgb(0 0 0 / 0.1)",
    },
  },
};

export const THEME_NAMES = Object.keys(THEMES) as ThemeName[];

/** The theme of a name as sent by the server; an unknown or missing name is the default. */
export function themeOf(name: string | null | undefined): ThemeName {
  return name && Object.hasOwn(THEMES, name) ? (name as ThemeName) : DEFAULT_THEME;
}

/** `color` moved towards black or white until `text` reads on it at `min` (it stays itself when it already does). */
function under(color: string, text: string, min = 4.5): string {
  // Darker under light text, lighter under dark, in OKLCH lightness: the colour keeps its hue and as much of its
  // chroma as fits (a mix with black would grey it: a light coral would turn brown).
  const o = hexToOklch(color);
  const dir = luminance(text) > 0.5 ? -1 : 1;
  for (let l = o.l; l >= 0 && l <= 1; l += dir * 0.002) {
    const c = oklchToHex({ l, c: o.c, h: o.h });
    if (contrast(text, c) >= min) return c;
  }
  return dir < 0 ? "#000000" : "#ffffff";
}

/**
 * The least move of `color` in OKLCH lightness (hue and chroma kept) towards `dir` after which `ok` holds, found by
 * halving; `ok` turns true once along the way and stays true. The last point before and the first after; null if never.
 */
function edge(color: string, dir: 1 | -1, ok: (c: string) => boolean): { before: string; after: string } | null {
  if (ok(color)) return { before: color, after: color };
  const o = hexToOklch(color);
  const at = (t: number) => oklchToHex({ l: Math.min(1, Math.max(0, o.l + dir * t)), c: o.c, h: o.h });
  let lo = 0;
  let hi = dir > 0 ? 1 - o.l : o.l;
  if (!ok(at(hi))) return null;
  for (let i = 0; i < 20; i++) {
    const m = (lo + hi) / 2;
    if (ok(at(m))) hi = m;
    else lo = m;
  }
  return { before: at(lo), after: at(hi) };
}

/**
 * A filled control kept apart from the surfaces it sits on (3:1, WCAG 1.4.11: a switch that is on, a button's
 * shape), moved towards its text's lightness as far as the text allows (never under `min` with it). A dark
 * organisation colour under white text on a dark page would otherwise all but vanish into the card.
 */
function apart(color: string, surfaces: readonly string[], text: string, min: number): string {
  const dir = luminance(text) > 0.5 ? 1 : -1;
  const reads = (c: string) => contrast(text, c) >= min;
  const shown = edge(color, dir, (c) => surfaces.every((s) => contrast(c, s) >= 3));
  if (shown && reads(shown.after)) return shown.after;
  return edge(color, dir, (c) => !reads(c))?.before ?? color;
}

/**
 * Text on a gradient is held to a little more than 4.5:1 at its stops, so that no point between them, as the
 * browser rounds and dithers the blend, falls under 4.5 (contrast.ts measures the whole gradient).
 */
const ON_GRADIENT = 4.6;
/** The share of the primary colour in the side menu's ground, and in the entry of the page open now. */
const MENU_TINT = { ground: 0.03, chosen: 0.12 };

/** The colours a three-stop gradient passes through (sRGB, as CSS blends them), `steps` + 1 of them. */
export function gradientSamples(from: string, via: string, to: string, viaAt: number, steps = 100): string[] {
  const out: string[] = [];
  for (let i = 0; i <= steps; i++) {
    const p = (i / steps) * 100;
    out.push(p <= viaAt ? mix(via, from, viaAt ? p / viaAt : 1) : mix(to, via, (p - viaAt) / (100 - viaAt)));
  }
  return out;
}

/** The lowest contrast of `text` anywhere on a three-stop gradient. */
export function worstOnGradient(text: string, from: string, via: string, to: string, viaAt: number): number {
  return Math.min(...gradientSamples(from, via, to, viaAt).map((c) => contrast(text, c)));
}

/** Text moved in OKLCH lightness away from its backgrounds until it reaches `min` on each of them. */
function beyond(text: string, backgrounds: readonly string[], min: number): string {
  const dir = luminance(backgrounds[0]!) > 0.18 ? -1 : 1;
  return edge(text, dir, (c) => backgrounds.every((b) => contrast(c, b) >= min))?.after ?? (dir < 0 ? "#000000" : "#ffffff");
}

/** How far a control moves away from its text under the pointer (towards black under light text). */
const HOVER_SHIFT = 0.9;

/**
 * Every colour of a theme in one scheme, with the accent-based ones worked out from `accent` (the theme's own
 * when not given; an organisation's colour otherwise, brand.ts). Each one that carries text is made readable here;
 * contrast.ts measures the result.
 */
export function themeColors(name: ThemeName, scheme: Scheme, accent?: string | null): Record<ConsoleColor, string> {
  const theme = THEMES[name];
  const fixed = theme[scheme];
  const base = toHex(accent) ?? theme.accent;
  const g = theme.gradient;
  // The theme's own accent takes the designer's stops as she drew them; another one its own (Gradient).
  const own = base === theme.accent;
  const decorBase = g ? (own ? g.decor : g.decor.map((s) => ({ ...s, dh: 0 }))).map((s) => applyStep(base, s)) : [base, base, base];
  const buttonBase = g ? (own ? g.button.map((s) => applyStep(base, s)) : [applyStep(base, g.button[0]), base, base]) : null;
  const tint = theme.tint ? mix(decorBase[1]!, fixed.card, theme.tint[scheme]) : fixed.accent;
  const { primary, foreground } = consoleAccent(base, [fixed.background, fixed.card, tint], theme.onAccent[scheme], null);
  const away = (text: string) => (luminance(text) > 0.5 ? "#000000" : "#ffffff");
  const decor = g ? decorBase : [primary, primary, primary];
  const buttonText = theme.buttonText[scheme];
  const textMin = g ? ON_GRADIENT : 4.5;
  const button = (buttonBase ?? decor).map((c) => apart(under(c, buttonText, textMin), [fixed.card, fixed.background], buttonText, textMin));
  const hover = button.map((c) => mix(c, away(buttonText), HOVER_SHIFT));
  const [tintFrom, tintTo] = theme.activeTint
    ? [mix(base, fixed.sidebar, theme.activeTint[scheme][0]), mix(decorBase[2]!, fixed.sidebar, theme.activeTint[scheme][g ? 1 : 0])]
    : [fixed["sidebar-accent"], fixed["sidebar-accent"]];
  const side = consoleAccent(base, [fixed.sidebar, tintFrom, tintTo, fixed["sidebar-accent"]], theme.onAccent[scheme], null);
  // The chosen entry's text, in the menu (menu-chosen over menu-ground) and on a chosen item elsewhere (tint-fill, a gradient:
  // held to the same margin at both ends, ON_GRADIENT).
  const chosen = mix(primary, mix(primary, fixed.sidebar, MENU_TINT.ground), MENU_TINT.chosen);
  const sidePrimary = beyond(side.primary, [tintFrom, tintTo, chosen], ON_GRADIENT);
  return {
    ...fixed,
    accent: tint,
    primary,
    "primary-foreground": foreground,
    "primary-hover": mix(primary, away(foreground), HOVER_SHIFT),
    ring: primary,
    "sidebar-primary": sidePrimary,
    "sidebar-primary-foreground": side.foreground,
    "sidebar-ring": sidePrimary,
    "chart-1": primary,
    "button-foreground": buttonText,
    "button-from": button[0]!,
    "button-via": button[1]!,
    "button-to": button[2]!,
    "button-hover-from": hover[0]!,
    "button-hover-via": hover[1]!,
    "button-hover-to": hover[2]!,
    "decor-from": decor[0]!,
    "decor-via": decor[1]!,
    "decor-to": decor[2]!,
    "tint-from": tintFrom,
    "tint-to": tintTo,
    "destructive-hover": mix(fixed.destructive, away(fixed["destructive-foreground"]), HOVER_SHIFT),
  };
}

const rem = (v: string) => {
  const m = /^(\d*\.?\d+)rem$/.exec(v);
  if (!m) throw new Error(`not a rem size: ${v}`);
  return Number(m[1]);
};

/** Tailwind's form: the line height as a ratio of the size, so it scales with the text. */
const leading = (size: string, line: string) => `calc(${rem(line)} / ${rem(size)})`;

/**
 * A theme's values that do not depend on light or dark, as CSS custom properties without their "--": radius, pill
 * radius, density (spacing), control border, the font stacks (typeface-*), label tracking, the gradients (built from
 * the colour variables, so an organisation's colour changes them), the main button's shadow ("none" on a flat
 * theme), the shadows (elevation-*) and the text sizes with their line heights (text-*). generate.ts writes them;
 * the classic console's generator reads them too.
 */
export function themeShape(name: ThemeName): Record<string, string> {
  const t = THEMES[name];
  const g = t.gradient;
  const out: Record<string, string> = {
    radius: t.radius,
    "pill-radius": t.radiusPill,
    "control-border": t.controlBorder,
    spacing: t.spacing,
    "typeface-text": t.fonts.text,
    "typeface-heading": t.fonts.heading,
    "typeface-mono": t.fonts.mono,
    "label-tracking": t.trackingLabel,
    // The gradients read their stops from the colour variables, so an organisation's colour (brand.ts) changes them.
    "gradient-angle": `${g?.angle ?? 180}deg`,
    "gradient-via-at": `${g?.via ?? 50}%`,
    "button-fill": "linear-gradient(var(--gradient-angle), var(--button-from), var(--button-via) var(--gradient-via-at), var(--button-to))",
    "button-fill-hover":
      "linear-gradient(var(--gradient-angle), var(--button-hover-from), var(--button-hover-via) var(--gradient-via-at), var(--button-hover-to))",
    "decor-fill": "linear-gradient(var(--gradient-angle), var(--decor-from), var(--decor-via) var(--gradient-via-at), var(--decor-to))",
    "tint-fill": "linear-gradient(var(--gradient-angle), var(--tint-from), var(--tint-to))",
    // The side menu, the same in both consoles: its ground, an entry under the pointer, the entry of the page open now.
    // Flat, with a little of the primary colour.
    "menu-ground": `color-mix(in srgb, var(--primary) ${MENU_TINT.ground * 100}%, var(--sidebar))`,
    "menu-hover": "color-mix(in srgb, var(--foreground) 6%, transparent)",
    "menu-chosen": `color-mix(in srgb, var(--primary) ${MENU_TINT.chosen * 100}%, transparent)`,
    // The sign-in page's soft glow of the primary colour where the installation gives no background picture (the
    // designer's page for an organisation, as the classic console's).
    "glow-fill":
      "radial-gradient(60% 70% at 100% 100%, color-mix(in srgb, var(--primary) 22%, transparent), transparent 70%), radial-gradient(50% 60% at 95% 10%, color-mix(in srgb, var(--primary) 12%, transparent), transparent 70%)",
    // The designer's coloured shadow under main buttons (0 6px 14px, the primary at 22 %); none on a flat theme.
    // Flat: an empty shadow, not "none", which would void the focus and error rings Tailwind lists with it.
    "button-shadow": g ? "0 6px 14px color-mix(in srgb, var(--primary) 22%, transparent)" : "0 0 #0000",
  };
  for (const [k, v] of Object.entries(t.shadow)) out[`elevation-${k}`] = v;
  for (const [k, v] of Object.entries(t.text)) {
    out[`text-${k}`] = v.size;
    out[`text-${k}--line-height`] = leading(v.size, v.leading);
  }
  return out;
}

/**
 * The values of themeShape that read colour variables: the fills and the main button's shadow. A custom property
 * that reads other variables is worked out on the element that declares it and inherited as it came out there, so
 * these are declared beside the colours, in each scheme's block (generate.ts): a .dark inside a light page, a
 * gallery panel or an element given an organisation's colour then gets its own fills, not the page's.
 */
export const FILL_VARS = [
  "button-fill", "button-fill-hover", "decor-fill", "tint-fill", "menu-ground", "menu-hover", "menu-chosen", "glow-fill", "button-shadow",
] as const;

/** A theme's fills (FILL_VARS), as CSS custom properties without their "--". */
export function themeFills(name: ThemeName): Record<string, string> {
  const shape = themeShape(name);
  return Object.fromEntries(FILL_VARS.map((k) => [k, shape[k]!]));
}

/** The colours an organisation's accent changes (brand.ts sets them on top of the theme). */
export const ACCENT_COLORS: readonly AccentColor[] = [
  "primary", "primary-foreground", "primary-hover", "ring", "accent",
  "sidebar-primary", "sidebar-primary-foreground", "sidebar-ring",
  "chart-1",
  "button-foreground", "button-from", "button-via", "button-to",
  "button-hover-from", "button-hover-via", "button-hover-to",
  "decor-from", "decor-via", "decor-to",
  "tint-from", "tint-to",
];
