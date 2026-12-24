// A page that keeps up by itself (1.0.58): what a notification says is on the page already, and nobody reloads it. The page
// reads what it shows again, in one round of requests, as soon as the inbox's stream says that something changed
// (waiting.js onInboxChange), and when the tab is looked at again, the connection is back or a dialog closes; a slow check
// besides, in case, and a faster one while there is no stream. It draws the answer in place, on the page it was asked for.
// A tab nobody sees reads nothing: it reads once someone looks at it.
import { answerWithin, answered, moment, pausedUntil, refused, slower } from "./pause.js";
import { identitySignal } from "./session.js";
import { signedInHere } from "./ui.js";
import { countSince, inboxLive, lastInboxChange, onInboxChange } from "./waiting.js";

/** From one round to the next at least: after a change (longer while changes keep coming, pause.js slower), and after messages only. */
const GAP = 1000;
const MESSAGES_GAP = 5000;
/** Looked at again, what was read this lately is not read again. */
const FRESH = 2000;
/** How often the page looks whether the slow check is due, and draws again what only time changes. */
const LOOK_EVERY = 8000;
/** The same while something waits to be read and cannot be (a dialog open): nothing is asked of the server. */
const HELD_LOOK = 500;

const hidden = () => document.visibilityState === "hidden";
/** The page with `root` cannot be read again now: a dialog is open over it, this tab is signed out under it, or another page takes its place. */
const covered = (root) => !!document.querySelector("dialog[open]") || !signedInHere() || [...document.querySelectorAll("main > .page.pending")].some((p) => !p.contains(root));

/** The address of another place just chosen, until its page is there or the person stays on this one. */
let chosen = null;
window.addEventListener("hashchange", (e) => (chosen = new URL(e.newURL).hash), true);
/** The address names something the page is not on: they are asked whether to leave it, or it is about to change. Staying puts the address back. */
const elsewhere = () => {
  if (location.hash !== chosen) chosen = null;
  return chosen !== null;
};

/**
 * Keeps current what the page with `root` shows, as long as it is on the page: runs `read(why)` for each round, one at a
 * time. `why`: `at` (when the last change was heard), `all` (anything may have changed), `request` (more than messages),
 * `ids` (the conversations that changed), `signal` (aborted when the round is given up: for each request, api's
 * `background`) and `current()`, to ask after each answer: false when the round is no longer the page's (it draws nothing
 * then and returns false, and the page reads again when it can). A round that throws was refused: the next one waits
 * (pause.js), whatever changes meanwhile.
 * `from`: when the page began to read what it shows; `owed`: something of it had no answer. `every()`: the slow check, with
 * the stream and without. `light()`: something here changes that the stream does not tell: looked for every 8 s, as for a
 * message. `messages(id, event)`: a message alone, in that conversation, changes what it shows. `number`: it shows the
 * number of requests waiting with its own (waiting.js showWith). `gap`: between rounds. `redraw`: draws again what only
 * time changes. `held()`: the page is at something that a round would get in the way of, and waits.
 * Returns `drop()`: the page changed what it shows by itself, so a round on its way is read again.
 */
