// ------------------------------------------------------------------ verified answers
import { allowed } from "../lib/auth.js";
import { LANG, plural, tx } from "../lib/i18n.js";
import { api, busy, busySubmit, confirmAction, deleteItem, errorNotice, errorText, field, fmtDate, fmtNumber, guardUnsaved, h, headRow, maskedText, modal, notice, present, safely, savedMeanwhile, showError, formActions, ask } from "../lib/ui.js";
import { route } from "../lib/nav.js";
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
/** An assistant reply as a starting point for a verified answer: without its [n] citation marks. */
export const withoutCitations = (text) => text.replace(/ ?\[\d{1,2}\]/g, "").trim();

/** The verified answers of one source: filter, add, edit, delete, import and export as CSV. */
export async function answersDialog(s) {
  const body = h("div", {}, h("p", { class: "muted", text: tx("Loading…") }));
  const dlg = modal(tx("{0} · verified answers", s.name), body, { wide: true });
  // Read-only roles see the answers and can export them, nothing more.
  const write = allowed("knowledge:write");
  dlg.addEventListener("close", () => route());
  let items = [];
  let editing = null;
  // The revision of the answer being edited, as read: a save over a newer one is asked about first (see savedMeanwhile).
  let rev = null;
  // Counts the drafts opened in the editor, so a save that ends late only touches the draft it saved.
  let session = 0;
  const f = {
    question: h("textarea", { name: "question", required: true, rows: 2, maxlength: MAX_QUESTION, dir: "auto", placeholder: tx("How do I reset my password?") }),
    answer: h("textarea", { name: "answer", required: true, rows: 6, maxlength: MAX_ANSWER, dir: "auto", placeholder: tx("The answer, as the assistant should give it. Markdown is fine.") }),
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
    showMark();
    formTitle.textContent = a ? tx("Edit answer") : tx("Add an answer");
    cancel.hidden = !a;
    msg.replaceChildren();
    clean();
    if (a) f.question.focus();
  };
  const filter = h("input", { type: "search", placeholder: tx("Filter"), "aria-label": tx("Filter"), oninput: () => draw() });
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
          {},
          h(
            "td",
            { "data-label": tx("Question and answer") },
            h("strong", { class: "clamp", dir: "auto", title: main, text: main }),
            a.questionFromVisitor ? h("span", { class: "badge warn", text: tx("A person's words") }) : null,
            more.length ? h("div", { class: "small muted", dir: "auto", text: tx("Also asked as: {0}", more.join(" · ")) }) : null,
            h("div", { class: "small clamp", dir: "auto", title: a.answer.slice(0, 1000), text: a.answer }),
          ),
          h("td", { class: "small muted", "data-label": tx("Updated"), text: `${fmtDate(a.updatedAt)}${a.updatedBy ? ` · ${a.updatedBy}` : ""}` }),
          h(
            "td",
            { class: "row" },
            write ? h("button", { class: "btn", type: "button", text: tx("Edit"), onclick: () => edit(a) }) : null,
            write ? h("button", {
              class: "btn danger",
              type: "button",
              text: tx("Delete"),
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
    items = await api("GET", `/sources/${s.id}/answers`);
    draw();
  };
  const fileInput = h("input", { type: "file", accept: ".csv,.tsv,.txt,text/csv", hidden: true });
  const csvHint = h("p", { id: `csv-hint-${s.id}`, class: "muted small", style: "margin:0 0 8px", text: tx("Two columns: question and answer. More ways to ask a question go on extra lines of its cell. A row with a question that already exists replaces its answer.") });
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
            else if (!target && session === opened) {
              // A new answer's draft changed during the save: keep the text, and save further changes to that answer.
              editing = saved;
              rev = { revision: saved.revision };
              formTitle.textContent = tx("Edit answer");
              cancel.hidden = false;
            }
            await load();
            msg.replaceChildren(notice(tx("Saved.")));
          } catch (err) {
            msg.replaceChildren(errorNotice(err, editor));
          }
        }),
    },
    field(tx("Question"), f.question, [tx("One question per line: the first is shown, the others are more ways people ask it."), visitorMark]),
    field(tx("Answer"), f.answer),
    msg,
    h("div", { class: "row" }, save, cancel),
  );
  // Closing the dialog with an answer typed but not saved asks first.
  const clean = editor ? guardUnsaved(editor) : () => {};
  // Read-only roles get no import hint, form title or form: "" there, since replaceChildren writes null as "null".
  body.replaceChildren(
    h("p", { class: "muted small", text: tx("Questions with the answer your team checked. When a person's question matches one of them, assistants that read this source answer from it and follow it over other sources. Add other ways people ask as extra lines of the question; with an embedding model, differently worded questions match too.") }),
    h(
      "div",
      { class: "row toolbar", style: "margin-bottom:8px" },
      filter,
      count,
      h("span", { style: "flex:1" }),
      write ? fileInput : null,
      write ? importButton : null,
      h("button", { class: "btn", type: "button", text: tx("Export CSV"), onclick: exportCsv }),
    ),
    write ? csvHint : "",
    importOut,
    h("table", { class: "stacked" }, headRow([tx("Question and answer"), tx("Updated"), ""]), tbody),
    write ? formTitle : "",
    editor ?? "",
  );
  await load().catch((err) => body.replaceChildren(notice(errorText(err), true)));
}

