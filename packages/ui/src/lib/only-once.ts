/** How long after a press that moves what is under the pointer the next one goes nowhere: ms. */
const TWICE = 400

/**
 * After a press at `since` that folds or opens the side menu something else is under the pointer: the second press of a
 * double click goes nowhere, wherever it lands, from its beginning to its end. The keyboard's presses (a click without a
 * pointer) go on. As the classic console's (static/admin/lib/side.js).
 */
export function onlyOnce(since: number): void {
  const over = new AbortController()
  let second = false
  for (const type of ["pointerdown", "mousedown", "pointerup", "mouseup", "click", "dblclick"])
    window.addEventListener(
      type,
      (event) => {
        if (type === "pointerdown") second = event.timeStamp - since < TWICE
        if (type === "pointerdown" && !second) return over.abort()
        if (!second || (type === "click" && !(event as MouseEvent).detail)) return
        event.preventDefault()
        event.stopImmediatePropagation()
      },
      { capture: true, signal: over.signal }
    )
}
