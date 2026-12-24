// @vitest-environment happy-dom
// Where the focus goes when a dialog or the phone's menu closes that no Trigger opened.
import * as React from "react";
import { flushSync } from "react-dom";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "../src/components/ui/dialog";
import { RowAction, RowActions, RowMenu } from "../src/components/ui/row-actions";
import { Sheet, SheetContent, SheetDescription, SheetTitle } from "../src/components/ui/sheet";

afterEach(cleanup);

function Page({ fromMenu = false, keepFocus }: { fromMenu?: boolean; keepFocus?: (e: Event) => void }) {
  const [open, setOpen] = React.useState(false);
  const [row, setRow] = React.useState(true);
  const [menu, setMenu] = React.useState(false);
  const title = React.useRef<HTMLHeadingElement>(null);
  return (
    <main>
      <h1 ref={title} tabIndex={-1}>
        Page
      </h1>
      <button id="actions" onClick={() => setMenu(true)}>
        Actions
      </button>
      {menu ? (
        <div role="menu" aria-labelledby="actions">
          <button
            role="menuitem"
            onClick={() => {
              setMenu(false);
              setOpen(true);
            }}
          >
            Remove
          </button>
        </div>
      ) : null}
      {row && !fromMenu ? <button onClick={() => setOpen(true)}>Delete the row</button> : null}
      <button>Elsewhere</button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent onCloseAutoFocus={keepFocus}>
          <DialogTitle>Please confirm</DialogTitle>
          <DialogDescription>The row is deleted.</DialogDescription>
          <button autoFocus onClick={() => setOpen(false)}>
            Cancel
          </button>
          <button
            onClick={() => {
              setRow(false);
              setOpen(false);
            }}
          >
            Delete
          </button>
          <button
            onClick={() => {
              flushSync(() => setOpen(false));
              title.current?.focus();
            }}
          >
            Open another page
          </button>
        </DialogContent>
      </Dialog>
    </main>
  );
}

const button = (name: string) => screen.getByRole("button", { name });

function open(name: string, role = "button") {
  const b = screen.getByRole(role, { name });
  b.focus();
  fireEvent.click(b);
}

