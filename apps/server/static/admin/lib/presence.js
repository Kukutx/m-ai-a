// ------------------------------------------------------------------ my state for visitors (available or away, 1.0.55)
// A switch in the Inbox over GET and PUT /v1/admin/me/presence, as the away mode of mature help desks: off, the person
// does not count as online, so while nobody else who answers is, visitors are told that nobody is available and are
// offered no person. They still see and answer requests. Only for people who answer requests: nothing for others.
// Away is also said by the role in the account card, on every page; both are read again when the page is seen again,
// so a change made in another tab or on another device shows.
import { tx } from "./i18n.js";
import { announce, api, h } from "./ui.js";

/** What shows the state: `draw(state)`, and `failed()` when it could not be read. */
const views = new Set();
let reading = null;

/** Reads the state once (a read on its way is shared) and shows it everywhere. */
function read() {
  reading ??= api("GET", "/me/presence")
    .then(
      (state) => views.forEach((v) => v.draw(state)),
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

/** The switch and, while away, what it means; empty until the state is read, and for those who do not answer. */
export function presenceBox() {
  const box = h("div", { class: "ib-presence", hidden: true });
  const input = h("input", { type: "checkbox", role: "switch" });
  const hint = h("span", { class: "ib-presence-hint small muted" });
  const error = h("span", { class: "ib-presence-hint small error", role: "alert", hidden: true });
  let saving = false;
  let known = false;
  const draw = (state) => {
    known = true;
    box.hidden = !state.answers;
    if (!saving) input.checked = !state.away;
    box.dataset.away = String(state.away);
    hint.textContent = state.away ? tx("Away: visitors are not told that you are available. You still see and answer requests.") : "";
    hint.hidden = !state.away;
    error.hidden = true;
  };
  // Not read: the switch shows with the reason, never hidden as if there were nothing to set.
  const failed = () => {
    if (!known) box.hidden = false;
    error.textContent = tx("Whether you are available could not be read. Try again later.");
    error.hidden = false;
  };
  // While a change is saved the switch keeps the focus (as lib/ui.js busy: a disabled control drops it to the page), and
  // a press meanwhile changes nothing.
  input.addEventListener("click", (e) => {
    if (saving) e.preventDefault();
  });
  input.addEventListener("change", async () => {
    const away = !input.checked;
    saving = true;
    input.setAttribute("aria-busy", "true");
    error.hidden = true;
    try {
      const state = await api("PUT", "/me/presence", { away });
      saving = false;
      views.forEach((v) => v.draw(state));
      announce(away ? tx("You are away.") : tx("You are available."));
    } catch {
      // Not saved: the switch shows what is stored.
      input.checked = !away;
      error.textContent = tx("Not saved. Try again.");
      error.hidden = false;
    } finally {
      saving = false;
      input.removeAttribute("aria-busy");
    }
  });
  box.append(h("label", { class: "ib-foot-link ib-presence-switch" }, input, h("span", { text: tx("Available") })), hint, error);
  views.add({ el: box, draw, failed });
  read();
  return box;
}

/** «· Away» after the role in the account card, on every page, while the person is away; nothing for those who do not answer. */
export function awayMark() {
  const mark = h("span", { class: "who-away" });
  views.add({ el: mark, draw: (state) => (mark.textContent = state.answers && state.away ? ` ·\u00a0${tx("Away")}` : "") });
  read();
  return mark;
}
