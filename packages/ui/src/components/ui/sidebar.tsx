"use client"

import * as React from "react"
import { cva, type VariantProps } from "class-variance-authority"
import { flushSync } from "react-dom"
import { menuIcon } from "../../lib/menu-icon"
import { footMoves } from "../../lib/menu-foot"
import { keepMenu, menuFolded, watchMenuEdge } from "../../lib/menu-width"
import { holdMenu, moveWithPage } from "../../lib/moving-menu"
import { onlyOnce } from "../../lib/only-once"
import { cn } from "../../lib/utils"
import { kitText } from "../../i18n" // m-ai-a: the kit's few texts in the console's language
import { Slot } from "radix-ui"

import { useIsMobile } from "../../hooks/use-mobile"
import { Button } from "./button"
import { Input } from "./input"
import { Separator } from "./separator"
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "./sheet"
import { Skeleton } from "./skeleton"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "./tooltip"

// m-ai-a: the widths are tokens (--sidebar-width, --sidebar-width-icon, --sidebar-width-mobile in
// packages/tokens/src/console.ts); the person makes the menu narrower or wider and folds it to its icons (SidebarEdge,
// SidebarFold). The phone drawer is at most 85 % of the screen, so it can be closed by tapping beside it even at 130 % text
// on a 320 px phone.
//
// m-ai-a: the menu is one piece: the header, the pages and the footer follow one another, and nothing in it scrolls by
// itself (shadcn scrolls the pages between the other two): one taller than the window moves with the page
// (lib/moving-menu.ts). The phone's drawer scrolls, whole (SidebarScroll). Its measures (rows, gaps, text sizes, the account
// card) are the classic console's, so both consoles have one menu; closer rows in a short window (short-menu:), as there.
const SIDEBAR_WIDTH_MOBILE = "min(var(--sidebar-width-mobile), 85vw)"
const SIDEBAR_KEYBOARD_SHORTCUT = "b"

type SidebarContextProps = {
  state: "expanded" | "collapsed"
  open: boolean
  setOpen: (open: boolean) => void
  openMobile: boolean
  setOpenMobile: (open: boolean) => void
  isMobile: boolean
  toggleSidebar: () => void
  /** m-ai-a: the menu's id, for what changes its width. */
  menuId: string
  /** m-ai-a: the name under which this browser keeps the menu's form and width, if it does. */
  kept?: string
}

const SidebarContext = React.createContext<SidebarContextProps | null>(null)

function useSidebar() {
  const context = React.useContext(SidebarContext)
  if (!context) {
    throw new Error("useSidebar must be used within a SidebarProvider.")
  }

  return context
}

