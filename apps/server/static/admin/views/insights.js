// ------------------------------------------------------------------ insights
import { allowed, me } from "../lib/auth.js";
import { LANG, plural, tx } from "../lib/i18n.js";
import { languageName } from "../lib/languages.js";
import { loadMarkdown, plainAnswer } from "../lib/markdown.js";
import { route } from "../lib/nav.js";
import { api, busySubmit, errorNotice, fmtDate, fmtNumber, guardUnsaved, h, hashParam, maskedText, modal, present, safely, helpLine, formActions, rowAction, headRow, periodPick } from "../lib/ui.js";
import { field, row } from "../lib/form.js";
import { verifyAnswerDialog, withoutCitations, writtenMark } from "./answers.js";
import { addToSuite } from "./evals.js";
import { topicsCard } from "./knowledge.js";
import { helpfulText } from "./overview.js";
import { cardColumns } from "../lib/columns.js";
import { besideTitle, filterAddress, filterPanel } from "../lib/filters.js";
import { sourceSelects, sources, urlFilters } from "../lib/sites.js";
import { withZone } from "../lib/zone.js";

export async function insights(main) {
  const days = Number(hashParam("days") ?? 30);
  // One site or assistant (1.0.51), kept in the URL with the period.
  const f = urlFilters();
  const go = (change) => {
    location.hash = filterAddress("insights", { days: String(days), site: f.site, assistant: f.assistant }, change);
  };
  const narrow = new URLSearchParams();
  if (f.site) narrow.set("widgetId", f.site);
  if (f.assistant) narrow.set("assistantId", f.assistant);
  // Whole days in the viewer's zone, as the overview counts them: a figure opened from there is the same here.
  const read = (tz) => api("GET", `/insights?days=${days}&tz=${encodeURIComponent(tz)}${narrow.size ? `&${narrow}` : ""}`);
  const [ins, src] = await Promise.all([withZone(read), sources(), loadMarkdown()]);
  const stat = (k, v) => h("div", { class: "card stat" }, h("div", { class: "v", text: String(v) }), h("div", { class: "k", text: k }));
  const percent = new Intl.NumberFormat(LANG, { style: "percent", maximumFractionDigits: 0 });
  const rate = (r) => (r === null || r === undefined ? "—" : percent.format(r));
  const pct = (n, d) => (d ? percent.format(n / d) : "—");
  /** A visitor's question in a table: up to three lines, all of it on hover and for screen readers; whole on a phone (admin.css); `at`: when, under it. */
  const question = (text, at) => h("td", {}, h("div", { class: "clamp", dir: "auto", title: text.slice(0, 1000), text }), at ? h("div", { class: "small muted", text: fmtDate(at) }) : null);
  /** A button that opens a dialog after loading: pressed once, failures shown. */
  const act = (glyph, label, open) => rowAction(glyph, label, { onclick: safely(open) });
  const list = (title, hint, rows, empty, head = null) =>
    h(
      "div",
      { class: "card" },
      h("h2", { text: title }),
      hint ? (hint instanceof Node ? hint : h("p", { class: "muted small", text: hint })) : null,
      rows.length ? h("table", { class: "stacked" }, head, h("tbody", {}, rows)) : h("p", { class: "muted", text: empty }),
    );
  // On a phone the two filters are behind «Filters», at the end of the title's line: the period has the row to itself.
  const selects = sourceSelects(src, f, go, { channels: true });
  const filtersBox = h(
    "div",
    { class: "filter-panel" },
    ...selects,
    f.site || f.assistant ? h("button", { class: "btn ghost panel-clear", type: "button", text: tx("Clear filters"), onclick: () => (filtersControl.cleared(), go({ site: "", assistant: "" })) }) : null,
  );
  const filtersControl = filterPanel(filtersBox, { page: "insights", count: [f.site, f.assistant].filter(Boolean).length });
  if (selects.length) besideTitle(main, filtersControl.button);
  main.append(...present(
    h(
      "div",
      { class: "row filters source-filters", style: "margin-bottom:12px" },
      periodPick(days, (d) => go({ days: d })).el,
      filtersBox,
    ),
    h(
      "div",
      { class: "grid", style: "margin-bottom:16px" },
      stat(tx("Conversations"), fmtNumber(ins.conversations)),
      ins.resolution ? stat(tx("Resolved by the assistant"), rate(ins.resolution.rate)) : null,
      stat(tx("Questions"), fmtNumber(ins.questions)),
      // The names and the figures are Overview's: what a person reads there is found here.
      stat(tx("Questions without an answer"), pct(ins.unanswered, ins.questions)),
      stat(tx("Handed to a person"), `${fmtNumber(ins.handoffs)} (${pct(ins.handoffs, ins.conversations)})`),
      stat(tx("Helpful ratings"), helpfulText(ins, rate)),
      stat(tx("Positive / negative ratings"), `${fmtNumber(ins.feedbackUp)} / ${fmtNumber(ins.feedbackDown)}`),
    ),
    ins.resolution?.engaged
      ? h("p", {
          class: "muted small",
          style: "margin:-8px 0 16px",
          // Each count after its name, so the words read right for one and for many in every language.
          text: tx("Conversations with an answer: {1}, resolved: {0}. Not resolved (a conversation can count in several): handed to a person {2}, with an answer rated not helpful {3}, whose last question went without an answer {4}.", ...["resolved", "engaged", "handedOff", "downvoted", "noKnowledge"].map((k) => fmtNumber(ins.resolution[k]))),
        })
      : null,
    // Topic analyses cover every site's questions: not for people limited to some sites, who are told why. Across the page
    // on a wide screen (not a card of a column): its table has six columns.
    me?.widgetScope
      ? h("p", { class: "muted", text: tx("The topics of the questions cover every channel: people with access to every channel see them.") })
      : h("div", {}, await topicsCard(days)),
    // Roles that cannot read conversations get the figures, not what visitors wrote.
    ins.quotesWithheld ? withheldCard(ins) : quoteLists(ins, { list, question, act }),
    list(
      tx("Tools"),
      null,
      ins.tools.map((t) => h("tr", {}, h("td", {}, h("code", { text: t.name })), h("td", { class: "small", text: plural(t.calls, tx("{0} call", fmtNumber(t.calls)), tx("{0} calls", fmtNumber(t.calls))) }), h("td", { class: `small${t.errors ? " bad" : " muted"}`, text: plural(t.errors, tx("{0} error", fmtNumber(t.errors)), tx("{0} errors", fmtNumber(t.errors))) }))),
      tx("No tool calls in this period."),
    ),
    list(
      tx("Guardrails"),
      tx("Questions refused and answers replaced by the assistants' guardrails."),
      ins.guardrails.map((g) => h("tr", {}, h("td", { text: GUARDRAIL_LABELS[g.kind] ?? g.kind }), h("td", { class: "small", text: `${fmtNumber(g.count)}×` }))),
      tx("Nothing was blocked in this period."),
    ),
  ));
  // Two columns at most: these lists have a question and its actions in a row.
  cardColumns(main, { most: 2 });
  filtersControl.listen();
}

