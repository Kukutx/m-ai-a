"use client"

import * as React from "react"
import { flushSync } from "react-dom"
import { FLOAT } from "@m-ai-a/tokens"
import { cn } from "../../lib/utils"
import { Tooltip as TooltipPrimitive } from "radix-ui"
import { usePortalContainer } from "../../lib/portal"

/** The tooltips of a page know of each other. */
interface Group {
  /** Which button shows its words now, and when the last one closed. */
  shown: Element | null
  closedAt: number
  /** The pointer has not moved since the keyboard showed a name: what comes under it as the page scrolls keeps its own. */
  rests: boolean
  /** The last key closed or opened something: the focus that follows is given by the page, not reached with the keyboard. */
  given: boolean
}
/** None above: a Tooltip alone (a page mounted by itself, in a test) brings its own. */
const GroupContext = React.createContext<React.RefObject<Group> | null>(null)
/** How long after the keyboard reached a button the page may scroll to show it (ms): its name goes with it. */
const SCROLLS = 500
const GIVES = ["Escape", "Enter", " "]

/**
 * m-ai-a: one for the whole page: the first tooltip waits a moment under the pointer, the neighbour of one just left
 * comes at once (Tooltip, not Radix's own count, which starts the wait again under a tooltip that is still open), and so
 * does the one of a button the keyboard reaches.
 */
function TooltipProvider({
  delayDuration = FLOAT.delay,
  ...props
}: Omit<React.ComponentProps<typeof TooltipPrimitive.Provider>, "skipDelayDuration" | "disableHoverableContent">) {
  const groupRef = React.useRef<Group>({ shown: null, closedAt: 0, rests: false, given: false })
  React.useEffect(() => {
    // A browser may tell of a pointer at rest, as the page scrolls under it, as if it had moved: same place, no move.
    let at = ""
    const moved = ({ clientX, clientY }: PointerEvent) => {
      const now = `${clientX},${clientY}`
      if (now !== at) groupRef.current.rests = false
      at = now
    }
    const typed = ({ key }: KeyboardEvent) => {
      groupRef.current.given = GIVES.includes(key)
    }
    document.addEventListener("pointermove", moved, { capture: true, passive: true })
    document.addEventListener("keydown", typed, { capture: true })
    return () => {
      document.removeEventListener("pointermove", moved, { capture: true })
      document.removeEventListener("keydown", typed, { capture: true })
    }
  }, [])
  return (
    <GroupContext.Provider value={groupRef}>
      <TooltipPrimitive.Provider data-slot="tooltip-provider" delayDuration={delayDuration} skipDelayDuration={0} {...props} />
    </GroupContext.Provider>
  )
}

/** A tooltip's button and its words, and what the pointer does on the two. */
interface Pair {
  trigger: React.RefObject<HTMLButtonElement | null>
  content: React.RefObject<HTMLDivElement | null>
  /** The pointer moved on the button. False: its words do not come for that. */
  enter: () => boolean
  leave: (event: React.PointerEvent, from: "trigger" | "content") => void
  /** On the words: what can be pressed under them comes first. */
  over: (event: React.PointerEvent) => void
  /** The button has the keyboard's focus. False: the page gave it, and its words do not come for that. */
  reach: () => boolean
  press: (event: React.PointerEvent) => void
  close: () => void
}
const PairContext = React.createContext<Pair | null>(null)

function usePair(): Pair {
  const pair = React.useContext(PairContext)
  if (!pair) throw new Error("A tooltip's button and words go inside a Tooltip.")
  return pair
}

/** How each button on the page shows its words, and takes them away. */
const tooltips = new WeakMap<Element, (open: boolean, sure?: boolean) => void>()
const PRESSED = "a[href], button, input, select, textarea, summary, label, [role=button], [role=link], [role=menuitem], [role=tab], [role=option]"

