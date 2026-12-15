/**
 * m-ai-a: nothing typed is lost without asking. While a form holds changes that are not saved, each way out asks
 * first, as the classic console's mayLeave and its beforeunload do:
 * - closing the form or its dialog on purpose (Cancel, Esc, the close button, a click beside the dialog): the form
 *   calls `leave(close)`;
 * - moving inside the app (a menu entry, Back): the app's router holds the move and passes it in as `held` (the kit
 *   knows no router; the console passes TanStack Router's blocker);
 * - leaving the page altogether (a reload, closing the tab, an address outside the app): the browser asks with its
 *   own words.
 */
import * as React from "react"

import { kitText } from "../../i18n" // m-ai-a: the kit's few texts in the console's language
import { Button } from "./button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "./dialog"

/** A move the router holds until the person decides. */
export interface HeldMove {
  proceed: () => void
  stay: () => void
}

export interface UnsavedChanges {
  /**
   * Runs `close` at once when nothing changed, else after the person agrees to drop the changes. For a dialog that
   * holds typed text: `onOpenChange={(open) => open || guard.leave(close)}` covers Esc, its close button and a click
   * beside it; the Cancel button calls `guard.leave(close)` too.
   */
  leave: (close: () => void) => void
  /** The question: render it once in the form's component (it opens in its own layer). */
  prompt: React.ReactNode
}

export function useUnsavedChanges(dirty: boolean, held?: HeldMove | null): UnsavedChanges {
  const [asked, setAsked] = React.useState<(() => void) | null>(null)

  React.useEffect(() => {
    if (!dirty) return
    const ask = (e: BeforeUnloadEvent) => {
      e.preventDefault()
      // Older browsers ask only when a value is set.
      e.returnValue = ""
    }
    window.addEventListener("beforeunload", ask)
    return () => window.removeEventListener("beforeunload", ask)
  }, [dirty])

  const leave = React.useCallback(
    (close: () => void) => (dirty ? setAsked(() => close) : close()),
    [dirty]
  )

  const stay = () => {
    held?.stay()
    setAsked(null)
  }
  const go = () => {
    const close = asked
    setAsked(null)
    held?.proceed()
    close?.()
  }

  const prompt = (
    <Dialog open={Boolean(held) || asked !== null} onOpenChange={(open) => open || stay()}>
      <DialogContent showCloseButton={false}>
        <DialogHeader>
          <DialogTitle>{kitText("Please confirm")}</DialogTitle>
          <DialogDescription>
            {kitText("You have changes that are not saved. Leave without saving them?")}
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="outline" onClick={stay} autoFocus>
            {kitText("Keep editing")}
          </Button>
          <Button variant="destructive" onClick={go}>
            {kitText("Leave without saving")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )

  return { leave, prompt }
}
