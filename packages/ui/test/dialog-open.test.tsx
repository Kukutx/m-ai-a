// @vitest-environment happy-dom
// Where a dialog puts the focus when it opens (lib/open-focus.ts).
import * as React from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { Dialog, DialogContent, DialogFooter, DialogTitle } from "../src/components/ui/dialog";
import { FieldHelp } from "../src/components/ui/field";

afterEach(cleanup);

/** A form's first field as the console draws it: its label, «?» right after it, then the control. */
function Fields({ autoFocus = false }: { autoFocus?: boolean }) {
  return (
    <>
      <label htmlFor="note">Note (optional)</label>
      <FieldHelp label="More about Note (optional)" />
      <textarea id="note" autoFocus={autoFocus} />
    </>
  );
}

function Form({ children, nested = false }: { children: React.ReactNode; nested?: boolean }) {
  return (
    <Dialog open>
      <DialogContent aria-describedby={undefined}>
        <DialogTitle>{nested ? "Confirm" : "Form"}</DialogTitle>
        {children}
        <DialogFooter>
          <button type="button">Cancel</button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

describe("a dialog that opens", () => {
  it("focuses its first field, not the «?» before it", async () => {
    render(
      <Form>
        <Fields />
      </Form>,
    );
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("textbox", { name: "Note (optional)" })));
  });

  it("over another dialog focuses its first field, which the other dialog's focus trap took from its autoFocus", async () => {
    function Ready() {
      const [confirm, setConfirm] = React.useState(false);
      return (
        <>
          <Dialog open>
            <DialogContent aria-describedby={undefined}>
              <DialogTitle>Widgets not ready</DialogTitle>
              <button type="button" onClick={() => setConfirm(true)}>
                Confirm
              </button>
            </DialogContent>
          </Dialog>
          {confirm ? (
            <Form nested>
              <Fields autoFocus />
            </Form>
          ) : null}
        </>
      );
    }
    render(<Ready />);
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("button", { name: "Confirm" })));
    fireEvent.click(screen.getByRole("button", { name: "Confirm" }));
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("textbox", { name: "Note (optional)" })));
  });

  it("without fields focuses its first control that is not a «?»", async () => {
    render(
      <Form>
        <p>
          Removed for everyone. <FieldHelp label="More about this" />
        </p>
        <button type="button">Delete</button>
      </Form>,
    );
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("button", { name: "Delete" })));
  });

  it("keeps the caller's own choice", async () => {
    function Own() {
      const cancel = React.useRef<HTMLButtonElement>(null);
      return (
        <Dialog open>
          <DialogContent
            aria-describedby={undefined}
            onOpenAutoFocus={(e) => {
              e.preventDefault();
              cancel.current?.focus();
            }}
          >
            <DialogTitle>Own</DialogTitle>
            <Fields />
            <button ref={cancel} type="button">
              Keep
            </button>
          </DialogContent>
        </Dialog>
      );
    }
    render(<Own />);
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("button", { name: "Keep" })));
  });

  it("skips a field folded away in closed details", async () => {
    render(
      <Form>
        <details>
          <summary>Advanced settings</summary>
          <input aria-label="Hidden" />
        </details>
        <input aria-label="Shown" />
      </Form>,
    );
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("textbox", { name: "Shown" })));
  });
});
