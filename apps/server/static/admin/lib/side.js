// The side menu's width (1.0.57), where the menu stands beside the page (a window of 901 px and more; under that it is the
// phone's drawer). Its edge is pulled, or moved with the arrow keys, between the smallest and the largest width (admin.css);
// pulled well under the smallest, the menu folds to a rail of its icons, as the button beside «Help» does without any
// pulling. On the way there the menu keeps its smallest width and the edge closes over it like a curtain, its words fading:
// nothing in it is laid out again. A double click on the edge gives the usual width back.
// The choice stays in this browser, and is on the page as the menu is drawn, before it paints. look.css draws both forms.
import { tx } from "./i18n.js";
import { h, icon } from "./ui.js";

const KEPT = "m-ai-a-admin-side";
/** One press of an arrow key. */
const STEP = 10;
/** Folding and opening by themselves (look.css), and a little more. */
const MOVES = 200;
/** A press that moves less than this is no pull. */
const STILL = 3;

const root = document.documentElement;
const beside = matchMedia("(min-width: 901px)");
/** `width`: the one chosen, none for the usual one; it is kept while the menu is folded (`rail`). */
const kept = {};
try {
  const { width, rail } = JSON.parse(localStorage.getItem(KEPT) ?? "{}");
  if (Number.isFinite(width)) kept.width = width;
  if (rail === true) kept.rail = true;
} catch {}
function keep() {
  try {
    if (kept.width || kept.rail) localStorage.setItem(KEPT, JSON.stringify(kept));
    else localStorage.removeItem(KEPT);
  } catch {}
}
const onRail = (yes) => (yes && beside.matches ? (root.dataset.side = "rail") : delete root.dataset.side);
/** The choice, on the page. */
function put() {
  if (kept.width) root.style.setProperty("--side-set", `${kept.width}px`);
  else root.style.removeProperty("--side-set");
  onRail(kept.rail);
}
/** A size of the stylesheet, in pixels (each is registered as a length: admin.css). */
const px = (name) => parseFloat(getComputedStyle(root).getPropertyValue(name));

/** What the menu drawn last does at a new window size, and its end. */
let drawn = null;
let life = null;
beside.addEventListener("change", () => drawn?.());

/** Gives the menu just drawn its edge and its button. */
export function mountSide() {
  const layout = document.querySelector(".layout");
  const column = layout?.querySelector(".side-col");
  const menu = column?.querySelector(".side");
  if (!menu) return;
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

  let timer = 0;
  const rest = () => {
    clearTimeout(timer);
    layout.removeAttribute("data-resize");
    layout.style.gridTemplateColumns = "";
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
    keep();
    say();
    column.toggleAttribute("data-curtain", !kept.rail);
    column.style.setProperty("--side-in", `${px("--side-w")}px`);
    column.style.removeProperty("--side-words");
    layout.style.gridTemplateColumns = "";
    timer = setTimeout(rest, MOVES);
  };
  const fold = () => {
    if (kept.rail) delete kept.rail;
    else kept.rail = true;
    settle();
  };

  // ---------------------------------------------------------------- pulled
  edge.addEventListener("pointerdown", (e) => {
    if (e.button || !e.isPrimary) return;
    const [start, from] = [e.clientX, now()];
    rest();
    const [rail, least, most] = ["--rail-w", "--side-least", "--side-most"].map(px);
    const middle = (rail + least) / 2;
    let [x, frame, pulled] = [start, 0, false];
    const width = () => Math.round(Math.min(most, Math.max(rail, from + x - start)));
    // One write to the page for each frame it draws, however often the pointer tells where it is.
    const draw = () => {
      frame = 0;
      const w = width();
      const under = w >= middle && w < least;
      onRail(w < middle);
      layout.style.gridTemplateColumns = `${w}px minmax(0,1fr)`;
      column.toggleAttribute("data-curtain", under);
      column.style.setProperty("--side-in", `${least}px`);
      column.style.setProperty("--side-words", under ? String((w - middle) / (least - middle)) : "1");
      say(w < middle, w);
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
    const end = () => {
      stop.abort();
      cancelAnimationFrame(frame);
      root.removeAttribute("data-pulling");
      if (!pulled || !edge.isConnected) return;
      draw();
      const w = width();
      if (w < middle) kept.rail = true;
      else {
        delete kept.rail;
        kept.width = Math.round(Math.max(least, w));
      }
      settle();
    };
    const stop = new AbortController();
    edge.setPointerCapture(e.pointerId);
    edge.addEventListener("pointermove", move, { signal: stop.signal });
    // However it ends: let go, taken by the system, or the page drawn again under it.
    edge.addEventListener("lostpointercapture", end, { signal: stop.signal });
  });
  edge.addEventListener("dblclick", () => {
    delete kept.width;
    delete kept.rail;
    settle();
  });

  // ---------------------------------------------------------------- with the keys
  bar.addEventListener("keydown", (e) => {
    if (e.ctrlKey || e.altKey || e.metaKey) return;
    const to = { ArrowLeft: now() - STEP, ArrowRight: now() + STEP, Home: 0, End: Infinity, Enter: null }[e.key];
    if (to === undefined) return;
    e.preventDefault();
    // Folded, the way out opens it as wide as it was.
    if (e.key === "Enter" || (kept.rail && e.key === "ArrowRight")) return fold();
    if (kept.rail && e.key === "ArrowLeft") return;
    kept.width = Math.round(Math.min(px("--side-most"), Math.max(px("--side-least"), to)));
    if (kept.rail) return delete kept.rail, settle();
    put();
    keep();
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
