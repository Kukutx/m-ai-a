/**
 * The console's theme in the variable names shadcn/ui components read (`--background`, `--primary`, …) and the
 * product's own (`--heading`, `--button-from`, …). The values are the default theme's (themes.ts): every colour,
 * light and dark, with the accent-based ones worked out and made readable (accent.ts), so the contrast test can
 * measure them (contrast.ts).
 *
 * Another theme replaces these values one for one (apps/console/DESIGN.md). Nothing else holds a colour, radius,
 * font or shadow: components use the Tailwind names generated from here (generated/console.css).
 * Shadcn's naming trap: `--accent` is a quiet hover surface, `--primary` is the brand colour.
 */
import { DEFAULT_THEME, THEMES, themeColors, type ConsoleColor } from "./themes.ts";

export type { ConsoleColor } from "./themes.ts";

export const consoleLight: Readonly<Record<ConsoleColor, string>> = themeColors(DEFAULT_THEME, "light");
export const consoleDark: Readonly<Record<ConsoleColor, string>> = themeColors(DEFAULT_THEME, "dark");

const theme = THEMES[DEFAULT_THEME];

/**
 * Space, type, shape, depth and focus: every value a component's look takes besides colour. Sizes are in rem so they
 * follow the person's text size (design §4.5 rule 8); shadows and the focus line are drawn in CSS pixels on purpose.
 * Components never write one of these values themselves (apps/console/test/catalog.test.ts).
 */
export const consoleShape = {
  /** The base corner radius; rounded-xs, -sm, -md, -lg, -xl, -2xl are 0.5, 0.625, 0.75, 1, 1.5 and 2 times it (0: all square). */
  radius: theme.radius,
  /** The ends of badges and avatars (rounded-pill): round by default; "0rem" or a radius makes them square. */
  radiusPill: theme.radiusPill,
  /**
   * Density: every padding, gap, control height and icon size is a multiple of this one step (Tailwind's
   * --spacing; h-9 is 9 steps). 0.25rem is shadcn's; about 0.225rem is compact, 0.275rem roomy.
   */
  spacing: theme.spacing,
  /** Text (font-sans), titles and figures (font-heading), code (font-mono). */
  fontSans: theme.fonts.text,
  fontHeading: theme.fonts.heading,
  fontMono: theme.fonts.mono,
  /** Text sizes (text-2xs … text-3xl) with the height of their line, both in rem. */
  text: theme.text,
  /** Letter spacing of small upper-case labels (tracking-label). */
  trackingLabel: theme.trackingLabel,
  /** Letter spacing of one-time codes (tracking-code). */
  trackingCode: "0.2em",
  /** Depth (shadow-2xs … shadow-lg); the main button's own shadow is `--button-shadow` (none on a flat theme). */
  shadow: theme.shadow,
  /**
   * Keyboard focus: a solid line in the ring colour, `width` thick at `offset` from the control (3:1, WCAG 1.4.11),
   * and the soft halo shadcn draws around a focused field (`halo`, the ring colour at 50 %).
   */
  focus: { width: "2px", offset: "2px", halo: "3px" },
  /** The smallest a control can be, at any density: 24 CSS px at 100 % text (WCAG 2.5.8). */
  targetMin: "1.5rem",
  /**
   * The room of a finger on a touch screen (buttons, fields, rows, segments): 44 CSS px, as Apple's 44 pt and Material's
   * 48 dp. A finger does not grow with the text, so it is no more at a larger text size, only never less than the
   * controls themselves (2.25rem).
   */
  targetTouch: "max(44px, 2.25rem)",
  /**
   * The side menu: open, folded to its icons, and as a drawer on phones (at most 85 % of the screen there). Its edge is
   * pulled between `least` and `most`, in a window under 80rem up to a quarter of it (packages/ui/src/lib/menu-width.ts).
   * `breakpoint`: the screen width from which the menu stays beside the page; below it, a drawer opened from the bar
   * at the top. In rem, as the page's content, so the page keeps at least 44rem beside the menu at any text size:
   * 1024 px at 100 % text, 1280 px at 125 %. A tablet held upright, or sideways with large text, gets the drawer.
   * The kit's CSS (the `side-menu:` variant) and its script (hooks/use-mobile.ts) both read it.
   * Its measures are the classic console's (admin.css, look.css), so both consoles have one menu: `width`, `text` (the
   * entries' size), `leading` (their line, and the account card's name) and `short`, the window's height (820 px at 100 % text) up to which the rows are closer (`short-menu:`).
   */
  sidebar: { width: "15.5rem", least: "13.125rem", most: "20rem", widthIcon: "3.75rem", widthMobile: "18rem", breakpoint: "64rem", text: "0.8125rem", leading: "1.1375rem", short: "51.25rem" },
  /**
   * The page's content: at most `width`, and from a `wideFrom` screen at most `wideWidth`, so a wide screen is not left
   * empty on both sides. The classic console's rule (admin.css: 2400 px from 1600 px). The `wide-page:` variant and the
   * `max-w-page-wide` width read it, and `--container-page`, to which the page adds what a menu narrower than usual gives
   * (`--menu-gives`: packages/ui/src/styles.css).
   */
  page: { width: "72rem", wideFrom: "100rem", wideWidth: "150rem" },
} as const;
