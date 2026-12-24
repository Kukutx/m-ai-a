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

/**
 * m-ai-a: what DialogContent tells the header among its own children: that it pins (`pinned`, and the dialog's padding
 * there, "reader" being 4 on a phone) and that it holds the close button on its title's line (`close`). Null for a
 * header elsewhere, which stays as the kit drew it, the close button in the dialog's corner.
 */
const HeaderSlot = React.createContext<{ pinned: "dialog" | "reader"; close: boolean } | null>(null)

/** m-ai-a: what the app says under the title of every dialog that can be closed there (the console's help: the steps being followed). Not in a question. */
const DialogNote = React.createContext<React.ReactNode>(null)

/** m-ai-a: a header among these children, in a fragment too (a dialog that shows one thing or another). */
const hasHeader = (children: React.ReactNode): boolean =>
  React.Children.toArray(children).some(
    (c) =>
      React.isValidElement<{ children?: React.ReactNode }>(c) &&
      (c.type === DialogHeader || (c.type === React.Fragment && hasHeader(c.props.children)))
  )

/**
 * m-ai-a: a dialog's close button, one place in every dialog: centred on the first line of the title (1lh of the title's
 * text), its icon ending where the content does. In the header's own column, or, in a dialog without a header, over it.
 */
function CloseIcon({ className }: { className: string }) {
  return (
    <DialogPrimitive.Close
      data-slot="dialog-close"
      className={cn(
        "-me-2 -my-[calc((--spacing(8)_-_1lh)/2)] touch-target touch-icon inline-flex size-8 items-center justify-center rounded-md font-heading text-lg leading-tight opacity-70 ring-offset-background transition-opacity hover:bg-accent hover:opacity-100 focus-visible:ring-(length:--focus-width) focus-visible:ring-ring focus-visible:ring-offset-(length:--focus-offset) focus-visible:outline-hidden disabled:pointer-events-none [&_svg]:pointer-events-none [&_svg]:size-4 [&_svg]:shrink-0",
        className
      )}
    >
      <XIcon />
      <span className="sr-only">{kitText("Close")}</span>
    </DialogPrimitive.Close>
  )
}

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
  opensOn = "field",
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Content> & {
  showCloseButton?: boolean
  /**
   * m-ai-a: where it opens (lib/open-focus.ts): on its first field, or, for a dialog opened to read a list that has a
   * form under it, on its title. A list whose first field is its filter opens on its title without saying so.
   */
  opensOn?: "field" | "title"
  /**
   * m-ai-a: "screen" covers the whole screen, a page of its own over the one below (signing in again); "reader", for a
   * long read (a conversation) or a long form, is the whole screen on a phone, its header at the start beside the close
   * button, and a dialog from sm up; its footer, if any, stays in view as in the default size, reaching the edges of
   * the phone's smaller padding (4).
   */
  size?: "default" | "screen" | "reader"
}) {
  const [recordOpener, returnFocus] = useReturnFocus(onCloseAutoFocus) // m-ai-a: lib/return-focus.ts
  // m-ai-a: a header among its own children pins at the top and holds the close button (DialogHeader).
  const ownHeader = size !== "screen" && hasHeader(children)
  const slot = React.useMemo(
    () => (ownHeader ? { pinned: size === "reader" ? ("reader" as const) : ("dialog" as const), close: showCloseButton } : null),
    [ownHeader, size, showCloseButton]
  )
  return (
    <DialogPortal data-slot="dialog-portal">
      <DialogOverlay />
      {/* m-ai-a: never taller than the screen; a dialog that is (phone held sideways, large text, zoom) scrolls inside.
          On a tall screen its footer stays in view (DialogFooter): the scroll padding keeps a focused item above it (the
          footer's height, a button + pb-6 + its top padding and hairline, about 19 steps (21 from sm up), 30 stacked,
          and 2 steps of air; on a touch screen, with buttons --target-touch tall, 24 and 35), and the dialog is a scroll-state container, so the footer can show that more content is
          below it. On a taller one its header stays in view too (DialogHeader), and the scroll padding keeps a focused
          item below it (its height, measured, with the focus ring and 2 steps of air). Its one column is the dialog's
          width (grid-cols-1), not its content's: a long word (an address in a visitor's question) wraps instead of
          pushing the fields and buttons past the dialog's edge. It is 2rem narrower than the screen, so a page's wider
          maximum (sm:max-w-3xl, 768 px) still leaves 16 px at each side of a 768 px screen. */}
      <DialogPrimitive.Content
        data-slot="dialog-content"
        className={cn(
          "fixed z-50 bg-background duration-200 outline-none data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:animate-in data-[state=open]:fade-in-0 overflow-y-auto overscroll-contain",
          size === "screen"
            ? "inset-0"
            : size === "reader"
              ? "inset-0 grid grid-cols-1 content-start gap-4 p-4 [container-type:scroll-state] roomy:has-[>[data-slot=dialog-header]]:scroll-pt-[calc(var(--dialog-header-h,--spacing(0))_+_var(--focus-width)_+_var(--focus-offset)_+_--spacing(2))] tall:has-[>[data-slot=dialog-footer]]:scroll-pb-32 sm:tall:has-[>[data-slot=dialog-footer]]:scroll-pb-23 pointer-coarse:tall:has-[>[data-slot=dialog-footer]]:scroll-pb-37 sm:pointer-coarse:tall:has-[>[data-slot=dialog-footer]]:scroll-pb-26 max-sm:*:data-[slot=dialog-footer]:-bottom-4 max-sm:*:data-[slot=dialog-footer]:-mx-4 max-sm:*:data-[slot=dialog-footer]:-mb-4 max-sm:*:data-[slot=dialog-footer]:px-4 max-sm:*:data-[slot=dialog-footer]:pb-4 sm:inset-auto sm:top-[50%] sm:left-[50%] sm:max-h-[calc(100dvh-(--spacing(8)))] sm:w-[calc(100%-(--spacing(8)))] sm:max-w-lg sm:translate-x-[-50%] sm:translate-y-[-50%] sm:rounded-lg sm:border sm:p-6 sm:shadow-lg sm:data-[state=closed]:zoom-out-95 sm:data-[state=open]:zoom-in-95"
              : "top-[50%] left-[50%] grid grid-cols-1 max-h-[calc(100dvh-(--spacing(8)))] w-[calc(100%-(--spacing(8)))] translate-x-[-50%] translate-y-[-50%] gap-4 rounded-lg border p-6 shadow-lg data-[state=closed]:zoom-out-95 data-[state=open]:zoom-in-95 [container-type:scroll-state] roomy:has-[>[data-slot=dialog-header]]:scroll-pt-[calc(var(--dialog-header-h,--spacing(0))_+_var(--focus-width)_+_var(--focus-offset)_+_--spacing(2))] tall:has-[>[data-slot=dialog-footer]]:scroll-pb-32 sm:max-w-lg sm:tall:has-[>[data-slot=dialog-footer]]:scroll-pb-23 pointer-coarse:tall:has-[>[data-slot=dialog-footer]]:scroll-pb-37 sm:pointer-coarse:tall:has-[>[data-slot=dialog-footer]]:scroll-pb-26",
          className
        )}
        onOpenAutoFocus={focusOnOpen(onOpenAutoFocus, opensOn)} // m-ai-a: lib/open-focus.ts
        onCloseAutoFocus={returnFocus}
        {...props}
      >
        {recordOpener}
        <HeaderSlot.Provider value={slot}>{children}</HeaderSlot.Provider>
        {showCloseButton && !ownHeader && (
          <CloseIcon className={cn("absolute top-6 right-6", size === "reader" && "max-sm:top-4 max-sm:right-4")} />
        )}
      </DialogPrimitive.Content>
    </DialogPortal>
  )
}