/**
 * Save a question and its answer as a verified answer: from an assistant reply ("Correct this
 * answer"), a question the knowledge did not cover, or one rated not helpful.
 *
 * A question the source already answers starts from its saved answer, and the dialog says so: saving replaces it, and
 * nobody replaces what they did not see. From a visitor's conversation (`conversationId`), what the visitor wrote about
 * themselves (an e-mail address, a phone number…) is hidden in the question and the answer before anything is saved,
 * and the dialog says what was hidden, and when the conversation was too long to read in full or the assistant read
 * pictures or results of actions, which cannot be compared; the server hides it again on saving. A save that fails after the answer is saved
 * says what is not done yet; saving again finishes it without saving anything twice.
 */
export async function verifyAnswerDialog({ question, answer = "", assistantId = null, fromVisitor = false, conversationId = null }) {
  const withoutVisitorData = (texts) => api("POST", `/conversations/${conversationId}/without-visitor-data`, { texts });
  const [sources, assistantsList, suites, shown] = await Promise.all([
    api("GET", "/sources"),
    allowed("config:write") ? api("GET", "/assistants") : [],
    allowed("config:write") ? api("GET", "/evals").then((r) => r.items).catch(() => []) : [],
    conversationId ? withoutVisitorData([question, answer]) : null,
  ]);
  // What the visitor wrote about themselves, hidden before the fields are shown.
  if (shown) [question, answer] = shown.texts.map(maskedText);
  const hidden = new Set(shown?.masked ?? []);
  // More details than the server compares: every one was hidden, whoever wrote it.
  let everyDetail = Boolean(shown?.everyDetail);
  const answerSources = sources.filter((s) => s.type === "answers");
  const pick = h(
    "select",
    {},
    answerSources.map((s) => h("option", { value: s.id, text: s.name })),
    h("option", { value: "", text: tx("New: {0}", tx("Verified answers")) }),
  );
  const f = {
    question: h("textarea", { name: "question", value: question, rows: 2, required: true, maxlength: MAX_QUESTION, dir: "auto" }),
    answer: h("textarea", { name: "answer", value: answer, rows: 8, required: true, maxlength: MAX_ANSWER, dir: "auto", placeholder: tx("The answer, as the assistant should give it. Markdown is fine.") }),
  };
  // A person's words stay marked until the first line is rewritten: not offered as a suggested question until then.
  const asked = firstQuestion(question);
  const visitorsWords = (q) => fromVisitor && firstQuestion(q) === asked;
  const stillAsked = () => visitorsWords(f.question.value);
  const visitorMark = h("span", { class: "visitor-words", role: "status" });
  const showMark = () => (visitorMark.textContent = stillAsked() ? VISITOR_WORDS() : "");
  f.question.addEventListener("input", showMark);
  showMark();
  const hiddenNote = h("p", { class: "small", role: "status", tabindex: "-1" });
  const showHidden = () => {
    hiddenNote.hidden = !hidden.size;
    const names = new Intl.ListFormat(LANG, { type: "conjunction" }).format([...hidden].map((k) => maskedText(MARKER[k])));
    // A tax code or a card number is hidden whoever wrote it (a picture the assistant read, say), and so is every detail
    // of texts that hold many: no reason given.
    hiddenNote.textContent = everyDetail || hidden.has("taxId") || hidden.has("card")
      ? tx("Hidden: {0}. It stays hidden when saved.", names)
      : tx("Hidden because the visitor wrote it about themselves: {0}. It stays hidden when saved.", names);
  };
  showHidden();
  // Names and postal addresses are not recognised: the person checks them.
  const checkNote = conversationId ? h("p", { class: "small muted", text: tx("Only e-mails, phone numbers, tax codes, IBANs, VAT and card numbers are hidden. Check names, addresses, birth dates and ID numbers yourself.") }) : null;
  // Too long to read in full: what was not read is not hidden either.
  const partialNote = h("p", { class: "small caution", role: "status", tabindex: "-1", text: tx("The conversation is too long to check in full: check e-mails and numbers too."), hidden: !shown?.partial });
  // Pictures the visitor sent, results of actions the assistant used: read by the assistant, not kept to compare with.
  const unchecked = new Set(shown?.unchecked ?? []);
  const uncheckedNote = h("p", { class: "small caution", role: "status", tabindex: "-1" });
  const showUnchecked = () => {
    uncheckedNote.hidden = !unchecked.size;
    uncheckedNote.textContent =
      unchecked.size > 1
        ? tx("The visitor sent pictures and the assistant used actions, which are not checked: check e-mails and numbers too.")
        : unchecked.has("images")
          ? tx("The visitor sent pictures, which are not checked: check e-mails and numbers too.")
          : tx("The assistant used actions, whose results are not checked: check e-mails and numbers too.");
  };
  showUnchecked();
  // The source's answers: a question it already answers starts from its saved answer (unless an answer was typed).
  let read = { sourceId: null, list: [] };
  let typed = false;
  f.answer.addEventListener("input", () => (typed = true));
  const existingNote = h("p", { class: "small", role: "status", tabindex: "-1" });
  const seen = () => (pick.value && read.sourceId === pick.value ? answerIn(read.list, f.question.value) : null);
  const showExisting = () => {
    const was = seen();
    existingNote.hidden = !was;
    existingNote.textContent = tx("This question already has a verified answer here: the Answer shows it, and saving replaces it.");
    if (!typed) f.answer.value = was ? was.answer : answer;
  };
  const readAnswers = async () => {
    const sourceId = pick.value;
    const list = sourceId ? await api("GET", `/sources/${sourceId}/answers`).catch(() => []) : [];
    // Only the source still picked.
    if (pick.value === sourceId) {
      read = { sourceId, list };
      showExisting();
    }
  };
  f.question.addEventListener("input", showExisting);
  // Assistants that should use the answer: the ones already reading the source, plus this
  // conversation's assistant (or every assistant, for a new source with no conversation behind it).
  const useIn = assistantsList.map((a) => ({ a, box: h("input", { type: "checkbox", value: a.id }) }));
  /**
   * The answer saved by an earlier try of this dialog, so trying again after a later step failed updates it; `made`:
   * that try made it (else it added the question to an answer the source had).
   */
  let savedAnswer = null;
  let made = false;
  /**
   * Per answer, the revision the person saw it at (in the Answer, or read by a first try): each try reads the answer again
   * (to merge its question lines), but only a save that went through, or Save anyway, moves this on, so a save made
   * meanwhile is asked about every time.
   */
  const readAt = new Map();
  const syncUse = () => {
    for (const { a, box } of useIn) {
      const reads = pick.value && a.sourceIds.includes(pick.value);
      box.disabled = !!reads;
      box.checked = reads || (assistantId ? a.id === assistantId : !pick.value);
    }
  };
  pick.addEventListener("change", syncUse);
  pick.addEventListener("change", () => void readAnswers());
  syncUse();
  // Read before the dialog shows, so the Answer does not change under the person's eyes.
  await readAnswers();
  const evalPick = suites.length
    ? h("select", {}, h("option", { value: "", text: tx("No") }), suites.map((x) => h("option", { value: x.id, text: x.name })))
    : null;
  const msg = h("div", { tabindex: "-1" });
  const dlg = modal(
    tx("Save as verified answer"),
    h(
      "form",
      {
        onsubmit: (e) => busySubmit(e, async () => {
          // What was submitted, even if the fields change while the requests below run.
          const question = f.question.value;
          const answer = f.answer.value;
          const shownAnswer = seen();
          let sourceId = pick.value;
          let savedNow = false;
          msg.replaceChildren();
          try {
            if (conversationId) {
              // What the visitor wrote about themselves, typed or pasted since: hidden and shown first, saved on the next try;
              // so is a conversation grown meanwhile too long to read in full, or with pictures or actions it did not have.
              const check = await withoutVisitorData([question, answer]);
              const grown = check.partial && partialNote.hidden;
              if (grown) partialNote.hidden = false;
              const newlyUnchecked = check.unchecked.filter((u) => !unchecked.has(u));
              for (const u of newlyUnchecked) unchecked.add(u);
              showUnchecked();
              if (check.masked.length || grown || newlyUnchecked.length) {
                if (check.masked.length) {
                  [f.question.value, f.answer.value] = check.texts.map(maskedText);
                  for (const k of check.masked) hidden.add(k);
                  if (check.everyDetail) everyDetail = true;
                  showHidden();
                  showMark();
                }
                (check.masked.length ? hiddenNote : grown ? partialNote : uncheckedNote).focus();
                return;
              }
            }
            if (!sourceId) {
              // Selected at once, so trying again after a later step failed reuses it.
              const created = await api("POST", "/sources", { name: tx("Verified answers"), type: "answers", url: null, access: ["public"], maxPages: 1 });
              pick.prepend(h("option", { value: created.id, text: created.name }));
              pick.value = sourceId = created.id;
              read = { sourceId, list: [] };
            }
            // A question the source already answers (in any of its wordings) gets its answer replaced, not a second one;
            // after a failed later step, trying again updates the answer saved the first time.
            const again = savedAnswer?.sourceId === sourceId ? savedAnswer : null;
            const list = again ? null : await api("GET", `/sources/${sourceId}/answers`);
            const existing = again ?? answerIn(list, question);
            if (list && existing && existing.id !== shownAnswer?.id) {
              // Saved meanwhile, or not read yet: shown first, since saving replaces it.
              read = { sourceId, list };
              showExisting();
              existingNote.focus();
              return;
            }
            // The one an earlier try made is saved as written now, its first line and mark too.
            const own = !!again && made;
            const merged = existing && !own ? mergeLines(existing.question, question) : question;
            if (merged.length > 2000) throw new Error(tx("The question lines are too long together ({0} of 2000 characters): remove some.", merged.length));
            // A question copied from a visitor is masked by the server: roles that only read configuration see answers.
            // Added to an answer the source has: its first line stays, and so does its mark.
            const mark = fromVisitor && (own || !existing) ? { questionFromVisitor: visitorsWords(question) } : {};
            // Saved over the answer as the person saw it: one saved since is asked about first (see savedMeanwhile).
            const sent = { ...(existing ? { id: existing.id } : {}), question: merged, answer, ...(fromVisitor ? { fromVisitor } : {}), ...(conversationId ? { conversationId } : {}), ...mark };
            if (existing && !readAt.has(existing.id)) readAt.set(existing.id, { revision: (shownAnswer?.id === existing.id ? shownAnswer : existing).revision });
            // Where the other answer is: the source this dialog saves in.
            const where = pick.selectedOptions[0]?.textContent ?? "";
            const saved = await savedMeanwhile("PUT", `/sources/${sourceId}/answers`, sent, existing ? readAt.get(existing.id) : null, {
              ask: ask(tx("Someone else saved this verified answer meanwhile. Replace their answer with yours? To see theirs, open Knowledge and choose Answers on the source “{0}”."), where),
              notSaved: tx("Not saved. To see their answer, open Knowledge and choose Answers on the source “{0}”.", where),
            }, msg);
            if (!saved) return;
            if (!again) made = !existing;
            savedAnswer = saved;
            savedNow = true;
            for (const { a, box } of useIn) {
              if (box.checked && !a.sourceIds.includes(sourceId)) {
                // Added on the server, so changes others made to the assistant meanwhile stay.
                a.sourceIds = (await api("POST", `/assistants/${a.id}/sources`, { sourceId, changeNote: tx("Added verified answers") })).sourceIds;
              }
            }
            if (evalPick?.value) {
              // The visitor's wording as the question; the saved answer's document as the source to cite.
              await api("POST", `/evals/${evalPick.value}/cases`, {
                cases: [{ question: firstQuestion(question), expectedAnswer: answer.trim(), expectedSources: [saved.documentId], ...(fromVisitor ? { fromVisitor } : {}), ...(conversationId ? { conversationId } : {}) }],
              });
            }
            savedForm?.();
            dlg.close();
          } catch (err) {
            // Saved, but a later step failed: what is not done yet (the test case is the last step, so it was not added).
            const missing = savedNow
              ? [
                  ...useIn.filter(({ a, box }) => box.checked && !a.sourceIds.includes(sourceId)).map(({ a }) => tx("used by {0}", a.name)),
                  ...(evalPick?.value ? [tx("added to the test set {0}", evalPick.selectedOptions[0].text)] : []),
                ]
              : [];
            msg.replaceChildren(
              ...(missing.length
                ? [h("p", { class: "notice warn", text: tx("The answer is saved, but it is not yet {0}. Saving again finishes this, without saving anything twice.", new Intl.ListFormat(LANG, { type: "conjunction" }).format(missing)) })]
                : []),
              errorNotice(err, dlg.querySelector("form")),
            );
            // Unless a refused field took it, the focus goes to the reason, so it is read out and in view.
            if (!dlg.querySelector("form").contains(document.activeElement) || document.activeElement.type === "submit") msg.focus();
          }
        }),
      },
      field(tx("Save in"), pick),
      checkNote ? h("div", { class: "notes" }, hiddenNote, checkNote, partialNote, uncheckedNote) : hiddenNote,
      field(tx("Question"), f.question, [tx("One question per line: the first is shown, the others are more ways people ask it."), visitorMark]),
      field(tx("Answer"), f.answer),
      existingNote,
      useIn.length
        ? h("fieldset", { class: "box" }, h("legend", { text: tx("Used by") }), useIn.map(({ a, box }) => h("label", { class: "check" }, box, a.name)))
        : null,
      evalPick ? field(tx("Also add to a test set"), evalPick, tx("Checks on every run that the assistant still gives this answer.")) : null,
      msg,
      formActions(h("button", { class: "btn primary", type: "submit", text: tx("Save") })),
    ),
    { wide: true },
  );
  const savedForm = guardUnsaved(dlg.querySelector("form"));
}

