// @vitest-environment happy-dom
/**
 * The keys of the classic console (static/admin/lib/keys.js, 1.0.60), on happy-dom: one letter does nothing until the
 * person switches it on, nor while something is typed or a window is open; it presses the button on screen, so nothing it
 * could not press is done; a second press does not reach the request that opened after the first; «?» opens the window
 * with the keys, and can be switched off; the choices are each person's.
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

/** Who is signed in. */
let who: { id: string; permissions: string[] };
vi.mock("../static/admin/lib/auth.js", () => ({
  get me() {
    return who;
  },
  allowed: (p: string) => who.permissions.includes(p),
}));

let keys: any;
let pressed: string[] = [];

const key = (k: string, more: KeyboardEventInit = {}, at: EventTarget = document.body) => {
  const e = new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...more });
  at.dispatchEvent(e);
  return e;
};
const dialog = () => document.querySelector("dialog[open]");
const set = (name: string, on: boolean) => localStorage.setItem(`m-ai-a-admin-choice-${name}:usr_1`, on ? "1" : "0");
const as = (id: string, permissions = ["conversations:read", "conversations:reply"]) => (who = { id, permissions });

beforeAll(async () => {
  localStorage.setItem("m-ai-a-admin-lang", "en");
  // Elements have no box here: what is hidden says so.
  Element.prototype.getClientRects = function (this: Element) {
    return (this.closest("[hidden]") ? [] : [{}]) as unknown as DOMRectList;
  };
  document.body.innerHTML = '<div id="app"></div>';
  // @ts-expect-error a browser module without types
  keys = await import("../static/admin/lib/keys.js");
  keys.mountKeys();
});

beforeEach(() => {
  as("usr_1");
  pressed = [];
  document.body.innerHTML = `<main><section class="page pending"><button data-press="r">old</button></section><section class="page">
    <div class="list"><div><a data-press="row" id="a">a</a></div><div><a data-press="row" id="b" aria-current="true">b</a></div><div><a data-press="row" id="c">c</a></div></div>
    <button data-press="t" id="t" hidden>Take over</button><button data-press="r" id="r">Resolve</button><textarea></textarea></section></main>`;
  for (const el of document.querySelectorAll<HTMLElement>("[data-press]")) el.addEventListener("click", () => pressed.push(el.id || "old"));
  keys.holdLetters(0);
});
afterEach(() => {
  document.querySelector("dialog")?.remove();
  localStorage.clear();
});

describe("keys of one letter", () => {
  it("do nothing until the person switches them on, and are each person's", () => {
    for (const k of ["j", "k", "t", "r"]) expect(key(k).defaultPrevented).toBe(false);
    expect(pressed).toEqual([]);
    set("letters", true);
    key("r");
    expect(pressed).toEqual(["r"]);
    as("usr_2");
    key("r");
    expect(pressed).toEqual(["r"]);
  });

  it("go through the rows from the open one, and stop at the ends", () => {
    set("letters", true);
    key("j");
    key("k");
    expect(pressed).toEqual(["c", "a"]);
    document.querySelector("#b")!.removeAttribute("aria-current");
    document.querySelector("#c")!.setAttribute("aria-current", "true");
    key("j");
    expect(pressed).toEqual(["c", "a"]);
  });

  it("never while something is typed, a window is open, or with another key held; nor for a button that is not on screen or cannot be pressed", () => {
    set("letters", true);
    key("r", {}, document.querySelector("textarea")!);
    for (const more of [{ ctrlKey: true }, { metaKey: true }, { altKey: true }, { shiftKey: true }, { repeat: true }]) key("r", more);
    key("t");
    document.querySelector<HTMLButtonElement>("#r")!.disabled = true;
    key("r");
    document.querySelector<HTMLButtonElement>("#r")!.disabled = false;
    document.querySelector(".list")!.classList.add("picking");
    key("j");
    document.body.append(Object.assign(document.createElement("dialog"), { open: true }));
    key("r");
    expect(pressed).toEqual([]);
  });

  it("a second press does nothing to the request that opened meanwhile, until the hold is over", () => {
    set("letters", true);
    keys.holdLetters(Infinity);
    key("r");
    expect(pressed).toEqual([]);
    // The rows still move: only what acts is held.
    key("j");
    expect(pressed).toEqual(["c"]);
    keys.holdLetters(0);
    key("r");
    expect(pressed).toEqual(["c", "r"]);
  });

  it("the key is not typed in the field that has the focus next", () => {
    set("letters", true);
    expect(key("r").defaultPrevented).toBe(true);
    expect(key("x").defaultPrevented).toBe(false);
  });
});

describe("«?» and the choices", () => {
  it("opens the window with the keys; switched off there, it does nothing any more", () => {
    key("?", { shiftKey: true });
    expect(dialog()?.getAttribute("aria-label")).toBe("Keys and choices");
    const box = (text: string) => [...document.querySelectorAll("dialog label")].find((l) => l.textContent!.includes(text))!.querySelector("input")!;
    expect(box("After resolving, open the next one waiting").checked).toBe(false);
    expect(box("Use one letter in the requests").checked).toBe(false);
    const ask = box("Open this window with «?»");
    expect(ask.checked).toBe(true);
    ask.checked = false;
    ask.dispatchEvent(new Event("change"));
    document.querySelector("dialog")!.remove();
    key("?", { shiftKey: true });
    expect(dialog()).toBeNull();
  });

  it("a choice holds from the press on, for that person only", () => {
    expect(keys.chosen("next")).toBe(false);
    const box = keys.nextChoice().querySelector("input") as HTMLInputElement;
    box.checked = true;
    box.dispatchEvent(new Event("change"));
    expect(keys.chosen("next")).toBe(true);
    as("usr_2");
    expect(keys.chosen("next")).toBe(false);
  });

  it("who only reads sees no key that answers", () => {
    as("usr_3", ["conversations:read"]);
    const shown = [...keys.keysDialog().querySelectorAll("kbd")].map((k: any) => k.textContent);
    expect(shown).toContain("J");
    expect(shown).not.toContain("R");
    expect(shown).not.toContain("Ctrl");
  });
});
