/**
 * The button: the badge for replies from a person, written before the panel (and its styles) exist. The button's own
 * styles are in loader.ts, which every page loads, and the 1.0.47 button styles in launcher-look.ts, fetched on demand.
 */
export const UNREAD_STYLES = /* css */ `
.ga-badge{position:absolute;top:-4px;inset-inline-end:-4px;min-width:20px;height:20px;padding:0 5px;box-sizing:border-box;border-radius:10px;
background:#b42318;color:#fff;font:700 12px/20px system-ui,sans-serif;text-align:center;box-shadow:0 0 0 2px var(--ga-bg,#fff);pointer-events:none}
.ga-unread-sr{position:absolute;width:1px;height:1px;margin:-1px;overflow:hidden;clip:rect(0,0,0,0);white-space:nowrap;border:0}
@media (forced-colors:active){.ga-badge{border:1px solid CanvasText}}
`;