/** The server's marker of each kind of personal data, as maskedText puts it in words. */
const MARKER = { email: "[email]", taxId: "[tax id]", iban: "[iban]", vat: "[vat]", card: "[card]", phone: "[phone]" };

/** The answer of a list that has the question's first line among its wordings (ignoring case); null when none. */
function answerIn(list, question) {
  const key = questionKey(firstQuestion(question));
  return list.find((x) => x.question.split("\n").some((l) => questionKey(l) === key)) ?? null;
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
 * Whether a reply gets "Correct this answer", by its facts: the assistant's own reply (not a person's of the team),
 * written to the end, neither a handoff alone (no text, its run handed over) nor an offer of a person. The same for a
 * transcript's message and for a reply rated not helpful in Insights (its facts from the server).
 */
export const correctable = ({ own, complete, empty, handoff, handoffProposed }) => own && complete && !(empty && handoff) && !handoffProposed;

/**
 * "Correct this answer" for an assistant reply, with the question before it. None for a line no run wrote (a fixed line
 * such as «I passed your request on…», or one stored before 1.0.42), for one that only handed over (its run's trace),
 * nor for an offer of a person: none of them answers the question. The dialog hides what the visitor wrote about
 * themselves in this conversation.
 */
export function correctButton(msgs, i, assistantId, trace) {
  const m = msgs[i];
  const facts = { own: !m.author, complete: m.status === "complete", empty: !m.content.trim(), handoff: !!trace?.handoff, handoffProposed: !!m.handoffProposed };
  if (m.role !== "assistant" || !m.runId || !correctable(facts) || !allowed("knowledge:write")) return null;
  const question = msgs.slice(0, i).reverse().find((x) => x.role === "user")?.content ?? "";
  return h("button", {
    class: "btn small",
    type: "button",
    text: tx("Correct this answer"),
    title: tx("Save the right answer as a verified answer: assistants will follow it next time."),
    // A reply that found no knowledge is no starting point for the right answer.
    onclick: safely(() =>
      verifyAnswerDialog({ question: maskedText(question), answer: m.citations.length ? withoutCitations(m.content) : "", assistantId, fromVisitor: true, conversationId: m.conversationId ?? null }),
    ),
  });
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