/** In place of the lists that quote visitors: why they are not shown, and the figures that stay. */
function withheldCard(ins) {
  return h(
    "div",
    { class: "card" },
    h("h2", { text: tx("What people wrote") }),
    h("p", { class: "muted", text: tx("Knowledge gaps, top questions and rated answers quote what people wrote, so they are shown only to roles that can read conversations. The figures on this page include them.") }),
    ins.searches?.count ? h("p", { class: "small", style: "margin-bottom:0", text: tx("Searches without results: {0} of {1}.", fmtNumber(ins.searches.withoutResults), fmtNumber(ins.searches.count)) }) : null,
  );
}

/** Knowledge gaps, searches without results, answers rated not helpful and top questions, as visitors wrote them. */
function quoteLists(ins, { list, question, act }) {
  return [
    gapsCard(ins.knowledgeGaps, { question, act, open: ins.knowledgeGapsOpen }),
    ins.searches?.count
      ? list(
          tx("Searches without results ({0} of {1})", fmtNumber(ins.searches.withoutResults), fmtNumber(ins.searches.count)),
          tx("Queries typed in a search box using the search API that matched no knowledge."),
          ins.searches.gaps.map((q) => h("tr", {}, question(maskedText(q.question), q.lastAskedAt), h("td", { class: "small muted", text: `${fmtNumber(q.count)}×` }))),
          tx("Every search found something."),
        )
      : null,
    list(
      tx("Answers rated not helpful"),
      null,
      ins.downvoted.map((d) =>
        h(
          "tr",
          { "data-rated": d.messageId },
          h(
            "td",
            {},
            h("strong", { class: "clamp", dir: "auto", title: d.question ? maskedText(d.question).slice(0, 1000) : undefined, text: d.question ? maskedText(d.question) : tx("(question not found)") }),
            h("div", { class: "small muted clamp", dir: "auto", text: plainAnswer(maskedText(d.answer)) }),
            d.comment ? h("div", { class: "small clamp", dir: "auto", title: d.comment.slice(0, 1000), text: `“${d.comment}”` }) : null,
            h("div", { class: "small muted", text: fmtDate(d.createdAt) }),
          ),
          // Corrected since (1.0.55): said, with the answer to open; else the button, which gives way to that mark once saved.
          d.corrected
            ? h("td", { class: "row" }, writtenMark(d.corrected, { corrected: true }))
            : d.question && allowed("knowledge:write")
              ? h("td", { class: "row" }, act("edit", tx("Correct this answer"), () => verifyAnswerDialog({
                  question: maskedText(d.question),
                  answer: withoutCitations(d.answer ?? ""),
                  assistantId: d.assistantId ?? null,
                  fromVisitor: true,
                  origin: { messageId: d.messageId },
                  // Marked once the assistant that answered reads the answer, as the server will say.
                  onSaved: (w, { inUse }) => inUse && document.querySelector(`[data-rated="${CSS.escape(d.messageId)}"] td.row`)?.replaceChildren(writtenMark(w, { corrected: true })),
                })))
              : null,
        ),
      ),
      tx("No negative ratings in this period."),
    ),
    list(
      tx("Top questions"),
      // What «+» does, said once under the title for those who may: no heading over the buttons, as in every list.
      allowed("config:write") && ins.topQuestions.length ? tx("Add a question to those the chat suggests to people.") : null,
      ins.topQuestions.map((q) =>
        h(
          "tr",
          {},
          question(maskedText(q.question)),
          h("td", { class: "small muted", text: `${fmtNumber(q.count)}×` }),
          // Shown to visitors only once a person adds it, masked, and rewrites it if needed; its name says it whole.
          allowed("config:write") ? h("td", { class: "row" }, act("suggest", tx("Add to suggested questions"), () => addSuggestionDialog(maskedText(q.question)))) : null,
        ),
      ),
      tx("No questions yet."),
      headRow(tx("Question"), tx("Times asked"), allowed("config:write") ? [""] : []),
    ),
  ];
}

