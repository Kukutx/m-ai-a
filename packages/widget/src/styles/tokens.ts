/**
 * Shared by every area: the design tokens (CSS custom properties) with their defaults on :host, their dark values,
 * and box sizing. Presets (presets.ts) and saved theme settings replace tokens through a separate :host rule; host pages
 * can override any token with `[data-m-ai-a]{--ga-…:…}`, which wins because outer rules beat :host. Docs: docs/theming.md.
 */
import { DEFAULT_Z_INDEX_OPEN, SYSTEM_FONT } from "../presets.js";

export const TOKENS = /* css */ `
:host{all:initial;
  /* colour */
  --ga-accent:#0b7f86;--ga-accent-text:#fff;--ga-accent-link:#0a797f;--ga-accent-ui:var(--ga-accent);--ga-focus:var(--ga-accent-link);
  --ga-bg:#ffffff;--ga-fg:#16181d;--ga-muted:#5f6672;--ga-faint:#6b7280;--ga-border:#e4e6ea;--ga-surface:#f3f4f6;
  --ga-surface-2:#f8f9fa;--ga-code-bg:#f3f4f6;--ga-danger:#b42318;--ga-scroll:rgba(16,24,40,.22);--ga-scroll-hover:rgba(16,24,40,.38);
  --ga-shadow:0 24px 56px -12px rgba(16,24,40,.28),0 8px 20px -8px rgba(16,24,40,.14),0 1px 3px rgba(16,24,40,.06);
  /* type */
  --ga-font:${SYSTEM_FONT};
  --ga-font-mono:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;--ga-font-size:14.5px;--ga-line-height:1.55;
  --ga-font-size-sm:calc(var(--ga-font-size) * .875);--ga-font-size-xs:calc(var(--ga-font-size) * .8);
  --ga-title-size:15px;--ga-title-weight:600;--ga-heading-size:22px;--ga-heading-weight:650;--ga-heading-color:inherit;
  /* every text size times --ga-text-scale (the saved text size and the visitor's browser setting, theme-base.ts) */
  --ga-text-scale:1;--ga-fs:calc(var(--ga-font-size) * var(--ga-text-scale));--ga-fs-sm:calc(var(--ga-font-size-sm) * var(--ga-text-scale));
  --ga-fs-xs:calc(var(--ga-font-size-xs) * var(--ga-text-scale));--ga-fs-title:calc(var(--ga-title-size) * var(--ga-text-scale));
  --ga-fs-heading:calc(var(--ga-heading-size) * var(--ga-text-scale));
  /* shape: every radius derives from --ga-radius, so radius 0 squares the whole widget */
  --ga-radius:16px;--ga-radius-sm:min(8px,var(--ga-radius));--ga-radius-md:min(12px,var(--ga-radius));
  --ga-radius-bubble:min(18px,calc(var(--ga-radius) * 1.125));--ga-radius-tail:min(6px,var(--ga-radius));--ga-radius-panel:min(20px,calc(var(--ga-radius) * 1.125));
  /* the field, the quick replies: pills, square only with radius 0 */
  --ga-radius-input:calc(var(--ga-radius) * 99);
  --ga-radius-control:50%;--ga-radius-pill:999px;--ga-avatar-radius:50%;--ga-composer-focus:var(--ga-accent-ui);
  /* the frame of an inline chat: 0 and none for one docked to the edges of a side panel */
  --ga-inline-radius:var(--ga-radius);--ga-inline-border:1px solid var(--ga-border);
  /* layout */
  --ga-width:400px;--ga-max-height:680px;--ga-offset-x:20px;--ga-offset-y:20px;--ga-launcher-size:56px;--ga-gap:12px;--ga-z-index:2147483000;--ga-z-index-open:${DEFAULT_Z_INDEX_OPEN};
  --ga-panel-bottom:calc(var(--ga-offset-y) + var(--ga-launcher-size) + var(--ga-gap));
  /* Above the panel: the button's distance from the bottom, at most 20px (a raised button does not lower the panel's top). */
  --ga-panel-top:min(var(--ga-offset-y),20px);
  /* components */
  --ga-header-bg:transparent;--ga-header-fg:inherit;--ga-header-border:var(--ga-border);--ga-header-button:var(--ga-muted);
  --ga-header-button-hover:var(--ga-surface);--ga-label-color:var(--ga-muted);--ga-label-weight:600;--ga-label-case:none;--ga-label-spacing:normal;--ga-label-size:var(--ga-fs-sm);--ga-disclaimer-align:center;--ga-user-bg:var(--ga-accent);--ga-user-fg:var(--ga-accent-text);
  --ga-card-bg:var(--ga-bg);--ga-tint:color-mix(in srgb,var(--ga-accent) 9%,var(--ga-bg));--ga-header-shadow:0 1px 0 rgba(16,24,40,.06),0 6px 14px -8px rgba(16,24,40,.28);
  --ga-launcher-bg:var(--ga-accent);--ga-launcher-fg:var(--ga-accent-text);--ga-launcher-radius:50%;--ga-launcher-pill-radius:26px;--ga-launcher-border:none;
  --ga-launcher-shadow:0 6px 24px rgba(0,0,0,.18),0 2px 6px rgba(0,0,0,.12)}
:host([data-ga-scheme=dark]){--ga-bg:#17181b;--ga-fg:#ececee;--ga-muted:#a4a8b1;--ga-faint:#8e939c;--ga-border:#2c2e33;--ga-surface:#25272c;
  --ga-surface-2:#1e2024;--ga-code-bg:#222429;--ga-shadow:0 24px 56px -12px rgba(0,0,0,.6),0 8px 20px -8px rgba(0,0,0,.4);--ga-danger:#f97066;--ga-card-bg:var(--ga-surface);
  --ga-tint:color-mix(in srgb,var(--ga-accent) 14%,var(--ga-bg));--ga-header-shadow:0 1px 0 rgba(0,0,0,.4),0 6px 14px -8px rgba(0,0,0,.6);
  --ga-scroll:rgba(255,255,255,.2);--ga-scroll-hover:rgba(255,255,255,.34)}
*,*::before,*::after{box-sizing:border-box}
`;
