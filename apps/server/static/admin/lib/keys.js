// The keys of the console, and the personal choices kept with them (1.0.60): «?» or «Keys and choices» in Help opens the
// window that lists them. A key of one character does something only while the person has it on (WCAG 2.1.4: someone who
// speaks to the computer types without meaning to), so the letters are off until chosen, and «?» can be switched off too.
// A letter presses the button on screen marked `data-press`, so it does what a click does and nothing where there is none.
import { allowed, me } from "./auth.js";
import { check } from "./form.js";
import { tx } from "./i18n.js";
import { h, modal } from "./ui.js";

/** Each choice and what it is until the person makes it. */
const FIRST = { ask: true, letters: false, next: false };
const keyOf = (name) => `m-ai-a-admin-choice-${name}:${me?.id ?? ""}`;

/** A personal choice, kept per person in this browser: `ask` («?» opens the window), `letters`, `next` (after resolving, the next request). */
export function chosen(name) {
  try {
    const saved = localStorage.getItem(keyOf(name));
    return saved === null ? FIRST[name] : saved === "1";
  } catch {
    return FIRST[name];
  }
}

/** The tick box of a choice: it holds from the press on. */
export function choice(name, text, hint) {
  const box = h("input", { type: "checkbox", checked: chosen(name) });
  box.addEventListener("change", () => {
    try {
      localStorage.setItem(keyOf(name), box.checked ? "1" : "0");
    } catch {
      // Not kept (storage off): the box says what holds.
      box.checked = chosen(name);
    }
  });
  return check(box, text, hint);
}
export const nextChoice = () => choice("next", tx("After resolving, open the next one waiting"));

/** The rows marked `data-press="row"` that a letter goes through, down or up from the open one. */
const STEPS = { j: 1, k: -1 };
const onScreen = (el) => el.getClientRects().length > 0;

/** Until when the letters that act do nothing: a second press must not act on the request that opened after the first. */
let heldUntil = 0;
/** Holds them for `ms` from now (Infinity: until called again). */
export const holdLetters = (ms) => (heldUntil = performance.now() + ms);

function press(letter) {
  const page = document.querySelector("main > .page:not(.pending)");
  if (!page) return false;
  let to;
  if (STEPS[letter]) {
    // While requests are being ticked a press on a row ticks it: no letter goes through them.
    const rows = [...page.querySelectorAll(':not(.picking) > * > [data-press="row"]')].filter(onScreen);
    const at = rows.findIndex((row) => row.getAttribute("aria-current") === "true");
    to = at < 0 ? rows[0] : rows[at + STEPS[letter]];
  } else {
    to = [...page.querySelectorAll("[data-press]")].find((el) => el.dataset.press === letter && onScreen(el));
    if (to && (to.disabled || to.hasAttribute("aria-busy") || performance.now() < heldUntil)) return true;
  }
  to?.click();
  return !!to;
}

/** Where a key types, chooses or moves something of its own. */
const TYPES = "input,textarea,select,[contenteditable],[role=menu],[role=listbox],[role=combobox],[role=slider]";

function onKey(e) {
  if (e.key?.length !== 1 || e.defaultPrevented || e.repeat || e.isComposing || e.ctrlKey || e.metaKey || e.altKey || !me) return;
  if (e.target.closest?.(TYPES) || document.querySelector("dialog[open]")) return;
  if (e.key === "?" ? !chosen("ask") : !chosen("letters") || e.shiftKey) return;
  if (e.key === "?") keysDialog();
  else if (!press(e.key.toLowerCase())) return;
  // Not typed in the field that has the focus next.
  e.preventDefault();
}
export const mountKeys = () => document.addEventListener("keydown", onKey);

/** The window with the keys that exist, for what this person can do, and their choices. */
export function keysDialog() {
  const reads = allowed("conversations:read");
  const replies = allowed("conversations:reply");
  const list = (...keys) => h("dl", { class: "keys" }, keys.filter(Boolean).map(([key, does]) => h("div", {}, h("dt", {}, key.map((k) => h("kbd", { text: k }))), h("dd", { text: does }))));
  return modal(
    tx("Keys and choices"),
    h(
      "div",
      { class: "keys-body" },
      replies ? h("section", {}, h("h3", { text: tx("Requests") }), nextChoice()) : null,
      h(
        "section",
        {},
        h("h3", { text: tx("Keys that always work") }),
        list(
          replies && [["Ctrl", tx("Enter")], tx("Send the reply (⌘ on a Mac)")],
          replies && [["/"], tx("At the start of a reply: the quick replies")],
          [["Esc"], tx("Close a window or a menu")],
          [["↑", "↓"], tx("Move in a menu or a list of choices")],
        ),
      ),
      h(
        "section",
        {},
        h("h3", { text: tx("Keys of one letter") }),
        reads ? choice("letters", tx("Use one letter in the requests"), tx("Off until you choose it: a key pressed by mistake, or a word said to the computer, would act at once.")) : null,
        reads
          ? list([["J"], tx("The next request in the list")], [["K"], tx("The one before")], replies && [["T"], tx("Take over")], replies && [["R"], tx("Resolve")])
          : null,
        choice("ask", tx("Open this window with «?»"), tx("Switched off, it stays in Help.")),
      ),
      h("p", { class: "muted small", text: tx("Your choices, in this browser.") }),
    ),
  );
}