/**
 * Knowledge gaps (1.0.55): the open ones, each with Write the answer; those a verified answer was saved for since go to
 * «Answered», folded under the list, with the date and the answer to open. Writing one moves its row there at once
 * (the server says the same the next time the page is read). Asked again without an answer after that, a gap is open again.
 * `open`: how many gaps of the period are open, listed or not (the server's count): «every gap has an answer» only at
 * none. When this console cannot tell whether the assistants read the answer, or the last open gap listed is answered
 * while others are open, the page is read again.
 */
function gapsCard(gaps, { question, act, open: openTotal }) {
  const openBody = h("tbody");
  const doneBody = h("tbody");
  const doneCount = h("span");
  const done = h("details", { class: "gaps-done" }, h("summary", {}, doneCount), h("table", { class: "stacked" }, doneBody));
  const empty = h("p", { class: "muted", text: tx("No gaps in this period.") });
  const allDone = h("p", { class: "muted", text: tx("Every gap of this period has an answer.") });
  const more = h("p", { class: "muted" });
  const openTable = h("table", { class: "stacked" }, openBody);
  // Open gaps not listed: asked less often than those listed (an older server says nothing of them).
  let left = openTotal ?? gaps.filter((q) => !q.answer).length;
  const refresh = () => {
    const n = doneBody.children.length;
    const listed = openBody.children.length;
    doneCount.textContent = tx("Answered ({0})", fmtNumber(n));
    done.hidden = !n;
    openTable.hidden = !listed;
    empty.hidden = !!(listed || n || left);
    allDone.hidden = !!listed || !n || left > 0;
    more.textContent = tx("Gaps still open, asked less often: {0}.", fmtNumber(left));
    more.hidden = !!listed || left <= 0;
  };
  const answeredRow = (q, w) =>
    h("tr", { "data-gap": q.gapKey ?? "" }, question(maskedText(q.question)), h("td", { class: "small muted", text: `${fmtNumber(q.count)}×` }), h("td", { class: "row" }, writtenMark(w)));
  for (const q of gaps) {
    if (q.answer) {
      doneBody.append(answeredRow(q, q.answer));
      continue;
    }
    const row = h(
      "tr",
      { "data-gap": q.gapKey ?? "" },
      question(maskedText(q.question), q.lastAskedAt),
      h("td", { class: "small muted", text: `${fmtNumber(q.count)}×` }),
      h(
        "td",
        { class: "row" },
        // Copies of a visitor's words: shown masked as on screen, and masked again by the server when saved.
        allowed("knowledge:write")
          ? act("edit", tx("Write the answer"), () =>
              verifyAnswerDialog({
                question: maskedText(q.question),
                fromVisitor: true,
                ...(q.gapKey ? { origin: { gapKey: q.gapKey } } : {}),
                askedIn: q.assistantIds ?? [],
                // Answered once every assistant it was asked in reads the answer; otherwise it stays open (the toast says why).
                onSaved: (w, { inUse }) => {
                  // Not known here (a role that cannot read the assistants): as the server reads it.
                  if (inUse === null) return route();
                  if (!inUse) return;
                  row.remove();
                  doneBody.prepend(answeredRow(q, w));
                  done.open = true;
                  left = Math.max(0, left - 1);
                  refresh();
                  // The last open gap listed is answered while others are open: the next ones.
                  if (!openBody.children.length && left > 0) route();
                },
              }),
            )
          : null,
        // A list with a plus, as in the new console: a bubble with a plus adds a suggested question.
        allowed("config:write") ? act("listplus", tx("Add to a test set"), () => addToSuite(maskedText(q.question), { fromVisitor: true })) : null,
      ),
    );
    openBody.append(row);
  }
  refresh();
  return h(
    "div",
    { class: "card" },
    h("h2", { text: tx("Knowledge gaps") }),
    helpLine(
      tx("Questions your knowledge does not answer: write or fix these documents."),
      tx("Nothing was found, nothing could be cited, or the answer itself says that the sources do not have it. Write or fix these documents: it is what improves answers the most. A question with a verified answer saved since moves to Answered; asked again without an answer, it comes back."),
    ),
    empty,
    allDone,
    more,
    openTable,
    done,
  );
}

