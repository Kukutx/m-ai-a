"use client"

import * as React from "react"
import { FLOAT } from "@m-ai-a/tokens"
import { cn } from "../../lib/utils"
import { Popover as PopoverPrimitive } from "radix-ui"
import { usePortalContainer } from "../../lib/portal"

/**
 * m-ai-a: a small panel over the page, opened by a button: a few words, or a choice of one or two. Modal, as the menus: the
 * press elsewhere that closes it opens nothing under the finger. `modal={false}` for words that explain what is on the
 * page: it is read and scrolled beside them. Escape closes either, and the focus returns to its button.
 * Where it lies over most of the page (a phone, a window as narrow) it is solid: the page's words would read through its own.
 */
function Popover({ modal = true, ...props }: React.ComponentProps<typeof PopoverPrimitive.Root>) {
  return <PopoverPrimitive.Root data-slot="popover" modal={modal} {...props} />
}

function PopoverTrigger(props: React.ComponentProps<typeof PopoverPrimitive.Trigger>) {
  return <PopoverPrimitive.Trigger data-slot="popover-trigger" {...props} />
}

function PopoverContent({
  className,
  align = "end",
  sideOffset = 4,
  solid = false,
  within,
  collisionBoundary = within ?? undefined,
  collisionPadding = within ? { top: FLOAT.margin, bottom: FLOAT.margin } : FLOAT.margin,
  ...props
}: React.ComponentProps<typeof PopoverPrimitive.Content> & {
  /** On an opaque ground: for sentences, over a page's words and figures. */
  solid?: boolean
  /** The page's column it stays in, from edge to edge at most, as the cards under it; without it, the window less a small margin. */
  within?: HTMLElement | null
}) {
  return (
    <PopoverPrimitive.Portal container={usePortalContainer()}>
      <PopoverPrimitive.Content
        data-slot="popover-content"
        align={align}
        sideOffset={sideOffset}
        collisionBoundary={collisionBoundary}
        collisionPadding={collisionPadding}
        className={cn(
          "z-50 float-surface max-md:bg-popover float-in w-72 max-sm:w-(--radix-popover-content-available-width) max-w-(--radix-popover-content-available-width) rounded-lg p-3 text-sm outline-none",
          solid && "[--float-share:100%]",
          className
        )}
        {...props}
      />
    </PopoverPrimitive.Portal>
  )
}

export { Popover, PopoverContent, PopoverTrigger }