function SidebarProvider({
  kept,
  fold = false,
  defaultOpen = true,
  open: openProp,
  onOpenChange: setOpenProp,
  className,
  style,
  children,
  ref,
  ...props
}: React.ComponentProps<"div"> & {
  /**
   * m-ai-a: the name under which this browser keeps the menu, folded or open and how wide (lib/menu-width.ts; the app calls
   * applyMenuWidth with it before the first paint). Without one nothing is read or written.
   */
  kept?: string
  /** m-ai-a: folds the menu to its icons for something beside it, until that goes or the person opens the menu; never kept. */
  fold?: boolean
  defaultOpen?: boolean
  open?: boolean
  onOpenChange?: (open: boolean) => void
}) {
  const isMobile = useIsMobile()
  // m-ai-a: the wrapper, to know when the app is out of reach (inert, under a sign-in over it).
  const wrapper = React.useRef<HTMLDivElement | null>(null)
  const setWrapper = React.useCallback(
    (el: HTMLDivElement | null) => {
      wrapper.current = el
      if (typeof ref === "function") ref(el)
      else if (ref) ref.current = el
    },
    [ref]
  )
  const [openMobile, setOpenMobile] = React.useState(false)
  // m-ai-a: a phone's Back closes the drawer, where the browser tells the page of it, instead of leaving the page. Where it
  // does not, the page changes and the drawer closes with it.
  React.useEffect(() => {
    if (!openMobile) return
    const close = () => setOpenMobile(false)
    window.addEventListener("popstate", close)
    const { CloseWatcher: Watcher } = window as { CloseWatcher?: new () => { onclose: (() => void) | null; destroy: () => void } }
    const back = Watcher && new Watcher()
    if (back) back.onclose = close
    return () => {
      window.removeEventListener("popstate", close)
      back?.destroy()
    }
  }, [openMobile])
  // m-ai-a: the drawer closes when the side menu takes its place (a tablet turned sideways), so turning the tablet back
  // does not open it by itself.
  React.useEffect(() => {
    if (!isMobile) setOpenMobile(false)
  }, [isMobile])

  // This is the internal state of the sidebar.
  // We use openProp and setOpenProp for control from outside the component.
  const menuId = React.useId()
  const [_open, _setOpen] = React.useState(() => (kept ? !menuFolded(kept) : defaultOpen))
  // m-ai-a: opened by the person while it is folded for something beside it, it stays open.
  const [mine, setMine] = React.useState(false)
  if (!fold && mine) setMine(false)
  const open = openProp ?? (_open && (!fold || mine))
  // m-ai-a: folded or opened for something beside it, it has its new width at once, without the slide it has under the
  // person's hand: what came or went moves the page already, and a page that moves twice swings.
  const beside = React.useRef(fold)
  React.useLayoutEffect(() => {
    const el = wrapper.current
    if (!el || beside.current === fold) return
    beside.current = fold
    // As while its edge is pulled (in-data-pulling:), until its new width is worked out.
    el.setAttribute("data-pulling", "")
    void el.offsetWidth
    el.removeAttribute("data-pulling")
  }, [fold])
  // m-ai-a: the rail is as tall as the menu it was, also where that is taller than the window: what stands beside the fold
  // button keeps its place, and pressed again there the same button is under the pointer. What the card's words took stays
  // free over the card (--card-gives), what the groups' names took over the fold button's own line (--names-give: SidebarFooter).
  React.useLayoutEffect(() => {
    const el = wrapper.current
    const [card, fold] = [el?.querySelector("[data-sidebar=footer] [data-variant=card]"), el?.querySelector("[data-slot=sidebar-fold]")?.parentElement]
    const [picture, words] = [card?.firstElementChild, card?.lastElementChild]
    // (A name takes its line and a step, on the rail two steps: SidebarGroupLabel.)
    const names = [...(el?.querySelectorAll("[data-sidebar=group-label]") ?? [])].map((name) => parseFloat(getComputedStyle(name).lineHeight) || 0)
    const line = fold?.previousElementSibling ? fold.getBoundingClientRect().height + 1 : 0
    el?.style.setProperty("--card-gives", `${picture && words ? Math.max(0, words.scrollHeight - picture.clientHeight) : 0}px`)
    el?.style.setProperty("--names-give", `max(0rem, ${names.reduce((x, y) => x + y, 0) - line}px - ${names.length} * var(--spacing))`)
  }, [open])
  const setOpen = React.useCallback(
    (value: boolean | ((value: boolean) => boolean)) => {
      const openState = typeof value === "function" ? value(open) : value
      if (setOpenProp) {
        setOpenProp(openState)
      } else {
        _setOpen(openState)
        setMine(openState)
      }

      // m-ai-a: no cookie for the sidebar's state (the console's only cookie is its session). See DESIGN.md.
      if (kept) keepMenu(kept, { rail: openState ? undefined : true })
    },
    [setOpenProp, open, kept]
  )

  // Helper to toggle the sidebar.
  const toggleSidebar = React.useCallback(() => {
    return isMobile ? setOpenMobile((open) => !open) : setOpen((open) => !open)
  }, [isMobile, setOpen, setOpenMobile])

  // Adds a keyboard shortcut to toggle the sidebar.
  React.useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      // m-ai-a: an app out of reach takes no shortcut (the menu would open over what covers it).
      if (wrapper.current?.closest("[inert]")) return
      if (
        event.key === SIDEBAR_KEYBOARD_SHORTCUT &&
        (event.metaKey || event.ctrlKey)
      ) {
        event.preventDefault()
        toggleSidebar()
      }
    }

    window.addEventListener("keydown", handleKeyDown)
    return () => window.removeEventListener("keydown", handleKeyDown)
  }, [toggleSidebar])

  // We add a state so that we can do data-state="expanded" or "collapsed".
  // This makes it easier to style the sidebar with Tailwind classes.
  const state = open ? "expanded" : "collapsed"

  const contextValue = React.useMemo<SidebarContextProps>(
    () => ({
      state,
      open,
      setOpen,
      isMobile,
      openMobile,
      setOpenMobile,
      toggleSidebar,
      menuId,
      kept,
    }),
    [state, open, setOpen, isMobile, openMobile, setOpenMobile, toggleSidebar, menuId, kept]
  )

  return (
    <SidebarContext.Provider value={contextValue}>
      <div
        ref={setWrapper}
        data-slot="sidebar-wrapper"
        style={style}
        className={cn(
          "group/sidebar-wrapper flex min-h-svh w-full has-data-[variant=inset]:bg-sidebar",
          className
        )}
        {...props}
      >
        {children}
      </div>
    </SidebarContext.Provider>
  )
}

