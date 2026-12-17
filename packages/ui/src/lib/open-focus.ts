/* m-ai-a: where a dialog puts the focus when it opens. Radix focuses the first focusable element, which in a form is
   the «?» beside the first label (it comes before its control) and in a dialog opened over another one also wins over
   an autoFocus, which the outer dialog's focus trap undid. A form dialog opens on its first field instead, as GOV.UK
   and the WAI-ARIA dialog pattern advise; a dialog without fields on its first focusable element that is not a «?».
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

const firstOf = (box: HTMLElement, selector: string) =>
  [...box.querySelectorAll<HTMLElement>(selector)].find((el) => usable(el) && el.dataset.slot !== "field-help") ?? null

/** The element a dialog's content should focus when it opens, or null to leave Radix's choice. */
export function openingFocus(box: HTMLElement): HTMLElement | null {
  return firstOf(box, FIELDS) ?? firstOf(box, FOCUSABLE)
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
export function focusOnOpen(own?: (e: Event) => void) {
  return (e: Event) => {
    own?.(e)
    if (e.defaultPrevented || !(e.currentTarget instanceof HTMLElement)) return
    const box = e.currentTarget
    const field = firstOf(box, FIELDS)
    const target = field ?? firstOf(box, FOCUSABLE)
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
      if (now === placed || now === box || now === document.body || !now) place(arrived)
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
