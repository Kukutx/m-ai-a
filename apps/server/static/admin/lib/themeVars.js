/**
 * The classic console's variables from a theme of @m-ai-a/tokens (packages/tokens/src/themes.ts): which colour of
 * the theme each variable of admin.css takes, and the theme's shape (fonts, corners, text sizes, depth).
 * Used by scripts/classicTheme.ts, which writes every theme into themes.css, and by brand.js, which sets an
 * organisation's colour on top of the theme with the same names. No value lives here: only the names.
 */

/** admin.css variable → the theme's colour (themeColors). */
export const COLOR_VARS = {
  "--bg": "background",
  "--panel": "card",
  "--popover": "popover",
  "--side": "sidebar",
  "--fg": "foreground",
  "--ink": "heading",
  "--muted": "muted-foreground",
  "--icon": "icon",
  "--border": "border",
  "--border-strong": "input",
  "--divider": "divider",
  // A row, a menu entry or a quiet button under the pointer: neutral, so secondary text stays readable on it.
  "--hover": "secondary",
  // The quiet surface tinted with the accent (icon wells, avatars): accent-coloured text reads on it.
  "--tint": "accent",
  // Code, chips, neutral badges.
  "--code": "muted",
  "--field": "field",
  // The hint inside an empty field.
  "--placeholder": "placeholder",
  "--track": "track",
  // The primary colour: filled controls, and also links, focus lines and charts (readable on every surface).
  "--accent": "primary",
  "--accent-hover": "primary-hover",
  "--accent-fg": "primary-foreground",
  "--ring": "ring",
  // The chosen menu entry: its surface from --active-from to --active-to, its text.
  "--active-from": "tint-from",
  "--active-to": "tint-to",
  "--active-fg": "sidebar-primary",
  "--danger": "destructive",
  "--danger-fg": "destructive-foreground",
  "--danger-hover": "destructive-hover",
  // An error's message on its soft surface (alerts, refused badges).
  "--danger-soft": "destructive-soft",
  "--ok": "success",
  "--ok-soft": "success-soft",
  "--warn": "warning",
  "--warn-soft": "warning-soft",
  "--attention": "attention",
  "--attention-soft": "attention-soft",
  "--count": "count",
  "--count-fg": "count-foreground",
  "--overlay": "overlay",
  "--chart-1": "chart-1",
  "--chart-2": "chart-2",
  "--chart-3": "chart-3",
  "--chart-grid": "chart-grid",
  // Main buttons: their fill's three stops, under the pointer, and their text.
  "--fill-from": "button-from",
  "--fill-via": "button-via",
  "--fill-to": "button-to",
  "--fill-hover-from": "button-hover-from",
  "--fill-hover-via": "button-hover-via",
  "--fill-hover-to": "button-hover-to",
  "--fill-fg": "button-foreground",
  // Decoration only (never under text).
  "--decor-from": "decor-from",
  "--decor-via": "decor-via",
  "--decor-to": "decor-to",
};

/** The variables of `COLOR_VARS` with the theme's colours. */
export const colorVars = (colors) => Object.fromEntries(Object.entries(COLOR_VARS).map(([v, c]) => [v, colors[c]]));

/** The variables an organisation's colour changes: those whose colour is worked out from the accent. */
export const accentVars = (colors, accentColors) =>
  Object.fromEntries(Object.entries(COLOR_VARS).filter(([, c]) => accentColors.includes(c)).map(([v, c]) => [v, colors[c]]));

/**
 * admin.css variable → the theme's shape value (the tokens' themeShape: the same in light and dark). Shadows
 * (elevation-*) and text sizes (text-*) follow as --shadow-* and --text-*.
 */
export const SHAPE_VARS = {
  "--font-text": "typeface-text",
  "--font-heading": "typeface-heading",
  "--font-mono": "typeface-mono",
  // The base corner; admin.css sizes cards, controls and panels in proportion to it.
  "--radius-base": "radius",
  "--radius-pill": "pill-radius",
  "--control-border": "control-border",
  "--tracking-label": "label-tracking",
  "--gradient-angle": "gradient-angle",
  "--gradient-via": "gradient-via-at",
  // Main buttons, the chosen menu entry and decoration: the theme's gradient (flat when it has none).
  "--fill-primary": "button-fill",
  "--fill-primary-hover": "button-fill-hover",
  "--fill-active": "tint-fill",
  "--fill-decor": "decor-fill",
  // The side menu: its ground, an entry under the pointer, the entry of the page open now.
  "--menu-ground": "menu-ground",
  "--menu-hover": "menu-hover",
  "--menu-chosen": "menu-chosen",
  "--shadow-primary": "button-shadow",
};

/** The tokens' variable names → admin.css's, for the values that refer to other variables (the gradients). */
function renames() {
  const out = new Map();
  for (const [v, c] of [...Object.entries(COLOR_VARS), ...Object.entries(SHAPE_VARS)]) if (!out.has(c)) out.set(c, v);
  return out;
}

/** A tokens value with its var(--name) references in admin.css's names (var(--primary) → var(--accent)). */
export function classicValue(value) {
  const names = renames();
  return value.replace(/var\(--([a-z0-9-]+)\)/g, (all, name) => names.get(name) ? `var(${names.get(name)})` : all);
}

/**
 * The variables of the theme's shape (themeShape), in admin.css's names, without its fills (`fills`, the tokens'
 * themeFills): those read the colours, so they are declared with each scheme's colours (fillVars).
 */
export function shapeVars(shape, fills = {}) {
  const out = {};
  for (const [v, k] of Object.entries(SHAPE_VARS)) if (!(k in fills)) out[v] = classicValue(shape[k]);
  for (const [k, value] of Object.entries(shape)) {
    if (/^elevation-/.test(k)) out[`--shadow-${k.slice("elevation-".length)}`] = value;
    else if (/^text-[\w]+$/.test(k)) out[`--${k}`] = value;
  }
  return out;
}

/** The theme's fills (the tokens' themeFills: main buttons, the chosen menu entry, decoration) in admin.css's names. */
export function fillVars(fills) {
  const out = {};
  for (const [v, k] of Object.entries(SHAPE_VARS)) if (k in fills) out[v] = classicValue(fills[k]);
  return out;
}

/** A CSS block's declarations, one per line. */
export const declarations = (vars, indent = "  ") =>
  Object.entries(vars)
    .map(([k, v]) => `${indent}${k}:${v};`)
    .join("\n");
