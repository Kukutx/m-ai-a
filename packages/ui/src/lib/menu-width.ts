/**
 * The side menu's width, where the menu stands beside the page: the classic console's (static/admin/lib/side.js, the same
 * rules). Its edge is pulled, or moved with the arrow keys, between the smallest and the largest width (--sidebar-least,
 * --sidebar-most: packages/tokens/src/console.ts); pulled well under the smallest, the menu folds to a rail of its icons, as
 * its button does without any pulling. On the way there the menu keeps its smallest width and the edge closes over it like a
 * curtain, its words fading: nothing in it is laid out again. A double click on the edge gives the usual width back.
 * The choice stays in this browser under the name the app gives (SidebarProvider's `kept`), and only then; the width is kept
 * in CSS px at a text of 100 % and set in rem, so the menu widens with the person's text.
 */
import { holdMenu } from "./moving-menu"
import { onlyOnce } from "./only-once"

/** One press of an arrow key, in px at a text of 100 %. */
const STEP = 10
/** A press that moves less than this is no pull: px. */
const STILL = 3
/** How far beyond the middle between the rail and the smallest width the edge folds the menu, and opens it: a hand at rest there changes nothing. */
const SWAY = 11
/** The px of 1rem at a text of 100 %. */
const REM = 16

/** `width`: the one chosen, none for the usual one; it is kept while the menu is folded (`rail`). */
interface Kept {
  width?: number
  rail?: true
}

/** What is in the browser now, written by any tab. */
function stored(key: string): Kept {
  try {
    const { width, rail } = JSON.parse(localStorage.getItem(key) ?? "{}") as { width?: unknown; rail?: unknown }
    return { ...(Number.isFinite(width) ? { width: width as number } : {}), ...(rail === true ? { rail } : {}) }
  } catch {
    return {}
  }
}

/** Keeps what is changed, and only that: what another tab chose meanwhile stays. `undefined` takes it back. */
export function keepMenu(key: string, change: { [K in keyof Kept]: Kept[K] | undefined }) {
  const all = { ...stored(key), ...change }
  try {
    if (all.width || all.rail) localStorage.setItem(key, JSON.stringify(all))
    else localStorage.removeItem(key)
  } catch {}
}

function apply(width: number | undefined) {
  const { style } = document.documentElement
  if (width) style.setProperty("--sidebar-set", `${width / REM}rem`)
  else style.removeProperty("--sidebar-set")
}

/** The menu as wide as it was left in this browser: before the first paint. */
export const applyMenuWidth = (key: string): void => apply(stored(key).width)
/** Whether it was left folded. */
export const menuFolded = (key: string): boolean => Boolean(stored(key).rail)

const size = (name: string) => parseFloat(getComputedStyle(document.documentElement).getPropertyValue(name))

/**
 * Watches the edge, whose only child is the `separator` the keyboard moves; `edge` stands in the menu's column, beside the
 * page. `key`: the name the width is kept under, if it is. `folded` and `turn`: the menu's form, and how to change it at once.
 * `say` tells assistive technology how wide the menu is.
 */