function Sidebar({
  variant = "sidebar",
  collapsible = "offcanvas",
  className,
  children,
  ...props
}: React.ComponentProps<"div"> & {
  variant?: "sidebar" | "floating" | "inset"
  collapsible?: "offcanvas" | "icon" | "none"
}) {
  const { isMobile, state, openMobile, setOpenMobile, menuId } = useSidebar()
  const menu = React.useRef<HTMLDivElement>(null)
  React.useLayoutEffect(() => {
    const el = menu.current
    if (isMobile || !el) return
    return moveWithPage(el)
  }, [isMobile, collapsible])

  if (collapsible === "none") {
    return (
      <div
        data-slot="sidebar"
        className={cn(
          "flex h-full w-(--sidebar-width) flex-col bg-(--menu-ground) text-sidebar-foreground",
          className
        )}
        {...props}
      >
        {children}
      </div>
    )
  }

  if (isMobile) {
    return (
      <Sheet open={openMobile} onOpenChange={setOpenMobile} {...props}>
        <SheetContent
          data-sidebar="sidebar"
          data-slot="sidebar"
          data-mobile="true"
          className="w-(--sidebar-width) bg-(--menu-ground) p-0 text-sidebar-foreground [&>button]:hidden"
          style={
            {
              "--sidebar-width": SIDEBAR_WIDTH_MOBILE,
            } as React.CSSProperties
          }
          side="left"
          onOpenAutoFocus={(event) => {
            // m-ai-a: the keyboard starts at the page open now. (Radix passes over links and would start at the account.)
            const here = (event.currentTarget as HTMLElement).querySelector<HTMLElement>('[aria-current="page"]')
            if (!here) return
            event.preventDefault()
            here.focus()
          }}
        >
          <SheetHeader className="sr-only">
            <SheetTitle>{kitText("Menu")}</SheetTitle>
            <SheetDescription>{kitText("The pages of the console")}</SheetDescription>
          </SheetHeader>
          <SidebarScroll>{children}</SidebarScroll>
        </SheetContent>
      </Sheet>
    )
  }

  // m-ai-a: side-menu: (the tokens' breakpoint, as useIsMobile reads it) in place of shadcn's md:. The menu is in the page,
  // in a column as tall as it, not fixed over it beside a gap; the column has the menu's ground and the line at its side.
  // Folded to its icons (collapsible="icon") or open, its edge is pulled (SidebarEdge): --menu-now is where the edge is
  // meanwhile, and what is in an open menu keeps the width it has when the edge rests.
  // m-ai-a: the column is a landmark, named by the caller, so what is in the menu beside its list of pages, and its edge,
  // have one too. It stands at the page's left: shadcn's `side` is not offered, as the edge is pulled from there.
  return (
    <aside
      className={cn(
        "menu-column group peer relative hidden w-[var(--menu-now,var(--sidebar-width))] shrink-0 bg-(--menu-ground) text-sidebar-foreground side-menu:flex motion-safe:transition-[width] motion-safe:duration-180 motion-safe:ease-out in-data-pulling:transition-none! data-[collapsible=icon]:w-[var(--menu-now,var(--sidebar-width-icon))] data-[collapsible=offcanvas]:hidden border-r"
      )}
      data-state={state}
      data-collapsible={state === "collapsed" ? collapsible : ""}
      data-variant={variant}
      data-side="left"
      data-slot="sidebar"
      {...props}
    >
      <div
        ref={menu}
        id={menuId}
        data-slot="sidebar-container"
        data-sidebar="sidebar"
        className={cn(
          "z-10 flex w-full flex-col overflow-x-clip group-data-[state=expanded]:[&>*]:w-[calc(max(var(--menu-now,var(--sidebar-width)),var(--sidebar-least))-(--spacing(0.25)))]",
          className
        )}
      >
        {children}
      </div>
      {collapsible === "icon" ? <SidebarEdge /> : null}
    </aside>
  )
}

/**
 * m-ai-a: the menu's edge, in place of shadcn's SidebarRail (a strip that only folds): it is pulled to make the menu narrower
 * or wider and to fold it, and moved with the keyboard (lib/menu-width.ts).
 */
function SidebarEdge() {
  const { open, setOpen, menuId, kept } = useSidebar()
  const edge = React.useRef<HTMLDivElement>(null)
  const now = React.useRef({ open, setOpen })
  const watch = React.useRef<ReturnType<typeof watchMenuEdge> | null>(null)
  React.useLayoutEffect(() => {
    now.current = { open, setOpen }
    watch.current?.say()
  })
  React.useLayoutEffect(() => {
    watch.current = watchMenuEdge(edge.current!, {
      key: kept,
      folded: () => !now.current.open,
      // At once: the edge is under the pointer, and its next step reads the menu's form.
      turn: (folded) => flushSync(() => now.current.setOpen(!folded)),
      words: () => kitText("Collapsed"),
    })
    watch.current.say()
    return () => watch.current?.stop()
  }, [kept])
  return (
    <div ref={edge} data-slot="sidebar-edge" className="menu-edge">
      <div role="separator" tabIndex={0} aria-orientation="vertical" aria-controls={menuId} aria-label={kitText("Menu width")} />
    </div>
  )
}

