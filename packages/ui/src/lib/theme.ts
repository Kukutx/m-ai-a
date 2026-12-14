/**
 * Light, dark or the system's choice (the person's), and the organisation's accent colour on top of the token theme
 * (design §4.5 rule 2: defaults, profile, the organisation's brand, the person's light or dark).
 */
import * as React from "react"
import { consoleDark, consoleLight, contrastText, readableOn, toHex } from "@m-ai-a/tokens"

export type ThemeChoice = "light" | "dark" | "system"
const KEY = "m-ai-a-console-theme"
const BRAND_VARS = ["--primary", "--primary-foreground", "--ring", "--sidebar-primary", "--sidebar-primary-foreground", "--sidebar-ring"]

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

/** The organisation's accent, made readable as text and as a button on the surfaces of the current scheme. */
function paintBrand(dark: boolean) {
  const style = document.documentElement.style
  const hex = toHex(brandAccent)
  if (!hex) {
    for (const v of BRAND_VARS) style.removeProperty(v)
    return
  }
  const primary = dark ? readableOn(hex, consoleDark.card, 4.5) : readableOn(hex, consoleLight.background, 4.5)
  const fg = contrastText(primary)
  for (const [k, v] of [
    ["--primary", primary],
    ["--primary-foreground", fg],
    ["--ring", primary],
    ["--sidebar-primary", primary],
    ["--sidebar-primary-foreground", fg],
    ["--sidebar-ring", primary],
  ] as const)
    style.setProperty(k, v)
}

export function applyTheme(choice: ThemeChoice): void {
  const dark = isDark(choice)
  const root = document.documentElement
  root.classList.toggle("dark", dark)
  root.style.colorScheme = dark ? "dark" : "light"
  paintBrand(dark)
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