/**
 * m-ai-a: the words stay while the pointer is on their button, on them, or in the gap between (WCAG 1.4.13), and close at
 * once anywhere else, so the only name shown is that of the button under the pointer. Radix's own way, an area drawn
 * towards the words, kept them open over a neighbour the pointer had jumped to: a bin named "Documents". Where they
 * cover something that can be pressed (the row above's button), that comes before them: they go, its own words show, and
 * a press there is its. A button that was pressed keeps its name to itself until the pointer has left it; the one the
 * keyboard reached shows it through the scroll that brings it into view, whatever comes under a pointer at rest.
 */
function Tooltip(props: TooltipProps) {
  const shared = React.useContext(GroupContext)
  return shared ? (
    <SharedTooltip {...props} />
  ) : (
    <TooltipProvider>
      <SharedTooltip {...props} />
    </TooltipProvider>
  )
}

type TooltipProps = Omit<React.ComponentProps<typeof TooltipPrimitive.Root>, "disableHoverableContent">

function SharedTooltip({ open: openProp, defaultOpen = false, onOpenChange, ...props }: TooltipProps) {
  const groupRef = React.useContext(GroupContext)!
  const [own, setOwn] = React.useState(defaultOpen)
  const open = openProp ?? own
  const trigger = React.useRef<HTMLButtonElement>(null)
  const content = React.useRef<HTMLDivElement>(null)
  // The next close is the one Radix makes when the pointer leaves the button, here for the words: not taken.
  const kept = React.useRef(false)
  // The pointer has moved on the button since it came: its words come then, not again after Escape or a press.
  const entered = React.useRef(false)
  const pressed = React.useRef(false)
  const reachedAt = React.useRef(0)
  /** The pointer does not bring the words: it pressed the button, or it is at rest while the keyboard shows another's. */
  const held = () => {
    const { shown, rests } = groupRef.current
    return pressed.current || (rests && Boolean(shown?.matches(":focus-visible")))
  }
  /** `sure`: a close that is meant (Escape, a press, the focus gone, another's words), not the library's own for a scroll. */
  const change = (next: boolean, sure = false) => {
    if (!next && !sure && kept.current) {
      kept.current = false
      return
    }
    const group = groupRef.current
    const { shown } = group
    const keyboard = trigger.current?.matches(":focus-visible")
    if (next) {
      if (!keyboard && held()) return
      group.shown = trigger.current
      if (shown && shown !== trigger.current) tooltips.get(shown)?.(false, true)
    } else {
      if (!sure && keyboard && Date.now() - reachedAt.current < SCROLLS) return
      if (shown === trigger.current) Object.assign(group, { shown: null, closedAt: Date.now() })
    }
    setOwn(next)
    onOpenChange?.(next)
  }
  const pair: Pair = {
    trigger,
    content,
    enter: () => {
      if (held()) return false
      if (entered.current) return true
      entered.current = true
      const { shown, closedAt } = groupRef.current
      if (!open && (shown?.isConnected || Date.now() - closedAt < FLOAT.skip)) change(true)
      return true
    },
    leave: (event, from) => {
      if (from === "trigger") entered.current = pressed.current = false
      if (!open) return
      const to = event.relatedTarget
      const stays =
        (to instanceof Node && (trigger.current?.contains(to) || content.current?.contains(to))) ||
        // The keyboard still has the button.
        trigger.current?.matches(":focus-visible")
      if (from === "trigger") kept.current = Boolean(stays)
      else if (!stays) change(false)
    },
    over: (event) => {
      const words = content.current
      // The first thing under them and the box that places them.
      const under = document.elementsFromPoint(event.clientX, event.clientY).find((el) => !words?.contains(el) && el !== words?.parentElement)
      const button = under?.closest(PRESSED)
      if (!button || button.contains(trigger.current)) return
      // At once: a press may follow in the same moment.
      flushSync(() => {
        change(false, true)
        tooltips.get(button)?.(true)
      })
    },
    reach: () => {
      if (groupRef.current.given) return false
      reachedAt.current = Date.now()
      groupRef.current.rests = true
      return true
    },
    press: (event) => {
      pressed.current = event.pointerType !== "touch"
      change(false, true)
    },
    close: () => change(false, true),
  }
  React.useEffect(() => {
    if (trigger.current) tooltips.set(trigger.current, change)
  })
  return (
    <PairContext.Provider value={pair}>
      <TooltipPrimitive.Root data-slot="tooltip" {...props} open={open} onOpenChange={(next) => change(next)} disableHoverableContent />
    </PairContext.Provider>
  )
}