const FoldIcon = menuIcon("fold")
const UnfoldIcon = menuIcon("unfold")

/** m-ai-a: the button that folds the menu to its icons and opens it again, as wide as a finger needs on a touch screen; nothing in the phone's drawer. */
function SidebarFold({ className, ...props }: Omit<React.ComponentProps<typeof SidebarMenuButton>, "tooltip" | "children">) {
  const { open, isMobile, toggleSidebar, menuId } = useSidebar()
  if (isMobile) return null
  const name = open ? kitText("Collapse the menu") : kitText("Expand the menu")
  const Icon = open ? FoldIcon : UnfoldIcon
  return (
    // On the rail it is over what it stands beside, which keeps its place.
    <SidebarMenuItem className="group-data-[collapsible=icon]:-order-1">
      <SidebarMenuButton
        type="button"
        aria-label={name}
        aria-expanded={open}
        aria-controls={menuId}
        tooltip={{ children: name, hidden: false }}
        onClick={(event) => {
          if (event.detail) onlyOnce(event)
          toggleSidebar()
        }}
        {...props}
        data-slot="sidebar-fold"
        className={cn("w-auto group-data-[collapsible=icon]:w-full pointer-coarse:group-data-[state=expanded]:px-3.25", className)}
      >
        <Icon aria-hidden="true" />
      </SidebarMenuButton>
    </SidebarMenuItem>
  )
}

/**
 * m-ai-a: words of the menu that may take more than one line, the brand's and those of who is signed in. In the side menu they
 * keep the lines they take at its usual width, so nothing under them moves as it is made narrower (styles.css). A parent
 * says how much room they have there: --words-room.
 */
function SidebarWords({ children }: { children: string }) {
  return (
    <span data-slot="sidebar-words" data-text={children}>
      <span>
        <span>{children}</span>
      </span>
    </span>
  )
}

const MenuIcon = menuIcon("menu")

// m-ai-a: the classic console's three lines; on a touch screen as large as a finger needs.
function SidebarTrigger({
  className,
  onClick,
  ...props
}: React.ComponentProps<typeof Button>) {
  const { toggleSidebar } = useSidebar()

  return (
    <Button
      data-sidebar="trigger"
      data-slot="sidebar-trigger"
      variant="ghost"
      size="icon"
      className={cn("pointer-coarse:min-h-(--target-touch) pointer-coarse:min-w-(--target-touch)", className)}
      onClick={(event) => {
        onClick?.(event)
        toggleSidebar()
      }}
      {...props}
    >
      <MenuIcon className="size-4.5" />
      <span className="sr-only">{kitText("Open or close the menu")}</span>
    </Button>
  )
}

// m-ai-a: a box, not the <main> landmark (shadcn's is a <main>): the page puts its own <main> around its content,
// so a bar above it (the phone's menu bar) stays outside, and a page has one main landmark.
function SidebarInset({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="sidebar-inset"
      className={cn(
        // m-ai-a: min-w-0, so a page wider than the room beside the menu scrolls inside its own box (a table) instead of
        // pushing the whole page past the screen's right edge (a flex item is otherwise as wide as its content).
        "relative flex w-full min-w-0 flex-1 flex-col bg-background",
        "side-menu:peer-data-[variant=inset]:m-2 side-menu:peer-data-[variant=inset]:ml-0 side-menu:peer-data-[variant=inset]:rounded-xl side-menu:peer-data-[variant=inset]:shadow-sm side-menu:peer-data-[variant=inset]:peer-data-[state=collapsed]:ml-2",
        className
      )}
      {...props}
    />
  )
}

function SidebarInput({
  className,
  ...props
}: React.ComponentProps<typeof Input>) {
  return (
    <Input
      data-slot="sidebar-input"
      data-sidebar="input"
      className={cn("h-8 w-full bg-background shadow-none", className)}
      {...props}
    />
  )
}

function SidebarHeader({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="sidebar-header"
      data-sidebar="header"
      className={cn("flex shrink-0 flex-col gap-2 px-3 pt-3 pb-2 short-menu:pt-2 short-menu:pb-1", className)}
      {...props}
    />
  )
}

