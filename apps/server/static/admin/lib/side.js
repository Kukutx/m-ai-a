// The side menu's width (1.0.57), where the menu stands beside the page (a window of 901 px and more; under that it is the
// phone's drawer). Its edge is pulled, or moved with the arrow keys, between the smallest and the largest width (admin.css);
// pulled well under the smallest, the menu folds to a rail of its icons, as the button beside «Help» does without any
// pulling. On the way there the menu keeps its smallest width and the edge closes over it like a curtain, its words fading:
// nothing in it is laid out again. A double click on the edge gives the usual width back.
// The choice stays in this browser, and is on the page as the menu is drawn, before it paints. look.css draws both forms.
// Widths are kept in px at a text of 100 % and set in rem, so the menu widens with the person's text (as the new console's,
// which keeps the same choice: packages/ui/src/lib/menu-width.ts).
import { tx } from "./i18n.js";
import { h, icon } from "./ui.js";

const KEPT = "m-ai-a-admin-side";
/** One press of an arrow key, in px at a text of 100 %. */
const STEP = 10;
/** Folding and opening by themselves (look.css), and a little more. */
const MOVES = 200;
/** A press that moves less than this is no pull. */
const STILL = 3;
/** How far beyond the middle between the rail and the smallest width the edge folds the menu, and opens it: a hand at rest there changes nothing. */
const SWAY = 11;
/** The px of 1rem at a text of 100 %. */
const REM = 16;

const root = document.documentElement;
const beside = matchMedia("(min-width: 901px)");
/** What is in the browser now, written by any tab. `width`: the one chosen, none for the usual one; kept while the menu is folded (`rail`). */
function stored() {
  try {
    const { width, rail } = JSON.parse(localStorage.getItem(KEPT) ?? "{}");
    return { ...(Number.isFinite(width) && { width }), ...(rail === true && { rail }) };
  } catch {
    return {};
  }
}
/** This tab's. */
const kept = stored();
/** Folded for the help beside the page (lib/help.js), not by the person. */
let lent = false;
/** Changes the choice; in the browser only what is changed, so another tab's fold or width stays. */
function choose(change) {
  if ("rail" in change) lent = false;
  Object.assign(kept, change);
  const all = { ...stored(), ...change };
  try {
    if (all.width || all.rail) localStorage.setItem(KEPT, JSON.stringify(all));
    else localStorage.removeItem(KEPT);
  } catch {}
}
/** Folds the menu while the help needs its room, for this tab only, and opens it again after, unless the person chose meanwhile. */
export function lendRoom(on) {
  if (on === lent || (on && kept.rail)) return;
  lent = on;
  if (on) kept.rail = true;
  else delete kept.rail;
  moved ? moved() : put();
}
const onRail = (yes) => (yes && beside.matches ? (root.dataset.side = "rail") : delete root.dataset.side);
/** The choice, on the page. */
function put() {
  if (kept.width) root.style.setProperty("--side-set", `${kept.width / REM}rem`);
  else root.style.removeProperty("--side-set");
  onRail(kept.rail);
}
/** A size of the stylesheet, in pixels (each is registered as a length: admin.css). */
const px = (name) => parseFloat(getComputedStyle(root).getPropertyValue(name));
/** A width the screen shows, as it is kept. */
const at100 = (width) => Math.round((width * REM) / parseFloat(getComputedStyle(root).fontSize));

/** What the menu drawn last does at a new window size, and its end. */
let drawn = null;
/** Moves the menu drawn last to the choice. */
let moved = null;
let life = null;
/** Lets go of the edge a pointer holds, as if it had never been pulled. */
let drop = null;
beside.addEventListener("change", () => drawn?.());

