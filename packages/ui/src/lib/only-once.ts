/**
 * A press this soon after the one before (ms), and this near to the one that folds or opens the menu (px), is its double: a
 * mouse stays where it is, a finger does not. The middle of what else may be pressed there is further away.
 */
const TWICE = { within: 400, mouse: 10, finger: 24 }

/**
 * After the press `first`, that folds or opens the side menu, something else is under the pointer: the second press of a
 * double click, or the next ones of a run of them, in the same place, go nowhere, from their beginning to their end. A press
 * on anything else works at once, also while the menu moves, and so do the keyboard's (a click without a pointer). As the
 * classic console's (static/admin/lib/side.js).
 */
export function onlyOnce(first: Pick<MouseEvent, "timeStamp" | "clientX" | "clientY">): void {
  const over = new AbortController()
  let second = false
  let last = first.timeStamp
  for (const type of ["pointerdown", "mousedown", "pointerup", "mouseup", "click", "dblclick"])
    window.addEventListener(
      type,
      (e) => {
        const event = e as PointerEvent
        if (type === "pointerdown") {
          const near = event.pointerType === "mouse" ? TWICE.mouse : TWICE.finger
          second = event.timeStamp - last < TWICE.within && Math.hypot(event.clientX - first.clientX, event.clientY - first.clientY) < near
        }
        if (type === "pointerdown" && !second) return over.abort()
        if (!second || (type === "click" && !event.detail)) return
        last = event.timeStamp
        event.preventDefault()
        event.stopImmediatePropagation()
      },
      { capture: true, signal: over.signal }
    )
}
