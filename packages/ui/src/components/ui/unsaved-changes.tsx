/**
 * m-ai-a: nothing typed is lost without asking. While a form holds changes that are not saved, each way out asks
 * first, as the classic console's mayLeave and its beforeunload do:
 * - closing the form or its dialog on purpose (Cancel, Esc, the close button, a click beside the dialog): the form
 *   calls `leave(close)`;
 * - moving inside the app (a menu entry, Back): the app's router holds the move and passes it in as `held` (the kit
 *   knows no router; the console passes TanStack Router's blocker);
 * - leaving the page altogether (a reload, closing the tab, an address outside the app): the browser asks with its
 *   own words;
 * - an action of the frame that drops every form (signing out): it asks through `useLeaveCheck`, which knows whether
 *   any form on the page holds unsaved changes.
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

/** The forms holding changes that are not saved now, anywhere on the page. */
const unsaved = new Set<symbol>()

/** Whether a form anywhere on the page holds changes that are not saved. */
export const hasUnsavedChanges = (): boolean => unsaved.size > 0

export function useUnsavedChanges(dirty: boolean, held?: HeldMove | null): UnsavedChanges {
  const [asked, setAsked] = React.useState<(() => void) | null>(null)

  React.useEffect(() => {
    if (!dirty) return
    const id = Symbol("unsaved")
    unsaved.add(id)
    const ask = (e: BeforeUnloadEvent) => {
      e.preventDefault()
      // Older browsers ask only when a value is set.
      e.returnValue = ""
    }
    window.addEventListener("beforeunload", ask)
    return () => {
      unsaved.delete(id)
      window.removeEventListener("beforeunload", ask)
    }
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

  return { leave, prompt: <LeavePrompt open={Boolean(held) || asked !== null} onStay={stay} onLeave={go} /> }
}

/**
 * For an action outside the forms that drops what they hold (signing out, changing organisation): `check(go)` runs
 * it at once when no form holds unsaved changes, else after the person agrees to drop them.
 */
export function useLeaveCheck(): { check: (go: () => void) => void; prompt: React.ReactNode } {
  const [asked, setAsked] = React.useState<(() => void) | null>(null)
  const check = React.useCallback((go: () => void) => (hasUnsavedChanges() ? setAsked(() => go) : go()), [])
  const leave = () => {
    const go = asked
    setAsked(null)
    go?.()
  }
  return { check, prompt: <LeavePrompt open={asked !== null} onStay={() => setAsked(null)} onLeave={leave} /> }
}

/** The question, as the classic console asks it. */
function LeavePrompt({ open, onStay, onLeave }: { open: boolean; onStay: () => void; onLeave: () => void }) {
  return (
    <Dialog open={open} onOpenChange={(next) => next || onStay()}>
      <DialogContent showCloseButton={false}>
        <DialogHeader>
          <DialogTitle>{kitText("Please confirm")}</DialogTitle>
          <DialogDescription>
            {kitText("You have changes that are not saved. Leave without saving them?")}
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="outline" onClick={onStay} autoFocus>
            {kitText("Keep editing")}
          </Button>
          <Button variant="destructive" onClick={onLeave}>
            {kitText("Leave without saving")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
