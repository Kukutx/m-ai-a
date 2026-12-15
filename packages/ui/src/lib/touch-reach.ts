/**
 * Touch reach: on a touch screen a control with the touch-target class (styles.css) also answers a finger around it,
 * up to --target-touch across (44 px at 100 % text), as far as its neighbours allow. An area never passes the middle
 * of the gap to the next control (any button, link or field), so a tap in a gap goes to the nearer control and a
 * control's own box is always its own. The areas are measured here; until then a control answers only on its box.
 */

/** A box on screen, in px. */
export interface Box {
  left: number
  top: number
  right: number
  bottom: number
}

/** How far a control's area reaches past its box on each side, in px. */
export interface Reach {
  top: number
  right: number
  bottom: number
  left: number
}

/** What a box would take on each axis to be `size` across. */
const wanted = (b: Box, size: number) => ({ x: Math.max(0, (size - (b.right - b.left)) / 2), y: Math.max(0, (size - (b.bottom - b.top)) / 2) })

/**
 * Each target's reach, `size` across where it is alone, and never past the middle of the gap to a neighbour (a target
 * or not), so a tap in a gap goes to the nearer one. Neighbours stacked or side by side share the gap between them;
 * at a corner, where both areas would meet, the axis with the more room is shared. Boxes that overlap (one inside the
 * other) do not limit each other.
 */
export function reaches(targets: readonly Box[], others: readonly Box[], size: number): Reach[] {
  const all = [...targets, ...others]
  const wants = all.map((b, k) => (k < targets.length ? wanted(b, size) : { x: 0, y: 0 }))
  return targets.map((a, i) => {
    const w = wants[i]!
    const r: Reach = { top: w.y, right: w.x, bottom: w.y, left: w.x }
    if (!w.x && !w.y) return r
    const shareY = (b: Box, gap: number) => {
      if (b.top >= a.bottom) r.bottom = Math.min(r.bottom, gap / 2)
      else r.top = Math.min(r.top, gap / 2)
    }
    const shareX = (b: Box, gap: number) => {
      if (b.left >= a.right) r.right = Math.min(r.right, gap / 2)
      else r.left = Math.min(r.left, gap / 2)
    }
    all.forEach((b, j) => {
      if (j === i) return
      const v = wants[j]!
      const gapX = Math.max(b.left - a.right, a.left - b.right)
      const gapY = Math.max(b.top - a.bottom, a.top - b.bottom)
      if (gapX < 0 && gapY < 0) return
      if (gapX < 0) return shareY(b, gapY)
      if (gapY < 0) return shareX(b, gapX)
      // At a corner: only where both areas, as wanted, would meet.
      if (gapX >= w.x + v.x || gapY >= w.y + v.y) return
      if (gapY >= gapX) shareY(b, gapY)
      else shareX(b, gapX)
    })
    return r
  })
}

/** Everything a finger can use besides the targets: their areas keep clear of these too. */
const OTHERS =
  "a[href], button, input:not([type=hidden]), select, textarea, summary, label[for], [role=button], [role=link], [role=tab], [role=menuitem], [role=option], [role=checkbox], [role=radio], [role=switch], [tabindex]:not([tabindex='-1'])"

/** Out of use: under a modal dialog (Radix hides the rest of the page) or inert. */
const asleep = (el: Element) => Boolean(el.closest("[aria-hidden=true], [inert]"))

/** The size wanted, in px: --target-touch on the root (in rem, or px). */
function targetSize(doc: Document): number {
  const style = getComputedStyle(doc.documentElement)
  const raw = style.getPropertyValue("--target-touch").trim()
  const n = parseFloat(raw)
  if (!Number.isFinite(n)) return 0
  return raw.endsWith("rem") ? n * parseFloat(style.fontSize) : n
}

/**
 * Measures the areas while the pointer is coarse, again after the page changes (a render, a resize, the end of a
 * scroll or an animation), and writes them on each target (--reach-top, -right, -bottom, -left). Returns the stop.
 */
export function startTouchReach(doc: Document = document): () => void {
  const win = doc.defaultView
  const coarse = win?.matchMedia?.("(pointer: coarse)")
  if (!win || !coarse || typeof MutationObserver === "undefined") return () => {}
  let frame = 0
  let later = 0
  const written = new WeakMap<HTMLElement, string>()

  const measure = () => {
    frame = 0
    if (!coarse.matches) return
    const size = targetSize(doc)
    const targets = [...doc.querySelectorAll<HTMLElement>(".touch-target")].filter((el) => !asleep(el))
    const isTarget = new Set<Element>(targets)
    const others = [...doc.querySelectorAll(OTHERS)].filter((el) => !isTarget.has(el) && !asleep(el)).map((el) => el.getBoundingClientRect()).filter((r) => r.width && r.height)
    const boxes = targets.map((el) => el.getBoundingClientRect())
    const shown = boxes.map((r, k) => [r, k] as const).filter(([r]) => r.width && r.height)
    const found = reaches(shown.map(([r]) => r), others, size)
    shown.forEach(([, k], n) => {
      const el = targets[k]!
      const r = found[n]!
      const value = [r.top, r.right, r.bottom, r.left].map((v) => Math.floor(v * 2) / 2).join(" ")
      if (written.get(el) === value) return
      written.set(el, value)
      const [top, right, bottom, left] = value.split(" ")
      el.style.setProperty("--reach-top", `${top}px`)
      el.style.setProperty("--reach-right", `${right}px`)
      el.style.setProperty("--reach-bottom", `${bottom}px`)
      el.style.setProperty("--reach-left", `${left}px`)
    })
  }
  const soon = () => {
    if (!frame) frame = win.requestAnimationFrame(measure)
  }
  // A scroll moves boxes in one scrolling area against the rest: measured once it settles, not on every frame.
  const settled = () => {
    win.clearTimeout(later)
    later = win.setTimeout(soon, 120)
  }

  const changes = new MutationObserver(soon)
  changes.observe(doc.body, { subtree: true, childList: true, attributes: true, attributeFilter: ["class", "hidden", "aria-hidden", "inert", "data-state", "open", "aria-expanded"] })
  const sizes = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(soon)
  sizes?.observe(doc.body)
  win.addEventListener("resize", soon)
  doc.addEventListener("scroll", settled, { capture: true, passive: true })
  doc.addEventListener("transitionend", soon, true)
  doc.addEventListener("animationend", soon, true)
  coarse.addEventListener?.("change", soon)
  void doc.fonts?.ready.then(soon)
  soon()

  return () => {
    changes.disconnect()
    sizes?.disconnect()
    win.removeEventListener("resize", soon)
    doc.removeEventListener("scroll", settled, { capture: true })
    doc.removeEventListener("transitionend", soon, true)
    doc.removeEventListener("animationend", soon, true)
    coarse.removeEventListener?.("change", soon)
    win.cancelAnimationFrame(frame)
    win.clearTimeout(later)
  }
}
