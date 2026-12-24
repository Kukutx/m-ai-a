// The side menu's width (1.0.57), where the menu stands beside the page (a window of 901 px and more; under that it is the
// phone's drawer). Its edge is pulled, or moved with the arrow keys, between the smallest and the largest width (admin.css);
// pulled well under the smallest, the menu folds to a rail of its icons, as the button beside «Help» does without any
// pulling. On the way there the menu keeps its smallest width and the edge closes over it like a curtain, its words fading:
// nothing in it is laid out again. A double click on the edge gives the usual width back.
// The choice stays in this browser, and is on the page as the menu is drawn, before it paints. look.css draws both forms.
// Widths are kept in px at a text of 100 %; what is chosen over or under the usual width grows with the person's text, as in
// the new console, which keeps the same choice (packages/ui/src/lib/menu-width.ts).
import { tx } from "./i18n.js";
import { holdMenu } from "./menu.js";
import { h, icon } from "./ui.js";

const KEPT = "m-ai-a-admin-side";
/** One press of an arrow key, in px at a text of 100 %. */
const STEP = 10;
/** Folding and opening by themselves, as look.css times them, and a little more than that. */
const MOVE = { duration: 180, easing: "ease-out" };
const MOVES = 200;
/**
 * A press this soon after the one before (ms), and this near to the one that folds or opens the menu (px), is its double: a
 * mouse stays where it is, a finger does not. The middle of what else may be pressed there is further away.
 */
const TWICE = { within: 400, mouse: 10, finger: 24 };
/** A press that moves less than this is no pull. */
const STILL = 3;
/** How far beyond the middle between the rail and the smallest width the edge folds the menu, and opens it: a hand at rest there changes nothing. */
const SWAY = 11;
/** The px of 1rem, and of the usual width, at a text of 100 %. */
const [REM, USUAL] = [16, 248];

const root = document.documentElement;
const beside = matchMedia("(min-width: 901px)");
const calm = matchMedia("(prefers-reduced-motion: reduce)");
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
  atOnce ? atOnce() : put();
}
const onRail = (yes) => (yes && beside.matches ? (root.dataset.side = "rail") : delete root.dataset.side);
/** The choice, on the page. */
function put() {
  if (kept.width) root.style.setProperty("--side-more", `${(kept.width - USUAL) / REM}rem`);
  else root.style.removeProperty("--side-more");
  onRail(kept.rail);
  root.toggleAttribute("data-lent", lent);
}
/** A size of the stylesheet, in pixels (each is registered as a length: admin.css). */
const px = (name) => parseFloat(getComputedStyle(root).getPropertyValue(name));
/** What is kept of a width chosen on the screen: nothing where the one before looks the same. */
const chosen = (width, before) =>
  Math.abs(width - before) < 1 ? {} : { width: USUAL + Math.round(((width - px("--side-usual")) * REM) / parseFloat(getComputedStyle(root).fontSize)) };

/**
 * After the press `first`, that folds or opens the menu, something else is under the pointer: the second press of a double
 * click, or the next ones of a run of them, in the same place, go nowhere, from their beginning to their end. A press on
 * anything else works at once, also while the menu moves, and so do the keyboard's (a click without a pointer).
 */
function onlyOnce(first) {
  const over = new AbortController();
  let [second, last] = [false, first.timeStamp];
  for (const type of ["pointerdown", "mousedown", "pointerup", "mouseup", "click", "dblclick"])
    addEventListener(
      type,
      (e) => {
        if (type === "pointerdown") {
          const near = e.pointerType === "mouse" ? TWICE.mouse : TWICE.finger;
          second = e.timeStamp - last < TWICE.within && Math.hypot(e.clientX - first.clientX, e.clientY - first.clientY) < near;
        }
        if (type === "pointerdown" && !second) return over.abort();
        if (!second || (type === "click" && !e.detail)) return;
        last = e.timeStamp;
        e.preventDefault();
        e.stopImmediatePropagation();
      },
      { capture: true, signal: over.signal },
    );
}

/** What `read` finds once all that moves in `el` has come to its end. */
function atEnd(el, read) {
  const all = el.getAnimations({ subtree: true }).map((a) => ({ a, at: a.currentTime, end: a.effect.getComputedTiming().endTime }));
  const going = all.filter(({ at, end }) => at !== null && Number.isFinite(end));
  for (const { a, end } of going) a.currentTime = end;
  const found = read();
  for (const { a, at } of going) a.currentTime = at;
  return found;
}

