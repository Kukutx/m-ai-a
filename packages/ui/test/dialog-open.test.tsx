// @vitest-environment happy-dom
// Where a dialog puts the focus when it opens (lib/open-focus.ts), and its header's alignment on a phone.
import * as React from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "../src/components/ui/dialog";
import { FieldHelp } from "../src/components/ui/field";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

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

  it("still loading, focuses its first field when it arrives, unless the person moved the focus meanwhile", async () => {
    function Loading({ touch = false }: { touch?: boolean }) {
      const [ready, setReady] = React.useState(false);
      React.useEffect(() => {
        const timer = setTimeout(() => {
          if (touch) screen.getByRole("button", { name: "Cancel" }).focus();
          setReady(true);
        }, 30);
        return () => clearTimeout(timer);
      }, []);
      return <Form>{ready ? <Fields /> : <button type="button">Help</button>}</Form>;
    }
    render(<Loading />);
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("textbox", { name: "Note (optional)" })));
    cleanup();
    render(<Loading touch />);
    await waitFor(() => expect(screen.queryByRole("textbox", { name: "Note (optional)" })).not.toBeNull());
    await new Promise((r) => setTimeout(r, 50));
    expect(document.activeElement).not.toBe(screen.getByRole("textbox", { name: "Note (optional)" }));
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

describe("a dialog's header", () => {
  /** Lays the description out at `lines` lines of 20 px. */
  function header(lines: number) {
    const real = window.getComputedStyle;
    vi.spyOn(window, "getComputedStyle").mockImplementation((el, pseudo) => {
      const style = real(el, pseudo);
      return (el as HTMLElement).dataset?.slot === "dialog-description" ? ({ ...style, lineHeight: "20px", fontSize: "14px" } as CSSStyleDeclaration) : style;
    });
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
      return { height: this.dataset.slot === "dialog-description" ? lines * 20 : 0, width: 300, top: 0, left: 0, right: 300, bottom: 0, x: 0, y: 0, toJSON: () => ({}) } as DOMRect;
    });
    render(
      <Dialog open>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Add to a test set</DialogTitle>
            <DialogDescription>The question becomes a case of the test set.</DialogDescription>
          </DialogHeader>
        </DialogContent>
      </Dialog>,
    );
    return screen.getByRole("dialog").querySelector<HTMLElement>('[data-slot="dialog-header"]')!;
  }

  it("stays centred on a phone while its description takes up to two lines", () => {
    expect(header(2).hasAttribute("data-long")).toBe(false);
  });

  it("is read from the start of each line when its description takes more", () => {
    expect(header(4).hasAttribute("data-long")).toBe(true);
  });
});
