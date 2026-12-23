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

describe("a dialog taller than its screen", () => {
  // No layout here: the focus scrolls the dialog as a browser does, and each box is where a phone held sideways has it.
  const low = (where: { top: number; bottom: number }) => {
    const focus = HTMLElement.prototype.focus;
    vi.spyOn(HTMLElement.prototype, "focus").mockImplementation(function (this: HTMLElement) {
      focus.call(this);
      const box = this.closest<HTMLElement>('[role="dialog"]');
      if (box && this.dataset.slot !== "dialog-title") box.scrollTop = 120;
    });
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
      const { top, bottom } = this.getAttribute("role") === "dialog" ? { top: 20, bottom: 370 } : where;
      return { top, bottom, height: bottom - top, y: top, left: 0, right: 0, x: 0, width: 0, toJSON: () => null };
    });
  };
  const opens = (props?: Partial<React.ComponentProps<typeof DialogContent>>) =>
    render(
      <Dialog open>
        <DialogContent aria-describedby={undefined} {...props}>
          <DialogTitle>Export</DialogTitle>
          <select aria-label="One row per" />
          <DialogFooter>
            <button type="button" id="cancel">
              Cancel
            </button>
          </DialogFooter>
        </DialogContent>
      </Dialog>,
    );

  it("opens at its start: the title takes the focus from a field below the screen", async () => {
    low({ top: 380, bottom: 420 });
    opens();
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("heading", { name: "Export" })));
    expect(screen.getByRole("dialog").scrollTop).toBe(0);
  });

  it("leaves the focus on a field in sight from the start", async () => {
    low({ top: 140, bottom: 180 });
    opens();
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("combobox", { name: "One row per" })));
    expect(screen.getByRole("dialog").scrollTop).toBe(0);
  });

  it("opens at its start too where the page puts the focus itself, on a button of the footer that stays in view", async () => {
    low({ top: 310, bottom: 350 });
    opens({
      onOpenAutoFocus: (e) => {
        e.preventDefault();
        document.getElementById("cancel")!.focus();
      },
    });
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("button", { name: "Cancel" })));
    expect(screen.getByRole("dialog").scrollTop).toBe(0);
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

describe("a dialog's header and its close button", () => {
  const titled = (header: boolean) =>
    render(
      <Dialog open>
        <DialogContent>
          {header ? (
            <DialogHeader>
              <DialogTitle>Add a source</DialogTitle>
              <DialogDescription>Where the assistant reads from.</DialogDescription>
            </DialogHeader>
          ) : (
            <DialogTitle>Add a source</DialogTitle>
          )}
          <input aria-label="Name" />
          <DialogFooter>
            <button type="button">Cancel</button>
          </DialogFooter>
        </DialogContent>
      </Dialog>,
    );

  it("holds one close button on its title's line, in a column of its own, and pins on a screen with room for it", () => {
    titled(true);
    const dialog = screen.getByRole("dialog");
    const header = dialog.querySelector<HTMLElement>('[data-slot="dialog-header"]')!;
    const close = screen.getByRole("button", { name: "Close" });
    expect(screen.getAllByRole("button", { name: "Close" })).toHaveLength(1);
    expect(close.parentElement).toBe(header);
    expect(close.className).toMatch(/\bcol-start-2\b/);
    expect(close.className).toMatch(/\brow-start-1\b/);
    // Only the title keeps clear of it: what is under the title has both columns.
    expect(header.className).toContain("[&>:first-child]:col-start-1");
    expect(header.className).toContain("[&>:not(:first-child,[data-slot=dialog-close])]:col-span-full");
    // Centred on the title's first line: as tall as one line of the title's text, whatever the text size.
    expect(close.className).toContain("-my-[calc((--spacing(8)_-_1lh)/2)]");
    expect(close.className).toContain("text-lg");
    // Pinned only where there is room for header and footer (roomy), its hairline only while something is above it.
    expect(header.className).toMatch(/\broomy:sticky\b/);
    expect(header.className).toContain("roomy:[@container_scroll-state(scrollable:top)]:after:bg-border");
    expect(header.className).not.toMatch(/(^|\s)sticky\b/);
    // A focused field scrolls to below it.
    expect(dialog.className).toContain("roomy:has-[>[data-slot=dialog-header]]:scroll-pt-");
  });

  it("opens on its first control, not on the close button its header holds before the content", async () => {
    render(
      <Dialog open>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Delete the source?</DialogTitle>
            <DialogDescription>Its documents go with it.</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <button type="button">Cancel</button>
            <button type="button">Delete</button>
          </DialogFooter>
        </DialogContent>
      </Dialog>,
    );
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("button", { name: "Cancel" })));
  });

  it("without a header of its own, has the close button on the first line all the same, ending where the content does", () => {
    titled(true);
    const inHeader = screen.getByRole("button", { name: "Close" }).className.split(" ");
    cleanup();
    titled(false);
    const close = screen.getByRole("button", { name: "Close" });
    expect(screen.getAllByRole("button", { name: "Close" })).toHaveLength(1);
    expect(close.parentElement).toBe(screen.getByRole("dialog"));
    // The dialog's padding (p-6), then the same line, size and look as in a header.
    expect(close.className.split(" ").filter((c) => !inHeader.includes(c))).toEqual(["absolute", "top-6", "right-6"]);
    expect(inHeader.filter((c) => !close.className.split(" ").includes(c)).toSorted()).toEqual(["col-start-2", "relative", "row-start-1", "self-start"]);
  });

  it("finds its header in a fragment too: a dialog that shows one thing or another keeps the close button on the title's line", () => {
    render(
      <Dialog open>
        <DialogContent>
          <>
            <DialogHeader>
              <DialogTitle>Please confirm</DialogTitle>
              <DialogDescription>Three documents go.</DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <button type="button">Cancel</button>
            </DialogFooter>
          </>
        </DialogContent>
      </Dialog>,
    );
    const close = screen.getByRole("button", { name: "Close" });
    expect(screen.getAllByRole("button", { name: "Close" })).toHaveLength(1);
    expect(close.parentElement).toBe(screen.getByRole("dialog").querySelector('[data-slot="dialog-header"]'));
  });

  it("leaves 16 px at each side even where a page allows a wider dialog than the screen", () => {
    render(
      <Dialog open>
        <DialogContent className="sm:max-w-3xl" aria-describedby={undefined}>
          <DialogTitle>Wide</DialogTitle>
        </DialogContent>
      </Dialog>,
    );
    const dialog = screen.getByRole("dialog");
    expect(dialog.className).toContain("w-[calc(100%-(--spacing(8)))]");
    expect(dialog.className).not.toMatch(/(^|\s)w-full\b/);
  });
});
