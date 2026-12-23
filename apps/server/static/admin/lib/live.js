// A page that keeps up by itself (1.0.57): what a notification says is on the page already, and nobody reloads it. The page
// reads what it shows again, in one round of requests, as soon as the inbox's stream says that something changed
// (waiting.js onInboxChange), and when the tab is looked at again, the connection is back or a dialog closes; a slow check
// besides, in case, and a faster one while there is no stream. It draws the answer in place, on the page it was asked for.
import { signedInHere } from "./ui.js";
import { inboxLive, lastInboxChange, onInboxChange } from "./waiting.js";

/** From one round to the next at least: after a change, after messages only, and in a tab nobody sees. */
const GAP = 1000;
const MESSAGES_GAP = 5000;
const HIDDEN_GAP = 10_000;
/** A change is read after a moment, a little apart for each console: changes come in bursts, and every console hears them at once. */
const SOON = () => 80 + Math.random() * 220;
/** Looked at again, what was read this lately is not read again. */
const FRESH = 2000;
/** How often the page looks whether the slow check is due, and draws again what only time changes. */
const LOOK_EVERY = 8000;
/** The same while something waits to be read and cannot be (a dialog open): nothing is asked of the server. */
const HELD_LOOK = 500;
/** A round without an answer after this long is given up: its answer, if it comes, is not shown. */
const GIVEN_UP = 15_000;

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
 * `ids` (the conversations that changed) and `current()`, to ask after each answer: false when the round is no longer the
 * page's (it draws nothing then and returns false, and the page reads again when it can).
 * `from`: when the page began to read what it shows. `every()`: the slow check, with the stream and without. `messages(id)`:
 * a message alone, in that conversation, changes what it shows. `number`: it shows the number of requests waiting with its own (waiting.js
 * showWith). `gap`: between rounds. `redraw`: draws again what only time changes. `held()`: the page is at something that a
 * round would get in the way of, and waits.
 * Returns `drop()`: the page changed what it shows by itself, so a round on its way is read again.
 */
export function keepCurrent(root, read, { from = Date.now(), every = () => [60_000, 8000], gap = GAP, messages = () => false, number = false, redraw = () => {}, held = () => false } = {}) {
  const waits = () => held() || covered(root) || elsewhere();
  /** What is to be read and is not asked yet. */
  let wanted = null;
  // The page is on the address now.
  chosen = null;
  /** The round on its way: when it began, and why. */
  let round = null;
  /** When the last round began, and when what the page shows was asked for. */
  let began = from;
  let shown = from;
  let timer = null;

  const want = (why, wait) => {
    const soonest = Date.now() + wait;
    wanted = {
      at: Math.max(why.at, wanted?.at ?? 0),
      all: why.all || !!wanted?.all,
      request: why.request || !!wanted?.request,
      ids: new Set([...why.ids, ...(wanted?.ids ?? [])]),
      soonest: Math.min(soonest, wanted?.soonest ?? soonest),
    };
    plan();
  };
  const everything = () => ({ at: Date.now(), all: true, request: true, ids: [] });
  const dueAt = () => Math.max(wanted.soonest, began + (hidden() ? HIDDEN_GAP : wanted.request ? gap : MESSAGES_GAP));

  const plan = () => {
    clearTimeout(timer);
    const next = round ? round.at + GIVEN_UP : wanted ? dueAt() : Infinity;
    timer = setTimeout(look, Math.max(0, Math.min(next - Date.now(), LOOK_EVERY)));
  };
  const look = () => {
    if (!root.isConnected) return stop();
    const now = Date.now();
    if (round && now - round.at >= GIVEN_UP) {
      const { why } = round;
      round = null;
      return want(why, 0);
    }
    if (!wanted && !round && !hidden() && now - began >= every()[inboxLive() ? 0 : 1]) return want(everything(), 0);
    if (wanted && !round && now >= dueAt()) {
      if (!waits()) return void start();
      timer = setTimeout(look, HELD_LOOK);
      return;
    }
    if (!hidden() && !waits()) redraw();
    plan();
  };
  const start = async () => {
    const why = wanted;
    wanted = null;
    began = Date.now();
    const mine = (round = { at: began, why });
    plan();
    const current = () => round === mine && root.isConnected && !waits();
    let done = false;
    try {
      done = (await read({ ...why, current })) !== false;
    } catch {
      // No answer: asked again below.
    }
    if (round !== mine) return;
    round = null;
    if (done) {
      shown = mine.at;
      plan();
    } else want(why, waits() ? 0 : LOOK_EVERY);
  };

  /** Looked at again, connected again, or a dialog closed. `sure`: also what was read this lately. */
  const again = (sure = false) => {
    if (!root.isConnected) return stop();
    if (sure || Date.now() - Math.max(shown, round?.at ?? 0) > FRESH) want(everything(), 0);
    else if (wanted) plan();
  };
  const forget = onInboxChange((event, lookedAt) => {
    if (!root.isConnected) return stop(), false;
    // A server of 1.0.56 does not say: it may be the request.
    const request = event?.request !== false;
    if (lookedAt) again();
    else if (!event) want(everything(), SOON());
    else if (request || messages(event.conversationId)) want({ at: Date.now(), all: false, request, ids: [event.conversationId] }, SOON());
    return number && !hidden() && !waits();
  });
  // A dialog's own `close` goes no further than the dialog, but is seen on its way there. After the question about leaving,
  // what was heard since the other place was chosen may have been left out.
  const closed = (e) => e.target instanceof HTMLDialogElement && again(chosen !== null);
  document.addEventListener("close", closed, true);
  const stop = () => {
    clearTimeout(timer);
    forget();
    document.removeEventListener("close", closed, true);
  };

  // A change heard while the page was read: it may not have it.
  if (lastInboxChange() >= from) want(everything(), 0);
  else plan();
  return {
    drop: () => {
      if (!round) return;
      const { why } = round;
      round = null;
      want(why, 0);
    },
  };
}

/** The pointer resting on a part this long reads it no longer. */
const RESTING = 5000;
/**
 * A part of a page drawn again in its place: `put(next)` puts `next` where `el` is, when it says something else. While
 * the pointer moves over it (`hold`: also while it rests on it), or the focus is on something `next` does not have, once
 * they are gone. `el`: the one on the page.
 */
export function livePart(el, { hold = false } = {}) {
  let next = null;
  let timer = null;
  let moved = 0;
  const watch = (x) => {
    x.addEventListener("pointermove", () => (moved = Date.now()));
    return x;
  };
  const swap = () => {
    clearTimeout(timer);
    if (!next || !el.isConnected) return;
    if (next.isEqualNode(el)) return void (next = null);
    const focused = el.contains(document.activeElement) ? document.activeElement : null;
    const href = focused?.getAttribute("href");
    const same = href ? [...next.querySelectorAll("a[href]")].find((a) => a.getAttribute("href") === href) : null;
    if ((focused && !same) || (el.matches(":hover") && (hold || Date.now() - moved < RESTING))) return void (timer = setTimeout(swap, 1000));
    el.replaceWith(watch(next));
    same?.focus({ preventScroll: true });
    el = next;
    next = null;
  };
  watch(el);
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
