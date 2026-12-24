/**
 * A side menu that is one piece and scrolls nothing by itself, as the classic console's (static/admin/lib/menu.js, the same
 * rules): one taller than the window moves with the page, down until its foot is at the window's bottom, up until its first
 * entry is at the window's top, and there it stays. The browser holds it at both (position: sticky, `menu-column` in
 * styles.css); between the two it stays in its column. What is set here is never seen: where the page's next turn finds the
 * menu in its column (--menu-at), noted while it is held. The browser is ahead of this script, so while the page moves the
 * place noted is short of the edge, by as much as the page is fast: a sudden turn holds the menu that much longer, and does
 * not make it jump. Once the page rests, it is exact.
 * A menu that folds to its icons, opens or gets another width (sidebar.tsx, menu-width.ts) gets taller or shorter, and so
 * does the page beside it: meanwhile it is held in the window, and its place is worked out anew in every frame, from where it
 * was before the first change (holdMenu) and how tall it is now, by nothing else: cut short or turned back at any moment, it
 * is where it has to be.
 */

/** The page rests, where the browser does not say so (scrollend): ms without a scroll. */
const REST = 200
/** An entry the keyboard reached while the page moved is looked at again until this long after: ms. */
const SETTLED = 350
/** Held while it folds, opens or gets another width, and until nothing of it has changed for this many frames: the page beside it may follow a little later. */
const STILL = 6
/** Less of the page than this under the window: a menu that gets taller may be longer than what is left. More than it grows by as it opens: px. */
const ROOM = 160

const between = (least: number, n: number, most: number) => Math.max(least, Math.min(n, most))

const holds = new WeakMap<Element, () => void>()
/** Called just before the menu in this column changes its form or its width. */
export const holdMenu = (column: Element | null | undefined) => {
  if (column) holds.get(column)?.()
}

/** `menu` is alone in its column, but for its edge, which takes no room there. */
export function moveWithPage(menu: HTMLElement): () => void {
  const column = menu.parentElement!
  const stop = new AbortController()
  const { signal } = stop
  let rest = 0
  let last = window.scrollY
  let pace = 0
  let moves = false
  let timer: ReturnType<typeof setTimeout> | undefined
  let reached: Element | null = null
  let settled: ReturnType<typeof setTimeout> | undefined
  /** While it is held: where its top, or its foot, was in the window before the first change. */
  let held: { top: number } | { foot: number } | null = null
  let frame = 0
  let still = 0
  let size = ""

  const put = (at: number, least = 0.5) => {
    if (Math.abs(at - rest) < least) return
    rest = at
    column.style.setProperty("--menu-at", `${at}px`)
  }
  /** Notes where the menu is in its column; `step` is the page's last move, 0 at rest. */
  const note = (step: number) => {
    if (held) return
    // The page's speed, step by step; it fades over a few steps, as the browser may be some ahead when the page turns.
    pace = step && Math.max(Math.abs(step), 0.7 * pace)
    const c = column.getBoundingClientRect()
    const { height } = menu.getBoundingClientRect()
    const spare = 2 * pace
    let at = rest
    // Held with its foot at the window's bottom, or with its top at the window's top.
    if (step >= 0) at = Math.max(at, window.innerHeight - height - c.top - spare)
    if (step <= 0) at = Math.min(at, spare - c.top)
    put(moves ? Math.max(0, Math.min(at, c.height - height)) : 0)
  }
  /**
   * The menu held in the window, as tall as it is now: its top stays where it was or, near the page's end, its foot does; the
   * foot never higher than the window's bottom and the top never lower than the window's, nor out of its column.
   */
  const place = (height: number, was: NonNullable<typeof held>) => {
    const c = column.getBoundingClientRect()
    const top = between(window.innerHeight - height, "top" in was ? was.top : was.foot - height, 0)
    put(between(0, top - c.top, c.height - height), 0)
    column.style.setProperty("--menu-top", `${top}px`)
  }
  const measure = () => {
    const { height } = menu.getBoundingClientRect()
    moves = height > window.innerHeight + 0.5
    column.style.setProperty("--menu-h", `${height}px`)
    column.toggleAttribute("data-moves", moves)
    if (held) place(height, held)
    else note(0)
  }
  const letGo = () => {
    if (!held) return
    cancelAnimationFrame(frame)
    held = null
    column.removeAttribute("data-turns")
    note(0)
  }
  /** One frame of a menu that is held. */
  const turn = () => {
    measure()
    const now = `${menu.getBoundingClientRect().height} ${column.getBoundingClientRect().width}`
    still = now === size ? still + 1 : 0
    size = now
    if (still < STILL) frame = requestAnimationFrame(turn)
    else letGo()
  }
  holds.set(column, () => {
    still = 0
    if (held) return
    const { top, bottom: foot } = menu.getBoundingClientRect()
    const c = column.getBoundingClientRect()
    held = c.bottom - window.innerHeight < Math.min(ROOM, -c.top) ? { foot } : { top }
    measure()
    column.toggleAttribute("data-turns", true)
    frame = requestAnimationFrame(turn)
  })

  window.addEventListener(
    "scroll",
    () => {
      const step = window.scrollY - last
      last = window.scrollY
      if (held) return measure()
      note(step)
      if ("onscrollend" in window) return
      clearTimeout(timer)
      timer = setTimeout(note, REST, 0)
    },
    { passive: true, signal }
  )
  // The keyboard on an entry while the page still moves (End, the wheel): the page stops where it is, and the entry comes
  // whole in sight. The browser may have moved the page on meanwhile: looked at again as it comes to rest.
  const inSight = () => {
    if (!reached || document.activeElement !== reached) return
    const { top, bottom } = reached.getBoundingClientRect()
    if (top >= 0 && bottom <= window.innerHeight) return
    note(0)
    reached.scrollIntoView({ block: "nearest", behavior: "instant" })
  }
  window.addEventListener(
    "scrollend",
    () => {
      note(0)
      inSight()
    },
    { signal }
  )
  menu.addEventListener(
    "focusin",
    ({ target }) => {
      if (!moves || !(target instanceof Element) || !target.matches(":focus-visible")) return
      letGo()
      window.scrollTo({ top: window.scrollY, behavior: "instant" })
      note(0)
      target.scrollIntoView({ block: "nearest", behavior: "instant" })
      reached = target
      clearTimeout(settled)
      settled = setTimeout(() => {
        inSight()
        reached = null
      }, SETTLED)
    },
    { signal }
  )
  // The person moves the page on themselves: it goes where they take it.
  const leave = () => void (reached = null)
  for (const type of ["wheel", "touchstart", "pointerdown"]) window.addEventListener(type, leave, { passive: true, signal })
  window.addEventListener("wheel", letGo, { passive: true, signal })
  // (A finger that pulls the menu's edge does not move the page.)
  window.addEventListener("touchmove", () => document.documentElement.hasAttribute("data-pulling") || letGo(), { passive: true, signal })
  window.addEventListener("keydown", ({ key }) => key === "Tab" || key === "Shift" || leave(), { signal })
  window.addEventListener(
    "resize",
    () => {
      letGo()
      measure()
    },
    { signal }
  )
  const sizes = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure)
  sizes?.observe(menu)
  measure()
  return () => {
    stop.abort()
    sizes?.disconnect()
    holds.delete(column)
    cancelAnimationFrame(frame)
    clearTimeout(timer)
    clearTimeout(settled)
  }
}
