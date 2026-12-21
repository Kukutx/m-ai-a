/**
 * The widget's tokens (`--ga-*`), lifted value for value from packages/widget/src/styles.ts and its presets.
 * test/widget.test.ts fails when either side changes alone. The widget does not read this file yet (plan §30).
 */
import { DEFAULT_ACCENT, SYSTEM_FONT, MONO_FONT } from "./roles.ts";

/** The open panel's z-index without a set value (the widget's DEFAULT_Z_INDEX_OPEN). */
export const WIDGET_Z_INDEX_OPEN = 2147483646;

/** Defaults on `:host`, light. Literals, references (`var(--ga-…)`) or CSS expressions kept as text. */
export const widgetLight: Readonly<Record<string, string>> = {
  // colour
  "--ga-accent": DEFAULT_ACCENT,
  "--ga-accent-text": "#fff",
  "--ga-accent-link": "#1d4ed8",
  "--ga-accent-ui": "var(--ga-accent)",
  "--ga-focus": "var(--ga-accent-link)",
  "--ga-bg": "#ffffff",
  "--ga-fg": "#16181d",
  "--ga-muted": "#5f6672",
  "--ga-faint": "#6b7280",
  "--ga-border": "#e4e6ea",
  "--ga-surface": "#f3f4f6",
  "--ga-surface-2": "#f8f9fa",
  "--ga-code-bg": "#f3f4f6",
  "--ga-danger": "#b42318",
  "--ga-scroll": "rgba(16,24,40,.22)",
  "--ga-scroll-hover": "rgba(16,24,40,.38)",
  "--ga-shadow": "0 24px 56px -12px rgba(16,24,40,.28),0 8px 20px -8px rgba(16,24,40,.14),0 1px 3px rgba(16,24,40,.06)",
  // type
  "--ga-font": SYSTEM_FONT,
  "--ga-font-mono": MONO_FONT,
  "--ga-font-size": "14.5px",
  "--ga-line-height": "1.55",
  "--ga-font-size-sm": "calc(var(--ga-font-size) * .875)",
  "--ga-font-size-xs": "calc(var(--ga-font-size) * .8)",
  "--ga-title-size": "15px",
  "--ga-title-weight": "600",
  "--ga-heading-size": "22px",
  "--ga-heading-weight": "650",
  "--ga-heading-color": "inherit",
  "--ga-text-scale": "1",
  "--ga-fs": "calc(var(--ga-font-size) * var(--ga-text-scale))",
  "--ga-fs-sm": "calc(var(--ga-font-size-sm) * var(--ga-text-scale))",
  "--ga-fs-xs": "calc(var(--ga-font-size-xs) * var(--ga-text-scale))",
  "--ga-fs-title": "calc(var(--ga-title-size) * var(--ga-text-scale))",
  "--ga-fs-heading": "calc(var(--ga-heading-size) * var(--ga-text-scale))",
  // shape: every radius derives from --ga-radius
  "--ga-radius": "16px",
  "--ga-radius-sm": "min(8px,var(--ga-radius))",
  "--ga-radius-md": "min(12px,var(--ga-radius))",
  "--ga-radius-bubble": "min(18px,calc(var(--ga-radius) * 1.125))",
  "--ga-radius-tail": "min(6px,var(--ga-radius))",
  "--ga-radius-panel": "min(20px,calc(var(--ga-radius) * 1.125))",
  // the field, the quick replies: pills, square only with radius 0
  "--ga-radius-input": "calc(var(--ga-radius) * 99)",
  "--ga-radius-control": "50%",
  "--ga-radius-pill": "999px",
  "--ga-avatar-radius": "50%",
  "--ga-composer-focus": "var(--ga-accent-ui)",
  // the frame of an inline chat: 0 and none for one docked to the edges of a side panel
  "--ga-inline-radius": "var(--ga-radius)",
  "--ga-inline-border": "1px solid var(--ga-border)",
  // layout
  "--ga-width": "400px",
  "--ga-max-height": "680px",
  "--ga-offset-x": "20px",
  "--ga-offset-y": "20px",
  "--ga-launcher-size": "56px",
  "--ga-gap": "12px",
  "--ga-z-index": "2147483000",
  "--ga-z-index-open": String(WIDGET_Z_INDEX_OPEN),
  "--ga-panel-bottom": "calc(var(--ga-offset-y) + var(--ga-launcher-size) + var(--ga-gap))",
  "--ga-panel-top": "min(var(--ga-offset-y),20px)",
  // components
  "--ga-header-bg": "transparent",
  "--ga-header-fg": "inherit",
  "--ga-header-border": "var(--ga-border)",
  "--ga-header-button": "var(--ga-muted)",
  "--ga-header-button-hover": "var(--ga-surface)",
  "--ga-label-color": "var(--ga-muted)",
  "--ga-label-weight": "600",
  "--ga-label-case": "none",
  "--ga-label-spacing": "normal",
  "--ga-label-size": "var(--ga-fs-sm)",
  "--ga-disclaimer-align": "center",
  "--ga-user-bg": "var(--ga-accent)",
  "--ga-user-fg": "var(--ga-accent-text)",
  "--ga-card-bg": "var(--ga-bg)",
  "--ga-tint": "color-mix(in srgb,var(--ga-accent) 9%,var(--ga-bg))",
  "--ga-header-shadow": "0 1px 0 rgba(16,24,40,.06),0 6px 14px -8px rgba(16,24,40,.28)",
  "--ga-launcher-bg": "var(--ga-accent)",
  "--ga-launcher-fg": "var(--ga-accent-text)",
  "--ga-launcher-radius": "50%",
  "--ga-launcher-pill-radius": "26px",
  "--ga-launcher-border": "none",
  "--ga-launcher-shadow": "0 6px 24px rgba(0,0,0,.18),0 2px 6px rgba(0,0,0,.12)",
};

