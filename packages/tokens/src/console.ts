/**
 * The console's theme, in the variable names shadcn/ui components read (`--background`, `--primary`, …).
 * Base: shadcn's "neutral" theme (new-york, Tailwind 4), converted from OKLCH to hex so the contrast test can
 * measure it, with the product's accent on `--primary` and `--ring` (made readable by the rule organisations'
 * accents follow, accent.ts). Three values differ from shadcn so that
 * WCAG 2.2 AA holds (test/contrast.test.ts): `--muted-foreground` (light), and `--input` (light and dark), the
 * border of a control, which must reach 3:1.
 *
 * A designer's theme replaces these maps one for one (apps/console/DESIGN.md). Nothing else holds a colour,
 * radius, font or shadow: components use the Tailwind names generated from here (generated/console.css).
 * Shadcn's naming trap: `--accent` is a quiet hover surface, `--primary` is the brand colour.
 */
import { consoleAccent } from "./accent.ts";
import { DEFAULT_ACCENT, DEFAULT_ACCENT_DARK, SYSTEM_FONT, MONO_FONT } from "./roles.ts";

export type ConsoleColor =
  | "background" | "foreground"
  | "card" | "card-foreground"
  | "popover" | "popover-foreground"
  | "primary" | "primary-foreground"
  | "secondary" | "secondary-foreground"
  | "muted" | "muted-foreground"
  | "accent" | "accent-foreground"
  | "destructive" | "destructive-foreground"
  | "border" | "input" | "ring"
  | "overlay"
  | "sidebar" | "sidebar-foreground"
  | "sidebar-primary" | "sidebar-primary-foreground"
  | "sidebar-accent" | "sidebar-accent-foreground"
  | "sidebar-border" | "sidebar-ring";

const lightAccent = consoleAccent(DEFAULT_ACCENT, ["#ffffff"], "#ffffff");
const darkAccent = consoleAccent(DEFAULT_ACCENT_DARK, ["#0a0a0a", "#171717"], "#0b1530");

export const consoleLight: Readonly<Record<ConsoleColor, string>> = {
  background: "#ffffff",
  foreground: "#0a0a0a",
  card: "#ffffff",
  "card-foreground": "#0a0a0a",
  popover: "#ffffff",
  "popover-foreground": "#0a0a0a",
  primary: lightAccent.primary,
  "primary-foreground": lightAccent.foreground,
  secondary: "#f5f5f5",
  "secondary-foreground": "#171717",
  muted: "#f5f5f5",
  "muted-foreground": "#6e6e6e", // shadcn #737373: 4.35:1 on muted
  accent: "#f5f5f5",
  "accent-foreground": "#171717",
  destructive: "#e7000b",
  "destructive-foreground": "#ffffff",
  border: "#e5e5e5",
  input: "#8a8a8a", // shadcn #e5e5e5: 1.26:1, a control's border needs 3:1
  ring: lightAccent.primary,
  overlay: "rgba(0,0,0,.5)", // behind dialogs and the phone drawer
  sidebar: "#fafafa",
  "sidebar-foreground": "#0a0a0a",
  "sidebar-primary": lightAccent.primary,
  "sidebar-primary-foreground": lightAccent.foreground,
  "sidebar-accent": "#f0f0f0",
  "sidebar-accent-foreground": "#171717",
  "sidebar-border": "#e5e5e5",
  "sidebar-ring": lightAccent.primary,
};