export function keepCurrent(
  root,
  read,
  { from = Date.now(), owed = false, every = () => [60_000, 8000], light = () => false, gap = GAP, messages = () => false, number = false, redraw = () => {}, held = () => false } = {},
) {
  const signedIn = identitySignal();
  const busy = () => pressing() || held() || covered(root) || elsewhere();
  /** The page is gone, or is another person's than whoever is signed in now. */
  const over = () => !root.isConnected || signedIn.aborted;
  const waits = () => hidden() || busy();
  /** What is to be read and is not asked yet. */
  let wanted = null;
  // The page is on the address now, and read: how long that took says how long the next readings take.
  chosen = null;
  if (!owed) answered(from, { page: true });
  /** The round on its way: when it began, why, and what gives it up. */
  let round = null;
  /** When the last round began, the last whole one, and when what the page shows was asked for. */
  let began = from;
  let whole = from;
  let shown = from;
  /** From the last round to the next. */
  let between = gap;
  let timer = null;
  /** The number of requests waiting is this page's to read, and not asked yet. */
  let promised = false;

  /** `soon`: at once; else after a moment, the same one for all that changes until then (the soonest of many would be the same for every console). */
  const want = (why, soon = false) => {
    const soonest = soon ? Date.now() : (wanted?.soonest ?? Date.now() + moment());
    wanted = {
      at: Math.max(why.at, wanted?.at ?? 0),
      all: why.all || !!wanted?.all,
      request: why.request || !!wanted?.request,
      ids: new Set([...why.ids, ...(wanted?.ids ?? [])]),
      soonest,
    };
    plan();
  };
  const everything = () => ({ at: Date.now(), all: true, request: true, ids: [] });
  const dueAt = () => Math.max(wanted.soonest, began + (wanted.request ? between : MESSAGES_GAP), pausedUntil());
  /** The page cannot read the number now, as it said it would: asked without it. */
  const giveBack = () => {
    if (promised && wanted) void countSince(wanted.at);
    promised = false;
  };

  const plan = () => {
    clearTimeout(timer);
    const next = round ? round.at + answerWithin() : wanted ? dueAt() : Infinity;
    timer = setTimeout(look, Math.max(0, Math.min(next - Date.now(), LOOK_EVERY)));
  };
  const look = () => {
    if (over()) return stop();
    const now = Date.now();
    if (round && now - round.at >= answerWithin()) {
      const { why, at, given } = round;
      round = null;
      refused(at, { late: true, page: true });
      given.abort();
      return want(why, true);
    }
    if (!wanted && !round && !hidden()) {
      if (now - whole >= every()[inboxLive() ? 0 : 1]) return want(everything(), true);
      if (now - began >= LOOK_EVERY && light()) return want({ at: now, all: false, request: false, ids: [] }, true);
    }
    if (wanted && !round && now >= dueAt()) {
      if (!waits()) return void start();
      giveBack();
      timer = setTimeout(look, hidden() ? LOOK_EVERY : HELD_LOOK);
      return;
    }
    if (!waits()) redraw();
    plan();
  };
  const start = async () => {
    const why = wanted;
    wanted = null;
    promised = false;
    between = slower(between, Date.now() - began, gap);
    began = Date.now();
    if (why.request) whole = began;
    const given = new AbortController();
    const mine = (round = { at: began, why, given });
    plan();
    // Drawn also in a tab hidden meanwhile: it is there when someone looks.
    const current = () => round === mine && !over() && !busy();
    let done = false;
    let failed = false;
    try {
      done = (await read({ ...why, signal: given.signal, current })) !== false;
    } catch {
      failed = true;
    }
    if (round !== mine) return;
    round = null;
    if (over()) return stop();
    if (done) {
      answered(mine.at, { page: true });
      shown = mine.at;
      return plan();
    }
    // A sign-in that ended is no refusal: read as soon as they signed in again.
    if (failed && signedInHere()) refused(mine.at, { page: true });
    want(why, true);
  };

  /** Looked at again, connected again, or a dialog closed. `sure`: also what was read this lately. */
  const again = (sure = false) => {
    if (over()) return stop();
    // The person's own: no longer than in quiet times.
    between = gap;
    if (sure || Date.now() - Math.max(shown, round?.at ?? 0) > FRESH) want(everything(), true);
    else if (wanted) {
      wanted.soonest = Date.now();
      plan();
    }
  };
  const forget = onInboxChange((event, lookedAt) => {
    if (over()) return stop(), false;
    // A server of 1.0.57 does not say: it may be the request.
    const request = event?.request !== false;
    if (lookedAt) again();
    else if (!event) want(everything());
    else if (request || messages(event.conversationId, event)) want({ at: Date.now(), all: false, request, ids: [event.conversationId] });
    else return false;
    const reads = number && !waits();
    if (reads && wanted?.request) promised = true;
    return reads;
  });
  // A dialog's own `close` goes no further than the dialog, but is seen on its way there. After the question about leaving,
  // what was heard since the other place was chosen may have been left out.
  const closed = (e) => e.target instanceof HTMLDialogElement && again(chosen !== null);
  document.addEventListener("close", closed, true);
  const stop = () => {
    clearTimeout(timer);
    forget();
    giveBack();
    document.removeEventListener("close", closed, true);
  };

  // A change heard while the page was read, or a part without an answer: the page may not have it.
  if (lastInboxChange() >= from) want(everything(), true);
  else if (owed) (refused(from, { page: true }), want(everything(), true));
  else plan();
  return {
    drop: () => {
      if (!round) return;
      const { why, given } = round;
      round = null;
      given.abort();
      want(why, true);
    },
  };
}

