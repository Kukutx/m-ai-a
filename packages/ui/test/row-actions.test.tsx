// @vitest-environment happy-dom
// A row's actions: an icon each with its name, the menu of the others, and the tooltip they show it in.
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import type * as React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FLOAT } from "@m-ai-a/tokens";
import type { ActionName } from "../src/components/ui/action-icons";
import { IconButton } from "../src/components/ui/icon-button";
import { ACTION_ICONS, OpenedRowActions, RowAction, RowActions, RowMenu, type RowMenuAction } from "../src/components/ui/row-actions";
import { TooltipProvider } from "../src/components/ui/tooltip";

const button = (name: string) => screen.getByRole("button", { name });
const tip = () => screen.queryByRole("tooltip")?.textContent ?? null;
const wait = (ms: number) => act(() => vi.advanceTimersByTime(ms));
const words = () => document.querySelector('[data-slot="tooltip-content"]')!;
const over = (name: string, at = 0) => fireEvent.pointerMove(button(name), { pointerType: "mouse", clientX: at, clientY: at });
/** The pointer leaves one thing for another, in one jump. */
const go = (from: Element, to: Element | null) => fireEvent.pointerLeave(from, { pointerType: "mouse", relatedTarget: to });
/** The browser shows the focus only when it came from the keyboard. */
const focusShown = (shown: boolean) => {
  const real = Element.prototype.matches;
  vi.spyOn(Element.prototype, "matches").mockImplementation(function (this: Element, s: string) {
    return s === ":focus-visible" ? shown && this === document.activeElement : real.call(this, s);
  });
};

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("a row's action", () => {
  const row = (
    <RowActions>
      <RowAction action="sync" name="Sync" />
      <RowAction action="edit" name="Edit" aria-label="Edit: Opening hours" />
    </RowActions>
  );

  it("is a button named by its tooltip's words, or by more of them, and says them once", () => {
    render(row);
    focusShown(true);
    act(() => button("Sync").focus());
    expect(tip()).toBe("Sync");
    expect(button("Sync").getAttribute("aria-describedby")).toBeNull();
    expect(button("Edit: Opening hours").textContent).toBe("");
    expect(button("Sync").getAttribute("type")).toBe("button");
  });

  it("says its word where a phone's row is opened, and in a tooltip only why it is off", () => {
    render(
      <OpenedRowActions>
        <RowActions>
          <RowAction action="sync" name="Sync" aria-label="Sync: Opening hours" />
          <RowAction action="documents" name="Documents" off="Nothing read yet" />
        </RowActions>
      </OpenedRowActions>,
    );
    focusShown(true);
    expect(button("Sync: Opening hours").textContent).toBe("Sync");
    act(() => button("Sync: Opening hours").focus());
    expect(tip()).toBeNull();
    act(() => button("Documents").focus());
    expect(tip()).toContain("Nothing read yet");
    // Never hidden for its icon, which is not alone.
    expect(button("Documents").dataset.rowAction).toBe("clear");
  });

  it("waits before the first tooltip under the pointer, and shows the neighbour's at once", () => {
    render(<TooltipProvider>{row}</TooltipProvider>);
    over("Sync");
    wait(FLOAT.delay - 1);
    expect(tip()).toBeNull();
    wait(1);
    expect(tip()).toBe("Sync");
    go(button("Sync"), button("Edit: Opening hours"));
    // Never the name of the button just left over the one now under the pointer.
    expect(tip()).toBeNull();
    over("Edit: Opening hours");
    expect(tip()).toBe("Edit");
    // However long the pointer stays on one, the next comes at once; away for a while, the first waits again.
    wait(FLOAT.skip * 3);
    go(button("Edit: Opening hours"), button("Sync"));
    over("Sync");
    expect(tip()).toBe("Sync");
    go(button("Sync"), document.body);
    wait(FLOAT.skip);
    over("Sync");
    expect(tip()).toBeNull();
  });

  it("keeps it while the pointer is on its words, and closes it anywhere else or with a press on it", () => {
    render(<TooltipProvider>{row}</TooltipProvider>);
    over("Sync");
    wait(FLOAT.delay);
    go(button("Sync"), words());
    wait(FLOAT.skip * 2);
    expect(tip()).toBe("Sync");
    go(words(), button("Sync"));
    expect(tip()).toBe("Sync");
    go(button("Sync"), words());
    go(words(), document.body);
    expect(tip()).toBeNull();
    // Back on the same button, it opens again.
    over("Sync");
    wait(FLOAT.delay);
    expect(tip()).toBe("Sync");
    fireEvent.pointerDown(words());
    expect(tip()).toBeNull();
  });

  it("gives way to what can be pressed under it: it goes, and the name of that one shows", () => {
    render(
      <TooltipProvider>
        <RowAction action="edit" name="Above" />
        <p>Words</p>
        <RowAction action="edit" name="Below" />
      </TooltipProvider>,
    );
    over("Below");
    wait(FLOAT.delay);
    go(button("Below"), words());
    const under = (el: Element) => (document.elementsFromPoint = () => [words(), words().parentElement!, el, document.body]);
    // Nothing to press there, or its own button: it stays.
    for (const el of [screen.getByText("Words"), button("Below")]) {
      under(el);
      fireEvent.pointerMove(words(), { pointerType: "mouse" });
      expect(tip()).toBe("Below");
    }
    // The icon drawn in the button above.
    under(button("Above").querySelector("svg")!);
    fireEvent.pointerMove(words(), { pointerType: "mouse" });
    expect(tip()).toBe("Above");
    expect(screen.getAllByRole("tooltip")).toHaveLength(1);
  });

  it("does not open again after Escape while the pointer stays on the button", () => {
    render(<TooltipProvider>{row}</TooltipProvider>);
    over("Sync");
    wait(FLOAT.delay);
    fireEvent.keyDown(document.body, { key: "Escape" });
    expect(tip()).toBeNull();
    over("Sync");
    wait(FLOAT.delay * 2);
    expect(tip()).toBeNull();
  });

  it("keeps the name of the button the keyboard is on while the pointer passes over it", () => {
    render(row);
    focusShown(true);
    act(() => button("Sync").focus());
    go(button("Sync"), document.body);
    expect(tip()).toBe("Sync");
    act(() => button("Sync").blur());
    expect(tip()).toBeNull();
  });

  it("stays away from a button that was pressed until the pointer has left it, whether it showed or was about to", () => {
    render(<TooltipProvider>{row}</TooltipProvider>);
    focusShown(false);
    const press = () => fireEvent.pointerDown(button("Sync"), { pointerType: "mouse" });
    over("Sync");
    wait(FLOAT.delay - 1);
    press();
    wait(FLOAT.delay * 2);
    expect(tip()).toBeNull();
    fireEvent.pointerUp(button("Sync"), { pointerType: "mouse" });
    fireEvent.click(button("Sync"));
    over("Sync", 1);
    wait(FLOAT.delay * 2);
    expect(tip()).toBeNull();
    go(button("Sync"), document.body);
    over("Sync");
    wait(FLOAT.delay);
    expect(tip()).toBe("Sync");
    press();
    expect(tip()).toBeNull();
    over("Sync", 1);
    wait(FLOAT.delay * 2);
    expect(tip()).toBeNull();
  });

  it("of the button the keyboard reached stays through the scroll that shows it, whatever comes under a pointer at rest", () => {
    render(<TooltipProvider>{row}</TooltipProvider>);
    focusShown(true);
    const scroll = () => fireEvent.scroll(document);
    over("Sync", 5);
    act(() => button("Edit: Opening hours").focus());
    expect(tip()).toBe("Edit");
    scroll();
    expect(tip()).toBe("Edit");
    // The wait that began under the pointer ends, and the page moves Sync under it again.
    wait(FLOAT.delay);
    go(button("Sync"), document.body);
    over("Sync", 5);
    wait(FLOAT.delay * 2);
    expect(tip()).toBe("Edit");
    expect(screen.getAllByRole("tooltip")).toHaveLength(1);
    // The pointer moves: it is what the person uses now.
    go(button("Sync"), document.body);
    over("Sync", 6);
    expect(tip()).toBe("Sync");
    expect(screen.getAllByRole("tooltip")).toHaveLength(1);
    // Any other scroll takes a name away, the keyboard's too.
    scroll();
    expect(tip()).toBeNull();
    act(() => button("Edit: Opening hours").blur());
    act(() => button("Edit: Opening hours").focus());
    wait(1000);
    expect(tip()).toBe("Edit");
    scroll();
    expect(tip()).toBeNull();
  });

  it("shows it at once on the keyboard's focus, and Escape takes it away", () => {
    render(row);
    focusShown(true);
    act(() => button("Sync").focus());
    expect(tip()).toBe("Sync");
    fireEvent.keyDown(document.activeElement!, { key: "Escape" });
    expect(tip()).toBeNull();
    expect(document.activeElement).toBe(button("Sync"));
  });

  it("does not show it on a focus the page gives back (a menu or a dialog closed with the pointer)", () => {
    render(row);
    focusShown(false);
    act(() => button("Sync").focus());
    expect(tip()).toBeNull();
  });

  it("comes only as the keyboard reaches the button, not as what Escape or Enter closed gives the focus back", () => {
    render(<TooltipProvider>{row}</TooltipProvider>);
    focusShown(true);
    const reach = (key: string) => {
      fireEvent.keyDown(document.body, { key });
      act(() => button("Sync").focus());
      const name = tip();
      act(() => button("Sync").blur());
      return name;
    };
    expect(["Tab", "Escape", "Enter", " ", "ArrowDown", "Escape", "Tab"].map(reach)).toEqual(["Sync", null, null, null, "Sync", null, "Sync"]);
  });

  it("says why it is off, keeps the focus and does nothing", () => {
    const click = vi.fn();
    const at = (off: string | null) => <RowAction action="sync" name="Sync" aria-label="Sync: Opening hours" off={off} onClick={click} />;
    const { rerender } = render(at(null));
    focusShown(true);
    const sync = button("Sync: Opening hours");
    act(() => sync.focus());
    fireEvent.click(sync);
    rerender(at("A sync is already under way"));
    expect(document.activeElement).toBe(sync);
    expect([sync.getAttribute("aria-disabled"), sync.hasAttribute("disabled")]).toEqual(["true", false]);
    fireEvent.click(sync);
    expect(click).toHaveBeenCalledTimes(1);
    act(() => sync.blur());
    // For a screen reader the reason, after the button's name, with no tooltip open; in sight, the name and the reason.
    expect(tip()).toBeNull();
    expect(document.getElementById(sync.getAttribute("aria-describedby")!)!.textContent).toBe("A sync is already under way");
    act(() => sync.focus());
    expect(words().textContent).toContain("Sync");
    expect(words().textContent).toContain("A sync is already under way");
    rerender(at(null));
    expect([sync.getAttribute("aria-disabled"), sync.getAttribute("aria-describedby")]).toEqual([null, null]);
  });

  it("says while it is under way, and once done, on the same button, in words", () => {
    const click = vi.fn();
    const at = (props: object) => <RowAction action="edit" name="Write the answer" onClick={click} {...props} />;
    const { rerender } = render(at({}));
    const first = button("Write the answer");
    act(() => first.focus());
    fireEvent.click(first);
    expect(click).toHaveBeenCalledTimes(1);
    rerender(at({ busy: true }));
    expect(first.getAttribute("aria-busy")).toBe("true");
    rerender(at({ done: "Answer written" }));
    expect(document.activeElement).toBe(first);
    expect(button("Answer written")).toBe(first);
    expect(first.textContent).toBe("Answer written");
    // The words come up as they stay, not from the button's weight and size.
    expect(first.className).toMatch(/(^| )transition-none( |$)/);
    expect(first.className).not.toContain("transition-all");
    expect(first.getAttribute("aria-disabled")).toBe("true");
    fireEvent.click(first);
    expect(click).toHaveBeenCalledTimes(1);
    expect(tip()).toBeNull();
  });
});