export const consoleDark: Readonly<Record<ConsoleColor, string>> = {
  background: "#0a0a0a",
  foreground: "#fafafa",
  card: "#171717",
  "card-foreground": "#fafafa",
  popover: "#171717",
  "popover-foreground": "#fafafa",
  primary: darkAccent.primary,
  "primary-foreground": darkAccent.foreground,
  secondary: "#262626",
  "secondary-foreground": "#fafafa",
  muted: "#262626",
  "muted-foreground": "#a1a1a1",
  accent: "#262626",
  "accent-foreground": "#fafafa",
  destructive: "#ff6467",
  "destructive-foreground": "#ffffff", // on destructive at 60 % (shadcn's dark button)
  border: "rgba(255,255,255,.1)",
  input: "#6b6b6b", // shadcn white at 15%: below 3:1
  ring: darkAccent.primary,
  overlay: "rgba(0,0,0,.5)",
  sidebar: "#171717",
  "sidebar-foreground": "#fafafa",
  "sidebar-primary": darkAccent.primary,
  "sidebar-primary-foreground": darkAccent.foreground,
  "sidebar-accent": "#262626",
  "sidebar-accent-foreground": "#fafafa",
  "sidebar-border": "rgba(255,255,255,.1)",
  "sidebar-ring": darkAccent.primary,
};

/**
 * Space, type, shape, depth and focus: every value a component's look takes besides colour. Sizes are in rem so they
 * follow the person's text size (design §4.5 rule 8); shadows and the focus line are drawn in CSS pixels on purpose.
 * Components never write one of these values themselves (apps/console/test/catalog.test.ts).
 */
export const consoleShape = {
  /** The base corner radius; rounded-xs, -sm, -md, -lg, -xl are 0.4, 0.6, 0.8, 1 and 1.4 times it (0: all square). */
  radius: "0.625rem",
  /** The ends of badges and avatars (rounded-pill): round by default; "0rem" or a radius makes them square. */
  radiusPill: "9999rem",
  /**
   * Density: every padding, gap, control height and icon size is a multiple of this one step (Tailwind's
   * --spacing; h-9 is 9 steps). 0.25rem is shadcn's; about 0.225rem is compact, 0.275rem roomy.
   */
  spacing: "0.25rem",
  fontSans: SYSTEM_FONT,
  fontMono: MONO_FONT,
  /** Text sizes (text-xs … text-3xl) with the height of their line, both in rem: Tailwind's scale. */
  text: {
    xs: { size: "0.75rem", leading: "1rem" },
    sm: { size: "0.875rem", leading: "1.25rem" },
    base: { size: "1rem", leading: "1.5rem" },
    lg: { size: "1.125rem", leading: "1.75rem" },
    xl: { size: "1.25rem", leading: "1.75rem" },
    "2xl": { size: "1.5rem", leading: "2rem" },
    "3xl": { size: "1.875rem", leading: "2.25rem" },
  },
  /** Letter spacing of one-time codes (tracking-code). */
  trackingCode: "0.2em",
  /** Depth (shadow-2xs … shadow-lg): Tailwind's shadows. */
  shadow: {
    "2xs": "0 1px rgb(0 0 0 / 0.05)",
    xs: "0 1px 2px 0 rgb(0 0 0 / 0.05)",
    sm: "0 1px 3px 0 rgb(0 0 0 / 0.1), 0 1px 2px -1px rgb(0 0 0 / 0.1)",
    md: "0 4px 6px -1px rgb(0 0 0 / 0.1), 0 2px 4px -2px rgb(0 0 0 / 0.1)",
    lg: "0 10px 15px -3px rgb(0 0 0 / 0.1), 0 4px 6px -4px rgb(0 0 0 / 0.1)",
  },
  /**
   * Keyboard focus: a solid line in the ring colour, `width` thick at `offset` from the control (3:1, WCAG 1.4.11),
   * and the soft halo shadcn draws around a focused field (`halo`, the ring colour at 50 %).
   */
  focus: { width: "2px", offset: "2px", halo: "3px" },
  /** The smallest a control can be, at any density: 24 CSS px at 100 % text (WCAG 2.5.8). */
  targetMin: "1.5rem",
  /** The side menu: open, folded to its icons, and as a drawer on phones (at most 85 % of the screen there). */
  sidebar: { width: "16rem", widthIcon: "3rem", widthMobile: "18rem" },
} as const;
