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
  | "destructive"
  | "border" | "input" | "ring"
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
  border: "#e5e5e5",
  input: "#8a8a8a", // shadcn #e5e5e5: 1.26:1, a control's border needs 3:1
  ring: lightAccent.primary,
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
  border: "rgba(255,255,255,.1)",
  input: "#6b6b6b", // shadcn white at 15%: below 3:1
  ring: darkAccent.primary,
  sidebar: "#171717",
  "sidebar-foreground": "#fafafa",
  "sidebar-primary": darkAccent.primary,
  "sidebar-primary-foreground": darkAccent.foreground,
  "sidebar-accent": "#262626",
  "sidebar-accent-foreground": "#fafafa",
  "sidebar-border": "rgba(255,255,255,.1)",
  "sidebar-ring": darkAccent.primary,
};

/** Type, shape and depth. Sizes are in rem so they follow the person's text size (design §4.5 rule 8). */
export const consoleShape = {
  radius: "0.625rem",
  fontSans: SYSTEM_FONT,
  fontMono: MONO_FONT,
} as const;
