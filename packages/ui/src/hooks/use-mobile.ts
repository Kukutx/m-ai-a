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
  // A new text size moves the breakpoint (it is in rem) and the stylesheet follows, but Chrome sends the query no
  // change event then (e2e/console-next-devices.spec.js): an empty box 1rem wide, watched for its size, tells.
  const probe = document.createElement("div")
  probe.setAttribute("aria-hidden", "true")
  probe.style.cssText = "position:absolute;width:1rem;height:0;overflow:hidden;visibility:hidden;pointer-events:none"
  document.body.append(probe)
  const watch = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(onChange)
  watch?.observe(probe)
  return () => {
    mql.removeEventListener("change", onChange)
    watch?.disconnect()
    probe.remove()
  }
}

export function useIsMobile() {
  return React.useSyncExternalStore(
    subscribe,
    () => window.matchMedia(DRAWER).matches,
    () => false
  )
}
