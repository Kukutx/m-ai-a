// ------------------------------------------------------------------ verified answers
import { allowed } from "../lib/auth.js";
import { LANG, plural, tx } from "../lib/i18n.js";
import { api, busy, busySubmit, confirmAction, deleteItem, errorNotice, errorText, fmtDate, fmtNumber, guardUnsaved, h, headRow, helpLine, maskedText, modal, notice, present, safely, savedMeanwhile, showError, unmarkField, formActions, ask, rowAction, inMarkers, maskedIn } from "../lib/ui.js";
import { loadMarkdown, plainAnswer } from "../lib/markdown.js";
import { route } from "../lib/nav.js";
import { filterField } from "../lib/filters.js";
import { check, field, row, saveBar } from "../lib/form.js";
import { clock, toast } from "../lib/saving.js";
import { saveFile } from "./evals.js";

/** The server's limits for one verified answer. */
const MAX_QUESTION = 2000;
const MAX_ANSWER = 20000;
/** Rows sent per import request (the API takes up to 1000). */
const IMPORT_BATCH = 1000;

/** The mark of a question line copied from a visitor and not yet rewritten. */
const VISITOR_WORDS = () => tx("A person's words: rewrite them as the team would ask. Until then the answer is not offered as a suggested question.");
/** One question line as the server stores it (a leading "#" would make it a heading), and the key two wordings match on. */
const questionText = (line) => line.trim().replace(/^#+\s*/, "");
const questionKey = (line) => questionText(line).toLowerCase().replace(/\s+/g, " ");
/** The question shown, as the server stores it: the first line that is not blank. */
const firstQuestion = (text) => text.split("\n").map(questionText).find(Boolean) ?? "";
/** The lines of a question, as the server stores them. */
const questionLines = (text) => text.split("\n").map(questionText).filter(Boolean);
/** What became of `line`, a line of `text`, in `shown`: the same text with personal data masked. */
const lineAs = (text, shown, line) => questionLines(shown)[questionLines(text).findIndex((l) => questionKey(l) === questionKey(line))] ?? firstQuestion(shown);
/** The server's marker of each kind of personal data, which maskedText puts in words. */
const MARKER = { email: "[email]", taxId: "[tax id]", iban: "[iban]", vat: "[vat]", card: "[card]", phone: "[phone]" };
const listed = (items) => new Intl.ListFormat(LANG, { type: "conjunction" }).format(items);
/** An assistant reply as a starting point for a verified answer: without its [n] citation marks. */
export const withoutCitations = (text) => text.replace(/ ?\[\d{1,2}\]/g, "").trim();

/** The verified answers of one source: filter, add, edit, delete, import and export as CSV. */
export async function answersDialog(s, { answerId = null } = {}) {
  const body = h("div", {}, h("p", { class: "muted", text: tx("Loading…") }));
  // The title says what the dialog holds, the source's name is the line under it.
  const dlg = modal(tx("Verified answers"), body, { wide: true, subtitle: s.name });
  // Read-only roles see the answers and can export them, nothing more.
  const write = allowed("knowledge:write");
  dlg.addEventListener("close", () => route());
  let items = [];
  /** Each answer in plain words, worked out once and not at every key typed in the filter. */
  let plain = new Map();
  let editing = null;
  // The revision of the answer being edited, as read: a save over a newer one is asked about first (see savedMeanwhile).
  let rev = null;
  // Counts the drafts opened in the editor, so a save that ends late only touches the draft it saved.
  let session = 0;
  const f = {
    question: h("textarea", { name: "question", required: true, rows: 2, maxlength: MAX_QUESTION, dir: "auto", placeholder: tx("e.g. {0}", tx("How do I book an appointment?")) }),
    answer: h("textarea", { name: "answer", required: true, rows: 6, maxlength: MAX_ANSWER, dir: "auto" }),
  };
  const msg = h("div");
  const save = h("button", { class: "btn primary", type: "submit", text: tx("Save answer") });
  const cancel = h("button", { class: "btn", type: "button", hidden: true, text: tx("Cancel"), onclick: () => edit(null) });
  const formTitle = h("h2", { style: "margin-top:20px", text: tx("Add an answer") });
  /** Said while the first question line of the answer being edited is still a visitor's words. */
  const visitorMark = h("span", { class: "visitor-words", role: "status" });
  const showMark = () => {
    const still = editing?.questionFromVisitor && firstQuestion(f.question.value) === firstQuestion(editing.question);
    visitorMark.textContent = still ? VISITOR_WORDS() : "";
  };
  f.question.addEventListener("input", showMark);
  const edit = (a) => {
    editing = a;
    rev = a ? { revision: a.revision } : null;
    session += 1;
    f.question.value = a?.question ?? "";
    f.answer.value = a?.answer ?? "";
    // Marks of a refused save belong to the draft just replaced.
    for (const el of [f.question, f.answer]) unmarkField(el);
    showMark();
    formTitle.textContent = a ? tx("Edit answer") : tx("Add an answer");
    cancel.hidden = !a;
    msg.replaceChildren();
    clean();
    if (a) f.question.focus();
  };
  /** Text in the editor not saved: an answer changed, or a new one begun. */
  const drafted = () => (editing ? f.question.value !== editing.question || f.answer.value !== editing.answer : !!(f.question.value.trim() || f.answer.value.trim()));
  /** Another answer may take the editor's place: nothing unsaved in it, or only once the changes may go. */
  const mayLeave = async () => !drafted() || (await confirmAction(tx("Leave without saving your changes?"), tx("Leave without saving")));
  const filter = h("input", { type: "search", placeholder: tx("Filter"), oninput: () => draw() });
  const tbody = h("tbody");
  const count = h("span", { class: "small muted" });
  const draw = () => {
    const q = filter.value.trim().toLowerCase();
    const shown = items.filter((a) => !q || `${a.question}\n${a.answer}`.toLowerCase().includes(q));
    count.textContent = plural(items.length, tx("{0} answer", items.length), tx("{0} answers", items.length));
    tbody.replaceChildren(
      ...shown.map((a) => {
        const [main, ...more] = a.question.split("\n");
        return h(
          "tr",
          { "data-id": a.id },
          h(
            "td",
            { "data-label": tx("Question and answer") },
            h("strong", { class: "clamp", dir: "auto", title: main, text: main }),
            a.questionFromVisitor ? h("span", { class: "badge warn", text: tx("A person's words") }) : null,
            more.length ? h("div", { class: "small muted", dir: "auto", text: tx("Also asked as: {0}", more.join(" · ")) }) : null,
            h("div", { class: "small clamp", dir: "auto", title: plain.get(a).slice(0, 1000), text: plain.get(a) }),
          ),
          h("td", { class: "small muted", "data-label": tx("Updated"), text: `${fmtDate(a.updatedAt)}${a.updatedBy ? ` · ${a.updatedBy}` : ""}` }),
          h(
            "td",
            { class: "row" },
            write
              ? rowAction("edit", tx("Edit"), {
                  onclick: async () => {
                    // The answer already open with changes: back to them, kept. Another one: never over unsaved text.
                    if (editing?.id === a.id && drafted()) return f.question.focus();
                    if (await mayLeave()) edit(a);
                  },
                })
              : null,
            write ? rowAction("trash", tx("Delete"), {
              danger: true,
              onclick: (e) =>
                busy(e.currentTarget, async () => {
                  if (!(await confirmAction(ask(tx("Delete the answer to \"{0}\"?"), main), tx("Delete")))) return;
                  try {
                    await deleteItem(`/sources/${s.id}/answers/${a.id}`);
                    if (editing?.id === a.id) edit(null);
                    await load();
                  } catch (err) {
                    showError(errorText(err));
                  }
                }),
            }) : null,
          ),
        );
      }),
    );
    if (!shown.length) tbody.append(h("tr", {}, h("td", { colspan: 3, class: "muted", text: items.length ? tx("No answer matches.") : tx("No verified answers yet.") })));
  };
  const load = async () => {
    [items] = await Promise.all([api("GET", `/sources/${s.id}/answers`), loadMarkdown()]);
    plain = new Map(items.map((a) => [a, plainAnswer(a.answer)]));
    draw();
  };
  const fileInput = h("input", { type: "file", accept: ".csv,.tsv,.txt,text/csv", hidden: true });
  // The file's format, read with Import CSV and shown behind the intro's «?».
  const CSV_FORMAT = tx("Two columns: question and answer. More ways to ask a question go on extra lines of its cell. A row with a question that already exists replaces its answer.");
  const csvHint = h("p", { id: `csv-hint-${s.id}`, hidden: true, text: CSV_FORMAT });
  const importOut = h("div", { "aria-live": "polite" });
  const importButton = h("button", { class: "btn", type: "button", text: tx("Import CSV"), "aria-describedby": csvHint.id, onclick: () => fileInput.click() });
  fileInput.addEventListener("change", () => {
    const file = fileInput.files[0];
    fileInput.value = "";
    if (file) busy(importButton, () => importFile(file));
  });
  /** Reads the file, sends the good rows and lists the rows left out, with their place in the file. */
  const importFile = async (file) => {
    let rows;
    try {
      rows = answerRows(parseDelimited(await readTextFile(file)));
    } catch (err) {
      importOut.replaceChildren(notice(err.message, true));
      return;
    }
    const { ok, skipped } = rows;
    if (!ok.length) {
      importOut.replaceChildren(...present(notice(tx("No rows with a question and an answer were found."), true), skippedList(skipped)));
      return;
    }
    importOut.replaceChildren(notice(plural(ok.length, tx("Importing {0} answer…", fmtNumber(ok.length)), tx("Importing {0} answers…", fmtNumber(ok.length)))));
    const total = { created: 0, updated: 0, unchanged: 0 };
    const refused = [];
    let serverSkipped = 0;
    let saved = 0;
    try {
      for (let i = 0; i < ok.length; i += IMPORT_BATCH) {
        const batch = ok.slice(i, i + IMPORT_BATCH);
        const r = await api("POST", `/sources/${s.id}/answers/import`, { items: batch.map(({ question, answer, line }) => ({ question, answer, line })) }).catch((err) => {
          throw rowsError(err, batch);
        });
        for (const k of Object.keys(total)) total[k] += r[k] ?? 0;
        // Rows the server left out, by their place in the batch.
        const problems = r.errors ?? [];
        for (const p of problems) refused.push({ ...(batch[p.index] ?? { row: null, line: p.line ?? null }), why: ROW_PROBLEMS[p.code]?.() ?? p.message ?? "" });
        serverSkipped += Math.max(0, (r.skipped ?? 0) - problems.length);
        saved = i + batch.length;
      }
    } catch (err) {
      // Each request is saved whole or not at all: say how many rows the requests before the failed one saved.
      const savedText = saved ? ` ${plural(saved, tx("The first row was saved before the error."), tx("The first {0} rows were saved before the error.", fmtNumber(saved)))}` : "";
      const text =
        err.code === "file_binary"
          ? NOT_TEXT()
          : err.rows
            ? saved
              ? tx("The import stopped at rows that are not valid.")
              : tx("Nothing was imported: some rows are not valid. Correct them and import the file again.")
            : errorText(err);
      importOut.replaceChildren(...present(notice(`${text}${savedText}`, true), skippedList([...(err.rows ?? []), ...skipped])));
      await load().catch(() => {});
      return;
    }
    const left = [...refused, ...skipped].sort((a, b) => (a.row ?? Infinity) - (b.row ?? Infinity));
    const leftOut = left.length + serverSkipped;
    // Only the counts that are not zero (the new answers always, so the sentence is never empty).
    const parts = [
      [true, plural(total.created, tx("{0} new answer", fmtNumber(total.created)), tx("{0} new answers", fmtNumber(total.created)))],
      [total.updated, plural(total.updated, tx("{0} answer updated", fmtNumber(total.updated)), tx("{0} answers updated", fmtNumber(total.updated)))],
      [total.unchanged, plural(total.unchanged, tx("{0} answer unchanged", fmtNumber(total.unchanged)), tx("{0} answers unchanged", fmtNumber(total.unchanged)))],
      [leftOut, plural(leftOut, tx("{0} row skipped", fmtNumber(leftOut)), tx("{0} rows skipped", fmtNumber(leftOut)))],
    ]
      .filter(([shown]) => shown)
      .map(([, text]) => text);
    importOut.replaceChildren(...present(notice(tx("Import finished: {0}.", new Intl.ListFormat(LANG, { type: "conjunction" }).format(parts))), skippedList(left)));
    await load().catch((err) => importOut.append(notice(errorText(err), true)));
  };
  const exportCsv = () =>
    saveFile(
      `${s.name.replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-|-$/g, "") || "answers"}.csv`,
      csvFile([[tx("question"), tx("answer")], ...items.map((a) => [a.question, a.answer])]),
      "text/csv;charset=utf-8",
    );
  const editor = !write ? null : h(
    "form",
    {
      onsubmit: (e) =>
        busySubmit(e, async () => {
          const target = editing;
          const base = rev;
          const opened = session;
          const sent = { question: f.question.value, answer: f.answer.value };
          try {
            const saved = target ? await savedMeanwhile("PUT", `/sources/${s.id}/answers`, { id: target.id, ...sent }, base, { ask: tx("Someone else saved this verified answer meanwhile. Replace their version with yours? To see their changes, close this window and open Answers again."), notSaved: tx("Not saved. To see their changes, close this window and open Answers again.") }, msg) : await api("PUT", `/sources/${s.id}/answers`, sent);
            if (!saved) return;
            // Clear the editor only if it still holds what was saved: another answer may be open now, or this one edited further.
            if (session === opened && f.question.value === sent.question && f.answer.value === sent.answer) edit(null);
            else if (session === opened) {
              // Changed during the save: the text stays, further changes go to that answer, and the form is compared
              // with what was saved (what was typed since stays «Unsaved changes»).
              editing = saved;
              rev = { revision: saved.revision };
              formTitle.textContent = tx("Edit answer");
              cancel.hidden = false;
              clean();
            }
            await load();
            msg.replaceChildren();
            bar.saved(tx("Verified answer saved: in use from the next question."));
          } catch (err) {
            msg.replaceChildren(errorNotice(err, editor));
          }
        }),
    },
    field(tx("Question"), f.question, [tx("One question per line: the first is shown, the others are more ways people ask it."), visitorMark]),
    field(tx("Answer"), f.answer, tx("As the assistant should give it. You can use bold, lists and links.")),
  );
  // Save and Cancel with the save's state (lib/saving.js), at the dialog's bottom edge while the editor is on screen
  // below the list; a new answer can always be sent.
  const bar = editor ? saveBar(editor, save, { msg, create: true, extra: cancel, staysOpen: true }) : null;
  editor?.append(bar.el);
  // Closing the dialog with an answer typed but not saved asks first.
  const clean = editor ? guardUnsaved(editor) : () => {};
  // Read-only roles get no import hint, form title or form: "" there, since replaceChildren writes null as "null".
  // Below a long list the form is out of view: this brings it up, ready to type.
  const addButton = h("button", {
    class: "btn primary",
    type: "button",
    text: tx("Add an answer"),
    onclick: async () => {
      // An answer open in the editor makes way for a new one, never saved over: with changes, only once they may go.
      if (editing) {
        if (!(await mayLeave())) return;
        edit(null);
      }
      formTitle.scrollIntoView({ block: "start", behavior: "smooth" });
      f.question.focus({ preventScroll: true });
    },
  });
  body.replaceChildren(
    helpLine(
      tx("When a person's question matches one of these, the assistant gives this answer."),
      [
        tx("It comes before the other sources of the assistants that read this source. Add other ways people ask as extra lines of the question; with a model that allows it, questions worded differently are recognized too."),
        write ? ` ${tx("To import, a CSV file:")} ${CSV_FORMAT}` : "",
      ].join(""),
    ),
    h(
      "div",
      { class: "row toolbar filters", style: "margin-bottom:8px" },
      filterField(tx("Filter"), filter, { short: true }),
      count,
      // The list's actions at the end of the line, or on a line of their own: the two of CSV always side by side, the main
      // one by itself under them when the three do not fit.
      h(
        "div",
        { class: "row", style: "margin-inline-start:auto;justify-content:flex-end" },
        write ? fileInput : null,
        h("div", { class: "row", style: "flex-wrap:nowrap" }, write ? importButton : null, h("button", { class: "btn", type: "button", text: tx("Export CSV"), onclick: exportCsv })),
        write ? addButton : null,
      ),
    ),
    write ? csvHint : "",
    importOut,
    h("table", { class: "stacked" }, headRow([tx("Question and answer"), tx("Updated"), ""]), tbody),
    write ? formTitle : "",
    editor ?? "",
  );
  await load().catch((err) => body.replaceChildren(notice(errorText(err), true)));
  // Opened on one answer («See the answer»): it is in the editor, in view.
  const shown = answerId && items.find((a) => a.id === answerId);
  if (shown && write) {
    edit(shown);
    formTitle.scrollIntoView({ block: "start" });
  } else if (answerId) {
    filter.value = items.find((a) => a.id === answerId)?.question.split("\n")[0] ?? "";
    draw();
  }
}

/** Opens the verified answers of a source on one answer («See the answer»); one deleted meanwhile is said. */
export async function openAnswer(sourceId, answerId) {
  const sources = await api("GET", "/sources");
  const s = sources.find((x) => x.id === sourceId);
  if (!s) return showError(tx("This answer was deleted meanwhile."));
  const list = await api("GET", `/sources/${s.id}/answers`);
  if (!list.some((a) => a.id === answerId)) return showError(tx("This answer was deleted meanwhile."));
  return answersDialog(s, { answerId });
}

/**
 * What became of a question or a reply a verified answer was written for: «Answer written on …» (a gap) or «Corrected on …»
 * (a reply), and «See the answer» for those who may read the knowledge. `w`: { sourceId, answerId, at }.
 */
export function writtenMark(w, { corrected = false } = {}) {
  return h(
    "span",
    { class: "written-mark" },
    h("span", { class: "written-text", text: corrected ? tx("Corrected on {0}", fmtDate(w.at)) : tx("Answer written on {0}", fmtDate(w.at)) }),
    allowed("config:read") ? h("button", { class: "link-btn", type: "button", text: tx("See the answer"), onclick: safely(() => openAnswer(w.sourceId, w.answerId)) }) : null,
  );
}

/**
 * Save a question and its answer as a verified answer: from an assistant reply ("Correct this
 * answer"), a question the knowledge did not cover, or one rated not helpful.
 * From a conversation (`conversationId`) the server hides what the person gave about themselves, on every save: the
 * dialog opens with it hidden already, and a save whose texts hold more of it stops once to show it.
 */
export async function verifyAnswerDialog({ question, answer = "", assistantId = null, askedIn = [], fromVisitor = false, origin = null, conversationId = null, onSaved = null }) {
  const [sources, assistantsList, suites] = await Promise.all([
    api("GET", "/sources"),
    allowed("config:write") ? api("GET", "/assistants") : [],
    allowed("config:write") ? api("GET", "/evals").then((r) => r.items).catch(() => []) : [],
  ]);
  const answerSources = sources.filter((s) => s.type === "answers");
  // A visitor's message is one question, whatever its lines (a greeting on the first): one line here, as the server
  // compares it (each line trimmed, blank and repeated lines left out).
  const lineSeen = new Set();
  let prefill = fromVisitor
    ? question
        .split(/\r?\n/)
        .map(questionText)
        .filter((l) => l && !lineSeen.has(l.toLowerCase()) && lineSeen.add(l.toLowerCase()))
        .join(" ")
    : question;
  /** What the server hid or could not check so far, and the texts it last answered for: sent again unchanged, they are not checked twice. */
  const checks = [];
  let checked = null;
  /** The two texts as they would be saved, what the person gave about themselves hidden. */
  const hideIn = (texts) => api("POST", `/conversations/${conversationId}/without-visitor-data`, { texts, ...(fromVisitor ? { fromVisitor } : {}) });
  if (conversationId) {
    const opened = await hideIn([prefill, answer]);
    [prefill, answer] = opened.texts.map(maskedText);
    checks.push(opened);
  }
  // An answer a source has for the question: one of its lines is the whole first line here, masked words, case and
  // spacing aside.
  const sameKey = (line) => questionKey(maskedText(line));
  const findIn = (list, text) => {
    const key = sameKey(firstQuestion(text));
    return key ? list.find((x) => x.question.split("\n").some((l) => sameKey(l) === key)) : undefined;
  };
  // A question a source already answers opens on that source with its answer, so a correction saved before is edited,
  // never replaced unseen by the assistant's reply.
  const lists = new Map(await Promise.all(answerSources.map(async (s) => [s.id, await api("GET", `/sources/${s.id}/answers`).catch(() => [])])));
  const found = answerSources.map((s) => ({ sourceId: s.id, a: findIn(lists.get(s.id), prefill) })).find((x) => x.a);
  const pick = h(
    "select",
    {},
    answerSources.map((s) => h("option", { value: s.id, text: s.name, selected: s.id === found?.sourceId })),
    h("option", { value: "", text: tx("New: {0}", tx("Verified answers")) }),
  );
  const f = {
    question: h("textarea", { name: "question", value: prefill, rows: 2, required: true, maxlength: MAX_QUESTION, dir: "auto" }),
    answer: h("textarea", { name: "answer", value: found?.a.answer ?? answer, rows: 8, required: true, maxlength: MAX_ANSWER, dir: "auto" }),
  };
  // The answer whose text the dialog shows, and that text while it is not edited.
  let shown = found?.a ?? null;
  let filled = f.answer.value;
  // A person's words stay marked until the first line is rewritten: not offered as a suggested question until then.
  const asked = firstQuestion(prefill);
  const visitorsWords = (q) => fromVisitor && firstQuestion(q) === asked;
  const stillAsked = () => visitorsWords(f.question.value);
  const visitorMark = h("span", { class: "visitor-words", role: "status" });
  const showMark = () => (visitorMark.textContent = stillAsked() ? VISITOR_WORDS() : "");
  f.question.addEventListener("input", showMark);
  showMark();
  // Assistants that should use the answer: the ones already reading the source, plus this
  // conversation's assistant (or every assistant, for a new source with no conversation behind it).
  // Each with its tick box; one that already reads the source says so under its name, as the box cannot be changed.
  const useIn = assistantsList.map((a) => {
    const box = h("input", { type: "checkbox", value: a.id });
    const reason = h("span");
    const el = check(box, a.name, reason);
    return { a, box, reason, el, hint: el.querySelector(".check-hint") };
  });
  /**
   * The answer saved by an earlier try of this dialog, so trying again after a later step failed, or after a save that
   * could not be marked as written for the reply or the gap, updates it; `made`: that try made it (else it added the
   * question to an answer the source had). `caseIn`: the test set the question was added to, once.
   */
  let savedAnswer = null;
  let made = false;
  let caseIn = null;
  /**
   * Per answer, the revision this dialog first read it at: each try reads the answer again (to merge its question lines),
   * but only a save that went through, or Save anyway, moves this on, so a save made meanwhile is asked about every time.
   */
  const seen = new Map();
  if (shown) seen.set(shown.id, { revision: shown.revision });
  // Another source: its answer to the question and that answer's text, unless the text here was edited.
  pick.addEventListener("change", () => {
    shown = findIn(lists.get(pick.value) ?? [], f.question.value) ?? null;
    if (shown && !seen.has(shown.id)) seen.set(shown.id, { revision: shown.revision });
    if (f.answer.value === filled) f.answer.value = filled = shown?.answer ?? answer;
    showChecks();
  });
  const syncUse = () => {
    for (const { a, box, reason, hint } of useIn) {
      const reads = pick.value && a.sourceIds.includes(pick.value);
      box.disabled = !!reads;
      // A gap's question: the assistants it was asked in are offered first (`askedIn`), so it is answered there.
      box.checked = reads || (assistantId ? a.id === assistantId : askedIn.length ? askedIn.includes(a.id) : !pick.value);
      reason.textContent = reads ? tx("Already reads this source.") : "";
      hint.hidden = !reads;
    }
  };
  pick.addEventListener("change", syncUse);
  syncUse();
  const evalPick = suites.length
    ? h("select", {}, h("option", { value: "", text: tx("No") }), suites.map((x) => h("option", { value: x.id, text: x.name })))
    : null;
  // What is hidden, and what of the conversation could not be checked: seen before saving.
  const hiddenLine = h("p", { class: "hidden-data", role: "status", tabindex: "-1" });
  const uncheckedLine = h("div");
  /** The answer whose question lines a stopped save put in the field with those typed, joined once; `asked`: the first of these, as shown there. */
  let joined = null;
  /** A save stopped to show what it would hide. */
  let stopped = false;
  const showChecks = () => {
    // What the texts hold now, whichever check or save hid it: a detail hidden earlier may have been taken out since.
    const texts = `${f.question.value}\n${f.answer.value}`;
    const kinds = Object.keys(MARKER).filter((k) => texts.includes(maskedText(MARKER[k])));
    const line = [
      kinds.length ? tx("Personal data: {0}. It stays hidden when saved.", listed(kinds.map((k) => maskedText(MARKER[k]).slice(1, -1)))) : "",
      checks.at(-1)?.everyDetail ? tx("Too many to compare: check what is hidden and the numbers left.") : "",
      stopped ? tx("Not saved yet: check the texts, then save.") : "",
    ].filter(Boolean).join(LANG.startsWith("zh") ? "" : " ");
    // Written only when it changes: it is read out.
    if (hiddenLine.textContent !== line) hiddenLine.textContent = line;
    hiddenLine.hidden = !line;
    const left = [
      checks.some((c) => c.partial) ? tx("part of the conversation, which is too long") : "",
      checks.some((c) => c.unchecked.includes("images")) ? tx("the pictures sent") : "",
      checks.some((c) => c.unchecked.includes("actions")) ? tx("the results of the assistant's actions") : "",
    ].filter(Boolean);
    uncheckedLine.replaceChildren(...(left.length ? [h("p", { class: "notice warn", role: "note", text: tx("Not checked: {0}. Check e-mails and numbers too.", listed(left)) })] : []));
    uncheckedLine.hidden = !left.length;
  };
  showChecks();
  for (const text of [f.question, f.answer]) text.addEventListener("input", showChecks);
  /** Saved, but a later step failed: the answer, until a save finishes it; closed as it is, the page still learns of it. */
  let unfinished = null;
  /** What is not done yet of an answer saved, in words. */
  const notDone = (done) => {
    const left = !done ? [] : [
      ...useIn.filter(({ a, box }) => box.checked && !a.sourceIds.includes(done.sourceId)).map(({ a }) => tx("used by {0}", a.name)),
      ...(evalPick?.value && caseIn !== evalPick.value ? [tx("added to the test set {0}", evalPick.selectedOptions[0].textContent)] : []),
    ];
    return left.length ? [h("div", { class: "notice warn", role: "alert", text: tx("The answer is saved, but it is not yet {0}. Save again to finish.", listed(left)) })] : [];
  };
  const msg = h("div");
  const dlg = modal(
    tx("Save as verified answer"),
    h(
      "form",
      {
        onsubmit: (e) => busySubmit(e, async () => {
          // What was submitted, even if the fields change while the requests below run.
          const question = inMarkers(f.question.value);
          const answer = inMarkers(f.answer.value);
          /** The answer this try saved, and in which source: what a later step's failure leaves undone is said. */
          let savedNow = null;
          try {
            // Where the other answer is: the source this dialog saves in.
            let where = pick.selectedOptions[0]?.textContent ?? "";
            // A question the source already answers (in any of its wordings) gets its answer replaced, not a second one;
            // after a failed later step, trying again updates the answer saved the first time.
            const again = pick.value && savedAnswer?.sourceId === pick.value ? savedAnswer : null;
            const list = again || !pick.value ? [] : await api("GET", `/sources/${pick.value}/answers`);
            const before = joined?.sourceId === pick.value ? joined : null;
            const existing = again ?? list.find((x) => x.id === before?.id) ?? findIn(list, question);
            // One whose text the dialog did not show (saved meanwhile, or found by a question rewritten here) is replaced
            // only once the person agrees, its text in view.
            if (existing && !again && existing.id !== shown?.id && existing.answer.trim() !== answer.trim()) {
              await loadMarkdown();
              const details = h("p", { class: "small clamp", dir: "auto", text: plainAnswer(existing.answer) });
              if (!(await confirmAction(ask(tx("Replace the answer this question already has? It is in “{0}”: yours takes its place."), where), tx("Replace"), { details }))) {
                msg.replaceChildren(h("div", { class: "notice warn", role: "status", text: tx("Not saved: the answer the question already has stays as it is.") }));
                msg.scrollIntoView({ block: "center" });
                return;
              }
              shown = existing;
            }
            if (existing && !seen.has(existing.id)) seen.set(existing.id, { revision: existing.revision });
            // The one an earlier try made is saved as written now, its first line and mark too.
            const own = !!again && made;
            // The question asked, for the test case: still a line of the field, or else the field's first.
            const askedNow = before && questionLines(question).includes(before.asked) ? before.asked : firstQuestion(question);
            const merged = existing && !own && existing.id !== before?.id ? mergeLines(existing.question, question) : question;
            if (merged.length > 2000) throw new Error(tx("The question lines are too long together ({0} of 2000 characters): remove some.", merged.length));
            if (conversationId && !(checked?.[0] === merged && checked[1] === answer)) {
              // Typed since, an answer saved before, or something the person gave meanwhile: what would be hidden is
              // shown first, and saved the next time.
              const now = await hideIn([merged, answer]);
              const more =
                now.masked.length ||
                (now.partial && !checks.some((c) => c.partial)) ||
                (now.everyDetail && !checks.at(-1)?.everyDetail) ||
                now.unchecked.some((u) => !checks.some((c) => c.unchecked.includes(u)));
              checked = now.texts;
              checks.push(now);
              if (more) {
                if (existing && !own) joined = { sourceId: pick.value, id: existing.id, asked: lineAs(merged, now.texts[0], askedNow) };
                [f.question.value, f.answer.value] = now.texts.map(maskedText);
                showMark();
                msg.replaceChildren(...notDone(unfinished));
                stopped = true;
                showChecks();
                hiddenLine.focus();
                hiddenLine.scrollIntoView({ block: "center" });
                return;
              }
            }
            stopped = false;
            showChecks();
            if (!pick.value) {
              // Selected at once, so trying again after a later step failed reuses it.
              const created = await api("POST", "/sources", { name: tx("Verified answers"), type: "answers", url: null, access: ["public"], maxPages: 1 });
              pick.prepend(h("option", { value: created.id, text: created.name }));
              pick.value = created.id;
            }
            const sourceId = pick.value;
            where = pick.selectedOptions[0]?.textContent ?? "";
            // A question copied from a visitor is masked by the server: roles that only read configuration see answers.
            // Added to an answer the source has: its first line stays, and so does its mark.
            const mark = fromVisitor && (own || !existing) ? { questionFromVisitor: visitorsWords(maskedText(question)) } : {};
            // Saved over the answer as this dialog first read it: one saved since is asked about first (see savedMeanwhile).
            // What it is written for (a reply, a gap), so Insights and the conversation say it is done.
            const sent = { ...(existing ? { id: existing.id } : {}), question: merged, answer, ...(fromVisitor ? { fromVisitor } : {}), ...mark, ...(origin ? { origin } : {}), ...(conversationId ? { conversationId } : {}) };
            const saved = await savedMeanwhile("PUT", `/sources/${sourceId}/answers`, sent, existing ? seen.get(existing.id) : null, {
              ask: ask(tx("Someone else saved this verified answer meanwhile. Replace their answer with yours? To see theirs, open Knowledge and choose Answers on the source “{0}”."), where),
              notSaved: tx("Not saved. To see their answer, open Knowledge and choose Answers on the source “{0}”.", where),
            }, msg);
            if (!saved) return;
            if (!again) made = !existing;
            savedAnswer = saved;
            savedNow = { saved, sourceId };
            // The person gave something more after the check: the texts as saved take the place of those shown, also when
            // a later step fails.
            const moreHidden = !!conversationId && maskedIn(saved.question) + maskedIn(saved.answer) > maskedIn(merged) + maskedIn(answer);
            if (moreHidden) {
              checked = [saved.question, saved.answer];
              [f.question.value, f.answer.value] = checked.map(maskedText);
              showMark();
              showChecks();
            }
            for (const { a, box } of useIn) {
              if (box.checked && !a.sourceIds.includes(sourceId)) {
                // Added on the server, so changes others made to the assistant meanwhile stay.
                a.sourceIds = (await api("POST", `/assistants/${a.id}/sources`, { sourceId, changeNote: tx("Added verified answers") })).sourceIds;
              }
            }
            if (evalPick?.value && caseIn !== evalPick.value) {
              // The visitor's wording as the question; the saved answer's document as the source to cite.
              await api("POST", `/evals/${evalPick.value}/cases`, { cases: [{ question: askedNow, expectedAnswer: answer.trim(), expectedSources: [saved.documentId], ...(fromVisitor ? { fromVisitor } : {}), ...(conversationId ? { conversationId } : {}) }] });
              caseIn = evalPick.value;
            }
            unfinished = null;
            savedForm?.();
            const at = clock(new Date(saved.updatedAt));
            if (saved.origin?.linked === false) {
              // Saved, but not marked as written for the reply or the gap: the dialog stays, and Save sends the same
              // answer again (savedAnswer), which marks it.
              msg.replaceChildren(h("div", { class: "notice warn", role: "alert", text: tx("Verified answer saved at {0}, but it could not be marked as written for this question: save it again to mark it.", at) }));
              // Whole, above the buttons that stay at the dialog's bottom edge (a phone).
              msg.scrollIntoView({ block: "center" });
              return;
            }
            if (moreHidden) {
              unfinished = savedNow;
              msg.replaceChildren(h("div", { class: "notice warn", role: "alert", text: tx("Verified answer saved at {0} with more personal data hidden: these are the texts as saved.", at) }));
              msg.scrollIntoView({ block: "center" });
              return;
            }
            dlg.close();
            // Saved answers are used at once (the server indexes them with the save, no cache): said with the time, and
            // whether the assistants concerned read it: the one that gave the reply corrected, else those the question
            // was asked in. Without the assistants list (a role that cannot read it) the server says it for a reply.
            const known = useIn.length > 0;
            const concerned = assistantId ? [assistantId] : askedIn;
            const using = useIn.filter(({ a }) => a.sourceIds.includes(sourceId));
            const reads = (id) => useIn.some(({ a }) => a.id === id && a.sourceIds.includes(sourceId));
            const leftIds = known ? concerned.filter((id) => !reads(id)) : [];
            const left = useIn.filter(({ a }) => leftIds.includes(a.id)).map(({ a }) => a.name);
            const written = { sourceId, answerId: saved.id, at: saved.updatedAt };
            const see = { label: tx("See the answer"), run: () => openAnswer(sourceId, saved.id).catch(showError) };
            // `inUse`: every assistant concerned reads it; null when this console cannot tell (the page asks the server).
            const inUse = known ? (concerned.length ? !leftIds.length : using.length > 0) : (saved.origin?.corrected ?? null);
            if (!known && inUse === false) toast(tx("Verified answer saved at {0}, but the assistant that gave this reply does not read “{1}”: an admin can add it to that assistant's knowledge.", at, where), { tone: "warn", action: see });
            else if (!known) toast(tx("Verified answer saved at {0}: in use from the next question wherever “{1}” is read.", at, where), { action: see });
            else if (!using.length) toast(tx("Verified answer saved at {0}, but no assistant reads “{1}” yet: add it to an assistant's knowledge.", at, where), { tone: "warn", action: see });
            else if (left.length) toast(tx("Verified answer saved at {0}, but {1} does not read “{2}” yet: the question asked there stays open.", at, new Intl.ListFormat(LANG, { type: "conjunction" }).format(left), where), { tone: "warn", action: see });
            else toast(tx("Verified answer saved at {0}: in use from the next question.", at), { action: see });
            onSaved?.(written, { inUse });
          } catch (err) {
            const left = notDone(savedNow ?? unfinished);
            if (left.length) unfinished = savedNow ?? unfinished;
            // The answer is saved: only what is changed from now on is not.
            if (savedNow) savedForm?.();
            msg.replaceChildren(
              ...left,
              errorNotice(err, dlg.querySelector("form")),
            );
          }
        }),
      },
      // What the answer says first; where it is kept and checked after.
      field(tx("Question"), f.question, [tx("One question per line: the first is shown, the others are more ways people ask it."), visitorMark]),
      field(tx("Answer"), f.answer, tx("As the assistant should give it. You can use bold, lists and links.")),
      conversationId
        ? h(
            "div",
            { class: "personal-data" },
            hiddenLine,
            uncheckedLine,
            helpLine(tx("Read the texts before saving: names, addresses and ID numbers are not hidden."), tx("E-mails, phone numbers, tax codes, IBANs, VAT and card numbers given in the conversation are hidden. Your organization's public contacts stay. To keep a number only your team gave, add the answer in Knowledge, or put the number among the contacts of the assistant or of the group.")),
          )
        : null,
      row(field(tx("Save in"), pick), evalPick ? field(tx("Also add to a test set"), evalPick, tx("Checks on every run that the assistant still gives this answer.")) : null),
      useIn.length ? h("fieldset", { class: "box" }, h("legend", { text: tx("Used by") }), useIn.map(({ el }) => el)) : null,
      formActions(h("button", { class: "btn primary", type: "submit", text: tx("Save") }), { msg }),
    ),
    { wide: true },
  );
  const form = dlg.querySelector("form");
  const guarded = guardUnsaved(form);
  const cancel = form.querySelector(".form-actions .btn:not(.primary)");
  /** Saved and still open: with nothing changed since, there is nothing to cancel. */
  const nameCancel = () => (cancel.textContent = savedAnswer && !form.dataset.dirty ? tx("Close") : tx("Cancel"));
  // After the guard's own listeners, which say whether something changed.
  for (const type of ["input", "change"]) form.addEventListener(type, nameCancel);
  const savedForm = () => {
    guarded();
    nameCancel();
  };
  dlg.addEventListener("close", () => {
    if (!unfinished) return;
    const { saved, sourceId } = unfinished;
    const reads = (id) => useIn.some(({ a }) => a.id === id && a.sourceIds.includes(sourceId));
    const concerned = assistantId ? [assistantId] : askedIn;
    onSaved?.({ sourceId, answerId: saved.id, at: saved.updatedAt }, { inUse: useIn.length ? (concerned.length ? concerned.every(reads) : useIn.some(({ a }) => reads(a.id))) : (saved.origin?.corrected ?? null) });
  });
}

/** Question lines of both texts, each once (ignoring case), in order. */
function mergeLines(a, b) {
  const seen = new Set();
  return `${a}\n${b}`
    .split("\n")
    .map(questionText)
    .filter((l) => l && !seen.has(questionKey(l)) && seen.add(questionKey(l)))
    .join("\n");
}

/** An assistant's answer without text whose run (its trace) handed the conversation to a person: the visitor saw only the handoff message. */
export const handedOver = (m, trace) => m.role === "assistant" && !m.author && m.status === "complete" && !m.content.trim() && !!trace?.handoff;

/** The assistant offered the visitor a person (the card with Yes and No, 1.0.47): not an answer. */
export const offeredPerson = (m) => m.role === "assistant" && !m.author && !!m.handoffProposed;

/**
 * "Correct this answer" for an assistant reply, with the question before it. None for a line no run wrote (a fixed line
 * such as «I passed your request on…», or one stored before 1.0.42), for one that only handed over (its run's trace),
 * nor for an offer of a person: none of them answers the question.
 */
export function correctButton(msgs, i, assistantId, trace, corrections = []) {
  const m = msgs[i];
  // A reply a verified answer was saved for since (1.0.55): it says so, for everyone who reads the conversation.
  const done = corrections.find((x) => x.messageId === m.id);
  if (done) return writtenMark(done, { corrected: true });
  if (m.role !== "assistant" || m.author || !m.runId || m.status !== "complete" || handedOver(m, trace) || offeredPerson(m) || !allowed("knowledge:write")) return null;
  const question = msgs.slice(0, i).reverse().find((x) => x.role === "user")?.content ?? "";
  const button = h("button", {
    class: "btn small",
    type: "button",
    text: tx("Correct this answer"),
    title: tx("Save the right answer as a verified answer: assistants will follow it next time."),
    // A reply that found no knowledge is no starting point for the right answer. Once saved, the button gives way to
    // the mark the conversation shows from then on.
    onclick: safely(() =>
      verifyAnswerDialog({
        question: maskedText(question),
        answer: m.citations.length ? withoutCitations(m.content) : "",
        assistantId,
        fromVisitor: true,
        origin: { messageId: m.id },
        conversationId: m.conversationId,
        // Marked only once the reply's assistant reads the answer (the dialog's toast says why not).
        onSaved: (w, { inUse }) => inUse && slot.replaceChildren(writtenMark(w, { corrected: true })),
      }),
    ),
  });
  const slot = h("span", { class: "correct-slot" }, button);
  return slot;
}

// ------------------------------------------------------------------ CSV files
const NOT_TEXT = () => tx("This is not a text file. Save the spreadsheet as \"CSV UTF-8\" and import that file.");

/**
 * The text of a file picked for import. Spreadsheet and other binary files are refused with a message
 * that says what to do; UTF-16 files (Excel's "Unicode text") and Windows-1252 files (older "CSV" saves) are read too.
 */
async function readTextFile(file) {
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (!bytes.length) throw new Error(tx("The file is empty."));
  const starts = (...sig) => sig.every((b, i) => bytes[i] === b);
  // .xlsx and .ods files are ZIP archives; old .xls files are OLE documents.
  if (starts(0x50, 0x4b, 0x03, 0x04) || starts(0xd0, 0xcf, 0x11, 0xe0)) {
    throw new Error(tx("This looks like an Excel file, not a CSV file. Save it as \"CSV UTF-8\" (in Excel: File \u2192 Save as) and import that file."));
  }
  let text;
  if (starts(0xff, 0xfe)) text = new TextDecoder("utf-16le").decode(bytes);
  else if (starts(0xfe, 0xff)) text = new TextDecoder("utf-16be").decode(bytes);
  else {
    if (bytes.includes(0)) throw new Error(NOT_TEXT());
    try {
      text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    } catch {
      text = new TextDecoder("windows-1252").decode(bytes);
    }
  }
  // Text has few control characters; a file that is mostly made of them is something else.
  const sample = text.slice(0, 20000);
  let odd = 0;
  for (let i = 0; i < sample.length; i++) {
    const c = sample.charCodeAt(i);
    if ((c < 32 && c !== 9 && c !== 10 && c !== 13) || c === 127 || c === 0xfffd) odd++;
  }
  if (odd > sample.length * 0.02) throw new Error(NOT_TEXT());
  return text.replace(/^\uFEFF/, "");
}

/** Rows of a CSV or TSV file; quoted cells may hold separators, quotes and line breaks. The separator is guessed from the first line. */
function parseDelimited(text) {
  // Count candidate separators in the first record, outside quoted cells (which may hold any of them).
  const counts = { "\t": 0, ";": 0, ",": 0, "|": 0 };
  for (let i = 0, quoted = false; i < text.length; i++) {
    const ch = text[i];
    if (ch === '"') quoted = !quoted;
    else if (!quoted && (ch === "\n" || ch === "\r")) break;
    else if (!quoted && ch in counts) counts[ch]++;
  }
  const [sep, most] = Object.entries(counts).sort((a, b) => b[1] - a[1])[0];
  return parseRows(text, most ? sep : ",");
}

/**
 * Records with their place in the file: `row` as a spreadsheet numbers it (the first row is 1) and `line`,
 * the line of the file it starts on (later than the row when cells above hold line breaks). Empty rows are left out.
 */
function parseRows(text, sep) {
  const rows = [];
  let cells = [];
  let cell = "";
  let quoted = false;
  let line = 1;
  let start = 1;
  const end = () => {
    cells.push(cell);
    rows.push({ cells, row: rows.length + 1, line: start });
    cells = [];
    cell = "";
  };
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch !== '"') {
        cell += ch;
        if (ch === "\n" || (ch === "\r" && text[i + 1] !== "\n")) line++;
      } else if (text[i + 1] === '"') {
        cell += '"';
        i++;
      } else quoted = false;
    } else if (ch === '"' && cell === "") quoted = true;
    else if (ch === sep) {
      cells.push(cell);
      cell = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      end();
      start = ++line;
    } else cell += ch;
  }
  if (cell || cells.length) end();
  // A quote that is never closed swallows the rest of the file into one cell.
  if (quoted && rows.length) rows.at(-1).unclosed = true;
  return rows.filter((r) => r.cells.some((c) => c.trim()));
}

