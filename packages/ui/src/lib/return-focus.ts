import * as React from "react"

/* m-ai-a: Radix gives the focus back on close only to a DialogTrigger. A dialog opened another way (a menu item, a
   row's button, Back with unsaved changes, the phone's menu button) left it on the page's body, and a keyboard or
   screen-reader user started again from the top. A dialog or sheet records what had the focus when it opened (while
   it renders, before an autoFocus inside moves it; for a menu item, the button of its menu, which closes with it) and
   gives the focus back to that on close; when that is gone, to its row (what the row says is done, or its first button
   in sight: row-actions.tsx), and to the page's title when the row is gone too. Radix renders the content one
   commit after the dialog opens, when what had the focus may be gone already (a menu without its closing animation):
   then what had it while the opening rendered counts. A focus the closing moved elsewhere (a link in the drawer led to
   a page whose title took it) stays there; a caller's onCloseAutoFocus that prevents the default keeps its choice.
   A button that is busy for a moment (disabled while its call runs) drops the focus to the body: a dialog that opens
   then (the sign-in when the session ended during that call) counts that button, the last to take the focus, while it
   is still on the page. */

let lastFocused: Element | null = null
if (typeof document !== "undefined") document.addEventListener("focusin", (e) => (lastFocused = e.target as Element), true)

/** What has the focus now, a menu item standing for the button that opened its menu (Radix labels a menu by it). */
export function focusOpener(): HTMLElement | null {
  if (typeof document === "undefined") return null
  let at = document.activeElement
  if (!at || at === document.body) at = lastFocused?.isConnected ? lastFocused : null
  for (let menu = at?.closest('[role="menu"]'); menu; menu = at?.closest('[role="menu"]')) {
    const button = document.getElementById(menu.getAttribute("aria-labelledby") ?? "")
    if (!button || menu.contains(button)) break
    at = button
  }
  return at instanceof HTMLElement && at !== document.body ? at : null
}

const nowhere = () => !document.activeElement || document.activeElement === document.body
/** Also on a window's own box: the window behind takes it there when a button of its own goes while the dialog is busy. */
const lost = () => nowhere() || document.activeElement!.matches("[role=dialog], [role=alertdialog]")

/** The page's title, which takes the focus when nothing better is left (the console's titles have tabindex -1). */
function pageTitle() {
  return document.querySelector<HTMLElement>("main h1[tabindex]") ?? document.querySelector<HTMLElement>("h1[tabindex]")
}

/** What had the focus, and the actions of its row. */
type Opener = { button: HTMLElement; row: Element | null } | null

/**
 * The focus to what the row says is done, among its actions or beside them, else to its first button in sight (one hidden
 * does not take it), else to the title.
 */
function near(row: Element | null | undefined) {
  if (row?.isConnected)
    for (const el of [...(row.parentElement ?? row).querySelectorAll<HTMLElement>("[data-done]"), ...row.querySelectorAll("button")]) {
      if (!lost()) return
      el.focus()
    }
  if (nowhere()) pageTitle()?.focus({ preventScroll: true })
}

function RecordOpener({ into, before }: { into: React.RefObject<Opener>; before: HTMLElement | null }) {
  const [opener] = React.useState<Opener>(() => {
    const button = focusOpener() ?? before
    return button && { button, row: button.closest('[data-slot="row-actions"]') }
  })
  React.useLayoutEffect(() => {
    into.current = opener
  }, [into, opener])
  return null
}

/**
 * For a dialog's content: an element to render inside it (it records the opener each time the content opens) and its
 * onCloseAutoFocus, which calls the caller's first.
 */
export function useReturnFocus(onCloseAutoFocus?: (event: Event) => void) {
  const opener = React.useRef<Opener>(null)
  const onClose = React.useCallback(
    (event: Event) => {
      onCloseAutoFocus?.(event)
      if (event.defaultPrevented) return
      const back = opener.current
      if (back?.button.isConnected) {
        event.preventDefault()
        if (lost()) back.button.focus()
        near(back.row)
        return
      }
      // Radix focuses a DialogTrigger now, if there is one; when there is none either, the row or the title takes the focus.
      queueMicrotask(() => near(back?.row))
    },
    [onCloseAutoFocus]
  )
  return [React.createElement(RecordOpener, { into: opener, before: focusOpener() }), onClose] as const
}
