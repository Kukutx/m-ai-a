/**
 * The installation's theme (data-console-theme on <html>), light, dark or the system's choice (the person's), and
 * the organisation's accent colour on top (design §4.5 rule 2: defaults, profile, the organisation's brand, the
 * person's light or dark).
 */
import * as React from "react"
import { BRAND_VARS, brandVars, DEFAULT_THEME, THEME_ATTRIBUTE, themeOf, type ThemeName } from "@m-ai-a/tokens"

export type ThemeChoice = "light" | "dark" | "system"
const KEY = "m-ai-a-console-theme"

export function savedTheme(): ThemeChoice {
  try {
    const v = localStorage.getItem(KEY)
    if (v === "light" || v === "dark") return v
  } catch {}
  return "system"
}

const systemDark = () => typeof matchMedia === "function" && matchMedia("(prefers-color-scheme: dark)").matches

export function isDark(choice: ThemeChoice): boolean {
  return choice === "dark" || (choice === "system" && systemDark())
}

let brandAccent: string | null = null

/** The theme named on <html> (the server writes it into the page; setThemeName changes it). */
export function currentThemeName(): ThemeName {
  return themeOf(document.documentElement.getAttribute(THEME_ATTRIBUTE))
}

/**
 * The organisation's accent, worked out by the current theme's rules (its gradient, its tints) and made readable
 * on the current scheme's surfaces.
 */
function paintBrand(dark: boolean) {
  const style = document.documentElement.style
  for (const v of BRAND_VARS) style.removeProperty(v)
  for (const [k, v] of Object.entries(brandVars(brandAccent, dark ? "dark" : "light", currentThemeName()))) style.setProperty(k, v)
}

/**
 * Sets the installation's theme as the server names it (an unknown name is the default, which needs no attribute)
 * and repaints the organisation's colour by its rules. `undefined`: the server did not say; the page keeps the theme
 * it was served with.
 */
export function setThemeName(name: string | null | undefined): void {
  if (name === undefined) return
  const theme = themeOf(name)
  const root = document.documentElement
  if (theme === DEFAULT_THEME) root.removeAttribute(THEME_ATTRIBUTE)
  else root.setAttribute(THEME_ATTRIBUTE, theme)
  paintBrand(root.classList.contains("dark"))
}

export function applyTheme(choice: ThemeChoice): void {
  const dark = isDark(choice)
  const root = document.documentElement
  root.classList.toggle("dark", dark)
  root.style.colorScheme = dark ? "dark" : "light"
  paintBrand(dark)
}

/**
 * Asks for the fonts of the theme the page is served with as it opens, not when their first word is drawn: the menu, drawn
 * once the person is known, then has its names on the lines they keep. The platform's own fonts need none of this.
 */
export function askForFonts(): void {
  const style = getComputedStyle(document.documentElement)
  for (const [stack, weights] of Object.entries({ "--typeface-text": [400, 500, 600], "--typeface-heading": [700] }))
    for (const weight of weights) void document.fonts?.load(`${weight} 1em ${style.getPropertyValue(stack)}`).catch(() => {})
}

/** Sets (or clears, with null) the organisation's accent colour. */
export function setBrandAccent(accent: string | null, choice: ThemeChoice): void {
  brandAccent = accent
  paintBrand(isDark(choice))
}

/** The person's choice, applied at once and kept; follows the system while it is "system". */
export function useTheme(): [ThemeChoice, (c: ThemeChoice) => void] {
  const [choice, setChoice] = React.useState<ThemeChoice>(savedTheme)
  React.useEffect(() => {
    applyTheme(choice)
    if (choice !== "system" || typeof matchMedia !== "function") return
    const mql = matchMedia("(prefers-color-scheme: dark)")
    const onChange = () => applyTheme("system")
    mql.addEventListener("change", onChange)
    return () => mql.removeEventListener("change", onChange)
  }, [choice])
  const set = React.useCallback((c: ThemeChoice) => {
    try {
      if (c === "system") localStorage.removeItem(KEY)
      else localStorage.setItem(KEY, c)
    } catch {}
    setChoice(c)
  }, [])
  return [choice, set]
}