/** Words of a first row that names the columns (any case, any language of the console and a few more). */
const HEADER_QUESTION = /^(q|d|questions?|domand[ae]|quesit[oi]|preguntas?|fragen?|perguntas?|问题|問題|提问)$/;
const HEADER_ANSWER = /^(a|r|answers?|rispost[ae]|respuestas?|antworten?|respostas?|答案|回答|答复)$/;
const headerWord = (c) => (c ?? "").trim().toLowerCase().replace(/^["'*#\s]+|["'*:\s]+$/g, "");
/** "Question;Answer", "Domanda,Risposta", "Q;A"… A single letter counts only with its pair. */
function isHeader(cells) {
  const q = headerWord(cells[0]);
  const a = headerWord(cells[1]);
  return HEADER_QUESTION.test(q) && (HEADER_ANSWER.test(a) || q.length > 1);
}

/** A cell as written by csvFile: the apostrophe that kept a formula-like text as text is removed. */
const cellText = (c) => {
  const s = (c ?? "").replace(/\r\n?/g, "\n").trim();
  return /^'[=+\-@\t\r]/.test(s) ? s.slice(1).trim() : s;
};

/**
 * Question and answer pairs from spreadsheet rows (a first row naming the columns is skipped), and the rows
 * that cannot be imported, each with the reason in words.
 */
function answerRows(records) {
  const ok = [];
  const skipped = [];
  records.forEach((r, i) => {
    if (i === 0 && isHeader(r.cells)) return;
    const question = cellText(r.cells[0]);
    const answer = cellText(r.cells[1]);
    const why = r.unclosed
      ? tx("a quotation mark is not closed, so the rest of the file was read as one cell")
      : !question
        ? tx("no question")
        : !answer
          ? tx("no answer")
          : question.length > MAX_QUESTION
            ? tx("the question is too long ({0} of {1} characters)", fmtNumber(question.length), fmtNumber(MAX_QUESTION))
            : answer.length > MAX_ANSWER
              ? tx("the answer is too long ({0} of {1} characters)", fmtNumber(answer.length), fmtNumber(MAX_ANSWER))
              : null;
    if (why) skipped.push({ row: r.row, line: r.line, why });
    else ok.push({ question, answer, row: r.row, line: r.line });
  });
  return { ok, skipped };
}

/** Why the server left a row out of an import (`errors[].code`). */
const ROW_PROBLEMS = {
  question_missing: () => tx("no question"),
  answer_missing: () => tx("no answer"),
  question_too_long: () => tx("the question is too long"),
  answer_too_long: () => tx("the answer is too long"),
};

/** A failed import request whose errors name rows of the batch ("items.3.answer", or `details.index`): the rows, in words. */
function rowsError(err, batch) {
  const rowAt = (i) => (i !== undefined && i !== null && batch[Number(i)] ? batch[Number(i)] : null);
  const indexIn = (d) => /^items\.(\d+)/.exec(d?.path ?? "")?.[1];
  let rows = [];
  if (err.code === "file_binary") {
    // The first row with characters that are not text.
    const row = rowAt(Array.isArray(err.details) ? indexIn(err.details[0]) : err.details?.index);
    if (row) rows = [{ ...row, why: tx("it holds characters that are not text") }];
  } else if (Array.isArray(err.details)) {
    rows = err.details.flatMap((d) => {
      const row = rowAt(indexIn(d));
      return row ? [{ ...row, why: d.message ?? "" }] : [];
    });
  }
  if (rows.length) err.rows = rows;
  return err;
}

/** Where a row is: its spreadsheet row, and the line of the file when that differs. */
const rowPlace = (r) => (r.row === null ? (r.line ? tx("Line {0} of the file", fmtNumber(r.line)) : tx("A row")) : r.row === r.line ? tx("Row {0}", fmtNumber(r.row)) : tx("Row {0} (line {1} of the file)", fmtNumber(r.row), fmtNumber(r.line)));

/** The rows left out of an import, with the reason; the first 50 are listed. */
function skippedList(rows) {
  if (!rows.length) return null;
  const shown = rows.slice(0, 50);
  return h(
    "div",
    { class: "notice warn skipped" },
    h("p", { text: plural(rows.length, tx("{0} row was not imported:", fmtNumber(rows.length)), tx("{0} rows were not imported:", fmtNumber(rows.length))) }),
    h("ul", {}, shown.map((r) => h("li", { text: `${rowPlace(r)}: ${r.why}` }))),
    rows.length > shown.length ? h("p", { text: tx("…and {0} more.", fmtNumber(rows.length - shown.length)) }) : null,
  );
}

/** The list separator spreadsheet apps expect in the console's language: ";" where the decimal mark is a comma (Italian Excel), "," elsewhere. */
export function csvSeparator() {
  const decimal = new Intl.NumberFormat(LANG).formatToParts(1.5).find((p) => p.type === "decimal")?.value;
  return decimal === "," ? ";" : ",";
}

/**
 * A CSV file for spreadsheet apps: a byte order mark (read as UTF-8), the language's separator, every cell
 * quoted, and cells that start like a formula (= + - @, tab, carriage return) kept as text with a leading apostrophe.
 */
export function csvFile(rows) {
  const sep = csvSeparator();
  const cell = (c) => {
    const s = String(c ?? "");
    return `"${(/^[=+\-@\t\r]/.test(s) ? `'${s}` : s).replace(/"/g, '""')}"`;
  };
  return `\uFEFF${rows.map((r) => r.map(cell).join(sep)).join("\r\n")}\r\n`;
}

