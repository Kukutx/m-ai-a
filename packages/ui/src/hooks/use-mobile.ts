import * as React from "react"
import { consoleShape } from "@m-ai-a/tokens"

// m-ai-a: the menu is a drawer below the side menu's breakpoint (consoleShape.sidebar.breakpoint), read with the same
// media query as the CSS's `side-menu:` variant, in rem, so both agree at any text size (shadcn's compared 768 CSS px
// with a width in rem, and between the two the menu could not open). The query answers at once, so the first render
// is already right, and again on every resize, rotation and change of the browser's text size.
const DRAWER = `(width < ${consoleShape.sidebar.breakpoint})`

function subscribe(onChange: () => void) {
  const mql = window.matchMedia(DRAWER)
  mql.addEventListener("change", onChange)
  return () => mql.removeEventListener("change", onChange)
}

export function useIsMobile() {
  return React.useSyncExternalStore(
    subscribe,
    () => window.matchMedia(DRAWER).matches,
    () => false
  )
}