/** Takes the foot from one form of the menu to the other (lib/menu-foot.ts), the menu held in its place meanwhile. A class: only one is told just before the page changes. */
class FootMoves extends React.Component<{ state: string; foot: React.RefObject<HTMLDivElement | null> }> {
  moves = footMoves()
  override getSnapshotBeforeUpdate(was: { state: string }) {
    const { state, foot } = this.props
    if (was.state === state || !foot.current) return null
    holdMenu(foot.current.closest("[data-slot=sidebar]"))
    return this.moves(foot.current)
  }
  override componentDidUpdate(_was: unknown, _state: unknown, go: (() => void) | null) {
    go?.()
  }
  override render() {
    return null
  }
}

function SidebarFooter({ className, children, ...props }: Omit<React.ComponentProps<"div">, "ref">) {
  const { state, isMobile } = useSidebar()
  const foot = React.useRef<HTMLDivElement>(null)
  return (
    // m-ai-a: after the pages; where there is room to spare it rests at the menu's foot.
    <div
      ref={foot}
      data-slot="sidebar-footer"
      data-sidebar="footer"
      className={cn("flex shrink-0 grow flex-col justify-end gap-2 px-2 pt-1 pb-2 group-data-[collapsible=icon]:gap-[calc(--spacing(2)+var(--card-gives))] group-data-[collapsible=icon]:[&>:first-child]:mt-(--names-give)", className)}
      {...props}
    >
      {children}
      {isMobile ? null : <FootMoves state={state} foot={foot} />}
    </div>
  )
}

function SidebarSeparator({
  className,
  ...props
}: React.ComponentProps<typeof Separator>) {
  return (
    <Separator
      data-slot="sidebar-separator"
      data-sidebar="separator"
      className={cn("mx-2 w-auto bg-sidebar-border", className)}
      {...props}
    />
  )
}

function SidebarContent({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="sidebar-content"
      data-sidebar="content"
      // m-ai-a: as tall as its pages (it does not scroll by itself).
      className={cn("flex shrink-0 flex-col gap-2 pt-1 pb-2", className)}
      {...props}
    />
  )
}

/** SidebarFooter's pb-2, in pixels. */
const FOOT_BLANK = 8

/**
 * m-ai-a: the drawer's one box: the header, the pages and the footer. It scrolls while they are taller than it, whole: a
 * soft shade at the bottom says that there is more than the blank under the footer (data-more).
 */
function SidebarScroll({ className, children, ...props }: React.ComponentProps<"div">) {
  const box = React.useRef<HTMLDivElement>(null)
  // Before the effects of what is inside, which may scroll it to the page open now.
  React.useLayoutEffect(() => {
    const el = box.current
    if (!el) return
    const tell = () => {
      const scrolls = el.scrollHeight > el.clientHeight + 1
      el.toggleAttribute("data-scrolls", scrolls)
      el.toggleAttribute("data-more", scrolls && el.scrollTop + el.clientHeight < el.scrollHeight - FOOT_BLANK - 1)
    }
    tell()
    el.addEventListener("scroll", tell, { passive: true })
    const watch = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(tell)
    for (const part of [el, ...el.children]) watch?.observe(part)
    return () => {
      el.removeEventListener("scroll", tell)
      watch?.disconnect()
    }
  }, [])
  return (
    <div
      ref={box}
      data-sidebar="sidebar"
      className={cn(
        "group/scroll quiet-scrollbar flex min-h-0 w-full grow flex-col bg-(--menu-ground) data-scrolls:overflow-x-hidden data-scrolls:overflow-y-auto",
        className
      )}
      {...props}
    >
      {children}
      <div
        aria-hidden="true"
        className="pointer-events-none sticky bottom-0 -mt-5 hidden h-5 shrink-0 bg-linear-to-b from-transparent to-(--menu-ground) group-data-more/scroll:block"
      />
    </div>
  )
}

function SidebarGroup({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="sidebar-group"
      data-sidebar="group"
      // m-ai-a: folded, a group's name is a line over its icons.
      className={cn(
        "relative flex w-full min-w-0 flex-col gap-px px-2 not-first:mt-2 short-menu:not-first:mt-1.5 before:absolute before:inset-x-2 before:top-0 before:hidden before:border-t before:border-sidebar-border group-data-[collapsible=icon]:has-data-[sidebar=group-label]:before:block",
        className
      )}
      {...props}
    />
  )
}

function SidebarGroupLabel({
  className,
  asChild = false,
  ...props
}: React.ComponentProps<"div"> & { asChild?: boolean }) {
  const Comp = asChild ? Slot.Root : "div"

  return (
    <Comp
      data-slot="sidebar-group-label"
      data-sidebar="group-label"
      className={cn(
        "flex h-[calc(1lh+--spacing(1))] shrink-0 items-end overflow-hidden rounded-md px-2.5 py-0.5 text-2xs leading-normal font-medium tracking-wide text-muted-foreground opacity-(--menu-words,1) ring-sidebar-ring outline-hidden motion-safe:transition-[height,margin,padding,opacity] motion-safe:duration-180 motion-safe:ease-out motion-safe:in-data-pulling:transition-[height,margin,padding]! focus-visible:ring-(length:--focus-width) [&>svg]:size-4 [&>svg]:shrink-0",
        "group-data-[collapsible=icon]:mb-2 group-data-[collapsible=icon]:h-0 group-data-[collapsible=icon]:py-0 group-data-[collapsible=icon]:opacity-0",
        className
      )}
      {...props}
    />
  )
}