function TooltipTrigger({
  onFocus,
  onBlur,
  onClick,
  onPointerDown,
  onPointerMove,
  onPointerLeave,
  ...props
}: Omit<React.ComponentProps<typeof TooltipPrimitive.Trigger>, "ref">) {
  const pair = usePair()
  return (
    <TooltipPrimitive.Trigger
      ref={pair.trigger}
      data-slot="tooltip-trigger"
      // m-ai-a: only as the keyboard reaches it. A menu, a dialog or a panel that closes, however it was closed, gives the
      // focus back to its button, and its name would come up again over the page.
      onFocus={(event) => {
        onFocus?.(event)
        if (!event.currentTarget.matches(":focus-visible") || !pair.reach()) event.preventDefault()
      }}
      onBlur={(event) => {
        onBlur?.(event)
        pair.close()
      }}
      onClick={(event) => {
        onClick?.(event)
        pair.close()
      }}
      onPointerDown={(event) => {
        onPointerDown?.(event)
        pair.press(event)
      }}
      onPointerMove={(event) => {
        onPointerMove?.(event)
        // Radix's own wait does not start either: once over, it would take away the name that shows.
        if (event.pointerType !== "touch" && !pair.enter()) event.preventDefault()
      }}
      onPointerLeave={(event) => {
        onPointerLeave?.(event)
        pair.leave(event, "trigger")
      }}
      {...props}
    />
  )
}

// m-ai-a: a few words on the light floating surface (float-surface), over the button; no arrow (a blurred surface shows
// a seam there). Escape, a press (on it too) and a scroll take it away.
function TooltipContent({
  className,
  sideOffset = FLOAT.gap,
  collisionPadding = FLOAT.margin,
  style,
  onEscapeKeyDown,
  onPointerLeave,
  onPointerMove,
  onPointerDown,
  children,
  ...props
}: Omit<React.ComponentProps<typeof TooltipPrimitive.Content>, "ref">) {
  const pair = usePair()
  return (
    <TooltipPrimitive.Portal container={usePortalContainer()}>
      <TooltipPrimitive.Content
        ref={pair.content}
        data-slot="tooltip-content"
        sideOffset={sideOffset}
        collisionPadding={collisionPadding}
        // The gap to the button, and its two edges, belong to the words (float-tooltip).
        style={{ ...style, "--float-gap": `${sideOffset + 2}px` } as React.CSSProperties}
        onEscapeKeyDown={(event) => {
          onEscapeKeyDown?.(event)
          pair.close()
        }}
        onPointerLeave={(event) => {
          onPointerLeave?.(event)
          pair.leave(event, "content")
        }}
        onPointerMove={(event) => {
          onPointerMove?.(event)
          pair.over(event)
        }}
        onPointerDown={(event) => {
          onPointerDown?.(event)
          pair.close()
        }}
        className={cn(
          "z-50 float-surface float-tooltip float-in w-fit max-w-80 rounded-md px-2.5 py-1.25 text-xs font-medium text-balance wrap-anywhere",
          className
        )}
        {...props}
      >
        {children}
      </TooltipPrimitive.Content>
    </TooltipPrimitive.Portal>
  )
}

export { Tooltip, TooltipTrigger, TooltipContent, TooltipProvider }