/** Gives the menu just drawn its edge and its button. */
export function mountSide() {
  const layout = document.querySelector(".layout");
  const column = layout?.querySelector(".side-col");
  const menu = column?.querySelector(".side");
  if (!menu) return;
  // Drawn again under a held edge: a node that is gone tells nobody that the pointer left it.
  drop?.();
  life?.abort();
  life = new AbortController();
  menu.id = "side-menu";
  const edge = h("div", { class: "side-edge" });
  const bar = h("div", { role: "separator", tabindex: "0", "aria-orientation": "vertical", "aria-label": tx("Menu width"), "aria-controls": menu.id });
  const button = h("button", { class: "nav-item side-fold", type: "button", "aria-controls": menu.id, onclick: () => fold() });
  edge.append(bar);
  column.append(edge);
  menu.querySelector(".help-entry")?.append(button);

  const now = () => column.getBoundingClientRect().width;
  /**
   * The rail is as tall as the menu it was, also where that is taller than the window, so «Help» keeps its place. What is
   * free there: over the account's card, as tall as its picture, what its words took (--who-gives); over the fold button's own
   * line, what the groups' names took beyond it (--names-give: each its line and 4 px, on the rail 8).
   */
  const measure = () => {
    const [words, picture] = [".who-text", ".avatar"].map((part) => menu.querySelector(`.account>.who ${part}`));
    const names = [...menu.querySelectorAll(".nav-label")].reduce((sum, name) => sum + parseFloat(getComputedStyle(name).lineHeight) - 4, 0);
    menu.style.setProperty("--who-gives", `${words && picture ? Math.max(0, words.scrollHeight - picture.offsetHeight) : 0}px`);
    menu.style.setProperty("--names-give", `${Math.max(0, names - button.getBoundingClientRect().height)}px`);
  };
  /** Says how wide the menu is, and what the button does now. */
  const say = (rail = Boolean(kept.rail), width = px("--side-w")) => {
    const value = { now: width, min: px(rail ? "--rail-w" : "--side-least"), max: px("--side-most"), text: rail ? tx("Collapsed") : `${Math.round(width)} px` };
    for (const [name, v] of Object.entries(value)) bar.setAttribute(`aria-value${name}`, typeof v === "number" ? Math.round(v) : v);
    if (button.getAttribute("aria-expanded") === String(!rail)) return;
    button.setAttribute("aria-expanded", String(!rail));
    button.dataset.tip = rail ? tx("Expand the menu") : tx("Collapse the menu");
    button.setAttribute("aria-label", button.dataset.tip);
    button.replaceChildren(icon(rail ? "unfold" : "fold"));
    measure();
    // What the rail's names over the icons (tip.js) took from the browser's own.
    if (!rail) for (const el of menu.querySelectorAll(".who[data-tip],.help-entry>[data-tip]:not(.side-fold)")) (el.title = el.dataset.tip), delete el.dataset.tip;
  };

  let timer = 0;
  const rest = () => {
    clearTimeout(timer);
    layout.removeAttribute("data-resize");
    layout.style.removeProperty("--side-w");
    column.removeAttribute("data-curtain");
    column.style.removeProperty("--side-in");
    column.style.removeProperty("--side-words");
  };
  /** From where the edge is now to the choice, in one move. */
  const settle = () => {
    clearTimeout(timer);
    // Before anything changes: the browser moves the edge from where it is once it is told to (look.css). `folds`: the menu
    // changes its form on the way (let go after a pull it has it already).
    layout.dataset.resize = (root.dataset.side === "rail") === Boolean(kept.rail) ? "alone" : "alone folds";
    put();
    say();
    column.toggleAttribute("data-curtain", !kept.rail);
    column.style.setProperty("--side-in", `${px("--side-w")}px`);
    column.style.removeProperty("--side-words");
    layout.style.removeProperty("--side-w");
    timer = setTimeout(rest, MOVES);
  };
  moved = settle;
  const fold = () => {
    choose({ rail: kept.rail ? undefined : true });
    settle();
  };

  // ---------------------------------------------------------------- pulled
  edge.addEventListener("pointerdown", (e) => {
    if (e.button || !e.isPrimary) return;
    drop?.();
    const [start, from] = [e.clientX, now()];
    rest();
    const [rail, least, most] = ["--rail-w", "--side-least", "--side-most"].map(px);
    const middle = (rail + least) / 2;
    const folded = Boolean(kept.rail);
    let [x, frame, pulled, under] = [start, 0, false, folded];
    const width = () => Math.round(Math.min(most, Math.max(rail, from + x - start)));
    // One write to the page for each frame it draws, however often the pointer tells where it is.
    const draw = () => {
      frame = 0;
      const w = width();
      under = w < middle + (under ? SWAY : -SWAY);
      const curtain = !under && w < least;
      onRail(under);
      layout.style.setProperty("--side-w", `${w}px`);
      column.toggleAttribute("data-curtain", curtain);
      column.style.setProperty("--side-in", `${least}px`);
      column.style.setProperty("--side-words", curtain ? String((w - middle + SWAY) / (least - middle + SWAY)) : "1");
      say(under, w);
    };
    const move = (m) => {
      x = m.clientX;
      if (!pulled) {
        if (Math.abs(x - start) < STILL) return;
        pulled = true;
        root.toggleAttribute("data-pulling", true);
        layout.dataset.resize = "pulled";
        menu.querySelector(".account[open]")?.removeAttribute("open");
      }
      frame ||= requestAnimationFrame(draw);
    };
    const held = new AbortController();
    drop = () => {
      held.abort();
      cancelAnimationFrame(frame);
      root.removeAttribute("data-pulling");
      drop = null;
    };
    const undo = () => {
      drop();
      if (pulled) settle();
    };
    const end = () => {
      drop();
      if (!pulled) return;
      draw();
      choose({ ...(under ? {} : { width: at100(Math.max(least, width())) }), ...(under === folded ? {} : { rail: under || undefined }) });
      settle();
    };
    const { signal } = held;
    edge.setPointerCapture(e.pointerId);
    edge.addEventListener("pointermove", move, { signal });
    edge.addEventListener("lostpointercapture", end, { signal });
    // Taken by the system (a finger that scrolls the page), or given up with Escape: as it was.
    edge.addEventListener("pointercancel", undo, { signal });
    addEventListener(
      "keydown",
      (k) => {
        if (k.key !== "Escape") return;
        k.preventDefault();
        k.stopPropagation();
        undo();
      },
      { capture: true, signal },
    );
  });
  edge.addEventListener("dblclick", () => {
    choose({ width: undefined, rail: undefined });
    settle();
  });

  // ---------------------------------------------------------------- with the keys
  bar.addEventListener("keydown", (e) => {
    if (e.ctrlKey || e.altKey || e.metaKey) return;
    const step = (STEP * parseFloat(getComputedStyle(root).fontSize)) / REM;
    const to = { ArrowLeft: now() - step, ArrowRight: now() + step, Home: 0, End: Infinity, Enter: null }[e.key];
    if (to === undefined) return;
    e.preventDefault();
    // Folded, the way out opens it as wide as it was.
    if (e.key === "Enter" || (kept.rail && e.key === "ArrowRight")) return fold();
    // The rail is as narrow as it gets.
    if (kept.rail && to < now()) return;
    const opens = kept.rail;
    choose({ width: at100(Math.min(px("--side-most"), Math.max(px("--side-least"), to))), ...(opens && { rail: undefined }) });
    if (opens) return settle();
    put();
    say();
  });

  drawn = () => {
    rest();
    put();
    say();
  };
  drawn();
  addEventListener("resize", () => root.hasAttribute("data-pulling") || say(), { passive: true, signal: life.signal });
}
