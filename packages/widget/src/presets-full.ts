/** Complete presets (all tokens and variants), used by the chat UI only. See presets.ts. */
import { PRESET_BASE, type Preset, type PresetName } from "./presets.js";

export const PRESETS: Record<PresetName, Preset> = {
  default: {},

  /**
   * Public administration / Bootstrap Italia: flat header in the brand colour, 4px radii, list rows, answers in
   * full-width boxes. Calm inside the panel (1.0.50): greeting in the text colour, feedback as icons, section titles in
   * capitals in the primary colour. 1.0.54's modern look is not this preset's: styles/institutional.ts keeps it as it was.
   */
  institutional: {
    ...PRESET_BASE.institutional,
    header: "solid",
    suggestions: "list",
    messages: "boxed",
    meta: "name-time",
    sections: true,
    tokens: {
      ...PRESET_BASE.institutional.tokens,
      "--ga-radius-control": "var(--ga-radius-sm)",
      // The shapes as they were before 1.0.54 derived them from --ga-radius: one radius for a bubble, the panel's own.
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
      // 16px: at 18px a long assistant name wraps when the header also shows its buttons.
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
      ...PRESET_BASE.institutional.dark,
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

  /** Quiet, flat: small radii, hairline borders, no heavy shadows. */
  minimal: {
    ...PRESET_BASE.minimal,
    tokens: {
      ...PRESET_BASE.minimal.tokens,
      "--ga-radius": "6px",
      "--ga-radius-control": "var(--ga-radius-sm)",
      "--ga-shadow": "0 4px 16px rgba(0,0,0,.08)",
      "--ga-title-weight": "500",
      "--ga-heading-weight": "500",
    },
  },

  /**
   * A character (1.0.55): its picture on the button (the button style and size, and the pictures, come with the
   * widget's settings, else the installation's: lib/mascotLook.ts on the server), its mark in a header in the brand colour
   * and beside the answers, the character above the greeting (styles/mascot.ts). 14px corners and a deeper shadow.
   */
  mascot: {
    ...PRESET_BASE.mascot,
    header: "solid",
    tokens: {
      ...PRESET_BASE.mascot.tokens,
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

  /** Friendly consumer look: large radii, soft shadow, bubbles in the brand colour. */
  rounded: {
    ...PRESET_BASE.rounded,
    tokens: {
      ...PRESET_BASE.rounded.tokens,
      "--ga-radius": "24px",
      "--ga-shadow": "0 18px 60px rgba(16,24,40,.22)",
      "--ga-user-bg": "var(--ga-accent)",
      "--ga-user-fg": "var(--ga-accent-text)",
    },
  },
};