/**
 * Adds a visitor's question to an assistant's suggested questions, in the list of a language. The server masks
 * personal data; while the text stays as the visitor wrote it, the console shows where it came from.
 */
async function addSuggestionDialog(question) {
  const list = await api("GET", "/assistants");
  if (!list.length) {
    location.hash = "#/assistants";
    return;
  }
  const asked = question.trim();
  const pick = h("select", { name: "assistant" }, list.map((a) => h("option", { value: a.id, text: a.name })));
  const lang = h("select", { name: "language" });
  const text = h("textarea", { name: "text", value: asked, rows: 2, maxlength: 120, required: true, dir: "auto" });
  const mark = h("span", { class: "visitor-words", role: "status" });
  const current = h("p", { class: "small muted", style: "margin:0", dir: "auto" });
  const langField = field(tx("Language"), lang);
  const chosen = () => list.find((a) => a.id === pick.value);
  const showList = () => {
    const a = chosen();
    const items = (lang.value ? a.texts?.[lang.value]?.suggestions : a.suggestions) ?? [];
    current.textContent = items.length ? tx("Already suggested: {0}", items.join(" · ")) : tx("No suggested questions in this language yet.");
  };
  const fill = () => {
    const a = chosen();
    const versions = Object.keys(a.texts ?? {}).filter((code) => code !== a.mainLanguage);
    lang.replaceChildren(h("option", { value: "", text: a.mainLanguage ? languageName(a.mainLanguage) : tx("Main texts") }), ...versions.map((code) => h("option", { value: code, text: languageName(code) })));
    langField.hidden = !versions.length;
    showList();
  };
  const showMark = () => {
    mark.textContent = text.value.trim() === asked ? tx("A person's words: rewrite them as the team would ask.") : "";
  };
  pick.addEventListener("change", fill);
  lang.addEventListener("change", showList);
  text.addEventListener("input", showMark);
  fill();
  showMark();
  const msg = h("div");
  const form = h(
    "form",
    {
      onsubmit: (e) =>
        busySubmit(e, async () => {
          const sent = text.value.trim();
          try {
            await api("POST", `/assistants/${pick.value}/suggestions`, { text: sent, ...(lang.value ? { language: lang.value } : {}), fromVisitor: sent === asked });
            saved?.();
            dlg.close();
          } catch (err) {
            msg.replaceChildren(errorNotice(err, form));
          }
        }),
    },
    // One assistant with no other languages: the assistant's field takes the row.
    row(field(tx("Assistant"), pick), langField),
    field(tx("Suggested question"), text, mark),
    current,
    h("p", { class: "muted small", style: "margin:0", text: tx("Personal data such as e-mail addresses and phone numbers is masked when saved. People see it on the start screen of the website chat, in this language.") }),
    formActions(h("button", { class: "btn primary", type: "submit", text: tx("Add") }), { msg }),
  );
  const saved = guardUnsaved(form);
  const dlg = modal(tx("Add to suggested questions"), form);
}

export const GUARDRAIL_LABELS = {
  term: tx("Blocked term in the question"),
  topic: tx("Blocked topic"),
  harmful: tx("Harmful request (moderation)"),
  injection: tx("Prompt injection attempt"),
  answer_term: tx("Answer contained a blocked term (replaced)"),
};