function DialogHeader({ className, children, ...props }: React.ComponentProps<"div">) {
  const slot = React.useContext(HeaderSlot)
  const note = React.useContext(DialogNote)
  const ref = React.useRef<HTMLDivElement>(null)
  // m-ai-a: its height on the dialog (--dialog-header-h), for the scroll padding that keeps a focused item below it.
  React.useLayoutEffect(() => {
    const header = ref.current
    const dialog = header?.parentElement
    if (!slot || !header || !dialog || typeof ResizeObserver === "undefined") return
    const measure = () => dialog.style.setProperty("--dialog-header-h", `${header.offsetHeight}px`)
    measure()
    const watch = new ResizeObserver(measure)
    watch.observe(header)
    return () => {
      watch.disconnect()
      dialog.style.removeProperty("--dialog-header-h")
    }
  }, [slot])
  return (
    // m-ai-a: read from the start of each line at every width (Material 3's dialogs, GOV.UK): centred on a phone, as the
    // kit has it, sibling dialogs differed with the length of their text, its language and the text size.
    // Among the dialog's own children (HeaderSlot) it holds the close button in a column of its own, centred on the
    // title's first line (1lh of the title's text): the title, its first child, keeps clear of it; what is under the title
    // is as wide as the dialog's content. On a screen with room for both
    // (roomy) it stays in view at the top as the footer does at the foot: on the dialog's background, out to its
    // edges (its padding, 6, or 4 for a reader on a phone) and over the gap below it less the focus ring, so nothing
    // moves; its bottom hairline (drawn over its foot, taking no room) shows only while something is scrolled away
    // above (scroll-state queries). On a shorter screen (a phone with the keyboard up, large text) it scrolls with the
    // rest, so the fields keep their room.
    <div
      ref={ref}
      data-slot="dialog-header"
      className={cn(
        "grid gap-2 text-start",
        slot?.close ? "grid-cols-[minmax(0,1fr)_auto] [&>:first-child]:col-start-1 [&>:not(:first-child,[data-slot=dialog-close])]:col-span-full" : "grid-cols-1",
        slot &&
          "relative z-10 -mx-6 -mt-6 -mb-[calc(--spacing(4)-var(--focus-width)-var(--focus-offset))] bg-background px-6 pt-6 pb-[calc(--spacing(4)-var(--focus-width)-var(--focus-offset))] after:absolute after:inset-x-0 after:bottom-0 after:h-px roomy:sticky roomy:-top-6 roomy:[@container_scroll-state(scrollable:top)]:after:bg-border",
        slot?.pinned === "reader" && "max-sm:-mx-4 max-sm:-mt-4 max-sm:px-4 max-sm:pt-4 max-sm:roomy:-top-4",
        className
      )}
      {...props}
    >
      {children}
      {slot?.close ? <CloseIcon className="relative col-start-2 row-start-1 self-start" /> : null}
      {slot?.close && note ? <div className="col-span-full">{note}</div> : null}
    </div>
  )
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
    // keeps its whole ring; the top padding is the same, so the buttons stay 4 steps below the content (6 from sm up,
    // the space between a form's groups there, FORM_STACK: the last group no closer to the buttons). A sticky box
    // keeps off its scroller's padding, so -bottom-6 lets it reach the edge. Its top hairline is always there and
    // transparent; while more content is below the footer it takes the border colour (where the browser has
    // scroll-state queries), so nothing moves. It stays above a focused item scrolled under it (toggle-group items
    // rise to z-10 on focus). It must be a direct child of DialogContent (DESIGN.md).
    // With one button, the «Close» of a window opened to read, it stays in view only where the header does (roomy): on a
    // shorter screen (a phone held sideways) it would take a third of the list for what the × at the top does already, so
    // it stands at the list's end.
    <div
      data-slot="dialog-footer"
      className={cn(
        "-bottom-6 z-10 -mx-6 -mt-[calc(--spacing(4)-var(--focus-width)-var(--focus-offset))] -mb-6 flex flex-col-reverse gap-2 border-t border-transparent bg-background px-6 pt-[calc(--spacing(4)-var(--focus-width)-var(--focus-offset))] pb-6 sm:pt-[calc(--spacing(6)-var(--focus-width)-var(--focus-offset))] roomy:sticky tall:has-[>:nth-child(2)]:sticky tall:[@container_scroll-state(scrollable:bottom)]:border-border sm:flex-row sm:justify-end",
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
      // m-ai-a: balanced lines (text-wrap: balance), so a title that wraps never leaves one word alone on its last line
      // («Aggiungi a una serie di / test» on a phone with large text). The focus is put on it by code (lib/open-focus.ts):
      // it is no control, so it shows no outline, as the pages' titles.
      className={cn("font-heading text-lg leading-tight font-semibold text-balance text-heading outline-none", className)}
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
  DialogNote,
  DialogOverlay,
  DialogPortal,
  DialogTitle,
  DialogTrigger,
}
