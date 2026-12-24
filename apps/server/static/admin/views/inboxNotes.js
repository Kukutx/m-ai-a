// ------------------------------------------------------------------ the Inbox among colleagues
// The notes the team writes beside a conversation, and the colleagues who may answer it: to pass it to one (teams.js,
// transferDialog) or to name some in a note. A note is written in a dialog of its own, never in the reply box, so that
// it cannot be sent to the person by mistake; the server keeps notes apart from the messages (inbox/notes.ts).
import { allowed, me } from "../lib/auth.js";
import { plural, tx } from "../lib/i18n.js";
import { field } from "../lib/form.js";
import { clock } from "../lib/saving.js";
import { announce, api, ask, busy, busySubmit, confirmAction, errorNotice, errorText, fmtDate, fmtNumber, formActions, guardUnsaved, h, maskedText, modal, present, showError } from "../lib/ui.js";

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
  const text = maskedText(note.content);
  const remove = h("button", {
    class: "btn",
    type: "button",
    text: tx("Delete"),
    "aria-label": tx("Delete the note of {0}", note.author.name),
    onclick: (e) =>
      busy(e.currentTarget, async () => {
        // Which one, by its first words: a thread may hold several of the same person.
        const words = text.replace(/\s+/g, " ").trim();
        if (!(await confirmAction(ask(tx("Delete the note «{0}»? Colleagues no longer see it."), words.length > 80 ? `${words.slice(0, 80)}…` : words), tx("Delete")))) return;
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
    h("div", { class: "ib-internal-text", dir: "auto", text }),
    note.mentions.length ? h("div", { class: "ib-internal-for small", dir: "auto", text: tx("For {0}", note.mentions.map((p) => p.name).join(", ")) }) : null,
  );
}

/** guardUnsaved for a dialog with a note, with its own question before the note is lost; what is only chosen in it is no change (`data-unsaved`). */
export const guardNote = (form) => guardUnsaved(form, { ask: tx("Throw the note away?"), act: tx("Throw it away"), stay: tx("Keep writing") });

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
          { class: "box", "data-unsaved": "ignore" },
          h("legend", { text: tx("Alert (optional)") }),
          h("div", { class: "ib-people" }, colleagues.map((p, i) => colleagueOption(boxes[i], p))),
          h("p", { class: "hint", text: tx("Who has alerts on gets one, without the note's text; the others find the request marked in the list.") }),
        )
      : null,
    formActions(h("button", { class: "btn primary", type: "submit", text: tx("Add note") }), { msg, saves: false }),
  );
  form.addEventListener("change", () => {
    const full = boxes.filter((b) => b.checked).length >= NOTE_MENTIONS_MAX;
    for (const b of boxes) b.disabled = full && !b.checked;
  });
  const saved = guardNote(form);
  const dlg = modal(tx("Internal note"), form);
}

/** Whether the request is one's own. */
export const isMine = (c) => !!me?.id && c?.assignee?.id === me.id;

/**
 * Who has a request, as its row and its header say it: «You», else the name visitors see. Where a colleague goes by the
 * same name (the server then sends the whole one), with the surname's initial.
 */
export function holderName(c) {
  const a = c.assignee;
  if (isMine(c)) return tx("You");
  if (!a?.name) return tx("person");
  const said = a.name.toLocaleLowerCase().split(/\s+/);
  const surname = a.fullName?.split(/\s+/).find((word) => word && !said.includes(word.toLocaleLowerCase()));
  return surname ? `${a.name} ${[...surname][0].toLocaleUpperCase()}.` : a.name;
}

/** How long, in ms, the visitor has waited for an answer while somebody has the request; null: nothing waits, or for less than a minute. */
export function answerWait(c) {
  const ms = c.unansweredSince ? Date.now() - Date.parse(c.unansweredSince) : 0;
  return ms >= 60_000 ? ms : null;
}

/** Whether a colleague has the request from somebody else and has not opened it: its mark then names them. */
export const notOpened = (c) => !!c.passed && !c.passed.opened;

/**
 * The mark of a request on its row, for the person who reads the list, in words; null: none. One at most: passed to them
 * and not opened, a note that names them, something they have not read, or passed to a colleague who has not opened it. Of
 * what a colleague has read nothing else is said. It goes on the row's second line, so that it makes no row taller.
 */
export function rowMark(c) {
  if (notOpened(c) && isMine(c)) return h("span", { class: "badge ib-mark ib-handed", text: c.passed.by ? tx("Passed by {0}", c.passed.by) : tx("Passed to you") });
  if (c.mentioned) return h("span", { class: "badge ib-mark ib-mention", text: tx("Note for you") });
  if (c.unread) return h("span", { class: "badge ib-mark ib-unread", text: tx("To read") });
  if (!notOpened(c)) return null;
  // The name gives way where the line is short, never what is said of them.
  const [before, after] = tx("{0} has not opened it").split("{0}");
  return h(
    "span",
    { class: "badge as-is ib-mark ib-unopened", title: present(c.assignee?.fullName ?? c.assignee?.name, c.passed.by ? tx("Passed by {0}", c.passed.by) : null).join(" · ") },
    before ? h("span", { text: before }) : null,
    h("span", { class: "ib-who", dir: "auto", text: holderName(c) }),
    after ? h("span", { text: after }) : null,
  );
}