describe("focus after a dialog closes", () => {
  it("goes back to the button that opened it, though the dialog moved it to its own button and has no Trigger", async () => {
    render(<Page />);
    open("Delete the row");
    expect(document.activeElement).toBe(button("Cancel"));
    fireEvent.click(button("Cancel"));
    await waitFor(() => expect(document.activeElement).toBe(button("Delete the row")));
  });

  it("goes to the page's title when that button is gone", async () => {
    render(<Page />);
    open("Delete the row");
    fireEvent.click(button("Delete"));
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("heading", { name: "Page" })));
  });

  it("goes to the menu's button when a menu item opened it, as the item closes with its menu", async () => {
    render(<Page fromMenu />);
    open("Actions");
    open("Remove", "menuitem");
    expect(screen.queryByRole("menu")).toBeNull();
    fireEvent.click(button("Cancel"));
    await waitFor(() => expect(document.activeElement).toBe(button("Actions")));
  });

  it("stays in the row when its menu went with the last thing to do there: on what the row says is done", async () => {
    function Row() {
      const [open, setOpen] = React.useState(false);
      const [done, setDone] = React.useState<string | null>(null);
      return (
        <main>
          <h1 tabIndex={-1}>Page</h1>
          <RowActions>
            <RowAction action="edit" name="Write" />
            <RowAction action="suggest" name="Suggest" done={done} />
            <RowMenu label="More" actions={done ? [] : [{ id: "suggest", action: "suggest", name: "Suggest", onSelect: () => setOpen(true) }]} />
          </RowActions>
          <Dialog open={open} onOpenChange={setOpen}>
            <DialogContent>
              <DialogTitle>Suggest</DialogTitle>
              <DialogDescription>The question.</DialogDescription>
              <button
                onClick={() => {
                  setDone("Suggested");
                  setOpen(false);
                }}
              >
                Add
              </button>
            </DialogContent>
          </Dialog>
        </main>
      );
    }
    render(<Row />);
    button("More").focus();
    fireEvent.keyDown(button("More"), { key: "Enter" });
    fireEvent.click(await screen.findByRole("menuitem", { name: "Suggest" }));
    fireEvent.click(await screen.findByRole("button", { name: "Add" }));
    await waitFor(() => expect(document.activeElement).toBe(button("Suggested")));
    expect(screen.queryByRole("button", { name: "More" })).toBeNull();
  });

  it("goes to what the row says is done beside its actions, not to the button left there", async () => {
    function Reply() {
      const [open, setOpen] = React.useState(false);
      const [done, setDone] = React.useState(false);
      return (
        <main>
          <h1 tabIndex={-1}>Page</h1>
          <div>
            {done ? (
              <span data-done="" tabIndex={-1}>
                Corrected
              </span>
            ) : null}
            <RowActions>
              {done ? null : <RowAction action="edit" name="Correct" onClick={() => setOpen(true)} />}
              <RowAction action="see" name="See" />
            </RowActions>
          </div>
          <Dialog open={open} onOpenChange={setOpen}>
            <DialogContent>
              <DialogTitle>Correct</DialogTitle>
              <DialogDescription>The answer.</DialogDescription>
              <button
                onClick={() => {
                  setDone(true);
                  setOpen(false);
                }}
              >
                Save
              </button>
            </DialogContent>
          </Dialog>
        </main>
      );
    }
    render(<Reply />);
    open("Correct");
    fireEvent.click(await screen.findByRole("button", { name: "Save" }));
    await waitFor(() => expect(document.activeElement).toBe(screen.getByText("Corrected")));
  });

  it("goes to what the row says is done in the window behind, also when its button went before the dialog closed", async () => {
    function Correcting() {
      const [step, setStep] = React.useState<"" | "open" | "saving" | "done">("");
      return (
        <Dialog open>
          <DialogContent>
            <DialogTitle>The conversation</DialogTitle>
            <DialogDescription>Its messages</DialogDescription>
            <div>
              {step === "done" ? (
                <span data-done="" tabIndex={-1}>
                  Corrected
                </span>
              ) : null}
              <RowActions>{step === "" || step === "open" ? <RowAction action="edit" name="Correct" onClick={() => setStep("open")} /> : null}</RowActions>
            </div>
            {step === "open" || step === "saving" ? (
              <Dialog open>
                <DialogContent>
                  <DialogTitle>The answer</DialogTitle>
                  <DialogDescription>Saved for next time</DialogDescription>
                  <button autoFocus disabled={step === "saving"} onClick={() => setStep("saving")}>
                    Save
                  </button>
                  <span onClick={() => setStep("done")}>The save has ended</span>
                </DialogContent>
              </Dialog>
            ) : null}
          </DialogContent>
        </Dialog>
      );
    }
    render(<Correcting />);
    open("Correct");
    const save = await screen.findByRole("button", { name: "Save" });
    await waitFor(() => expect(document.activeElement).toBe(save));
    // As a browser does with a button that is disabled while it has the focus.
    save.blur();
    fireEvent.click(save);
    await waitFor(() => expect(document.activeElement?.textContent).toContain("The conversation"));
    fireEvent.click(screen.getByText("The save has ended"));
    await waitFor(() => expect(document.activeElement).toBe(screen.getByText("Corrected")));
  });

  it("stays where the closing moved it", async () => {
    render(<Page />);
    open("Delete the row");
    fireEvent.click(button("Open another page"));
    const title = screen.getByRole("heading", { name: "Page" });
    expect(document.activeElement).toBe(title);
    await new Promise((r) => setTimeout(r, 20));
    expect(document.activeElement).toBe(title);
  });

  it("leaves the choice to a caller that makes its own", async () => {
    render(
      <Page
        keepFocus={(e) => {
          e.preventDefault();
          setTimeout(() => elsewhere.focus(), 10);
        }}
      />
    );
    const elsewhere = button("Elsewhere");
    const opener = button("Delete the row");
    const visits = vi.fn();
    opener.addEventListener("focus", visits);
    open("Delete the row");
    visits.mockClear();
    fireEvent.click(button("Cancel"));
    await waitFor(() => expect(document.activeElement).toBe(elsewhere));
    expect(visits).not.toHaveBeenCalled();
  });

  it("goes back to a button that dropped the focus while busy (the sign-in opened during its call), once it works again", async () => {
    function Busy() {
      const [busy, setBusy] = React.useState(false);
      const [open, setOpen] = React.useState(false);
      return (
        <main>
          <h1 tabIndex={-1}>Page</h1>
          <button
            disabled={busy}
            onClick={(e) => {
              setBusy(true);
              e.currentTarget.blur(); // as a browser does with a focused button that becomes disabled
              setTimeout(() => {
                setOpen(true);
                setBusy(false);
              }, 0);
            }}
          >
            Save
          </button>
          <Dialog open={open} onOpenChange={setOpen}>
            <DialogContent>
              <DialogTitle>Sign in again</DialogTitle>
              <DialogDescription>The session ended.</DialogDescription>
              <button onClick={() => setOpen(false)}>Sign in</button>
            </DialogContent>
          </Dialog>
        </main>
      );
    }
    render(<Busy />);
    const save = button("Save");
    open("Save");
    const signIn = await screen.findByRole("button", { name: "Sign in" });
    await waitFor(() => expect(document.activeElement).toBe(signIn));
    fireEvent.click(signIn);
    await waitFor(() => expect(document.activeElement).toBe(save));
  });

  it("goes back to the menu button when the phone's menu closes with Escape", async () => {
    function Drawer() {
      const [open, setOpen] = React.useState(false);
      return (
        <>
          <button onClick={() => setOpen(true)}>Open the menu</button>
          <Sheet open={open} onOpenChange={setOpen}>
            <SheetContent side="left">
              <SheetTitle>Menu</SheetTitle>
              <SheetDescription>The pages</SheetDescription>
              <a href="#overview">Overview</a>
            </SheetContent>
          </Sheet>
        </>
      );
    }
    render(<Drawer />);
    const menuButton = button("Open the menu");
    open("Open the menu");
    await waitFor(() => expect(document.activeElement).not.toBe(menuButton));
    fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });
    await waitFor(() => expect(document.activeElement).toBe(menuButton));
  });
});
