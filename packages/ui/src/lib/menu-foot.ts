/**
 * The side menu's foot, «Help» with the button that folds the menu and the account's card, on its way from one form of the
 * menu to the other: the classic console's (static/admin/lib/side.js, the same rules). The groups' names go or come in a
 * while, and all the rest at once: the button gets a line of its own under «Help», or leaves it; the card is as tall as its
 * words or, on the rail, as its picture; and there is more room over them in a menu that no longer fills the window. Each of
 * these goes from what it was to what it will be as the names do, so «Help» and the card go straight to their new places.
 */

/** As the groups' names go (sidebar.tsx: duration-180, ease-out). */
const MOVE = { duration: 180, easing: "cubic-bezier(0, 0, 0.2, 1)" }

/** The room over «Help», the height of its list, what is between it and the card, the card's height. */
interface Foot {
  list: HTMLElement
  card: HTMLElement
  over: number
  line: number
  gap: number
  tall: number
}

function parts(foot: HTMLElement): Foot | null {
  const list = foot.querySelector<HTMLElement>("[data-sidebar=menu]")
  const card = foot.querySelector<HTMLElement>("[data-variant=card]")
  if (!list || !card) return null
  const [line, who] = [list.getBoundingClientRect(), card.getBoundingClientRect()]
  const top = foot.getBoundingClientRect().top + parseFloat(getComputedStyle(foot).paddingBlockStart)
  return { list, card, over: line.top - top, line: line.height, gap: who.top - line.bottom, tall: who.height }
}

/** What `read` finds once all that moves in `el` has come to its end. */
export function atEnd<T>(el: Element, read: () => T): T {
  const going = el.getAnimations({ subtree: true }).flatMap((move) => {
    const end = Number(move.effect?.getComputedTiming().endTime)
    return move.currentTime !== null && Number.isFinite(end) ? [{ move, at: move.currentTime, end }] : []
  })
  for (const { move, end } of going) move.currentTime = end
  const found = read()
  for (const { move, at } of going) move.currentTime = at
  return found
}

/** The way of one foot: called as the menu's form is about to change, it gives what to call once it has. */
export function footMoves(): (foot: HTMLElement) => () => void {
  let moves: Animation[] = []
  return (foot) => {
    const was = parts(foot)
    return () => {
      for (const move of moves) move.cancel()
      moves = []
      const now = parts(foot)
      // (Without a layout, as in a test of the page's parts alone, nothing has a height.)
      if (!was?.tall || !now || matchMedia("(prefers-reduced-motion: reduce)").matches) return
      const over = atEnd(foot.parentElement!, () => parts(foot)!.over)
      const under = was.line + was.gap - now.line - now.gap
      if (under || over !== was.over)
        moves.push(now.list.animate([{ marginBlock: `${was.over}px ${under}px` }, { marginBlock: `${over}px 0` }], MOVE))
      // (Cut where the card is: on the way its words are taller than it.)
      if (was.tall !== now.tall)
        moves.push(now.card.animate([was, now].map(({ tall }) => ({ height: `${tall}px`, clipPath: "inset(-0.125rem -0.5rem)" })), MOVE))
      // The card is still over the button's own line.
      const button = now.line > was.line && now.list.querySelector("[data-slot=sidebar-fold]")
      if (button) moves.push(button.animate([{ opacity: 0 }, { opacity: 0, offset: 0.5 }, { opacity: 1 }], MOVE))
    }
  }
}
