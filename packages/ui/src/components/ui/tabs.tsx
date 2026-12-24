"use client"

import * as React from "react"
import { ChevronLeftIcon, ChevronRightIcon } from "lucide-react"
import { Tabs as TabsPrimitive } from "radix-ui"
import { cn } from "../../lib/utils"

// m-ai-a: shadcn's tabs drawn as the designer's segmented choice (toggle.tsx, outline): the tabs sit in a groove, the
// chosen one is a raised card with its text in the primary and a primary border (3:1 against the groove, WCAG
// 1.4.11). They are always one row: one that is longer than its place scrolls sideways (styles.css, tabs-scroll), with
// the chosen tab in sight and, at each end that hides more, a shade and an arrow to press. A single tab wider than the
// page (large text on a phone) wraps its words. Arrow keys, Home and End move between
// the tabs (one tab stop for the list), as Radix does.
function Tabs({ className, ...props }: React.ComponentProps<typeof TabsPrimitive.Root>) {
  return <TabsPrimitive.Root data-slot="tabs" className={cn("flex flex-col gap-3", className)} {...props} />
}

/** The room an end's arrow takes of a row that scrolls, as the row's own scroll padding says it. */
const endRoom = (list: HTMLElement) => parseFloat(getComputedStyle(list).scrollPaddingInlineStart) || 0

/** Brings the chosen tab in sight, clear of the ends' arrows. Only the row scrolls, never the page. */
function showChosen(list: HTMLElement, behavior: ScrollBehavior) {
  const tab = list.querySelector<HTMLElement>('[role="tab"][data-state="active"]')
  if (!tab) return
  const room = endRoom(list)
  const row = list.getBoundingClientRect()
  const it = tab.getBoundingClientRect()
  // From its start when it is wider than the room between the two arrows.
  const back = it.left - row.left - room
  const on = it.right - row.right + room
  const by = back < 0 ? back : on > 0 ? Math.min(on, back) : 0
  // Also when it is in sight: a row still on its way elsewhere (an arrow pressed just before) stops here, or it would take the
  // tab out of sight again.
  list.scrollTo({ left: list.scrollLeft + by, behavior: by ? behavior : "instant" })
}

/**
 * A row's name for a router that puts back what was scrolled on a page (TanStack's `scrollRestoration`, by this attribute):
 * a new one each time a tab is chosen, so none is ever found again. Put back, the row would go where it was before the
 * choice, on another tab: at once after a press, and on the way Back.
 */
let names = Date.now()
const rename = (list: HTMLElement) => {
  list.dataset.scrollRestorationId = `tabs-${++names}`
}

/** After how many frames without a move a row counts as standing still. */
const STILL_FRAMES = 10

/**
 * Which ends of a row of tabs hide more of it, kept up to date; the chosen tab is in sight from the start. `leave`: the
 * person moves the row, so it is no longer brought back to the tab just chosen.
 */
function useEnds(ref: React.RefObject<HTMLElement | null>) {
  const [ends, setEnds] = React.useState({ before: false, after: false })
  const nextLook = React.useRef(0)
  const leave = React.useCallback(() => cancelAnimationFrame(nextLook.current), [])
  React.useLayoutEffect(() => {
    const list = ref.current
    if (!list) return
    const mark = () => {
      // A pixel's room: scrollLeft is a fraction at some zoom levels.
      const before = list.scrollLeft > 1
      const after = list.scrollLeft + list.clientWidth < list.scrollWidth - 1
      setEnds((was) => (was.before === before && was.after === after ? was : { before, after }))
    }
    const place = () => {
      showChosen(list, "instant")
      mark()
    }
    // The browser slides the row by itself, ahead of the place read here: on a slow device, one stopped on its way stands
    // further than that, with the chosen tab cut. So it is looked at again once it stands still, until that moves it no more.
    const settle = () => {
      leave()
      let was = NaN
      let still = 0
      let rest = NaN
      const look = () => {
        const at = list.scrollLeft
        still = at === was ? still + 1 : 0
        was = at
        if (still >= STILL_FRAMES) {
          if (at === rest) return
          rest = at
          still = 0
          showChosen(list, "auto")
        }
        nextLook.current = requestAnimationFrame(look)
      }
      nextLook.current = requestAnimationFrame(look)
    }
    rename(list)
    place()
    list.addEventListener("scroll", mark, { passive: true })
    list.addEventListener("pointerdown", leave, { passive: true })
    list.addEventListener("wheel", leave, { passive: true })
    // Another width: of the page, or of the words when their font has come.
    const sized = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(place)
    sized?.observe(list)
    void document.fonts?.ready.then(place)
    // Another tab chosen moves there as the stylesheet says; one added or taken away changes how much there is.
    const changed =
      typeof MutationObserver === "undefined"
        ? null
        : new MutationObserver(() => {
            rename(list)
            showChosen(list, "auto")
            mark()
            settle()
          })
    changed?.observe(list, { childList: true, subtree: true, attributeFilter: ["data-state"] })
    return () => {
      leave()
      list.removeEventListener("scroll", mark)
      list.removeEventListener("pointerdown", leave)
      list.removeEventListener("wheel", leave)
      sized?.disconnect()
      changed?.disconnect()
    }
  }, [ref, leave])
  return { ...ends, leave }
}

