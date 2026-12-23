// ------------------------------------------------------------------ my state for visitors (available or away, 1.0.55)
// A switch in the Inbox over GET and PUT /v1/admin/me/presence, as the away mode of mature help desks: off, the person
// does not count as online, so while nobody else who answers is, visitors are told that nobody is available and are
// offered no person. They still see and answer requests. Only for people who answer requests: nothing for others.
// Away is also said by the role in the account card, on every page; both are read again when the page is seen again,
// so a change made in another tab or on another device shows.
import { plural, tx } from "./i18n.js";
import { toast } from "./saving.js";
import { onIdentityChange } from "./session.js";
import { announce, api, fmtNumber, h, icon } from "./ui.js";

/** What shows the state: `draw(state)`, and `failed()` when it could not be read. */
const views = new Set();
let reading = null;
let boxes = 0;
/** The state as last read or set: a page drawn again shows it at once, so the switch does not go and come back (1.0.56). */
let last = null;
/** How many times it was set: a read asked before that says what was, and is not shown. */
let sets = 0;
onIdentityChange(() => (last = null));
const drawAll = (state) => {
  last = state;
  views.forEach((v) => v.draw(state));
};

/** Reads the state once (a read on its way is shared) and shows it everywhere. */
function read() {
  const before = sets;
  reading ??= api("GET", "/me/presence")
    .then(
      (state) => before === sets && drawAll(state),
      () => views.forEach((v) => v.failed?.()),
    )
    .finally(() => (reading = null));
}

/** Seen again (another tab, another window, back from elsewhere): what is still on screen reads the state again. */
function seen() {
  if (document.visibilityState !== "visible") return;
  for (const v of views) if (!v.el.isConnected) views.delete(v);
  if (views.size) read();
}
document.addEventListener("visibilitychange", seen);
window.addEventListener("focus", seen);

/**
 * Away now. The requests one has stay one's own (1.0.58), so what their visitors write waits for this person alone: with
 * some in charge, how many and a way to them, to pass them on or close them. Nothing is passed by itself.
 */
async function saidAway() {
  const mine = (await api("GET", "/conversations/counts").catch(() => null))?.mine ?? 0;
  if (!mine || !last?.away) return announce(last?.away ? tx("You are away.") : tx("You are available."));
  const text = plural(mine, tx("You are away with {0} request in charge: it stays yours until you pass it on or close it.", fmtNumber(mine)), tx("You are away with {0} requests in charge: they stay yours until you pass them on or close them.", fmtNumber(mine)));
  toast(text, { tone: "info", action: { label: tx("Show my requests"), run: () => (location.hash = "#/inbox?tab=mine") } });
}

/** The switch and, while away, what it means; empty until the state is read, and for those who do not answer. */
export function presenceBox() {
  const box = h("div", { class: "ib-presence", hidden: true });
  // What «away» means is read with the switch, and shown over the rows above it while it is pointed at or has the focus.
  const about = `presence-hint-${++boxes}`;
  const input = h("input", { type: "checkbox", role: "switch", "aria-describedby": about });
  const hint = h("span", { class: "ib-presence-hint small", id: about });
  const error = h("span", { class: "ib-presence-hint small error", role: "alert", hidden: true });
  let saving = false;
  let known = false;
  const draw = (state) => {
    known = true;
    input.hidden = input.disabled = false;
    box.hidden = !state.answers;
    if (!saving) input.checked = !state.away;
    box.dataset.away = String(state.away);
    hint.textContent = state.away ? tx("Away: visitors are not told that you are available. You still see and answer requests.") : "";
    hint.hidden = !state.away;
    error.hidden = true;
  };
  // Not read: the row shows with the reason, never hidden as if there were nothing to set. The switch only once its state
  // is known: off, it would say «away» of someone who may be available.
  const failed = () => {
    if (!known) {
      box.hidden = false;
      input.hidden = input.disabled = true;
    }
    error.textContent = tx("Whether you are available could not be read. Try again later.");
    error.hidden = false;
  };
  // While a change is saved the switch keeps the focus (as lib/ui.js busy: a disabled control drops it to the page), and
  // a press meanwhile counts: the last one is saved next.
  input.addEventListener("change", async () => {
    if (saving) return;
    saving = true;
    input.setAttribute("aria-busy", "true");
    error.hidden = true;
    let away;
    let failure = false;
    try {
      do {
        away = !input.checked;
        last = await api("PUT", "/me/presence", { away });
        sets++;
      } while (input.checked === away);
    } catch {
      failure = true;
    }
    saving = false;
    input.removeAttribute("aria-busy");
    // What is stored, everywhere: after a save that failed, as before it.
    if (last) drawAll(last);
    if (!failure) return away ? void saidAway() : announce(tx("You are available."));
    error.textContent = tx("Not saved. Try again.");
    error.hidden = false;
  });
  // A row like the others at the foot of the column of views (inbox.css .ib-foot-link), the switch at its end.
  box.append(h("label", { class: "ib-foot-link ib-presence-switch" }, icon("account"), h("span", { class: "ib-foot-text" }, h("span", { class: "ib-foot-name", text: tx("Available") })), input), hint, error);
  views.add({ el: box, draw, failed });
  if (last) draw(last);
  read();
  return box;
}

/** «· Away» after the role in the account card, on every page, while the person is away; nothing for those who do not answer. */
export function awayMark() {
  const mark = h("span", { class: "who-away" });
  views.add({
    el: mark,
    draw: (state) => {
      mark.textContent = state.answers && state.away ? ` ·\u00a0${tx("Away")}` : "";
      const line = mark.closest(".keeps");
      if (line) line.dataset.text = line.textContent;
    },
  });
  read();
  return mark;
}
