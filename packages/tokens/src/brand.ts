/**
 * An organisation's colour on top of the installation's theme. It takes the place of the theme's accent: the
 * primary colour, the main buttons' fill, the decoration gradient, the tints and the chosen menu entry are worked
 * out from it by the theme's own rules (themes.ts: gradient on or off, tints or neutrals), each made readable on that
 * scheme's surfaces. Everything else stays the theme's; the organisation's name and logo come with its brand from
 * the server (`me.brand`, `/auth/brand`).
 */
import { toHex } from "./color.ts";
import { ACCENT_COLORS, DEFAULT_THEME, themeColors, type Scheme, type ThemeName } from "./themes.ts";

/** The variables an organisation's colour sets in one scheme of a theme; none for a value that is not a colour. */
export function brandVars(primary: string | null | undefined, scheme: Scheme, theme: ThemeName = DEFAULT_THEME): Record<string, string> {
  const hex = toHex(primary);
  if (!hex) return {};
  const colors = themeColors(theme, scheme, hex);
  return Object.fromEntries(ACCENT_COLORS.map((name) => [`--${name}`, colors[name]]));
}

/** Every variable brandVars may set, to clear them. */
export const BRAND_VARS: readonly string[] = ACCENT_COLORS.map((name) => `--${name}`);