/** What the menu drawn last does at a new window size, and its end. */
let drawn = null;
/** The menu drawn last folded for the help, or opened after it, at once. */
let atOnce = null;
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
  const button = h("button", { class: "nav-item side-fold", type: "button", "aria-controls": menu.id, onclick: (e) => (e.detail && onlyOnce(e), fold()) });
  edge.append(bar);
  column.append(edge);
  menu.querySelector(".help-entry")?.append(button);

  const now = () => column.getBoundingClientRect().width;
  /** Says how wide the menu is, and what the button does now. */
  const say = (rail = Boolean(kept.rail), width = px("--side-w")) => {
    const value = { now: width, min: px(rail ? "--rail-w" : "--side-least"), max: px("--side-most"), text: rail ? tx("Collapsed") : `${Math.round(width)} px` };
    for (const [name, v] of Object.entries(value)) bar.setAttribute(`aria-value${name}`, typeof v === "number" ? Math.round(v) : v);
    if (button.getAttribute("aria-expanded") === String(!rail)) return;
    button.setAttribute("aria-expanded", String(!rail));
    button.dataset.tip = rail ? tx("Expand the menu") : tx("Collapse the menu");
    button.setAttribute("aria-label", button.dataset.tip);
    button.replaceChildren(icon(rail ? "unfold" : "fold"));
    // What the rail's names over the icons (tip.js) took from the browser's own.
    if (!rail) for (const el of menu.querySelectorAll(".who[data-tip],.help-entry>[data-tip]:not(.side-fold)")) (el.title = el.dataset.tip), delete el.dataset.tip;
  };

  /** The menu's foot: the room over «Help», the height of its line, what is between it and the account's card, the card's height. */
  const parts = () => {
    const all = [menu.querySelector(".side-foot"), button.parentElement, menu.querySelector(".account>.who")];
    if (!all.every(Boolean)) return null;
    const [foot, line, card] = all.map((el) => el.getBoundingClientRect());
    return { help: all[1], card: all[2], over: line.top - foot.top, line: line.height, gap: card.top - line.bottom, tall: card.height };
  };
  /** The foot's own, on the way to the form it has now. */
  let moves = [];
  /**
   * Changes the menu's form, and all that goes with it, so that «Help» and the account's card go straight to their new
   * places. The groups' names go or come in a while, and all the rest at once: the button gets a line of its own under
   * «Help», or leaves it; the card is as tall as its words or, on the rail, as its picture; and there is more room over them
   * in a menu that no longer fills the window. Each of these goes from what it was to what it will be as the names do.
   */
  const turn = (change) => {
    // «Help» is in its place already (atOnce).
    if (root.hasAttribute("data-lent")) return change();
    const was = parts();
    change();
    for (const m of moves) m.cancel();
    moves = [];
    const now = parts();
    if (!was || !now || calm.matches) return;
    const { over } = atEnd(menu, parts);
    const base = parseFloat(getComputedStyle(now.help).marginBlockEnd);
    const under = was.line + was.gap - now.line - now.gap;
    if (under || over !== was.over)
      moves.push(now.help.animate([{ marginBlock: `${was.over}px ${base + under}px` }, { marginBlock: `${over}px ${base}px` }], MOVE));
    // (Cut where the card is: on the way its words are taller than it.)
    if (was.tall !== now.tall) moves.push(now.card.animate([was, now].map(({ tall }) => ({ height: `${tall}px`, clipPath: "inset(-2px -8px)" })), MOVE));
    // The card is still over the button's own line.
    if (now.line > was.line) moves.push(button.animate([{ opacity: 0 }, { opacity: 0, offset: 0.5 }, { opacity: 1 }], MOVE));
  };

  let timer = 0;
  const rest = () => {
    clearTimeout(timer);
    timer = 0;
    layout.removeAttribute("data-resize");
    layout.style.removeProperty("--side-w");
    column.removeAttribute("data-curtain");
    column.style.removeProperty("--side-in");
    column.style.removeProperty("--side-words");
  };
  /** At rest once the edge is there: a busy browser lets it set out later, and its words would go on to other lines on the way. */
  const arrive = () => {
    const mine = timer;
    const going = layout.getAnimations().map((a) => a.finished);
    if (going.length) Promise.allSettled(going).then(() => timer === mine && rest());
    else rest();
  };
  /** From where the edge is now to the choice, in one move. */
  const settle = () => {
    clearTimeout(timer);
    holdMenu();
    // Before anything changes: the browser moves the edge from where it is once it is told to (look.css). `folds`: the menu
    // changes its form on the way (let go after a pull it has it already).
    const same = (root.dataset.side === "rail") === Boolean(kept.rail);
    layout.dataset.resize = same ? "alone" : "alone folds";
    const go = () => {
      put();
      say();
      column.toggleAttribute("data-curtain", !kept.rail);
      column.style.setProperty("--side-in", `${px("--side-w")}px`);
      column.style.removeProperty("--side-words");
      layout.style.removeProperty("--side-w");
    };
    // (What a pull began goes on.)
    if (same) go();
    else turn(go);
    timer = setTimeout(arrive, MOVES);
  };
  /**
   * For the help the menu folds, and opens again, at once: the page beside it moves already. Folded that way it is as tall
   * as it was, as far as the window has room, so what was pressed is still under the pointer: free are, over the account's
   * card, what its words took (--who-gives) and, over the button's own line, what the groups' names took beyond that
   * (--names-give); --side-tall is the height it had (look.css).
   */
  atOnce = () => {
    const tall = (at) => menu.getBoundingClientRect().height - at.over;
    for (const m of moves) m.cancel();
    moves = [];
    rest();
    const was = lent && parts();
    const high = was && tall(was);
    holdMenu();
    for (const name of ["--who-gives", "--names-give", "--side-tall"]) menu.style.removeProperty(name);
    put();
    say();
    const now = was && parts();
    if (!now) return;
    const over = was.gap + was.tall - now.gap - now.tall;
    for (const [name, room] of [["--who-gives", over], ["--names-give", high - tall(now) - over], ["--side-tall", high]]) menu.style.setProperty(name, `${Math.max(0, room)}px`);
  };
  const fold = () => {
    const was = lent;
    choose({ rail: kept.rail ? undefined : true });
    // Folded for the help it opens as it was folded, and «Help» stays there.
    was ? atOnce() : settle();
  };

  // ---------------------------------------------------------------- pulled
  // The pointer leaves the focus where it was: the next key is not the edge's.
  edge.addEventListener("mousedown", (e) => e.preventDefault());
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
      holdMenu();
      const w = width();
      const was = under;
      under = w < middle + (under ? SWAY : -SWAY);
      const curtain = !under && w < least;
      const show = () => {
        layout.style.setProperty("--side-w", `${w}px`);
        column.toggleAttribute("data-curtain", curtain);
        column.style.setProperty("--side-in", `${least}px`);
        column.style.setProperty("--side-words", curtain ? String((w - middle + SWAY) / (least - middle + SWAY)) : "1");
      };
      if (under === was) show();
      else turn(() => (onRail(under), show()));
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
      choose({ ...(under ? {} : chosen(Math.max(least, width()), folded ? 0 : from)), ...(under === folded ? {} : { rail: under || undefined }) });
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
  edge.addEventListener("dblclick", (e) => {
    if (kept.rail) onlyOnce(e);
    choose({ width: undefined, rail: undefined });
    settle();
  });

  // ---------------------------------------------------------------- with the keys
  bar.addEventListener("keydown", (e) => {
    if (e.ctrlKey || e.altKey || e.metaKey) return;
    const step = (STEP * parseFloat(getComputedStyle(root).fontSize)) / REM;
    // The width chosen, not the one a menu still on its way has on the screen.
    const width = px("--side-w");
    const to = { ArrowLeft: width - step, ArrowRight: width + step, Home: 0, End: Infinity, Enter: null }[e.key];
    if (to === undefined) return;
    e.preventDefault();
    // Folded, the way out opens it as wide as it was.
    if (e.key === "Enter" || (kept.rail && e.key === "ArrowRight")) return fold();
    // The rail is as narrow as it gets.
    if (kept.rail && e.key !== "End") return;
    const opens = kept.rail;
    choose({ ...chosen(Math.min(px("--side-most"), Math.max(px("--side-least"), to)), width), ...(opens && { rail: undefined }) });
    if (opens) return settle();
    holdMenu();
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
