/**
 * A side menu that is one piece and scrolls nothing by itself, as the classic console's (static/admin/lib/menu.js, the same
 * rules): one taller than the window moves with the page, down until its foot is at the window's bottom, up until its first
 * entry is at the window's top, and there it stays. The browser holds it at both (position: sticky, `menu-column` in
 * styles.css); between the two it stays in its column. What is set here is never seen: where the page's next turn finds the
 * menu in its column (--menu-at), noted while it is held. A menu that folds to its icons or opens (sidebar.tsx) goes
 * straight from its place to the next. The browser is ahead of this script, so while the page moves the
 * place noted is short of the edge, by as much as the page is fast: a sudden turn holds the menu that much longer, and does
 * not make it jump. Once the page rests, it is exact.
 */

import { atEnd } from "./menu-foot"

/** The page rests, where the browser does not say so (scrollend): ms without a scroll. */
const REST = 200
/** An entry the keyboard reached while the page moved is looked at again until this long after: ms. */
const SETTLED = 350
/** On its way the menu has another height in every frame: none for this long, and it has arrived: ms. */
const TURNED = 200

/** The menu on its way from one form to the other: from which height to which, and where its top is then in the window. */
interface Way {
  from: number
  to: number
  top: number
  end: number
  /** It is there, or back where it was; the page beside it may still be moved. */
  over?: boolean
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
  /** Its height and width when last measured, and where it was then in the window: its top, and its column's end. */
  let high = 0
  let wide = 0
  let seen = { top: 0, end: 0 }
  let way: Way | null = null
  let turned: ReturnType<typeof setTimeout> | undefined

  const write = (name: string, px: number) => Number.isFinite(px) && column.style.setProperty(name, `${px}px`)
  const put = (at: number, least = 0.5) => {
    if (!Number.isFinite(at) || Math.abs(at - rest) < least) return
    rest = at
    write("--menu-at", at)
  }
  /** Where the top of the menu is in the window, this tall: between its foot at the window's bottom and its top at the window's top, and never over its column. */
  const held = (tall: number, at: number, c: DOMRect) => {
    const foot = window.innerHeight - tall
    return Math.max(c.top, foot < 0 ? Math.min(0, Math.max(foot, at)) : foot)
  }
  const look = (c = column.getBoundingClientRect()) => void (seen = { top: held(high, c.top + rest, c), end: c.bottom })
  /** Notes where the menu is in its column; `step` is the page's last move, 0 at rest. */
  const note = (step: number) => {
    if (way) return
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
    look(c)
  }
  /**
   * As the menu folds or opens its height changes frame by frame: its way from where it was to where it will be. Its entries
   * stay where they are; where the page ends before the whole menu would, its foot stays at the window's bottom. The page
   * beside it gets longer or shorter meanwhile, and the browser may move it to follow: the way begins where the menu was
   * seen last, and what it is decided by is how the page was then; the menu keeps to it in the window.
   * With less motion it is at its end at once, the same way. Only longer or shorter, as with a new name in it, and at once:
   * no way.
   */
  const turn = (height: number, width: number) => {
    const changed = high > 0 && Math.abs(height - high) > 0.01
    // It was there already: another way, from here.
    if (way?.over && changed) way = null
    const c = column.getBoundingClientRect()
    if (!way && changed) {
      const to = atEnd(menu, () => menu.getBoundingClientRect().height)
      // Called back before it had moved: it has nowhere to go.
      if (Math.abs(to - high) < 0.5 || (Math.abs(to - height) < 0.5 && Math.abs(width - wide) < 0.5)) return
      const stays = held(to, seen.top, c)
      way = { from: high, to, top: seen.top, end: seen.end < stays + to ? held(to, -Infinity, c) : stays }
    }
    if (!way) return
    if (changed) {
      clearTimeout(turned)
      turned = setTimeout(arrive, TURNED)
    }
    const top = way.top + (way.end - way.top) * Math.min(1, Math.max(0, (height - way.from) / (way.to - way.from)))
    const at = Math.max(0, Math.min(top - c.top, c.height - height))
    put(at, 0)
    write("--menu-top", top)
    seen = { top: c.top + at, end: c.bottom }
    way.over = Math.min(Math.abs(height - way.from), Math.abs(height - way.to)) < 0.05
  }
  const measure = () => {
    const { height, width } = menu.getBoundingClientRect()
    moves = height > window.innerHeight + 0.5
    write("--menu-h", height)
    turn(height, width)
    high = height
    wide = width
    // (On its way it may be lower than with its top at the window's, as a menu that fits is beside the frame.)
    column.toggleAttribute("data-moves", moves && !way)
    column.toggleAttribute("data-turns", !!way)
    note(0)
  }
  /** The way is over, or no longer the right one: what was worked out for it goes, and the place is measured afresh. */
  const arrive = () => {
    way = null
    high = 0
    measure()
  }

  window.addEventListener(
    "scroll",
    () => {
      const step = window.scrollY - last
      last = window.scrollY
      if (way) return measure()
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
  const letGo = () => void (reached = null)
  for (const type of ["wheel", "touchstart", "pointerdown"]) window.addEventListener(type, letGo, { passive: true, signal })
  window.addEventListener("keydown", ({ key }) => key === "Tab" || key === "Shift" || letGo(), { signal })
  window.addEventListener("resize", arrive, { signal })
  const sizes = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure)
  sizes?.observe(menu)
  // The page gets longer or shorter of its own: after the menu, which begins its way from how it was.
  const page = sizes && new ResizeObserver(() => way || look())
  page?.observe(column)
  measure()
  return () => {
    stop.abort()
    sizes?.disconnect()
    page?.disconnect()
    clearTimeout(turned)
    clearTimeout(timer)
    clearTimeout(settled)
  }
}
