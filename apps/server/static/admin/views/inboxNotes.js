// ------------------------------------------------------------------ the Inbox among colleagues
// The notes the team writes beside a conversation, and the colleagues who may answer it: to pass it to one (teams.js,
// transferDialog) or to name some in a note. A note is written in a dialog of its own, never in the reply box, so that
// it cannot be sent to the person by mistake; the server keeps notes apart from the messages (inbox/notes.ts).
import { allowed, me } from "../lib/auth.js";
import { plural, tx } from "../lib/i18n.js";
import { field } from "../lib/form.js";
import { clock } from "../lib/saving.js";
import { announce, api, busy, busySubmit, confirmAction, errorNotice, errorText, fmtDate, fmtElapsed, fmtNumber, formActions, guardUnsaved, h, modal, present, showError } from "../lib/ui.js";

const at = (id) => `/conversations/${encodeURIComponent(id)}`;
/** The most characters of a note, and the most colleagues it names (the server's own limits). */
const NOTE_MAX = 2000;
const NOTE_MENTIONS_MAX = 20;

/** Whether the caller reads the notes: with the conversations, but not the provider's support. */
export const readsNotes = () => me?.type !== "support" && allowed("conversations:read");

/** The notes of a conversation, oldest first; null: not read now (the page goes on without them and asks again). */
export const notesOf = (id) => api("GET", `${at(id)}/notes`).catch(() => null);

/** The colleagues who may answer a conversation, those available first, without the caller. */
export const colleaguesOf = async (id) => (await api("GET", `${at(id)}/colleagues`)).filter((p) => p.id !== me?.id);

/** How a colleague is now, in words: «Available now · 3 in charge». */
export function colleagueState(p) {
  const state = p.state === "available" ? tx("Available now") : p.state === "away" ? tx("Away") : tx("Not connected");
  return p.handling ? `${state} · ${plural(p.handling, tx("{0} request in charge", fmtNumber(p.handling)), tx("{0} requests in charge", fmtNumber(p.handling)))}` : state;
}

/** One colleague of a list to choose from: `input`, their name and how they are now. */
export const colleagueOption = (input, p) =>
  h("label", { class: "check" }, input, h("span", {}, h("span", { dir: "auto", text: p.name }), h("span", { class: "muted small", text: ` · ${colleagueState(p)}` })));

/**
 * A note in the conversation's thread, by its time among the messages: marked in words and by its look as the team's own.
 * `changed` after it is deleted (one's own, or anybody's for an administrator).
 */
export function noteCard(id, note, changed) {
  const remove = h("button", {
    class: "btn",
    type: "button",
    text: tx("Delete"),
    "aria-label": tx("Delete the note of {0}", note.author.name),
    onclick: (e) =>
      busy(e.currentTarget, async () => {
        if (!(await confirmAction(tx("Delete this note? Colleagues no longer see it."), tx("Delete")))) return;
        try {
          await api("DELETE", `${at(id)}/notes/${encodeURIComponent(note.id)}`);
        } catch (err) {
          // Deleted meanwhile: what was asked for.
          if (err.status !== 404) return showError(errorText(err));
        }
        announce(tx("Note deleted."));
        await changed();
      }),
  });
  return h(
    "div",
    { class: "ib-internal", role: "note", "aria-label": tx("Internal note of {0}", note.author.name), "data-at": note.createdAt, "data-note": note.id },
    h(
      "div",
      { class: "ib-msg-who" },
      h("b", { text: tx("Internal note") }),
      h("span", { dir: "auto", text: note.author.name }),
      h("time", { datetime: note.createdAt, title: fmtDate(note.createdAt), text: clock(new Date(note.createdAt)) }),
      note.deletable ? h("span", { class: "ib-msg-acts" }, remove) : null,
    ),
    h("div", { class: "ib-internal-text", dir: "auto", text: note.content }),
    note.mentions.length ? h("div", { class: "ib-internal-for small", dir: "auto", text: tx("For {0}", note.mentions.map((p) => p.name).join(", ")) }) : null,
  );
}

/** «Internal note»: a text for the colleagues, and whom to alert. `done` after it was added. */
export async function noteDialog(id, done) {
  const colleagues = await colleaguesOf(id).catch(() => []);
  const text = h("textarea", { name: "content", rows: 5, maxlength: NOTE_MAX, required: true, dir: "auto" });
  const boxes = colleagues.map((p) => h("input", { type: "checkbox", value: p.id }));
  const msg = h("div");
  const form = h(
    "form",
    {
      class: "form",
      onsubmit: (e) =>
        busySubmit(e, async () => {
          msg.replaceChildren();
          const content = text.value.trim();
          if (!content) return void text.focus();
          try {
            await api("POST", `${at(id)}/notes`, { content, mentionIds: boxes.filter((b) => b.checked).map((b) => b.value) });
          } catch (err) {
            return void msg.replaceChildren(errorNotice(err, form));
          }
          saved();
          dlg.close();
          announce(tx("Note added."));
          await done();
        }),
    },
    field(tx("Note"), text, tx("Only colleagues read it, never the person who wrote.")),
    colleagues.length
      ? h(
          "fieldset",
          { class: "box" },
          h("legend", { text: tx("Alert (optional)") }),
          h("div", { class: "ib-people" }, colleagues.map((p, i) => colleagueOption(boxes[i], p))),
          h("p", { class: "hint", text: tx("Who has alerts on gets one, without the note's text; the others find the request marked in the list.") }),
        )
      : null,
    formActions(h("button", { class: "btn primary", type: "submit", text: tx("Add note") }), { msg }),
  );
  form.addEventListener("change", () => {
    const full = boxes.filter((b) => b.checked).length >= NOTE_MENTIONS_MAX;
    for (const b of boxes) b.disabled = full && !b.checked;
  });
  const saved = guardUnsaved(form);
  const dlg = modal(tx("Internal note"), form);
}

/**
 * The marks of a request on its row, for the person who reads the list, in words: one badge at most (a note that names
 * them, else something they have not read, else one passed on and not opened yet), and how long the visitor has waited for
 * an answer while somebody has it: in minutes, then whole hours and days (the time to the minute is its tip). «Waiting»
 * is about the visitor, «to read» about oneself: of what a colleague has read nothing is said, but for «not opened», which
 * says by itself that nobody answers. They go on the row's second line, so that no mark makes a row taller.
 */
export function rowMarks(c, now = Date.now()) {
  const HOUR = 3_600_000;
  const waited = c.unansweredSince ? now - Date.parse(c.unansweredSince) : 0;
  const since = waited >= 60_000 ? tx("The person wrote and nobody has answered since {0}", fmtDate(c.unansweredSince)) : null;
  const notOpened = !c.mentioned && !c.unread && c.passed && !c.passed.opened;
  const mark = c.mentioned
    ? h("span", { class: "badge ib-mark ib-mention", text: tx("Note for you") })
    : c.unread
      ? h("span", { class: "badge ib-mark ib-unread", text: tx("To read") })
      : notOpened
        ? h("span", { class: "badge ib-mark ib-unopened", title: present(c.passed.by ? tx("Passed by {0}", c.passed.by) : null, since).join(" · "), text: tx("Not opened yet") })
        : null;
  const waits = since && !notOpened ? h("span", { class: "ib-unanswered", title: since, text: tx("Waiting for {0}", fmtElapsed(waited < HOUR ? waited : waited - (waited % HOUR))) }) : null;
  return present(mark, waits);
}