/** What differs in dark mode (`:host([data-ga-scheme=dark])`). */
export const widgetDark: Readonly<Record<string, string>> = {
  "--ga-bg": "#17181b",
  "--ga-fg": "#ececee",
  "--ga-muted": "#a4a8b1",
  "--ga-faint": "#8e939c",
  "--ga-border": "#2c2e33",
  "--ga-surface": "#25272c",
  "--ga-surface-2": "#1e2024",
  "--ga-code-bg": "#222429",
  "--ga-shadow": "0 24px 56px -12px rgba(0,0,0,.6),0 8px 20px -8px rgba(0,0,0,.4)",
  "--ga-danger": "#f97066",
  "--ga-card-bg": "var(--ga-surface)",
  "--ga-tint": "color-mix(in srgb,var(--ga-accent) 14%,var(--ga-bg))",
  "--ga-header-shadow": "0 1px 0 rgba(0,0,0,.4),0 6px 14px -8px rgba(0,0,0,.6)",
  "--ga-scroll": "rgba(255,255,255,.2)",
  "--ga-scroll-hover": "rgba(255,255,255,.34)",
};

export type ProfileName = "default" | "institutional" | "minimal" | "rounded" | "mascot";

/** A profile replaces some tokens, light and dark. The widget's layout variants stay fields of its presets. */
export interface Profile {
  light: Readonly<Record<string, string>>;
  dark: Readonly<Record<string, string>>;
}

/** The widget's presets as profiles, value for value (presets.ts and presets-full.ts). */
export const widgetProfiles: Readonly<Record<ProfileName, Profile>> = {
  default: { light: {}, dark: {} },
  /** Public administration (Bootstrap Italia). */
  institutional: {
    light: {
      "--ga-font": `"Titillium Web",${SYSTEM_FONT}`,
      "--ga-radius": "4px",
      "--ga-fg": "#1a1a1a",
      "--ga-focus": "#c46a00",
      "--ga-launcher-border": "2px solid #fff",
      "--ga-launcher-pill-radius": "4px",
      "--ga-launcher-shadow": "0 2px 12px rgba(0,0,0,.25)",
      "--ga-radius-control": "var(--ga-radius-sm)",
      "--ga-radius-bubble": "min(18px,var(--ga-radius))",
      "--ga-radius-tail": "var(--ga-radius-bubble)",
      "--ga-radius-panel": "var(--ga-radius)",
      "--ga-radius-input": "min(22px,calc(var(--ga-radius) * 1.4))",
      "--ga-composer-focus": "var(--ga-focus)",
      "--ga-header-shadow": "none",
      "--ga-card-bg": "var(--ga-bg)",
      "--ga-font-size": "16px",
      "--ga-line-height": "1.5",
      "--ga-muted": "#5c6f82",
      "--ga-faint": "#5c6f82",
      "--ga-border": "#d9dadb",
      "--ga-surface": "#f5f6f7",
      "--ga-surface-2": "#f5f6f7",
      "--ga-shadow": "0 8px 30px rgba(0,0,0,.2)",
      "--ga-title-size": "16px",
      "--ga-title-weight": "700",
      "--ga-heading-weight": "600",
      "--ga-user-bg": "var(--ga-accent)",
      "--ga-user-fg": "var(--ga-accent-text)",
      "--ga-label-color": "var(--ga-accent-link)",
      "--ga-label-weight": "700",
      "--ga-label-case": "uppercase",
      "--ga-label-spacing": ".04em",
      "--ga-label-size": "var(--ga-fs-xs)",
      "--ga-disclaimer-align": "start",
    },
    dark: {
      "--ga-fg": "#ececee",
      "--ga-focus": "#ffb24d",
      "--ga-shadow": "0 12px 48px rgba(0,0,0,.5)",
      "--ga-header-shadow": "none",
      "--ga-card-bg": "var(--ga-bg)",
      "--ga-muted": "#a4a8b1",
      "--ga-faint": "#a4a8b1",
      "--ga-border": "#3a3d44",
      "--ga-surface": "#25272c",
      "--ga-surface-2": "#1e2024",
    },
  },
  /** Quiet, flat. */
  minimal: {
    light: {
      "--ga-launcher-radius": "10px",
      "--ga-launcher-pill-radius": "10px",
      "--ga-launcher-shadow": "0 2px 8px rgba(0,0,0,.12)",
      "--ga-radius": "6px",
      "--ga-radius-control": "var(--ga-radius-sm)",
      "--ga-shadow": "0 4px 16px rgba(0,0,0,.08)",
      "--ga-title-weight": "500",
      "--ga-heading-weight": "500",
    },
    dark: {},
  },
  /** Friendly consumer look. */
  rounded: {
    light: {
      "--ga-radius": "24px",
      "--ga-shadow": "0 18px 60px rgba(16,24,40,.22)",
      "--ga-user-bg": "var(--ga-accent)",
      "--ga-user-fg": "var(--ga-accent-text)",
    },
    dark: {},
  },
  /** A character as the button's picture (1.0.55). */
  mascot: {
    light: {
      "--ga-launcher-shadow": "0 4px 14px rgba(0,0,0,.22)",
      "--ga-radius": "14px",
      "--ga-shadow": "0 10px 40px rgba(0,0,0,.25)",
      "--ga-header-shadow": "none",
      "--ga-title-weight": "700",
    },
    dark: {
      "--ga-shadow": "0 12px 48px rgba(0,0,0,.5)",
      "--ga-header-shadow": "none",
    },
  },
};
