"use client"

import * as React from "react"
import { flushSync } from "react-dom"
import { FLOAT } from "@m-ai-a/tokens"
import { cn } from "../../lib/utils"
import { Tooltip as TooltipPrimitive } from "radix-ui"
import { usePortalContainer } from "../../lib/portal"

/** The tooltips of a page know of each other: which button shows its words now (null: none), and when the last one closed. */
interface Group {
  shown: Element | null
  closedAt: number
}
/** None above: a Tooltip alone (a page mounted by itself, in a test) brings its own. */
const GroupContext = React.createContext<React.RefObject<Group> | null>(null)
const newGroup: Group = { shown: null, closedAt: 0 }

/**
 * m-ai-a: one for the whole page: the first tooltip waits a moment under the pointer, the neighbour of one just left
 * comes at once (Tooltip, not Radix's own count, which starts the wait again under a tooltip that is still open), and so
 * does the one of a button the keyboard reaches.
 */
function TooltipProvider({
  delayDuration = FLOAT.delay,
  ...props
}: Omit<React.ComponentProps<typeof TooltipPrimitive.Provider>, "skipDelayDuration" | "disableHoverableContent">) {
  const groupRef = React.useRef(newGroup)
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
  enter: () => void
  leave: (event: React.PointerEvent, from: "trigger" | "content") => void
  /** On the words: what can be pressed under them comes first. */
  over: (event: React.PointerEvent) => void
  close: () => void
}
const PairContext = React.createContext<Pair | null>(null)

function usePair(): Pair {
  const pair = React.useContext(PairContext)
  if (!pair) throw new Error("A tooltip's button and words go inside a Tooltip.")
  return pair
}

/** How each button on the page shows its words, and takes them away. */
const tooltips = new WeakMap<Element, (open: boolean) => void>()
const PRESSED = "a[href], button, input, select, textarea, summary, label, [role=button], [role=link], [role=menuitem], [role=tab], [role=option]"

/**
 * m-ai-a: the words stay while the pointer is on their button, on them, or in the gap between (WCAG 1.4.13), and close at
 * once anywhere else, so the only name shown is that of the button under the pointer. Radix's own way, an area drawn
 * towards the words, kept them open over a neighbour the pointer had jumped to: a bin named "Documents". Where they
 * cover something that can be pressed (the row above's button), that comes before them: they go, its own words show, and
 * a press there is its.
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
  const change = (next: boolean) => {
    if (!next && kept.current) {
      kept.current = false
      return
    }
    const { shown } = groupRef.current
    if (next) {
      groupRef.current = { shown: trigger.current, closedAt: 0 }
      if (shown && shown !== trigger.current) tooltips.get(shown)?.(false)
    } else if (shown === trigger.current) groupRef.current = { shown: null, closedAt: Date.now() }
    setOwn(next)
    onOpenChange?.(next)
  }
  const pair: Pair = {
    trigger,
    content,
    enter: () => {
      if (entered.current) return
      entered.current = true
      const { shown, closedAt } = groupRef.current
      if (!open && (shown?.isConnected || Date.now() - closedAt < FLOAT.skip)) change(true)
    },
    leave: (event, from) => {
      if (from === "trigger") entered.current = false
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
      const pressed = under?.closest(PRESSED)
      if (!pressed || pressed.contains(trigger.current)) return
      // At once: a press may follow in the same moment.
      flushSync(() => {
        change(false)
        tooltips.get(pressed)?.(true)
      })
    },
    close: () => change(false),
  }
  React.useEffect(() => {
    if (trigger.current) tooltips.set(trigger.current, change)
  })
  return (
    <PairContext.Provider value={pair}>
      <TooltipPrimitive.Root data-slot="tooltip" {...props} open={open} onOpenChange={change} disableHoverableContent />
    </PairContext.Provider>
  )
}

function TooltipTrigger({
  onFocus,
  onPointerMove,
  onPointerLeave,
  ...props
}: Omit<React.ComponentProps<typeof TooltipPrimitive.Trigger>, "ref">) {
  const pair = usePair()
  return (
    <TooltipPrimitive.Trigger
      ref={pair.trigger}
      data-slot="tooltip-trigger"
      // m-ai-a: on the keyboard's focus only. A menu or a dialog closed with the pointer gives the focus back to its
      // button, and its name would come up again over the page.
      onFocus={(event) => {
        onFocus?.(event)
        if (!event.currentTarget.matches(":focus-visible")) event.preventDefault()
      }}
      onPointerMove={(event) => {
        onPointerMove?.(event)
        if (event.pointerType !== "touch") pair.enter()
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
