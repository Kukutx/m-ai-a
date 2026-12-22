/**
 * A side menu that is one piece and scrolls nothing by itself, as the classic console's (static/admin/lib/menu.js, the same
 * rules): one taller than the window moves with the page, down until its foot is at the window's bottom, up until its first
 * entry is at the window's top, and there it stays. The browser holds it at both (position: sticky, `menu-column` in
 * styles.css); between the two it stays in its column. What is set here is never seen: where the page's next turn finds the
 * menu in its column (--menu-at), noted while it is held. The browser is ahead of this script, so while the page moves the
 * place noted is short of the edge, by as much as the page is fast: a sudden turn holds the menu that much longer, and does
 * not make it jump. Once the page rests, it is exact.
 */

/** The page rests, where the browser does not say so (scrollend): ms without a scroll. */
const REST = 200

/** `menu` is the only child of its column. */
export function moveWithPage(menu: HTMLElement): () => void {
  const column = menu.parentElement!
  const stop = new AbortController()
  const { signal } = stop
  let rest = 0
  let last = window.scrollY
  let pace = 0
  let moves = false
  let timer: ReturnType<typeof setTimeout> | undefined

  const put = (at: number) => {
    if (Math.abs(at - rest) < 0.5) return
    rest = at
    column.style.setProperty("--menu-at", `${at}px`)
  }
  /** Notes where the menu is in its column; `step` is the page's last move, 0 at rest. */
  const note = (step: number) => {
    // The page's speed, step by step; it fades over a few steps, as the browser may be some ahead when the page turns.
    pace = step && Math.max(Math.abs(step), 0.7 * pace)
    if (!moves) return put(0)
    const c = column.getBoundingClientRect()
    const { height } = menu.getBoundingClientRect()
    const spare = 2 * pace
    let at = rest
    // Held with its foot at the window's bottom, or with its top at the window's top.
    if (step >= 0) at = Math.max(at, window.innerHeight - height - c.top - spare)
    if (step <= 0) at = Math.min(at, spare - c.top)
    put(Math.max(0, Math.min(at, c.height - height)))
  }
  const measure = () => {
    const { height } = menu.getBoundingClientRect()
    moves = height > window.innerHeight + 0.5
    column.style.setProperty("--menu-h", `${height}px`)
    column.toggleAttribute("data-moves", moves)
    note(0)
  }

  window.addEventListener(
    "scroll",
    () => {
      note(window.scrollY - last)
      last = window.scrollY
      if ("onscrollend" in window) return
      clearTimeout(timer)
      timer = setTimeout(note, REST, 0)
    },
    { passive: true, signal }
  )
  window.addEventListener("scrollend", () => note(0), { signal })
  // The keyboard on an entry while the page still moves: the browser brings it in sight from the place noted last, which may
  // be short of the menu's own.
  menu.addEventListener(
    "focusin",
    ({ target }) => {
      if (!moves || !(target instanceof Element) || !target.matches(":focus-visible")) return
      note(0)
      target.scrollIntoView({ block: "nearest" })
    },
    { signal }
  )
  window.addEventListener("resize", measure, { signal })
  const sizes = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure)
  sizes?.observe(menu)
  measure()
  return () => {
    stop.abort()
    sizes?.disconnect()
    clearTimeout(timer)
  }
}