function SidebarGroupAction({
  className,
  asChild = false,
  ...props
}: React.ComponentProps<"button"> & { asChild?: boolean }) {
  const Comp = asChild ? Slot.Root : "button"

  return (
    <Comp
      data-slot="sidebar-group-action"
      data-sidebar="group-action"
      className={cn(
        "absolute top-3.5 right-3 flex aspect-square w-5 items-center justify-center rounded-md p-0 text-sidebar-foreground ring-sidebar-ring outline-hidden transition-transform hover:bg-sidebar-accent hover:text-sidebar-accent-foreground focus-visible:ring-(length:--focus-width) [&>svg]:size-4 [&>svg]:shrink-0",
        // Increases the hit area of the button on mobile. m-ai-a: side-menu: as the drawer's breakpoint, not md:.
        "after:absolute after:-inset-2 side-menu:after:hidden",
        "group-data-[collapsible=icon]:hidden",
        className
      )}
      {...props}
    />
  )
}

function SidebarGroupContent({
  className,
  ...props
}: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="sidebar-group-content"
      data-sidebar="group-content"
      className={cn("w-full text-sm", className)}
      {...props}
    />
  )
}

function SidebarMenu({ className, ...props }: React.ComponentProps<"ul">) {
  return (
    <ul
      data-slot="sidebar-menu"
      data-sidebar="menu"
      className={cn("flex w-full min-w-0 flex-col gap-px", className)}
      {...props}
    />
  )
}

function SidebarMenuItem({ className, ...props }: React.ComponentProps<"li">) {
  return (
    <li
      data-slot="sidebar-menu-item"
      data-sidebar="menu-item"
      className={cn("group/menu-item relative", className)}
      {...props}
    />
  )
}