/**
 * The end of a row of tabs that goes on: a shade over the tab it cuts, whose words are gone a little before the arrow that
 * shows more of them. For the pointer and the finger alone: the keyboard and screen readers have the tabs themselves.
 */
function TabsMore({ side, onPress }: { side: "start" | "end"; onPress: () => void }) {
  const Icon = side === "start" ? ChevronLeftIcon : ChevronRightIcon
  return (
    <span
      aria-hidden="true"
      data-slot="tabs-more"
      data-side={side}
      className="absolute inset-y-0 flex w-11 cursor-pointer items-center from-track from-65% to-transparent text-muted-foreground hover:text-heading data-[side=end]:end-0 data-[side=end]:justify-end data-[side=end]:rounded-e-xl data-[side=end]:bg-linear-to-l data-[side=end]:pe-1.5 data-[side=start]:start-0 data-[side=start]:rounded-s-xl data-[side=start]:bg-linear-to-r data-[side=start]:ps-1.5 pointer-coarse:min-w-(--target-touch) [&_svg]:size-4"
      // The focus stays on the tab that has it.
      onMouseDown={(e) => e.preventDefault()}
      onClick={onPress}
    >
      <Icon />
    </span>
  )
}

function TabsList({ className, ...props }: React.ComponentProps<typeof TabsPrimitive.List>) {
  const list = React.useRef<HTMLDivElement>(null)
  const { before, after, leave } = useEnds(list)
  // As far as what is in sight between the two arrows.
  const go = (way: 1 | -1) => {
    const row = list.current
    leave()
    if (row) row.scrollBy({ left: way * (row.clientWidth - 2 * endRoom(row)) })
  }
  return (
    <div data-slot="tabs-row" className={cn("relative flex w-fit max-w-full min-w-0 rounded-xl bg-track text-foreground", className)}>
      <TabsPrimitive.List data-slot="tabs-list" className="tabs-scroll flex min-w-0 items-center gap-0.5 rounded-xl p-1" {...props} ref={list} />
      {before ? <TabsMore side="start" onPress={() => go(-1)} /> : null}
      {after ? <TabsMore side="end" onPress={() => go(1)} /> : null}
    </div>
  )
}

function TabsTrigger({ className, ...props }: React.ComponentProps<typeof TabsPrimitive.Trigger>) {
  return (
    <TabsPrimitive.Trigger
      data-slot="tabs-trigger"
      className={cn(
        "inline-flex min-h-7.5 max-w-full shrink-0 items-center justify-center gap-1.5 rounded-lg border border-transparent px-3.5 py-1 text-sm font-medium transition-[color,box-shadow] outline-none pointer-coarse:min-h-(--target-touch) hover:text-heading focus-visible:z-10 focus-visible:border-ring focus-visible:ring-(length:--focus-halo) focus-visible:ring-ring/50 disabled:pointer-events-none disabled:opacity-50 data-[state=active]:border-primary data-[state=active]:bg-card data-[state=active]:font-semibold data-[state=active]:text-primary data-[state=active]:shadow-md [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
        className
      )}
      {...props}
    />
  )
}

function TabsContent({ className, ...props }: React.ComponentProps<typeof TabsPrimitive.Content>) {
  return <TabsPrimitive.Content data-slot="tabs-content" className={cn("flex flex-col gap-4 outline-none", className)} {...props} />
}

export { Tabs, TabsList, TabsTrigger, TabsContent }