describe("the icon of an action", () => {
  it("is its alone: no two actions share a picture", () => {
    const icons = Object.values(ACTION_ICONS);
    expect(new Set(icons).size).toBe(icons.length);
  });
});

describe("a row's other actions", () => {
  const actions = (onSelect = vi.fn()): RowMenuAction[] => [
    { id: "sync", action: "sync", name: "Sync", onSelect },
    { id: "edit", action: "edit", name: "Edit", off: "Someone else is editing it", onSelect },
    { id: "delete", action: "delete", name: "Delete", danger: true, onSelect },
  ];
  const open = () => fireEvent.keyDown(button("More actions for Site"), { key: "Enter" });

  it("are in a menu whose button names the row and shows only that there are more", () => {
    render(<RowMenu label="More actions for Site" actions={actions()} />);
    focusShown(true);
    act(() => button("More actions for Site").focus());
    expect(tip()).toBe("More actions");
    expect(button("More actions for Site").getAttribute("aria-describedby")).toBeNull();
  });

  it("have an icon and a word each, and a delete is apart, last", () => {
    const run = vi.fn();
    render(<RowMenu label="More actions for Site" actions={actions(run)} />);
    open();
    const menu = screen.getByRole("menu");
    const items = within(menu).getAllByRole("menuitem");
    // One that cannot be used says why, under its word.
    expect(items.map((i) => [...i.querySelectorAll("span span")].map((s) => s.textContent))).toEqual([[], ["Edit", "Someone else is editing it"], []]);
    expect([items[0]!.textContent, items[2]!.textContent]).toEqual(["Sync", "Delete"]);
    for (const i of items) expect(i.querySelectorAll("svg[aria-hidden=true]")).toHaveLength(1);
    expect(within(menu).getByRole("separator").nextElementSibling).toBe(items[2]);
    expect(items[1]!.getAttribute("aria-disabled")).toBe("true");
    fireEvent.click(items[1]!);
    expect(run).not.toHaveBeenCalled();
    expect(items[2]!.getAttribute("data-variant")).toBe("destructive");
    fireEvent.click(items[2]!);
    expect(run).toHaveBeenCalledTimes(1);
  });

  it("have no line over a delete that is alone, and no button when there are none", () => {
    const { rerender, container } = render(<RowMenu label="More actions for Site" actions={actions().slice(2)} />);
    open();
    expect(screen.queryByRole("separator")).toBeNull();
    rerender(<RowMenu label="More actions for Site" actions={[]} />);
    expect(container.innerHTML).toBe("");
  });

  it("where a pointer hovers they are icons outside: the menu is for a finger, unless the one action is clear alone", () => {
    const menu = (...names: ActionName[]) => {
      const { container, unmount } = render(<RowMenu touchOnly actions={names.map((action) => ({ id: action, action, name: action, onSelect: vi.fn() }))} />);
      const drawn = container.querySelectorAll("button").length;
      unmount();
      return drawn;
    };
    for (const clear of ["edit", "sync", "upload", "delete", "see"] as const) expect(menu(clear), clear).toBe(0);
    for (const unclear of ["details", "documents", "answers", "suggest", "addToTestSet"] as const) expect(menu(unclear), unclear).toBe(1);
    expect(menu("edit", "delete")).toBe(1);
  });
});