// m-ai-a: on a touch screen an entry is as tall as a finger needs (--target-touch), as phones' own drawers; folded to
// its icon it is as tall, and its name, which fades as the edge closes over it, stays for screen readers (shadcn's is a
// square). A long name, or one with the person's own text spacing, goes on to a second line; the page open now has the
// same weight as the others, so its name takes no more room.
const sidebarMenuButtonVariants = cva(
  "peer/menu-button pointer-coarse:min-h-(--target-touch) flex w-full items-center gap-2 rounded-lg px-2 py-1.25 text-left text-(length:--sidebar-text) leading-(--sidebar-leading) font-medium short-menu:py-1 ring-sidebar-ring outline-hidden group-has-data-[sidebar=menu-action]/menu-item:pr-8 group-data-[collapsible=icon]:px-3 motion-safe:group-data-[collapsible=icon]:transition-[padding] motion-safe:group-data-[collapsible=icon]:duration-180 motion-safe:group-data-[collapsible=icon]:ease-out group-data-[collapsible=icon]:[&>span:last-child]:flex-[1_1_0] group-data-[collapsible=icon]:[&>span:last-child]:overflow-x-clip group-data-[collapsible=icon]:[&>span:last-child]:whitespace-nowrap group-data-[collapsible=icon]:[&>span:last-child]:opacity-0 hover:bg-(--menu-hover) hover:text-sidebar-accent-foreground hover:[&>svg]:text-sidebar-foreground focus-visible:ring-(length:--focus-width) active:bg-(--menu-hover) active:text-sidebar-accent-foreground disabled:pointer-events-none disabled:opacity-50 aria-disabled:pointer-events-none aria-disabled:opacity-50 data-[active=true]:bg-(--menu-chosen) data-[active=true]:text-sidebar-primary data-[active=true]:[&>svg]:text-sidebar-primary data-[state=open]:bg-sidebar-accent data-[state=open]:text-sidebar-accent-foreground [&>span:last-child]:min-w-0 [&>span:last-child]:wrap-break-word [&>span:last-child]:opacity-(--menu-words,1) motion-safe:[&>span:last-child]:transition-opacity motion-safe:[&>span:last-child]:duration-150 in-data-pulling:[&>span:last-child]:transition-none! [&>svg]:size-4.5 [&>svg]:shrink-0 [&>svg]:text-icon",
  {
    variants: {
      variant: {
        default: "",
        outline:
          "bg-background ring-1 ring-sidebar-border hover:bg-sidebar-accent hover:text-sidebar-accent-foreground hover:ring-sidebar-accent",
        // m-ai-a: what opens a panel beside the menu says while that is open, as its own aria-expanded.
        panel: "aria-expanded:bg-(--menu-hover) aria-expanded:[&>svg]:text-primary",
        // m-ai-a: who is signed in, at the menu's foot: a card of its own, as in the classic console; on the rail its picture.
        card: "group/card gap-2.5 rounded-xl border bg-card px-3 py-2 shadow-xs hover:border-input hover:bg-card data-[state=open]:border-input data-[state=open]:bg-card short-menu:py-2 group-data-[collapsible=icon]:px-1 group-data-[collapsible=icon]:border-transparent! group-data-[collapsible=icon]:bg-transparent! group-data-[collapsible=icon]:shadow-none [&_[data-slot=avatar]]:ring-(--menu-hover) group-data-[collapsible=icon]:hover:[&_[data-slot=avatar]]:ring-5 group-data-[collapsible=icon]:data-[state=open]:[&_[data-slot=avatar]]:ring-5 group-data-[collapsible=icon]:[&>span:last-child]:h-0 group-data-[collapsible=icon]:[&>span:last-child]:content-center",
      },
      size: {
        default: "",
        sm: "text-xs",
        lg: "min-h-12 text-sm",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  }
)

function SidebarMenuButton({
  asChild = false,
  isActive = false,
  variant = "default",
  size = "default",
  tooltip,
  className,
  ...props
}: React.ComponentProps<"button"> & {
  asChild?: boolean
  isActive?: boolean
  tooltip?: string | React.ComponentProps<typeof TooltipContent>
} & VariantProps<typeof sidebarMenuButtonVariants>) {
  const Comp = asChild ? Slot.Root : "button"
  const { isMobile, state } = useSidebar()
  const [over, setOver] = React.useState(false)

  const button = (
    <Comp
      data-slot="sidebar-menu-button"
      data-variant={variant}
      data-sidebar="menu-button"
      data-size={size}
      data-active={isActive}
      className={cn(sidebarMenuButtonVariants({ variant, size }), className)}
      {...props}
    />
  )

  if (!tooltip) {
    return button
  }

  // m-ai-a: only while the menu is folded to its icons, unless it says otherwise (shadcn draws it hidden the rest of the
  // time, and screen readers read it after the name); beside the menu, over the page; a line for each of the text's. One
  // line is the entry's name, which they read already.
  const tip: React.ComponentProps<typeof TooltipContent> = typeof tooltip === "string" ? { children: tooltip } : tooltip
  const { children: words, hidden = state !== "collapsed" || isMobile, ...rest } = tip
  const named = typeof words === "string" && !words.includes("\n")
  return (
    <Tooltip open={over && !hidden} onOpenChange={setOver}>
      <TooltipTrigger asChild {...(named ? { "aria-describedby": undefined } : {})}>
        {button}
      </TooltipTrigger>
      <TooltipContent side="right" align="center" sideOffset={12} {...rest}>
        <span className="whitespace-pre-line">{words}</span>
      </TooltipContent>
    </Tooltip>
  )
}

function SidebarMenuAction({
  className,
  asChild = false,
  showOnHover = false,
  ...props
}: React.ComponentProps<"button"> & {
  asChild?: boolean
  showOnHover?: boolean
}) {
  const Comp = asChild ? Slot.Root : "button"

  return (
    <Comp
      data-slot="sidebar-menu-action"
      data-sidebar="menu-action"
      className={cn(
        "absolute top-1.5 right-1 flex aspect-square w-5 items-center justify-center rounded-md p-0 text-sidebar-foreground ring-sidebar-ring outline-hidden transition-transform peer-hover/menu-button:text-sidebar-accent-foreground hover:bg-sidebar-accent hover:text-sidebar-accent-foreground focus-visible:ring-(length:--focus-width) [&>svg]:size-4 [&>svg]:shrink-0",
        // Increases the hit area of the button on mobile. m-ai-a: side-menu: as the drawer's breakpoint, not md:.
        "after:absolute after:-inset-2 side-menu:after:hidden",
        "peer-data-[size=sm]/menu-button:top-1",
        "peer-data-[size=default]/menu-button:top-1.5",
        "peer-data-[size=lg]/menu-button:top-2.5",
        "group-data-[collapsible=icon]:hidden",
        showOnHover &&
          "group-focus-within/menu-item:opacity-100 group-hover/menu-item:opacity-100 peer-data-[active=true]/menu-button:text-sidebar-accent-foreground data-[state=open]:opacity-100 side-menu:opacity-0",
        className
      )}
      {...props}
    />
  )
}

function SidebarMenuBadge({
  className,
  ...props
}: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="sidebar-menu-badge"
      data-sidebar="menu-badge"
      className={cn(
        // m-ai-a: the counter of an entry (people waiting): a solid dot with its number.
        "pointer-events-none absolute right-1.5 flex h-5 min-w-5 items-center justify-center rounded-pill bg-count px-1.5 text-2xs font-semibold text-count-foreground tabular-nums select-none",
        "inset-y-0 my-auto",
        // m-ai-a: folded, at the icon's corner (shadcn hides it).
        "group-data-[collapsible=icon]:-top-0.5 group-data-[collapsible=icon]:right-auto group-data-[collapsible=icon]:bottom-auto group-data-[collapsible=icon]:left-1/2 group-data-[collapsible=icon]:my-0 group-data-[collapsible=icon]:h-4 group-data-[collapsible=icon]:min-w-4 group-data-[collapsible=icon]:px-1 group-data-[collapsible=icon]:ring-2 group-data-[collapsible=icon]:ring-(--menu-ground)",
        className
      )}
      {...props}
    />
  )
}

function SidebarMenuSkeleton({
  className,
  showIcon = false,
  ...props
}: React.ComponentProps<"div"> & {
  showIcon?: boolean
}) {
  // Random width between 50 to 90%.
  const width = React.useMemo(() => {
    return `${Math.floor(Math.random() * 40) + 50}%`
  }, [])

  return (
    <div
      data-slot="sidebar-menu-skeleton"
      data-sidebar="menu-skeleton"
      className={cn("flex h-8 items-center gap-2 rounded-md px-2", className)}
      {...props}
    >
      {showIcon && (
        <Skeleton
          className="size-4 rounded-md"
          data-sidebar="menu-skeleton-icon"
        />
      )}
      <Skeleton
        className="h-4 max-w-(--skeleton-width) flex-1"
        data-sidebar="menu-skeleton-text"
        style={
          {
            "--skeleton-width": width,
          } as React.CSSProperties
        }
      />
    </div>
  )
}

function SidebarMenuSub({ className, ...props }: React.ComponentProps<"ul">) {
  return (
    <ul
      data-slot="sidebar-menu-sub"
      data-sidebar="menu-sub"
      className={cn(
        "mx-3.5 flex min-w-0 translate-x-px flex-col gap-1 border-l border-sidebar-border px-2.5 py-0.5",
        "group-data-[collapsible=icon]:hidden",
        className
      )}
      {...props}
    />
  )
}

function SidebarMenuSubItem({
  className,
  ...props
}: React.ComponentProps<"li">) {
  return (
    <li
      data-slot="sidebar-menu-sub-item"
      data-sidebar="menu-sub-item"
      className={cn("group/menu-sub-item relative", className)}
      {...props}
    />
  )
}

function SidebarMenuSubButton({
  asChild = false,
  size = "md",
  isActive = false,
  className,
  ...props
}: React.ComponentProps<"a"> & {
  asChild?: boolean
  size?: "sm" | "md"
  isActive?: boolean
}) {
  const Comp = asChild ? Slot.Root : "a"

  return (
    <Comp
      data-slot="sidebar-menu-sub-button"
      data-sidebar="menu-sub-button"
      data-size={size}
      data-active={isActive}
      className={cn(
        "flex h-7 min-w-0 -translate-x-px items-center gap-2 overflow-hidden rounded-md px-2 pointer-coarse:min-h-(--target-touch) text-sidebar-foreground ring-sidebar-ring outline-hidden hover:bg-sidebar-accent hover:text-sidebar-accent-foreground focus-visible:ring-(length:--focus-width) active:bg-sidebar-accent active:text-sidebar-accent-foreground disabled:pointer-events-none disabled:opacity-50 aria-disabled:pointer-events-none aria-disabled:opacity-50 [&>span:last-child]:truncate [&>svg]:size-4 [&>svg]:shrink-0 [&>svg]:text-sidebar-accent-foreground",
        "data-[active=true]:bg-sidebar-accent data-[active=true]:text-sidebar-accent-foreground",
        size === "sm" && "text-xs",
        size === "md" && "text-sm",
        "group-data-[collapsible=icon]:hidden",
        className
      )}
      {...props}
    />
  )
}

export {
  Sidebar,
  SidebarContent,
  SidebarFold,
  SidebarWords,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupAction,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarInput,
  SidebarInset,
  SidebarMenu,
  SidebarMenuAction,
  SidebarMenuBadge,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarMenuSkeleton,
  SidebarMenuSub,
  SidebarMenuSubButton,
  SidebarMenuSubItem,
  SidebarProvider,
  SidebarSeparator,
  SidebarTrigger,
  useSidebar,
}