/** Pressed with a finger last (until the mouse or the keyboard is used), and until when the finger counts as there. */
let finger = false;
let fingerUntil = 0;
/** A finger is taken for gone after this long, when nothing says that it was lifted. */
const FINGER_MS = 10_000;
/** A finger just lifted: the press it ends, and the next one, still mean what they saw. */
const LIFTED_MS = 600;
/** A mouse button is down since (0: none). A press on a scroll bar never says that it ended. */
let downSince = 0;
const PRESS_MS = 2000;
document.addEventListener("pointerdown", (e) => ((finger = e.pointerType === "touch"), (fingerUntil = finger ? Date.now() + FINGER_MS : 0), (downSince = finger ? 0 : Date.now())), true);
for (const type of ["pointerup", "pointercancel"])
  document.addEventListener(type, () => {
    if (type === "pointerup" && finger && fingerUntil && Date.now() >= fingerUntil) pressesNothing();
    fingerUntil = finger ? Date.now() + LIFTED_MS : 0;
    downSince = 0;
  }, true);
/** A finger lifted after it was taken for gone: what was under it may have moved, so the click that follows is not meant. */
function pressesNothing() {
  const nothing = (e) => (e.preventDefault(), e.stopImmediatePropagation());
  document.addEventListener("click", nothing, { capture: true, once: true });
  setTimeout(() => document.removeEventListener("click", nothing, true), 400);
}
document.addEventListener("pointermove", (e) => {
  if (e.pointerType === "touch") return;
  finger = false;
  if (!e.buttons) downSince = 0;
}, true);
document.addEventListener("keydown", () => (finger = false), true);
/** A press is on its way, wherever: nothing is drawn, for a link drawn again between its two halves is never opened. */
const pressing = () => (finger ? Date.now() < fingerUntil : Date.now() - downSince < PRESS_MS);
/**
 * Someone's hand is at `box`: the pointer over it or the focus in it, however long, or a finger on it. Nothing in it moves
 * then: the press would land on what took the place of what they meant. (What a finger leaves behind, the focus and the
 * look of a pointer over it, does not count.)
 */
export const handAt = (box) => !hidden() && (finger ? Date.now() < fingerUntil : box.matches(":hover") || box.contains(document.activeElement));
/** How often what waits for the hand to go looks again. */
export const HAND_LOOK = 400;

/**
 * A part of a page drawn again in its place: `put(next)` puts `next` where `el` is, when it says something else. While the
 * pointer is over it, once it has gone, unless the same links stay in the same places (`hold`: also then); and while the
 * focus is on something `next` does not have, once it has gone. `el`: the one on the page.
 */
export function livePart(el, { hold = false } = {}) {
  let next = null;
  let timer = null;
  const links = (x) => [...x.querySelectorAll("a[href]")].map((a) => a.getAttribute("href"));
  const swap = () => {
    clearTimeout(timer);
    if (!next || !el.isConnected) return;
    if (next.isEqualNode(el)) return void (next = null);
    const focused = el.contains(document.activeElement) ? document.activeElement : null;
    const href = focused?.getAttribute("href");
    const same = href ? [...next.querySelectorAll("a[href]")].find((a) => a.getAttribute("href") === href) : null;
    if (pressing() || (focused && !same) || (!hidden() && el.matches(":hover") && (hold || links(el).join(" ") !== links(next).join(" ")))) return void (timer = setTimeout(swap, 1000));
    el.replaceWith(next);
    same?.focus({ preventScroll: true });
    el = next;
    next = null;
  };
  return {
    get el() {
      return el;
    },
    put: (x) => {
      next = x;
      swap();
    },
  };
}