describe("a button that is only an icon, outside a row", () => {
  it("has its name once, from its tooltip, and what the page gives it", () => {
    render(
      <IconButton name="Help" id="help" aria-expanded={false}>
        <svg />
      </IconButton>,
    );
    focusShown(true);
    act(() => button("Help").focus());
    expect(tip()).toBe("Help");
    for (const twice of ["title", "aria-describedby"]) expect(button("Help").getAttribute(twice)).toBeNull();
    expect(["id", "type", "aria-expanded"].map((a) => button("Help").getAttribute(a))).toEqual(["help", "button", "false"]);
  });

  it("says why it is off as a row's does", () => {
    const click = vi.fn();
    render(
      <IconButton name="Send" off="Write a question first" onClick={click}>
        <svg />
      </IconButton>,
    );
    focusShown(true);
    act(() => button("Send").focus());
    expect(tip()).toBe("SendWrite a question first");
    fireEvent.click(button("Send"));
    expect(click).not.toHaveBeenCalled();
    expect(button("Send").getAttribute("aria-disabled")).toBe("true");
  });

  it("does not send its form while it is off", () => {
    const send = vi.fn((e: React.FormEvent) => e.preventDefault());
    const at = (off: string | null) => (
      <form onSubmit={send}>
        <IconButton name="Send" type="submit" off={off}>
          <svg />
        </IconButton>
      </form>
    );
    const { rerender } = render(at("Write a question first"));
    fireEvent.click(button("Send"));
    expect(send).not.toHaveBeenCalled();
    rerender(at(null));
    fireEvent.click(button("Send"));
    expect(send).toHaveBeenCalledTimes(1);
  });
});
