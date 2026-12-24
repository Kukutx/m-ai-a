// ------------------------------------------------------------------ the e-mail reminder (1.0.55)
// For people who answer requests: one e-mail when a request has waited some minutes, nobody took it and they have not
// opened it (inbox/reminders.ts on the server), so it reaches them away from the computer. Off until the person turns
// it on; offered only where the server sends e-mail. And what each person has seen: while a conversation is open in
// front of them, the console tells the server the time of the newest thing it shows, so nobody is reminded of it.
import { me } from "./auth.js";
import { LANG, tx } from "./i18n.js";
import { api, h } from "./ui.js";

/** The newest moment a conversation's page shows: its newest message or colleagues' note, or the request, its hand-back or its passing to a colleague when later. */
export function readPosition(conv, messages, notes = []) {
  const times = [conv?.handoffRequestedAt, conv?.handoffReleasedAt, conv?.passed?.at, ...[...(messages ?? []), ...notes].map((m) => m?.createdAt)]
    .filter((t) => typeof t === "string")
    .map((t) => Date.parse(t))
    .filter((t) => !Number.isNaN(t));
  return times.length ? new Date(Math.max(...times)).toISOString() : null;
}

/** The readings this tab sent, by conversation: `at`, `all` (nothing on the page was still to be seen), `known` (when the server had it). */
const sentReads = new Map();
/**
 * A request of a list asked for at `asked`, as this person has read it since: its row says so at once, though the server
 * may not have known of it then. In a list asked for later the server's word holds, also when it never got the reading.
 */
export function readSince(c, asked) {
  const r = sentReads.get(c.id);
  if (!r || asked > r.known) return c;
  const opened = !!c.passed && !c.passed.opened && !!me?.id && c.assignee?.id === me.id && Date.parse(c.passed.at) <= r.at;
  if (!opened && !(r.all && (c.unread || c.mentioned))) return c;
  return { ...c, ...(r.all ? { unread: undefined, mentioned: undefined } : {}), ...(opened ? { passed: { ...c.passed, opened: true } } : {}) };
}

/** The page is in front of the person: its tab shown and its window focused. */
const inFront = () => document.visibilityState === "visible" && (typeof document.hasFocus !== "function" || document.hasFocus());

/**
 * Tells the server what this person has seen of one conversation: `mark(at, all)` after each drawing of it; `all`: nothing
 * on it is still to be seen. Sent only while the page is in front of them (else kept, and sent once they come back to it),
 * only when it moves forward, and only for a person (not an API key). `alive()`: false once the page is gone (nothing more
 * is sent). `onSent()`: a reading is on its way, and the rows of a list say so (readSince).
 */
export function readMarker(conversationId, alive = () => true, onSent = () => {}) {
  let sent = 0;
  let pending = null;
  let whole = true;
  const flush = () => {
    if (!alive()) return forget();
    if (pending === null || !inFront() || me?.type !== "user") return;
    const at = pending;
    pending = null;
    const t = Date.parse(at);
    if (t <= sent) return;
    const before = sent;
    sent = t;
    const read = { at: t, all: whole, known: Infinity };
    sentReads.set(conversationId, read);
    const answer = api("POST", "/me/reads", { conversationId, at });
    onSent();
    answer.then(() => (read.known = Date.now()), (err) => {
      if (sentReads.get(conversationId) === read) sentReads.delete(conversationId);
      // Refused (a conversation no longer theirs to see): not sent again. Not reached: again with the next drawing or
      // when the person comes back.
      if (err?.status >= 400 && err.status < 500) return;
      if (sent === t) sent = before;
      if (pending === null) pending = at;
    });
  };
  const forget = () => {
    document.removeEventListener("visibilitychange", flush);
    window.removeEventListener("focus", flush);
  };
  document.addEventListener("visibilitychange", flush);
  window.addEventListener("focus", flush);
  return {
    mark(at, all = true) {
      if (!at) return;
      whole = all;
      if (pending === null || Date.parse(at) > Date.parse(pending)) pending = at;
      flush();
    },
  };
}

/**
 * The switch of the e-mail reminder: in the Inbox's Alerts, and as a card of its own in My account (`card`). Off until
 * the person turns it on. Hidden for someone who does not answer requests and where an administrator turned reminders
 * off; disabled, saying why, where the server sends no e-mail. Turned on with the console's language, the e-mail's.
 */
export function reminderSwitch({ card = false } = {}) {
  const box = h("div", { class: card ? "card reminder-switch" : "reminder-switch" });
  box.hidden = true;
  const input = h("input", { type: "checkbox", role: "switch" });
  const hint = h("p", { class: "small muted" });
  // Read out when it changes, without being one more status region of the dialog it sits in.
  const note = h("p", { class: "small", "aria-live": "polite" });
  if (card) box.append(h("h2", { text: tx("E-mail reminder") }));
  box.append(h("label", { class: "check" }, input, tx("E-mail me about requests I have not opened")), hint, note);
  input.onchange = async () => {
    const want = input.checked;
    input.disabled = true;
    note.textContent = "";
    const s = await api("PUT", "/me/reminders", { on: want, language: LANG }).catch(() => null);
    input.disabled = false;
    if (!s) {
      input.checked = !want;
      note.textContent = tx("Not saved. Try again.");
      return;
    }
    show(s);
    note.textContent = s.on ? tx("E-mail reminder on.") : tx("E-mail reminder off.");
  };
  const show = (s) => {
    // Turned off for everyone by an administrator: not offered. Without the server's e-mail: shown off, and why.
    box.hidden = !s?.answers || s.reason === "reminders_off";
    input.checked = !!s?.on && !!s.available;
    input.disabled = !s?.available;
    hint.textContent = !s
      ? ""
      : s.available
        ? tx("An e-mail to your address when a request has waited {0} minutes, nobody has taken it and you have not opened it. It never shows what anyone wrote.", s.minutes)
        : tx("Not available: this server sends no e-mail. An administrator can set it up.");
  };
  if (me?.type === "user") void api("GET", "/me/reminders").then(show, () => {});
  return box;
}
