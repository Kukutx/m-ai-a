"use client"

import * as React from "react"
import { cn } from "../../lib/utils"
import { kitText } from "../../i18n" // m-ai-a: the kit's few texts in the console's language
import { XIcon } from "lucide-react"
import { Dialog as DialogPrimitive } from "radix-ui"

import { Button } from "./button"
import { usePortalContainer } from "../../lib/portal"
import { useReturnFocus } from "../../lib/return-focus"
import { focusOnOpen } from "../../lib/open-focus"

function Dialog({
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Root>) {
  return <DialogPrimitive.Root data-slot="dialog" {...props} />
}

function DialogTrigger({
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Trigger>) {
  return <DialogPrimitive.Trigger data-slot="dialog-trigger" {...props} />
}

function DialogPortal({
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Portal>) {
  return <DialogPrimitive.Portal data-slot="dialog-portal" container={usePortalContainer()} {...props} />
}

function DialogClose({
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Close>) {
  return <DialogPrimitive.Close data-slot="dialog-close" {...props} />
}

function DialogOverlay({
  className,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Overlay>) {
  return (
    <DialogPrimitive.Overlay
      data-slot="dialog-overlay"
      className={cn(
        "fixed inset-0 z-50 bg-overlay data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:animate-in data-[state=open]:fade-in-0",
        className
      )}
      {...props}
    />
  )
}

function DialogContent({
  className,
  children,
  showCloseButton = true,
  size = "default",
  onOpenAutoFocus,
  onCloseAutoFocus,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Content> & {
  showCloseButton?: boolean
  /**
   * m-ai-a: "screen" covers the whole screen, a page of its own over the one below (signing in again); "reader", for a
   * long read (a conversation) or a long form, is the whole screen on a phone, its header at the start beside the close
   * button, and a dialog from sm up; its footer, if any, stays in view as in the default size, reaching the edges of
   * the phone's smaller padding (4).
   */
  size?: "default" | "screen" | "reader"
}) {
  const [recordOpener, returnFocus] = useReturnFocus(onCloseAutoFocus) // m-ai-a: lib/return-focus.ts
  return (
    <DialogPortal data-slot="dialog-portal">
      <DialogOverlay />
      {/* m-ai-a: never taller than the screen; a dialog that is (phone held sideways, large text, zoom) scrolls inside.
          On a tall screen its footer stays in view (DialogFooter): the scroll padding keeps a focused item above it (the
          footer's height, a button + pb-6 + its top padding and hairline, about 19 steps, 30 with the buttons stacked,
          and 2 steps of air), and the dialog is a scroll-state container, so the footer can show that more content is
          below it. Its one column is the dialog's width (grid-cols-1), not its content's: a long word (an address in a
          visitor's question) wraps instead of pushing the fields and buttons past the dialog's edge. */}
      <DialogPrimitive.Content
        data-slot="dialog-content"
        className={cn(
          "fixed z-50 bg-background duration-200 outline-none data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:animate-in data-[state=open]:fade-in-0 overflow-y-auto overscroll-contain",
          size === "screen"
            ? "inset-0"
            : size === "reader"
              ? "inset-0 grid grid-cols-1 content-start gap-4 p-4 *:data-[slot=dialog-header]:pe-8 *:data-[slot=dialog-header]:text-start [container-type:scroll-state] tall:has-[>[data-slot=dialog-footer]]:scroll-pb-32 sm:tall:has-[>[data-slot=dialog-footer]]:scroll-pb-21 max-sm:*:data-[slot=dialog-footer]:-bottom-4 max-sm:*:data-[slot=dialog-footer]:-mx-4 max-sm:*:data-[slot=dialog-footer]:-mb-4 max-sm:*:data-[slot=dialog-footer]:px-4 max-sm:*:data-[slot=dialog-footer]:pb-4 sm:inset-auto sm:top-[50%] sm:left-[50%] sm:max-h-[calc(100dvh-(--spacing(8)))] sm:w-full sm:max-w-[calc(100%-(--spacing(8)))] sm:translate-x-[-50%] sm:translate-y-[-50%] sm:rounded-lg sm:border sm:p-6 sm:shadow-lg sm:data-[state=closed]:zoom-out-95 sm:data-[state=open]:zoom-in-95"
              : "top-[50%] left-[50%] grid grid-cols-1 max-h-[calc(100dvh-(--spacing(8)))] w-full max-w-[calc(100%-(--spacing(8)))] translate-x-[-50%] translate-y-[-50%] gap-4 rounded-lg border p-6 shadow-lg data-[state=closed]:zoom-out-95 data-[state=open]:zoom-in-95 [container-type:scroll-state] tall:has-[>[data-slot=dialog-footer]]:scroll-pb-32 sm:max-w-lg sm:tall:has-[>[data-slot=dialog-footer]]:scroll-pb-21",
          className
        )}
        onOpenAutoFocus={focusOnOpen(onOpenAutoFocus)} // m-ai-a: lib/open-focus.ts
        onCloseAutoFocus={returnFocus}
        {...props}
      >
        {recordOpener}
        {children}
        {showCloseButton && (
          <DialogPrimitive.Close
            data-slot="dialog-close"
            className="absolute top-4 right-4 rounded-xs opacity-70 ring-offset-background transition-opacity hover:opacity-100 focus:ring-(length:--focus-width) focus:ring-ring focus:ring-offset-(length:--focus-offset) focus:outline-hidden disabled:pointer-events-none data-[state=open]:bg-accent data-[state=open]:text-muted-foreground [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4"
          >
            <XIcon />
            <span className="sr-only">{kitText("Close")}</span>
          </DialogPrimitive.Close>
        )}
      </DialogPrimitive.Content>
    </DialogPortal>
  )
}

function DialogHeader({ className, ...props }: React.ComponentProps<"div">) {
  const box = React.useRef<HTMLDivElement>(null)
  const long = useLongDescription(box)
  return (
    // m-ai-a: centred on a phone as the kit has it, while the description is at most two lines; a longer one is read
    // from the start of each line (centred lines of uneven length are hard to follow), and the title with it.
    <div
      ref={box}
      data-slot="dialog-header"
      data-long={long ? "" : undefined}
      className={cn("flex flex-col gap-2 text-center data-long:text-start sm:text-left", className)}
      {...props}
    />
  )
}

/** Whether the header's description takes more than two lines, measured with its own line height as it wraps. */
function useLongDescription(box: React.RefObject<HTMLDivElement | null>): boolean {
  const [long, setLong] = React.useState(false)
  React.useLayoutEffect(() => {
    const text = box.current?.querySelector<HTMLElement>('[data-slot="dialog-description"]')
    if (!text) return
    const measure = () => {
      const style = getComputedStyle(text)
      const line = parseFloat(style.lineHeight) || parseFloat(style.fontSize) * 1.5
      const height = text.getBoundingClientRect().height
      // Half a line of room: rounding and a descender never make a two-line text long.
      setLong(line > 0 && height > line * 2.5)
    }
    measure()
    if (typeof ResizeObserver === "undefined") return
    const watch = new ResizeObserver(measure)
    watch.observe(text)
    return () => watch.disconnect()
  }, [box])
  return long
}

function DialogFooter({
  className,
  showCloseButton = false,
  children,
  ...props
}: React.ComponentProps<"div"> & {
  showCloseButton?: boolean
}) {
  return (
    // m-ai-a: in a dialog that scrolls inside, on a screen tall enough (the kit's "tall" variant), the actions stay
    // in view at its foot, on the dialog's background; on a shorter one (400 % zoom) the whole dialog scrolls, so
    // the footer does not take most of it. The negative margins take the footer to the dialog's edges (its padding,
    // 6) and over the gap above it (4) less the focus ring (its width and offset), so a focused control just above
    // keeps its whole ring; the top padding is the same, so the buttons stay 4 steps below the content. A sticky box
    // keeps off its scroller's padding, so -bottom-6 lets it reach the edge. Its top hairline is always there and
    // transparent; while more content is below the footer it takes the border colour (where the browser has
    // scroll-state queries), so nothing moves. It stays above a focused item scrolled under it (toggle-group items
    // rise to z-10 on focus). It must be a direct child of DialogContent (DESIGN.md).
    <div
      data-slot="dialog-footer"
      className={cn(
        "-bottom-6 z-10 -mx-6 -mt-[calc(--spacing(4)-var(--focus-width)-var(--focus-offset))] -mb-6 flex flex-col-reverse gap-2 border-t border-transparent bg-background px-6 pt-[calc(--spacing(4)-var(--focus-width)-var(--focus-offset))] pb-6 tall:sticky tall:[@container_scroll-state(scrollable:bottom)]:border-border sm:flex-row sm:justify-end",
        className
      )}
      {...props}
    >
      {children}
      {showCloseButton && (
        <DialogPrimitive.Close asChild>
          <Button variant="outline">Close</Button>
        </DialogPrimitive.Close>
      )}
    </div>
  )
}

function DialogTitle({
  className,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Title>) {
  return (
    <DialogPrimitive.Title
      data-slot="dialog-title"
      className={cn("font-heading text-lg leading-tight font-semibold text-heading", className)}
      {...props}
    />
  )
}

function DialogDescription({
  className,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Description>) {
  return (
    <DialogPrimitive.Description
      data-slot="dialog-description"
      className={cn("text-sm text-muted-foreground", className)}
      {...props}
    />
  )
}

export {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogOverlay,
  DialogPortal,
  DialogTitle,
  DialogTrigger,
}
