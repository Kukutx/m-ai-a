// @vitest-environment happy-dom
// The unsaved-changes guard: the browser's own leave prompt, a form's own way out, a move the router holds, and a
// dialog holding typed text.
import * as React from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Dialog, DialogContent, DialogTitle } from "../src/components/ui/dialog";
import { type HeldMove, useUnsavedChanges } from "../src/components/ui/unsaved-changes";

afterEach(cleanup);

/** Whether the browser would ask before leaving the page now. */
function browserAsks() {
  const e = new Event("beforeunload", { cancelable: true });
  window.dispatchEvent(e);
  return e.defaultPrevented;
}

function Form({ dirty, held, onClose }: { dirty: boolean; held?: HeldMove | null; onClose?: () => void }) {
  const guard = useUnsavedChanges(dirty, held);
  return (
    <div>
      <button onClick={() => guard.leave(onClose ?? (() => {}))}>Cancel</button>
      {guard.prompt}
    </div>
  );
}

const prompt = () => screen.queryByText("You have changes that are not saved. Leave without saving them?");

describe("unsaved-changes guard", () => {
  it("lets the browser ask before leaving the page only while something is not saved", () => {
    const { rerender, unmount } = render(<Form dirty={false} />);
    expect(browserAsks()).toBe(false);
    rerender(<Form dirty />);
    expect(browserAsks()).toBe(true);
    rerender(<Form dirty={false} />);
    expect(browserAsks()).toBe(false);
    rerender(<Form dirty />);
    unmount();
    expect(browserAsks()).toBe(false);
  });

  it("closes at once when nothing changed, and asks first when something did", () => {
    const close = vi.fn();
    const { rerender } = render(<Form dirty={false} onClose={close} />);
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(close).toHaveBeenCalledTimes(1);
    expect(prompt()).toBeNull();

    rerender(<Form dirty onClose={close} />);
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(prompt()).not.toBeNull();
    expect(close).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "Keep editing" }));
    expect(prompt()).toBeNull();
    expect(close).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    fireEvent.click(screen.getByRole("button", { name: "Leave without saving" }));
    expect(close).toHaveBeenCalledTimes(2);
    expect(prompt()).toBeNull();
  });

  it("asks about a move the router holds, and lets it go on or stay", () => {
    const held = { proceed: vi.fn(), stay: vi.fn() };
    const { rerender } = render(<Form dirty held={held} />);
    expect(prompt()).not.toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Keep editing" }));
    expect(held.stay).toHaveBeenCalledTimes(1);
    expect(held.proceed).not.toHaveBeenCalled();

    // The router asks again on the next try.
    rerender(<Form dirty held={null} />);
    rerender(<Form dirty held={{ ...held }} />);
    fireEvent.click(screen.getByRole("button", { name: "Leave without saving" }));
    expect(held.proceed).toHaveBeenCalledTimes(1);
  });

  it("keeps a dialog with typed text open on Esc until the person agrees", () => {
    function Editor({ onClose }: { onClose: () => void }) {
      const [text, setText] = React.useState("");
      const guard = useUnsavedChanges(text !== "");
      return (
        <Dialog open onOpenChange={(open) => open || guard.leave(onClose)}>
          <DialogContent>
            <DialogTitle>Confirm</DialogTitle>
            <textarea aria-label="Note" value={text} onChange={(e) => setText(e.target.value)} />
          </DialogContent>
          {guard.prompt}
        </Dialog>
      );
    }
    const close = vi.fn();
    render(<Editor onClose={close} />);
    const note = screen.getByLabelText("Note");
    fireEvent.change(note, { target: { value: "Decided by the board" } });
    fireEvent.keyDown(note, { key: "Escape" });
    expect(close).not.toHaveBeenCalled();
    expect(prompt()).not.toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Keep editing" }));
    expect((screen.getByLabelText("Note") as HTMLTextAreaElement).value).toBe("Decided by the board");
    expect(close).not.toHaveBeenCalled();
  });
});
