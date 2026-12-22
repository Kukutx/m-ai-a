"use client"

import * as React from "react"
import { FLOAT } from "@m-ai-a/tokens"
import { cn } from "../../lib/utils"
import { Tooltip as TooltipPrimitive } from "radix-ui"
import { usePortalContainer } from "../../lib/portal"

/** Whether a provider is above: a Tooltip without one brings its own (a page mounted alone, in a test). */
const Shared = React.createContext(false)

/**
 * m-ai-a: one for the whole page: the first tooltip waits a moment under the pointer, the neighbour of one just left
 * comes at once, and so does the one of a button the keyboard reaches.
 */
function TooltipProvider({
  delayDuration = FLOAT.delay,
  skipDelayDuration = FLOAT.skip,
  ...props
}: React.ComponentProps<typeof TooltipPrimitive.Provider>) {
  return (
    <Shared.Provider value={true}>
      <TooltipPrimitive.Provider
        data-slot="tooltip-provider"
        delayDuration={delayDuration}
        skipDelayDuration={skipDelayDuration}
        {...props}
      />
    </Shared.Provider>
  )
}

function Tooltip({
  ...props
}: React.ComponentProps<typeof TooltipPrimitive.Root>) {
  const shared = React.useContext(Shared)
  const root = <TooltipPrimitive.Root data-slot="tooltip" {...props} />
  return shared ? root : <TooltipProvider>{root}</TooltipProvider>
}

function TooltipTrigger({
  onFocus,
  ...props
}: React.ComponentProps<typeof TooltipPrimitive.Trigger>) {
  return (
    <TooltipPrimitive.Trigger
      data-slot="tooltip-trigger"
      // m-ai-a: on the keyboard's focus only. A menu or a dialog closed with the pointer gives the focus back to its
      // button, and its name would come up again over the page.
      onFocus={(event) => {
        onFocus?.(event)
        if (!event.currentTarget.matches(":focus-visible")) event.preventDefault()
      }}
      {...props}
    />
  )
}

// m-ai-a: a few words on the light floating surface (float-surface), over the button; no arrow (a blurred surface shows
// a seam there). It stays while the pointer is on it and goes with Escape, a press and a scroll (WCAG 1.4.13).
function TooltipContent({
  className,
  sideOffset = FLOAT.gap,
  collisionPadding = FLOAT.margin,
  children,
  ...props
}: React.ComponentProps<typeof TooltipPrimitive.Content>) {
  return (
    <TooltipPrimitive.Portal container={usePortalContainer()}>
      <TooltipPrimitive.Content
        data-slot="tooltip-content"
        sideOffset={sideOffset}
        collisionPadding={collisionPadding}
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