export function watchMenuEdge(
  edge: HTMLElement,
  { key, folded, turn, words }: { key: string | undefined; folded: () => boolean; turn: (folded: boolean) => void; words: () => string }
): { say: () => void; stop: () => void } {
  const column = edge.parentElement!
  // The page reads where the edge is too (--menu-gives).
  const both = column.parentElement!
  const bar = edge.firstElementChild!
  const root = document.documentElement
  const stop = new AbortController()
  const { signal } = stop
  const px = (at100: number) => (at100 * parseFloat(getComputedStyle(root).fontSize)) / REM
  /** Chosen in px as the screen shows it. */
  const choose = (shown: number | undefined) => {
    const width = shown && Math.round(shown / px(1))
    holdMenu(column)
    apply(width)
    if (key) keepMenu(key, { width })
  }

  const say = (width = size(folded() ? "--sidebar-width-icon" : "--sidebar-width")) => {
    const rail = folded()
    const value = { now: width, min: size(rail ? "--sidebar-width-icon" : "--sidebar-least"), max: size("--sidebar-most") }
    for (const [name, v] of Object.entries(value)) bar.setAttribute(`aria-value${name}`, String(Math.round(v)))
    bar.setAttribute("aria-valuetext", rail ? words() : `${Math.round(width)} px`)
  }

  /** Lets go of the edge a pointer holds. */
  let drop: (() => void) | null = null
  edge.addEventListener(
    "pointerdown",
    (e) => {
      if (e.button || !e.isPrimary) return
      drop?.()
      const start = e.clientX
      const from = column.getBoundingClientRect().width
      const before = folded()
      const [rail, least, most] = [size("--sidebar-width-icon"), size("--sidebar-least"), size("--sidebar-most")]
      const middle = (rail + least) / 2
      let [x, frame, pulled] = [start, 0, false]
      const width = () => Math.round(Math.min(most, Math.max(rail, from + x - start)))
      // One write to the page for each frame it draws, however often the pointer tells where it is.
      const draw = () => {
        frame = 0
        holdMenu(column)
        const w = width()
        const under = w < middle + (folded() ? SWAY : -SWAY)
        if (under !== folded()) turn(under)
        both.style.setProperty("--menu-now", `${w}px`)
        both.style.setProperty("--menu-words", String(under || w >= least ? 1 : (w - middle + SWAY) / (least - middle + SWAY)))
        say(w)
      }
      const held = new AbortController()
      // The menu goes from where the edge is now to the choice, in one move (sidebar.tsx).
      drop = () => {
        drop = null
        held.abort()
        cancelAnimationFrame(frame)
        if (pulled) holdMenu(column)
        root.removeAttribute("data-pulling")
        both.style.removeProperty("--menu-now")
        both.style.removeProperty("--menu-words")
      }
      const undo = () => {
        if (pulled && before !== folded()) turn(before)
        drop?.()
        if (pulled) say()
      }
      const end = () => {
        if (pulled && edge.isConnected) {
          draw()
          if (!folded()) choose(Math.max(least, width()))
        }
        drop?.()
        if (pulled && edge.isConnected) say()
      }
      const { signal } = held
      edge.setPointerCapture(e.pointerId)
      edge.addEventListener(
        "pointermove",
        (m) => {
          x = m.clientX
          if (!pulled) {
            if (Math.abs(x - start) < STILL) return
            pulled = true
            root.setAttribute("data-pulling", "")
          }
          frame ||= requestAnimationFrame(draw)
        },
        { signal }
      )
      edge.addEventListener("lostpointercapture", end, { signal })
      // Taken by the system (a finger that scrolls the page), or given up with Escape: as it was.
      edge.addEventListener("pointercancel", undo, { signal })
      window.addEventListener(
        "keydown",
        (k) => {
          if (k.key !== "Escape") return
          k.preventDefault()
          k.stopPropagation()
          undo()
        },
        { capture: true, signal }
      )
    },
    { signal }
  )
  // The pointer leaves the focus where it was: the next key is not the edge's.
  edge.addEventListener("mousedown", (e) => e.preventDefault(), { signal })
  edge.addEventListener(
    "dblclick",
    (e) => {
      if (folded()) onlyOnce(e)
      choose(undefined)
      if (folded()) turn(false)
      say()
    },
    { signal }
  )

  bar.addEventListener(
    "keydown",
    (event) => {
      const e = event as KeyboardEvent
      if (e.ctrlKey || e.altKey || e.metaKey) return
      const now = size("--sidebar-width")
      const keys: Record<string, number> = { ArrowLeft: now - px(STEP), ArrowRight: now + px(STEP), Home: 0, End: Infinity, Enter: now }
      const to = keys[e.key]
      if (to === undefined) return
      e.preventDefault()
      // Folded, the way out opens it as wide as it was.
      if (e.key === "Enter" || (folded() && e.key === "ArrowRight")) return turn(!folded())
      // The rail is as narrow as it gets.
      if (folded() && e.key !== "End") return
      choose(Math.min(size("--sidebar-most"), Math.max(size("--sidebar-least"), to)))
      if (folded()) turn(false)
      say()
    },
    { signal }
  )
  window.addEventListener("resize", () => root.hasAttribute("data-pulling") || say(), { passive: true, signal })
  return {
    say,
    stop: () => {
      stop.abort()
      drop?.()
    },
  }
}
