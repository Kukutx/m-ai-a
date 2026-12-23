/**
 * The side menu's width, where the menu stands beside the page: the classic console's (static/admin/lib/side.js, the same
 * rules). Its edge is pulled, or moved with the arrow keys, between the smallest and the largest width (--sidebar-least,
 * --sidebar-most: packages/tokens/src/console.ts); pulled well under the smallest, the menu folds to a rail of its icons, as
 * its button does without any pulling. On the way there the menu keeps its smallest width and the edge closes over it like a
 * curtain, its words fading: nothing in it is laid out again. A double click on the edge gives the usual width back.
 * The choice stays in this browser, one for both consoles; the width is kept in CSS px at a text of 100 % and set in rem, so
 * here the menu widens with the person's text.
 */
const KEPT = "m-ai-a-admin-side"
/** One press of an arrow key, in px at a text of 100 %. */
const STEP = 10
/** A press that moves less than this is no pull: px. */
const STILL = 3
/** The px of 1rem at a text of 100 %. */
const REM = 16

/** `width`: the one chosen, none for the usual one; it is kept while the menu is folded (`rail`). */
interface Kept {
  width?: number
  rail?: true
}

function kept(): Kept {
  try {
    const { width, rail } = JSON.parse(localStorage.getItem(KEPT) ?? "{}") as { width?: unknown; rail?: unknown }
    return { ...(Number.isFinite(width) ? { width: width as number } : {}), ...(rail === true ? { rail } : {}) }
  } catch {
    return {}
  }
}

function keep(choice: Kept) {
  try {
    if (choice.width || choice.rail) localStorage.setItem(KEPT, JSON.stringify(choice))
    else localStorage.removeItem(KEPT)
  } catch {}
  apply(choice)
}

function apply({ width }: Kept) {
  const { style } = document.documentElement
  if (width) style.setProperty("--sidebar-set", `${width / REM}rem`)
  else style.removeProperty("--sidebar-set")
}

/** The menu as wide as it was left in this browser: before the first paint. */
export const applyMenuWidth = (): void => apply(kept())
/** Whether it was left folded. */
export const menuFolded = (): boolean => Boolean(kept().rail)
export function keepMenuFolded(folded: boolean): void {
  const { width } = kept()
  keep({ ...(width ? { width } : {}), ...(folded ? { rail: true } : {}) })
}

const size = (name: string) => parseFloat(getComputedStyle(document.documentElement).getPropertyValue(name))

/**
 * Watches the edge, whose only child is the `separator` the keyboard moves; `edge` stands in the menu's column. `folded` and
 * `turn`: the menu's form, and how to change it at once. `say` tells assistive technology how wide the menu is.
 */
export function watchMenuEdge(edge: HTMLElement, { folded, turn, words }: { folded: () => boolean; turn: (folded: boolean) => void; words: () => string }): { say: () => void; stop: () => void } {
  const column = edge.parentElement!
  const bar = edge.firstElementChild!
  const root = document.documentElement
  const stop = new AbortController()
  const { signal } = stop
  const px = (at100: number) => (at100 * parseFloat(getComputedStyle(root).fontSize)) / REM
  /** Chosen in px as the screen shows it. */
  const choose = (width: number) => keep({ ...kept(), width: Math.round(width / px(1)) })

  const say = (width = size(folded() ? "--sidebar-width-icon" : "--sidebar-width")) => {
    const rail = folded()
    const value = { now: width, min: size(rail ? "--sidebar-width-icon" : "--sidebar-least"), max: size("--sidebar-most") }
    for (const [name, v] of Object.entries(value)) bar.setAttribute(`aria-value${name}`, String(Math.round(v)))
    bar.setAttribute("aria-valuetext", rail ? words() : `${Math.round(width)} px`)
  }

  let pull: AbortController | null = null
  edge.addEventListener(
    "pointerdown",
    (e) => {
      if (e.button || !e.isPrimary) return
      const start = e.clientX
      const from = column.getBoundingClientRect().width
      const [rail, least, most] = [size("--sidebar-width-icon"), size("--sidebar-least"), size("--sidebar-most")]
      const middle = (rail + least) / 2
      let [x, frame, pulled] = [start, 0, false]
      const width = () => Math.round(Math.min(most, Math.max(rail, from + x - start)))
      // One write to the page for each frame it draws, however often the pointer tells where it is.
      const draw = () => {
        frame = 0
        const w = width()
        const under = w < middle
        if (under !== folded()) turn(under)
        column.style.setProperty("--menu-now", `${w}px`)
        column.style.setProperty("--menu-words", String(under || w >= least ? 1 : (w - middle) / (least - middle)))
        say(w)
      }
      const end = () => {
        pull?.abort()
        cancelAnimationFrame(frame)
        if (pulled && edge.isConnected) {
          draw()
          if (width() >= middle) choose(Math.max(least, width()))
        }
        // From where the edge is now to the choice, in one move (sidebar.tsx).
        root.removeAttribute("data-pulling")
        column.style.removeProperty("--menu-now")
        column.style.removeProperty("--menu-words")
        if (pulled && edge.isConnected) say()
      }
      pull = new AbortController()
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
        { signal: pull.signal }
      )
      // However it ends: let go, taken by the system, or the page drawn again under it.
      edge.addEventListener("lostpointercapture", end, { signal: pull.signal })
    },
    { signal }
  )
  edge.addEventListener(
    "dblclick",
    () => {
      keep({})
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
      if (folded() && e.key === "ArrowLeft") return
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
      pull?.abort()
      root.removeAttribute("data-pulling")
    },
  }
}
