/* m-ai-a: where a dialog puts the focus when it opens. Radix focuses the first focusable element, which in a form is
   the «?» beside the first label (it comes before its control) and in a dialog opened over another one also wins over
   an autoFocus, which the outer dialog's focus trap undid. A form dialog opens on its first field instead, as GOV.UK
   and the WAI-ARIA dialog pattern advise; a dialog without fields on its first focusable element that is not a «?».
   A dialog opened on a list (its first field is the list's filter: a search field outside any form) is opened to read
   it: it opens on its title, so a phone's keyboard does not rise over the list; the filter is one Tab away. On a touch
   screen a dialog never opens in a text field on its own: the keyboard would rise over its buttons (a confirmation's
   optional note over «Conferma»); it opens on its title, and the keyboard comes when the person taps the field (Apple's
   HIG, Gmail). A page that opens a dialog to type (a search, a new answer's question) says so with autoFocus, which
   Radix keeps. With a mouse the first field takes the focus as above.
   Radix calls this only when nothing inside has the focus yet, so an autoFocus that held is kept. */

const FIELDS = 'input:not([type="hidden"]), select, textarea, [role="checkbox"], [role="radio"], [role="switch"], [role="combobox"]'
const FOCUSABLE = `${FIELDS}, button, a[href], [tabindex]:not([tabindex="-1"])`

/** Shown and usable: not disabled, not in a closed <details> (outside its summary), not under [hidden]. */
function usable(el: HTMLElement): boolean {
  if ((el as HTMLInputElement).disabled || el.getAttribute("aria-disabled") === "true" || el.tabIndex < 0) return false
  if (el.closest("[hidden], [inert]")) return false
  const closed = el.closest("details:not([open])")
  if (closed && !el.closest("summary")) return false
  return typeof el.checkVisibility === "function" ? el.checkVisibility() : true
}

/** Never a «?», nor the close button that the header holds before the content (DialogHeader). */
const SKIPPED = new Set(["field-help", "dialog-close"])
const firstOf = (box: HTMLElement, selector: string) =>
  [...box.querySelectorAll<HTMLElement>(selector)].find((el) => usable(el) && !SKIPPED.has(el.dataset.slot ?? "")) ?? null

const isFilter = (el: HTMLElement) => el instanceof HTMLInputElement && el.type === "search" && !el.closest("form")

/** The dialog's title, focusable from code only. */
function titleOf(box: HTMLElement): HTMLElement | null {
  const title = box.querySelector<HTMLElement>('[data-slot="dialog-title"]')
  if (title && !title.hasAttribute("tabindex")) title.tabIndex = -1
  return title
}

/** A field that brings up a touch screen's keyboard. */
const isTyped = (el: HTMLElement) =>
  el instanceof HTMLTextAreaElement || el.isContentEditable || (el instanceof HTMLInputElement && /^(text|search|url|email|tel|password|number)$/.test(el.type))

const touch = () => typeof window.matchMedia === "function" && window.matchMedia("(pointer: coarse)").matches

/** Where to open for the first field: the field; the title for a list's filter, or for a text field on a touch screen. */
const openOn = (box: HTMLElement, field: HTMLElement) => (isFilter(field) || (touch() && isTyped(field)) ? (titleOf(box) ?? box) : field)

/** The element a dialog's content should focus when it opens, or null to leave Radix's choice. */
export function openingFocus(box: HTMLElement): HTMLElement | null {
  const field = firstOf(box, FIELDS)
  return field ? openOn(box, field) : firstOf(box, FOCUSABLE)
}

function place(target: HTMLElement) {
  target.focus()
  if (target instanceof HTMLInputElement && /^(text|search|url|email|tel|password|number)$/.test(target.type)) target.select?.()
}

/**
 * onOpenAutoFocus for a dialog's content: the caller's own handler first; if it leaves the default, our choice. A
 * dialog that opens while its form still loads (a skeleton) has no field yet: the focus goes to its first control, and
 * to the first field when that arrives, unless the person has moved the focus meanwhile.
 */
export function focusOnOpen(own?: (e: Event) => void, opensOn: "field" | "title" = "field") {
  return (e: Event) => {
    own?.(e)
    if (e.defaultPrevented || !(e.currentTarget instanceof HTMLElement)) return
    const box = e.currentTarget
    // A list with a form under it (a source's documents and «add a document»): the page says it opens to read.
    if (opensOn === "title") {
      e.preventDefault()
      ;(titleOf(box) ?? box).focus()
      return
    }
    const field = firstOf(box, FIELDS)
    const target = field ? openOn(box, field) : firstOf(box, FOCUSABLE)
    if (target) {
      e.preventDefault()
      place(target)
    }
    if (field || typeof MutationObserver === "undefined") return
    const placed = document.activeElement
    const watch = new MutationObserver(() => {
      const arrived = box.isConnected ? firstOf(box, FIELDS) : null
      if (!box.isConnected) return stop()
      if (!arrived) return
      const now = document.activeElement
      if (now === placed || now === box || now === document.body || !now) place(openOn(box, arrived))
      stop()
    })
    const timer = setTimeout(() => stop(), 15_000)
    function stop() {
      watch.disconnect()
      clearTimeout(timer)
    }
    watch.observe(box, { childList: true, subtree: true, attributes: true, attributeFilter: ["disabled", "hidden", "open"] })
  }
}
