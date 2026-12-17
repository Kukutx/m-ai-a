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

describe("on a touch screen, a dialog that opens", () => {
  const pointer = (coarse: boolean) =>
    vi.spyOn(window, "matchMedia").mockImplementation(
      (query: string) => ({ matches: coarse && query === "(pointer: coarse)", media: query, onchange: null, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {}, dispatchEvent: () => false }) as MediaQueryList,
    );

  it("focuses its title, not its first text field: no keyboard over the buttons", async () => {
    pointer(true);
    render(
      <Form>
        <Fields />
      </Form>,
    );
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("heading", { name: "Form" })));
  });

  it("still focuses a first field that brings no keyboard (a select)", async () => {
    pointer(true);
    render(
      <Form>
        <label htmlFor="set">Test set</label>
        <select id="set">
          <option>Front desk</option>
        </select>
      </Form>,
    );
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("combobox", { name: "Test set" })));
  });

  it("with a mouse, focuses its first text field", async () => {
    pointer(false);
    render(
      <Form>
        <Fields />
      </Form>,
    );
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("textbox", { name: "Note (optional)" })));
  });
});

describe("a dialog opened on a list", () => {
  it("focuses its title, not the list's filter (no keyboard over the list on a phone)", async () => {
    render(
      <Dialog open>
        <DialogContent aria-describedby={undefined}>
          <DialogTitle>Answers</DialogTitle>
          <label htmlFor="filter">Filter</label>
          <input id="filter" type="search" />
          <ul>
            <li>How do I renew my ID card?</li>
          </ul>
        </DialogContent>
      </Dialog>,
    );
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("heading", { name: "Answers" })));
    expect(screen.getByRole("heading", { name: "Answers" }).tabIndex).toBe(-1);
  });

  it("with a form under the list, focuses its title when the page says it opens to read", async () => {
    render(
      <Dialog open>
        <DialogContent aria-describedby={undefined} opensOn="title">
          <DialogTitle>Documents</DialogTitle>
          <ul>
            <li>Opening hours</li>
          </ul>
          <form>
            <label htmlFor="title">Title</label>
            <input id="title" />
          </form>
        </DialogContent>
      </Dialog>,
    );
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("heading", { name: "Documents" })));
  });

  it("whose search is the form's question, focuses that field", async () => {
    render(
      <Dialog open>
        <DialogContent aria-describedby={undefined}>
          <DialogTitle>Test search</DialogTitle>
          <form>
            <label htmlFor="q">Question</label>
            <input id="q" type="search" />
          </form>
        </DialogContent>
      </Dialog>,
    );
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("searchbox", { name: "Question" })));
  });
});

describe("a dialog's header", () => {
  it("is read from the start of each line at every width: never centred, whatever its length", () => {
    render(
      <Dialog open>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Documents</DialogTitle>
            <DialogDescription>Short.</DialogDescription>
          </DialogHeader>
        </DialogContent>
      </Dialog>,
    );
    const header = screen.getByRole("dialog").querySelector<HTMLElement>('[data-slot="dialog-header"]')!;
    expect(header.className.split(/\s+/)).toContain("text-start");
    expect(header.className).not.toMatch(/text-center/);
  });
});
