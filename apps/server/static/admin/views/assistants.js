import { allowed, isOwner, me } from "../lib/auth.js";
import { LANG, plural, tx } from "../lib/i18n.js";
import { nameList } from "../lib/words.js";
import { accessLabel, api, ApiError, busy, busySubmit, confirmAction, currentPage, deleteItem, errorNotice, errorText, fmtDate, fmtDuration, fmtNumber, goneUnseen, guardUnsaved, h, hashParam, helpToggle, headRow, lines, markField, modal, namesSelect, notice, opener, ownerNote, phoneExample, readItem, safely, savedMeanwhile, showError, helpLine, typeName, ask, rowAction, unmarkField, fewNames } from "../lib/ui.js";
import { clock, toast } from "../lib/saving.js";
import { showReadinessIfOpen } from "../lib/readiness.js";
import { zoneSelect } from "../lib/timezones.js";
import { answerNode, loadMarkdown } from "../lib/markdown.js";
import { route } from "../lib/nav.js";
import { GUARDRAIL_LABELS } from "./insights.js";
import { offerQualityRuns } from "./evals.js";
import { isStandardText, quickStart, shownText, STANDARD_TEXTS, standardShown, templateLocale } from "./quickstart.js";
import { choice, disclosure, saidOnce } from "./widgets.js";
import {
  installation,
  installationLanguage,
  interfaceLanguages,
  languageBar,
  languageName,
  newAssistantTexts,
  saveNotes,
  selfTranslating,
  versionField,
  versionNotes,
  versionTexts,
  versionValue,
} from "../lib/languages.js";
import { showsAssistantTexts, showsNotice } from "../lib/versionRules.js";
import { group, sectionFoot, sections } from "../lib/sections.js";
import { advanced, check as tick, field, narrow, row, setHint } from "../lib/form.js";
import { sourcesSection } from "./assistantSources.js";

/**
 * What an assistant's form offers: sources, model aliases, actions, MCP servers and playbooks; and the widgets, whose
 * languages say what to check before saving texts in other languages.
 */
const formLists = () =>
  Promise.all([api("GET", "/sources"), api("GET", "/models"), api("GET", "/actions"), api("GET", "/mcp-servers"), api("GET", "/playbooks").then((r) => r.items), api("GET", "/widgets")]);
/** The groups of people who answer requests (GET /teams: { label, teams }), or null when they cannot be read. */
const teamsOf = () => api("GET", "/teams").catch(() => null);
/** The server's defaults (settings' serverDefaults), which only roles that manage Settings may read; else null. */
const serverDefaultsOf = () => (allowed("security:manage") ? api("GET", "/settings").then((r) => r.serverDefaults ?? null, () => null) : null);

export async function assistants(main) {
  const [list, [sources, , actionList, mcpList, playbookList]] = await Promise.all([
    api("GET", "/assistants"),
    formLists(),
    // The installation's languages, and a new assistant's texts in its language.
    installation(),
  ]);
  /** One dialog at a time on this page as shown: Edit, New, Quick setup and the link that opens an assistant (see opener). */
  const forms = { opening: false };
  // Whether this server knows the groups an assistant offers (handoff.teamIds, 1.0.56, in every assistant it returns):
  // for a new assistant, as its list says; with none listed yet, yes.
  const teamsKnown = !list.length || list.some((x) => Object.hasOwn(x.handoff ?? {}, "teamIds"));
  // The form opens with the assistant, and what it offers, as saved now: another administrator may have saved them
  // since this page loaded (a source attached since then shows, so a save keeps it). Not once the opener gave it up
  // (the person left the page, say): the form belongs to the page it was asked on.
  const edit = async (a, signal, section = null) => {
    const [now, [s, m, acts, mcps, books, widgetList], serverDefaults, teams] = await Promise.all([
      a && readItem(`/assistants/${a.id}`, tx("The assistant “{0}” was deleted meanwhile.", a.name)),
      formLists(),
      serverDefaultsOf(),
      teamsOf(),
    ]);
    if (!signal.aborted) assistantForm(now, s, m, acts, mcps, () => route(), books, widgetList, section, { serverDefaults, teams, teamsKnown });
  };
  // Read-only roles see the settings but get no buttons that would be refused.
  const canWrite = allowed("config:write");
  // Deleting an assistant deletes its conversations: only an Owner may.
  const canDelete = canWrite && isOwner();
  /**
   * A row's actions, as in every list of the console (ui.js rowAction): Edit (or View for who may only read), History,
   * then Delete, for an Owner.
   */
  const assistantActions = (a) => {
    const history = () => versionHistory(a, { sources, actionList, mcpList, playbookList });
    const remove = async () => {
      const question = ask(tx("Delete assistant \"{0}\"? Its widgets (the chat disappears from every site that uses them), all their conversations, its quality tests and its version history are deleted too. This cannot be undone."), a.name);
      if (!(await confirmAction(question, tx("Delete")))) return;
      try {
        await deleteItem(`/assistants/${a.id}`);
        route();
      } catch (err) {
        showError(errorText(err));
      }
    };
    return h(
      "td",
      // One line of actions (admin.css td.row.keep-line), the other columns wrapping first.
      { class: "row keep-line" },
      rowAction(canWrite ? "edit" : "view", canWrite ? tx("Edit") : tx("View"), { onclick: opener((e, signal) => edit(a, signal), forms) }),
      rowAction("history", tx("History"), { onclick: history }),
      canDelete ? rowAction("trash", tx("Delete"), { danger: true, onclick: (e) => busy(e.currentTarget, remove) }) : null,
    );
  };
  main.append(
    canWrite
      ? h(
          "div",
          { class: "row", style: "margin-bottom:12px" },
          h("button", { class: "btn primary", type: "button", onclick: opener((e, signal) => edit(null, signal), forms), text: tx("New assistant") }),
          h("button", { class: "btn", type: "button", onclick: opener((e, signal) => quickStart(signal), forms), text: tx("Quick setup") }),
        )
      : "",
    h(
      "div",
      { class: "card" },
      list.length
        ? h(
            "table",
            { class: "stacked fit", "data-wrap": "3" },
            headRow([tx("Name"), tx("Model type"), tx("Knowledge sources"), tx("Mode"), tx("Updated"), ""]),
            h(
              "tbody",
              {},
              list.map((a) =>
                h(
                  "tr",
                  { "data-id": a.id },
                  h("td", { "data-label": tx("Name") }, h("strong", { dir: "auto", text: a.name }), h("div", { class: "muted small", title: a.id, text: `v${a.version}` })),
                  h("td", { "data-label": tx("Model type") }, typeName(a.modelAlias)),
                  h("td", { "data-label": tx("Knowledge sources") }, a.sourceIds.length ? fewNames(a.sourceIds.map((id) => sources.find((s) => s.id === id)?.name ?? id)) : "—"),
                  h("td", { class: "tm-line", "data-label": tx("Mode"), text: a.groundedOnly ? tx("Sources only") : tx("Sources + general") }),
                  h("td", { class: "small", "data-label": tx("Updated"), text: fmtDate(a.updatedAt) }),
                  assistantActions(a),
                ),
              ),
            ),
          )
        : h("p", { class: "muted", text: tx("No assistants yet.") }),
      list.length > 0 && canWrite && !canDelete ? ownerNote(tx("Only an Owner can delete an assistant: its widgets and all their conversations are deleted with it.")) : null,
    ),
  );
  // A link from the readiness check opens the assistant (#/assistants?open=<id>), once; it may name the category
  // to open (&section=handoff).
  const open = list.find((a) => a.id === hashParam("open"));
  const section = hashParam("section");
  if (open) {
    history.replaceState(null, "", "#/assistants");
    opener((e, signal) => edit(open, signal, section), forms)();
  }
}

/** Visitor texts that are sentences: on two lines in the editor, the main one and each language's. */
const SENTENCES = new Set(["disclaimer", "refusalMessage"]);
/** What the hint of a version's field says when the main text is empty and visitors read a built-in one. */
const BUILT_IN = () => tx("Main text: the built-in one, in the visitor's language.");
/** The lists of items an assistant uses, by their names in the API's body. */
const LISTS = ["sourceIds", "actionIds", "mcpServerIds", "playbookIds"];
/** The same items, in any order. */
const sameItems = (x = [], y = []) => {
  const a = new Set(x);
  const b = new Set(y);
  return a.size === b.size && [...a].every((id) => b.has(id));
};

function assistantForm(a, sources, models, actionList, mcpList, done, playbookList = [], widgetList = [], section = null, { serverDefaults = null, teams = null, teamsKnown = true } = {}) {
  const canWrite = allowed("config:write");
  // A new assistant's texts are in the installation's language, whatever the console's.
  const starting = newAssistantTexts();
  // The limits are the API's, so a too long text is caught here, next to its field.
  const f = {
    name: h("input", { value: a?.name ?? "", required: true, maxlength: 100, dir: "auto" }),
    instructions: h("textarea", { value: a?.instructions ?? "", rows: 6, maxlength: 20000 }),
    modelAlias: h("select", {}, models.map((m) => h("option", { value: m.alias, text: typeName(m.alias) }))),
    greeting: h("input", { value: a?.greeting ?? starting?.greeting ?? tx("Hi! How can I help you today?"), maxlength: 500, dir: "auto" }),
    suggestions: h("textarea", { value: (a?.suggestions ?? []).join("\n"), rows: 3, dir: "auto" }),
    placeholder: h("input", { value: a?.placeholder ?? "", maxlength: 120, dir: "auto" }),
    // New assistants say that visitors talk to an AI assistant (AI Act art. 50), in words the readiness check knows; editable.
    // Sentences a visitor reads get two lines, so the person reads them whole (the refusal too).
    disclaimer: h("textarea", { value: a ? (a.disclaimer ?? "") : (starting?.disclaimer ?? tx("You are talking to an AI assistant. It can make mistakes: check important information.")), maxlength: 300, rows: 2, class: "sentence", dir: "auto" }),
    // The language of the main texts; a new assistant's are in the installation's.
    mainLanguage: choice([["", tx("Each widget's language")], ...interfaceLanguages()], a ? (a.mainLanguage ?? "") : (installationLanguage() ?? "")),
    groundedOnly: h("input", { type: "checkbox", checked: a ? a.groundedOnly : true }),
    followUps: h("input", { type: "checkbox", checked: a ? a.followUps : true }),
    queryRewrite: h("input", { type: "checkbox", checked: a ? a.queryRewrite : true }),
    agenticSearch: h("input", { type: "checkbox", checked: a ? a.agenticSearch : true }),
    clientTools: h("input", { type: "checkbox", checked: a ? a.clientTools : true }),
    redactPii: h("input", { type: "checkbox", checked: a ? a.redactPii : false }),
    memory: h("input", { type: "checkbox", checked: a ? a.memory : false }),
    handoffEnabled: h("input", { type: "checkbox", checked: a?.handoff?.enabled ?? false }),
    // Built-in texts show in the console's language; left as they are, each visitor reads them in their own.
    handoffMessage: h("input", { value: shownText("handoff", a?.handoff?.message ?? STANDARD_TEXTS.handoff), maxlength: 1000, dir: "auto" }),
    handoffUrl: h("input", { value: a?.handoff?.url ?? "", maxlength: 2048, placeholder: tx("e.g. {0}", "https://www.example.com/contacts") }),
    // The link's own name (1.0.54), e.g. the name of the office's form; empty: "Contact page" in the visitor's language.
    handoffUrlLabel: h("input", { value: a?.handoff?.urlLabel ?? "", maxlength: 60, placeholder: tx("Contact page"), "data-placeholder": "default", dir: "auto" }),
    handoffLabel: h("input", { value: a?.handoff?.label ?? "", maxlength: 60, placeholder: tx("Talk to a person"), "data-placeholder": "default", dir: "auto" }),
    // Empty: the server's team name in each visitor's language, shown here in the console's.
    handoffAgentName: h("input", { value: a?.handoff?.agentName ?? "", maxlength: 80, placeholder: tx("Operator"), "data-placeholder": "default", dir: "auto" }),
    // Asking first, the limit on a wait and the office's contacts after it (1.0.47).
    handoffConfirm: h("input", { type: "checkbox", checked: a?.handoff?.confirm ?? true }),
    handoffWaitMinutes: h("input", { type: "number", min: 1, max: 60, step: 1, required: true, value: String(a?.handoff?.waitMinutes ?? 3) }),
    handoffPhone: h("input", { type: "tel", value: a?.handoff?.phone ?? "", maxlength: 40, placeholder: tx("e.g. {0}", phoneExample()), dir: "ltr" }),
    handoffEmail: h("input", { type: "email", value: a?.handoff?.email ?? "", maxlength: 320, placeholder: tx("e.g. {0}", "info@example.com"), dir: "ltr" }),
    blockedTerms: h("textarea", { value: (a?.guardrails?.blockedTerms ?? []).join("\n"), rows: 3 }),
    blockedTopics: h("textarea", { value: (a?.guardrails?.blockedTopics ?? []).join("\n"), rows: 3, placeholder: tx("e.g. medical diagnosis\ncompetitor products") }),
    moderation: h("input", { type: "checkbox", checked: a?.guardrails?.moderation ?? false }),
    promptInjection: h("input", { type: "checkbox", checked: a?.guardrails?.promptInjection ?? false }),
    checkAnswers: h("input", { type: "checkbox", checked: a?.guardrails?.checkAnswers ?? true }),
    refusalMessage: h("textarea", { value: shownText("refusal", a?.guardrails?.refusalMessage ?? STANDARD_TEXTS.refusal), maxlength: 1000, rows: 2, class: "sentence", dir: "auto" }),
    changeNote: h("input", { maxlength: 300 }),
    tone: h("select", {}, [["neutral", tx("Neutral")], ["friendly", tx("Friendly")], ["formal", tx("Formal")]].map(([v, t]) => h("option", { value: v, text: t }))),
    length: h("select", {}, [["short", tx("Short")], ["medium", tx("Medium")], ["detailed", tx("Detailed")]].map(([v, t]) => h("option", { value: v, text: t }))),
    address: h("select", {}, Object.entries(ADDRESSES()).map(([v, t]) => h("option", { value: v, text: t }))),
    timeZone: zoneSelect(a?.style?.timeZone ?? "", {}, { empty: tx("The visitor's time zone") }),
    quotesMinRelevance: h("select", {}, quotesFloorOptions(a?.style?.quotesMinRelevance ?? null)),
    // Suggested questions besides the typed ones: a feed (a source of type suggestions), the verified answers used most.
    // One chosen since the lists were read has no name here: shown by its id, and kept unless changed.
    feedSource: namesSelect(choice([["", tx("None")], ...sources.filter((s) => s.type === "suggestions").map((s) => [s.id, s.name])], a?.suggestionSources?.feedSourceId ?? "")),
    verifiedAnswersSuggested: h("input", { type: "checkbox", checked: a?.suggestionSources?.verifiedAnswers ?? false }),
  };
  f.tone.value = a?.style?.tone ?? "neutral";
  f.length.value = a?.style?.length ?? "medium";
  f.address.value = a?.style?.address ?? "default";
  // The visitor texts as the form first showed them: left so, the stored text is sent back as it is.
  const opened = { handoff: f.handoffMessage.value, refusal: f.refusalMessage.value };
  const offered = offeredTeams(a, teams, f.handoffConfirm, teamsKnown);
  // The floor of answers without a model; its hint follows the choice (quotesFloorHint).
  let floorField = null;
  // Named by their place in the API's body, so a refused save marks the field at fault.
  const PATHS = {
    name: "name", instructions: "instructions", modelAlias: "modelAlias", greeting: "greeting", suggestions: "suggestions", placeholder: "placeholder", disclaimer: "disclaimer", mainLanguage: "mainLanguage",
    handoffMessage: "handoff.message", handoffUrl: "handoff.url", handoffUrlLabel: "handoff.urlLabel", handoffLabel: "handoff.label", handoffAgentName: "handoff.agentName",
    handoffWaitMinutes: "handoff.waitMinutes", handoffPhone: "handoff.phone", handoffEmail: "handoff.email",
    blockedTerms: "guardrails.blockedTerms", blockedTopics: "guardrails.blockedTopics", refusalMessage: "guardrails.refusalMessage",
    tone: "style.tone", length: "style.length", address: "style.address", timeZone: "style.timeZone", quotesMinRelevance: "style.quotesMinRelevance", changeNote: "changeNote",
    feedSource: "suggestionSources.feedSourceId",
  };
  for (const [k, path] of Object.entries(PATHS)) f[k].name = path;
  // New assistants can start from a template for a common use; it only fills the fields below.
  const templatePick = a ? null : h("select", {}, h("option", { value: "", text: tx("General assistant") }));
  // The template's name the form filled in: saved unchanged, it goes as a suggestion the server numbers when taken.
  let filledName = null;
  // The field's hint (lib/form.js field), changed with the template chosen.
  const templateHint = h("span", { text: tx("Fills instructions, texts and settings for a common use. You can change everything afterwards.") });
  if (templatePick) {
    // "General assistant" puts back what the form started with.
    const blank = {
      name: f.name.value, mainLanguage: f.mainLanguage.value, instructions: f.instructions.value, greeting: f.greeting.value, suggestions: f.suggestions.value,
      placeholder: f.placeholder.value, disclaimer: f.disclaimer.value, handoffEnabled: f.handoffEnabled.checked,
      handoffMessage: f.handoffMessage.value, handoffAgentName: f.handoffAgentName.value, tone: f.tone.value, length: f.length.value, blockedTopics: f.blockedTopics.value,
      refusalMessage: f.refusalMessage.value, redactPii: f.redactPii.checked, promptInjection: f.promptInjection.checked, moderation: f.moderation.checked,
      hint: templateHint.textContent,
    };
    // Listed in the console's language; the texts fill the form in the main texts' language (English when a template has none in it).
    const lists = {};
    const names = new Set();
    const listIn = (locale) =>
      (lists[locale] ??= api("GET", `/assistant-templates?locale=${locale}`).then((l) => {
        for (const o of l) names.add(o.name);
        return l;
      }));
    listIn(LANG)
      .then((list) => {
        for (const t of list) templatePick.append(h("option", { value: t.id, text: t.name }));
        templatePick.onchange = async () => {
          const id = templatePick.value;
          const t = list.find((x) => x.id === id);
          if (!t) {
            // The texts the form started with, and the language they are in (a template may have changed it).
            for (const k of ["mainLanguage", "instructions", "greeting", "suggestions", "placeholder", "disclaimer", "handoffMessage", "handoffAgentName", "tone", "length", "blockedTopics", "refusalMessage"]) f[k].value = blank[k];
            for (const k of ["handoffEnabled", "redactPii", "promptInjection", "moderation"]) f[k].checked = blank[k];
            if (names.has(f.name.value)) f.name.value = blank.name;
            filledName = null;
            templateHint.textContent = blank.hint;
            templatePick.dispatchEvent(new Event("input", { bubbles: true }));
            return;
          }
          const locale = templateLocale(f.mainLanguage.value || installationLanguage() || LANG);
          const listed = locale === LANG ? t : (await listIn(locale).catch(() => null))?.find((o) => o.id === id);
          const own = listed ?? t;
          // Another one picked meanwhile.
          if (templatePick.value !== id) return;
          // The main texts' language is the one the template's texts are in (English when it has none in the chosen one).
          f.mainLanguage.value = listed ? locale : LANG;
          const x = own.assistant;
          if (!f.name.value.trim() || names.has(f.name.value)) f.name.value = filledName = own.name;
          f.instructions.value = x.instructions;
          f.greeting.value = x.greeting;
          f.suggestions.value = x.suggestions.join("\n");
          f.placeholder.value = x.placeholder ?? "";
          f.disclaimer.value = x.disclaimer ?? "";
          f.handoffEnabled.checked = x.handoff.enabled;
          f.handoffMessage.value = x.handoff.message;
          f.handoffAgentName.value = x.handoff.agentName ?? blank.handoffAgentName;
          f.tone.value = x.style.tone;
          f.length.value = x.style.length;
          f.blockedTopics.value = x.blockedTopics.join("\n");
          // Optional template settings; a template without them leaves the form's defaults.
          f.refusalMessage.value = x.refusalMessage ?? blank.refusalMessage;
          f.redactPii.checked = x.redactPii ?? blank.redactPii;
          f.promptInjection.checked = x.promptInjection ?? blank.promptInjection;
          f.moderation.checked = x.moderation ?? blank.moderation;
          templateHint.textContent = `${t.description} ${tx("Fits: {0}.", t.fitsFor)}`;
          // The hints of the texts in other languages follow.
          templatePick.dispatchEvent(new Event("input", { bubbles: true }));
        };
      })
      .catch(() => templatePick.closest("label")?.remove());
  }
  const playbookChecks = playbookList.map((x) => {
    const c = h("input", { type: "checkbox", name: "playbookIds", value: x.id, checked: a?.playbookIds?.includes(x.id) });
    return h("label", { class: "check parts" }, c, h("span", { class: "check-name", text: x.title }), h("code", { text: x.name }), x.enabled ? null : h("span", { class: "badge", text: tx("disabled") }));
  });
  const actionChecks = actionList.map((x) => {
    const c = h("input", { type: "checkbox", name: "actionIds", value: x.id, checked: a?.actionIds?.includes(x.id) });
    return h("label", { class: "check parts" }, c, h("span", { class: "check-name", text: x.title }), h("code", { text: x.name }), x.confirm ? h("span", { class: "badge warn", text: tx("asks first") }) : null, x.enabled ? null : h("span", { class: "badge", text: tx("disabled") }));
  });
  const mcpChecks = mcpList.map((x) => {
    const c = h("input", { type: "checkbox", name: "mcpServerIds", value: x.id, checked: a?.mcpServerIds?.includes(x.id) });
    // In use: approved as listed now, allowed and the server on; the API says how a call runs only for those (confirm).
    const inUse = x.tools.filter((t) => typeof t.confirm === "boolean").length;
    const count = x.tools.length
      ? plural(x.tools.length, tx("{0} of 1 tool in use", fmtNumber(inUse)), tx("{0} of {1} tools in use", fmtNumber(inUse), fmtNumber(x.tools.length)))
      : plural(x.tools.length, tx("{0} tool", fmtNumber(x.tools.length)), tx("{0} tools", fmtNumber(x.tools.length)));
    return h(
      "label",
      { class: "check parts" },
      c,
      h("span", { class: "check-name", text: x.title }),
      h("span", { class: "muted small", text: count }),
      x.pendingTools ? h("span", { class: "badge warn", text: plural(x.pendingTools, tx("1 tool to approve"), tx("{0} tools to approve", fmtNumber(x.pendingTools))) }) : null,
      x.lastError ? h("span", { class: "badge bad", text: tx("error") }) : null,
      x.enabled ? null : h("span", { class: "badge", text: tx("disabled") }),
    );
  });
  f.modelAlias.value = a?.modelAlias ?? "standard";
  // A feed of suggested questions holds no knowledge: it is chosen under "Also show".
  const sourceChecks = sources.filter((s) => s.type !== "suggestions").map((s) => {
    const c = h("input", { type: "checkbox", name: "sourceIds", value: s.id, checked: a?.sourceIds.includes(s.id) });
    return h("label", { class: "check parts" }, c, h("span", { class: "check-name", text: s.name }), h("span", { class: "badge as-is", text: s.access.map(accessLabel).join(", ") }));
  });
  /** Assigned items the form has no box for that the server said no longer exist: left out of the next save. */
  const gone = new Set();
  /** The ids ticked, and the assigned ones the form has no box for (attached since its lists were read): kept. */
  const picked = (checks, assigned = []) => {
    const boxes = checks.map((l) => l.querySelector("input"));
    const shown = new Set(boxes.map((c) => c.value));
    return [...boxes.filter((c) => c.checked).map((c) => c.value), ...assigned.filter((id) => !shown.has(id) && !gone.has(id))];
  };
  const msg = h("div");
  // A text left as the form showed it goes back as stored (a built-in or template text is stored in English,
  // and each visitor reads it in their own language); the built-in text typed in the console's language counts as built-in.
  const visitorText = (kind, input, stored) => {
    const typed = input.value.trim();
    if (!typed) return STANDARD_TEXTS[kind];
    if (typeof stored === "string" && input.value === opened[kind]) return stored;
    return typed === standardShown()[kind] ? STANDARD_TEXTS[kind] : typed;
  };
  // Lists with limits of the API: the browser stops the save and points at the field.
  const listRule = (el, max, maxLength, tooMany, tooLong, minLength = 1, tooShort = "") => {
    const check = () => {
      const items = lines(el.value);
      el.setCustomValidity(items.length > max ? tooMany(items.length - max) : items.some((x) => x.length > maxLength) ? tooLong : items.some((x) => x.length < minLength) ? tooShort : "");
    };
    el.addEventListener("input", check);
    check();
  };
  listRule(f.suggestions, 6, 120, (n) => tx("Up to 6 suggested questions: remove {0}.", fmtNumber(n)), tx("Each suggested question can have up to 120 characters."));
  listRule(f.blockedTopics, 30, 200, (n) => tx("Up to 30 blocked topics: remove {0}.", fmtNumber(n)), tx("Each blocked topic can have up to 200 characters."), 3, tx("Each blocked topic needs at least 3 characters."));
  listRule(f.blockedTerms, 500, 100, (n) => tx("Up to 500 blocked terms: remove {0}.", fmtNumber(n)), tx("Each blocked term can have up to 100 characters."));
  // A visitor text with a built-in wording, as its main text: "" while it is a built-in or template text (each visitor reads it in their language).
  const ownText = (kind, input) => {
    const v = input.value.trim();
    return !v || v === standardShown()[kind] || isStandardText(kind, v) || selfTranslating(kind, v) ? "" : v;
  };
  const handoffOn = () => f.handoffEnabled.checked;
  // The AI notice shows on a widget or a channel of this assistant, as last read: only then a version is asked for it.
  const noticeShown = !!a && widgetList.some((w) => w.assistantId === a.id && showsNotice(w));
  // A version: the same visitor texts in one more language, each over its main text. Named after their place in the API.
  const version = (code) => {
    const s = a?.texts?.[code] ?? {};
    const line = (key, label, max, main, opts = {}) => {
      // The sentences of the main texts on two lines (the disclaimer, the refusal), as there.
      const control = SENTENCES.has(key) ? h("textarea", { value: s[key] ?? "", maxlength: max, rows: 2, class: "sentence" }) : h("input", { value: s[key] ?? "", maxlength: max });
      return versionField(code, { label, control, path: `texts.${code}.${key}`, value: () => control.value.trim() || undefined, main, ...opts });
    };
    const typed = (input) => () => input.value.trim();
    const suggestions = h("textarea", { value: (s.suggestions ?? []).join("\n"), rows: 3 });
    listRule(suggestions, 6, 120, (n) => tx("Up to 6 suggested questions: remove {0}.", fmtNumber(n)), tx("Each suggested question can have up to 120 characters."));
    const fields = {
      name: line("name", tx("Name"), 100, typed(f.name)),
      greeting: line("greeting", tx("Greeting"), 500, typed(f.greeting)),
      suggestions: versionField(code, {
        label: tx("Suggested questions"),
        control: suggestions,
        path: `texts.${code}.suggestions`,
        value: () => (lines(suggestions.value).length ? lines(suggestions.value) : undefined),
        main: () => lines(f.suggestions.value).join(" · "),
        // None in this language rather than the main ones: a question is sent as written, and brings an answer in its language.
        empty: tx("Empty: no suggested questions in this language."),
      }),
      placeholder: line("placeholder", tx("Input placeholder"), 120, typed(f.placeholder), { builtIn: BUILT_IN() }),
      disclaimer: line("disclaimer", tx("Disclaimer"), 300, typed(f.disclaimer), { counts: () => noticeShown && !!f.disclaimer.value.trim() }),
      handoffLabel: line("handoffLabel", tx("“Talk to a person” button text"), 60, typed(f.handoffLabel), { builtIn: BUILT_IN(), counts: () => handoffOn() && !!f.handoffLabel.value.trim() }),
      handoffUrlLabel: line("handoffUrlLabel", tx("Contact link text"), 60, typed(f.handoffUrlLabel), {
        builtIn: BUILT_IN(),
        counts: () => handoffOn() && !!f.handoffUrl.value.trim() && !!f.handoffUrlLabel.value.trim(),
      }),
      teamName: line("teamName", tx("Team name people see"), 80, typed(f.handoffAgentName), { builtIn: BUILT_IN(), counts: () => handoffOn() && !!f.handoffAgentName.value.trim() }),
      refusalMessage: line("refusalMessage", tx("Refusal message"), 1000, () => ownText("refusal", f.refusalMessage), { builtIn: BUILT_IN() }),
    };
    // The handoff message's versions stay where the API keeps them (handoff.messages).
    const messageInput = h("input", { value: a?.handoff?.messages?.[code] ?? "", maxlength: 1000 });
    const message = versionField(code, {
      label: tx("Message shown to the person"),
      control: messageInput,
      path: `handoff.messages.${code}`,
      value: () => messageInput.value.trim() || undefined,
      // Without one, visitors writing this language read the built-in message in it, or, when the main one is the
      // team's own, a line in their language before it as written (i18n/messages.ts handoffMessage). It follows the main field.
      main: () => {
        const own = ownText("handoff", f.handoffMessage);
        return own ? tx("“{0}”", own.length > 120 ? `${own.slice(0, 120)}…` : own) : "";
      },
      lead: tx("Empty: visitors who write in this language read one line in their language, then the main message as written:"),
      // That sentence takes four lines on a phone: two more show how the main message begins.
      lines: 6,
      builtIn: tx("Empty: visitors who write in this language read the built-in message, in this language."),
      counts: () => handoffOn() && !!ownText("handoff", f.handoffMessage),
    });
    const all = [...Object.values(fields), message];
    return {
      el: [
        fields.name.el,
        fields.greeting.el,
        fields.suggestions.el,
        row(fields.placeholder.el, fields.disclaimer.el),
        h("fieldset", { class: "box" }, h("legend", { text: tx("Human handoff") }), message.el, row(fields.handoffLabel.el, fields.teamName.el), row(fields.handoffUrlLabel.el)),
        fields.refusalMessage.el,
      ],
      missing: () => all.filter((x) => x.missing()).length,
      // Texts the chat shows (the others the server picks by the language visitors write in).
      onScreen: () => showsAssistantTexts(versionValue(s, fields)),
      refresh: (lang) => all.forEach((x) => x.refresh(lang)),
      value: () => versionValue(s, fields),
      message: message.value,
    };
  };
  const bar = languageBar({
    legend: tx("Texts for visitors"),
    main: [
      narrow(field(tx("Language of the main texts"), f.mainLanguage, tx("The language of these texts. Not set: each widget's language."))),
      field(tx("Greeting (optional)"), f.greeting),
      field(tx("Suggested questions (optional)"), f.suggestions, tx("One per line, up to 6.")),
      row(field(tx("Input placeholder (optional)"), f.placeholder), field(tx("Disclaimer (optional)"), f.disclaimer)),
    ],
    codes: [...new Set([...Object.keys(a?.texts ?? {}), ...Object.keys(a?.handoff?.messages ?? {})])],
    mainLanguage: () => f.mainLanguage.value || null,
    version,
    // Versions need the main texts' language first: each widget then knows which texts are in its own.
    beforeAdd: () => {
      if (f.mainLanguage.value) return true;
      bar.reveal(f.mainLanguage);
      markField(f.mainLanguage, tx("First choose the language of the main texts, then add a language."));
      return false;
    },
  });
  /** What to check before saving, in the form as it is now (the readiness check says the same of what is saved, as advice). */
  const languageNotes = () => {
    const lang = f.mainLanguage.value || null;
    const versions = bar.versions();
    const out = [];
    if (!lang && [...versions.values()].some((v) => v.onScreen())) out.push(tx("Choose the language of the main texts: widgets need it to show the texts in their language."));
    if (lang && versions.has(lang)) out.push(tx("{0} is the language of the main texts, so its own texts are not used.", languageName(lang)));
    out.push(...versionNotes([...versions].filter(([code]) => code !== lang)));
    // A widget in another language with no version in it: it shows these texts under its own interface.
    for (const w of a && lang ? widgetList.filter((x) => x.assistantId === a.id) : []) {
      const W = w.defaultLocale ?? installationLanguage();
      if (W && W !== lang && !versions.get(W)?.onScreen()) out.push(tx("Widget “{0}” is in {1} and these texts have none in {1}: it shows them in {2}.", w.name, languageName(W), languageName(lang)));
    }
    return out;
  };
  const notes = saveNotes();
  // The revision this form started from (an assistant's is its version): the server refuses a save over a newer one,
  // and the person is asked first (see savedMeanwhile).
  const base = a ? { revision: a.revision ?? a.version } : null;
  /** The handoff message's versions, as the API takes them (handoff.messages). */
  const versionMessages = () => Object.fromEntries([...bar.versions()].map(([code, v]) => [code, v.message()]).filter(([, text]) => text));
  // The texts in other languages as the form opened them. Left so, a save does not send them: versions someone else
  // saved meanwhile are kept (the API keeps what is not sent).
  const openedTexts = a && JSON.stringify(versionTexts(bar.versions()));
  const openedMessages = a && JSON.stringify(versionMessages());
  const outside = sourcesSection(a);
  // The configuration in the form, as the API takes it (saved on submit, tried in the preview).
  const collect = () => ({
    name: f.name.value.trim(),
    instructions: f.instructions.value,
    modelAlias: f.modelAlias.value,
    mainLanguage: f.mainLanguage.value || null,
    texts: versionTexts(bar.versions()),
    greeting: f.greeting.value,
    suggestions: lines(f.suggestions.value),
    placeholder: f.placeholder.value.trim() || null,
    disclaimer: f.disclaimer.value.trim() || null,
    sourceIds: picked(sourceChecks, a?.sourceIds),
    suggestionSources: { feedSourceId: f.feedSource.value || null, verifiedAnswers: f.verifiedAnswersSuggested.checked },
    groundedOnly: f.groundedOnly.checked,
    mcpServerIds: picked(mcpChecks, a?.mcpServerIds),
    actionIds: picked(actionChecks, a?.actionIds),
    followUps: f.followUps.checked,
    queryRewrite: f.queryRewrite.checked,
    agenticSearch: f.agenticSearch.checked,
    clientTools: f.clientTools.checked,
    redactPii: f.redactPii.checked,
    memory: f.memory.checked,
    playbookIds: picked(playbookChecks, a?.playbookIds),
    style: { tone: f.tone.value, length: f.length.value, address: f.address.value, timeZone: f.timeZone.value.trim() || null, quotesMinRelevance: f.quotesMinRelevance.value === "" ? null : Number(f.quotesMinRelevance.value) },
    handoff: {
      enabled: f.handoffEnabled.checked,
      message: visitorText("handoff", f.handoffMessage, a?.handoff?.message),
      url: f.handoffUrl.value.trim() || null,
      urlLabel: f.handoffUrlLabel.value.trim() || null,
      label: f.handoffLabel.value.trim() || null,
      agentName: f.handoffAgentName.value.trim() || null,
      messages: versionMessages(),
      confirm: f.handoffConfirm.checked,
      waitMinutes: Number(f.handoffWaitMinutes.value),
      // One choice for now: shown as a line, not a list (1.0.47).
      afterWait: a?.handoff?.afterWait ?? "contacts",
      phone: f.handoffPhone.value.trim() || null,
      email: f.handoffEmail.value.trim() || null,
      ...offered.value(),
    },
    guardrails: {
      blockedTerms: lines(f.blockedTerms.value),
      blockedTopics: lines(f.blockedTopics.value),
      moderation: f.moderation.checked,
      promptInjection: f.promptInjection.checked,
      checkAnswers: f.checkAnswers.checked,
      refusalMessage: visitorText("refusal", f.refusalMessage, a?.guardrails?.refusalMessage),
      ...(a?.guardrails?.supportMessage ? { supportMessage: a.guardrails.supportMessage } : {}),
    },
    ...outside.body(),
  });
  // The preview answers with what the form holds now; a new assistant has no name until it is typed.
  // It runs the model like a change would, so read-only roles do not get it.
  const pane = canWrite
    ? previewPane(() => {
        const draft = collect();
        return { ...(a ? { assistantId: a.id } : {}), draft: { ...draft, name: draft.name || tx("New assistant") } };
      }, (err) => offered.said(err))
    : null;
  // The categories follow the console's form pattern (lib/form.js, docs/console-form-pattern.md): what most assistants
  // set first, the settings most never change under «Advanced settings» at a category's end, closed; one short line under
  // a field and the details behind the «?» after its label, so each category's hints stay whole (`fullHelp`).
  // A line above a choice that applies to everything listed before it.
  const separated = (el) => (el.classList.add("sf-sep"), el);
  // A floor set for answers without a model shows where it is: its fold starts open then.
  const unfolded = (el, open) => ((el.open = open), el);
  const items = [
    {
      key: "general",
      label: tx("General"),
      content: [
        group(
          null,
          null,
          templatePick ? field(tx("Start from"), templatePick, templateHint) : null,
          row(field(tx("Name"), f.name, tx("The chat's title.")), field(tx("Model type"), f.modelAlias, null, tx("With Private, search and small tasks also use only models on your network or approved for confidential data."))),
          field(tx("Instructions (optional)"), f.instructions, tx("Tone, scope, what to do when unsure."), tx("Safety rules and citing the sources always apply.")),
        ),
      ],
    },
    {
      key: "texts",
      label: tx("Texts for visitors"),
      intro: tx("Greeting, suggested questions and the other texts visitors read, in each language."),
      content: [
        bar.el,
        group(
          tx("Suggested questions: also show"),
          tx("These show only when the sources answer them, up to 6 suggested questions in all."),
          field(tx("Feed of suggested questions"), f.feedSource, tx("Its questions come after the ones typed here."), tx("Add a feed under Knowledge, as Suggested questions (feed).")),
          tick(
            f.verifiedAnswersSuggested,
            tx("The verified answers people use most"),
            tx("Cited for at least 3 people in the last 30 days, from sources everyone may read, as the team wrote their question."),
            tx("Answers saved before version 1.0.43 are not marked as a person's words: before turning this on, check that the first question line of each reads as your team would ask it."),
          ),
        ),
        a ? suggestionsSeen(a) : null,
      ],
    },
    {
      key: "knowledge",
      label: tx("Knowledge"),
      intro: tx("What the assistant answers from."),
      content: [
        group(
          tx("Knowledge sources"),
          null,
          sourceChecks.length ? sourceChecks : h("span", { class: "muted", text: tx("No sources yet.") }),
          separated(tick(f.groundedOnly, tx("Answer only from knowledge sources (recommended for support)"))),
        ),
        group(tx("Playbooks"), null, playbookChecks.length ? playbookChecks : h("span", { class: "muted", text: tx("No playbooks yet. Write them under Playbooks.") })),
        ...outside.groups,
        unfolded(advanced(
          group(
            null,
            null,
            narrow(
              floorField = field(
                tx("Answers without an AI model"),
                f.quotesMinRelevance,
                tx("How closely a passage must match the question to be quoted."),
                tx("Server setting: normally Lenient. Off: the closest passages are quoted, even unrelated ones.") +
                  " " +
                  tx("Without a model the assistant quotes a passage only when it covers enough of the question's words: a word in its title or heading counts fully, a word only in its text half, and at least one must be in the title or heading (Lenient: a quarter; Strict: half). If the server allows it, a passage very close in meaning is quoted too, for example for questions in other languages. Otherwise it says nothing was found."),
              ),
            ),
            tick(f.queryRewrite, tx("Understand follow-up questions in context"), tx("Rewrites a follow-up question with what came before, before the search.")),
            tick(f.agenticSearch, tx("Let the model run extra knowledge searches")),
          ),
        ), a?.style?.quotesMinRelevance != null),
      ],
    },
    {
      key: "answers",
      label: tx("Answers"),
      intro: tx("How the assistant writes and what it does around its answers."),
      content: [
        group(
          null,
          null,
          row(field(tx("Tone"), f.tone), field(tx("Answer length"), f.length)),
          field(tx("Form of address"), f.address, tx("How answers address visitors, in every language. The built-in messages follow it where a language has them in that form (Italian).")),
          tick(f.followUps, tx("Suggest follow-up questions after answers")),
          tick(f.redactPii, tx("Mask personal data"), tx("E-mails, phone numbers, tax codes, VAT numbers, card numbers and IBANs.")),
          tick(f.memory, tx("Remember signed-in users across conversations"), tx("They can see and erase it in the widget.")),
        ),
        advanced(
          group(
            null,
            null,
            // A list to pick from; its first choice, the visitor's own time zone, saves none.
            narrow(field(tx("Time zone"), f.timeZone, tx("What «today» and «now» mean in answers."))),
          ),
        ),
      ],
    },
    {
      key: "handoff",
      label: tx("Human handoff"),
      intro: tx("When and how people reach a person of the team."),
      content: [
        group(
          null,
          null,
          tick(f.handoffEnabled, tx("Offer “Talk to a person”"), tx("Requests appear in the Inbox, and reach a webhook if you use one for them.")),
          field(tx("Message shown to the person (optional)"), f.handoffMessage, tx("Left as suggested, each person reads it in their own language.")),
          // Empty: «Operator» in the person's language, as the placeholder shows.
          row(field(tx("“Talk to a person” button text (optional)"), f.handoffLabel), field(tx("Team name people see (optional)"), f.handoffAgentName, tx("When the person answering has no name of their own."))),
          tick(f.handoffConfirm, tx("Ask for confirmation before handing over to a person"), tx("A card with Yes and No: nothing reaches the team before Yes.")),
          offered.el,
        ),
        group(
          tx("When nobody answers"),
          null,
          row(
            field(tx("Maximum wait (minutes)"), f.handoffWaitMinutes, tx("From 1 to 60. Then the request ends and the person gets the office's contacts.")),
            field(tx("After the wait"), h("span", { class: "static-value", text: tx("Show the office's contacts") }), tx("The contact link, phone and e-mail below, as buttons.")),
          ),
          // The office's contacts together: the link also goes with the message after a request, named by its text.
          row(
            field(tx("Contact link address (optional)"), f.handoffUrl),
            field(tx("Contact link text (optional)"), f.handoffUrlLabel, tx("For example, the name of the office's form. Empty: the text shown here, in the person's language.")),
          ),
          row(field(tx("Office phone (optional)"), f.handoffPhone), field(tx("Office e-mail (optional)"), f.handoffEmail)),
        ),
      ],
    },
    {
      key: "safety",
      label: tx("Guardrails"),
      intro: tx("What the assistant refuses, and the message it gives instead."),
      content: [
        group(
          null,
          null,
          row(field(tx("Blocked terms (optional)"), f.blockedTerms, tx("One per line: questions containing one are refused without calling the model.")), field(tx("Blocked topics (optional)"), f.blockedTopics, tx("Checked by a classifier on the fast model."))),
          tick(f.moderation, tx("Refuse harmful requests"), tx("Violence, weapons, self-harm, sexual content, hate, illegal activity.")),
          tick(f.promptInjection, tx("Refuse attempts to override the instructions or reveal the prompt")),
          tick(f.checkAnswers, tx("Replace answers that contain a blocked term")),
          field(tx("Refusal message (optional)"), f.refusalMessage, tx("Left as suggested, each person reads it in their own language.")),
        ),
      ],
    },
    {
      // Actions, MCP servers and the page's tools: what the assistant can do besides answering (the tools of mature
      // assistant consoles). Not «Advanced settings»: that is the folded end of a category.
      key: "tools",
      label: tx("Tools"),
      intro: tx("Actions, MCP servers and tools from the page."),
      content: [
        group(tx("Actions"), null, actionChecks.length ? actionChecks : h("span", { class: "muted", text: tx("No actions yet. Create them under Actions.") })),
        group(tx("MCP servers"), null, mcpChecks.length ? mcpChecks : h("span", { class: "muted", text: tx("None connected. Add them under MCP servers.") })),
        group(tx("Page tools"), null, tick(f.clientTools, tx("Accept tools registered by the host page"))),
      ],
    },
  ];
  const syncFloor = () => setHint(floorField, quotesFloorHint(f.quotesMinRelevance.value, serverDefaults?.quotesMinRelevance));
  f.quotesMinRelevance.addEventListener("change", syncFloor);
  syncFloor();
  const cats = sections({
    start: section,
    items: items.map((item) => ({ ...item, fullHelp: true })),
    aside: pane,
    asideLabel: tx("Try it"),
  });
  const form = h(
    "form",
    {
      class: "sf-form",
      onsubmit: (e) =>
        busySubmit(e, async () => {
          msg.replaceChildren();
          const body = {
            ...collect(),
            ...(f.changeNote.value.trim() ? { changeNote: f.changeNote.value.trim() } : {}),
            // The template it starts from: the readiness check compares its safeguards with the template's.
            ...(templatePick?.value ? { templateId: templatePick.value } : {}),
            ...(filledName && f.name.value.trim() === filledName ? { nameIsSuggestion: true } : {}),
          };
          if (JSON.stringify(body.texts) === openedTexts) delete body.texts;
          if (JSON.stringify(body.handoff.messages) === openedMessages) delete body.handoff.messages;
          // Only the lists of items the person changed: the others stay as saved, items someone else attached meanwhile too.
          if (a) for (const k of LISTS) if (sameItems(body[k], a[k])) delete body[k];
          try {
            const out = a
              ? await savedMeanwhile("PATCH", `/assistants/${a.id}`, body, base, {
                  ask: tx("Someone else saved this assistant meanwhile. Replace their version with yours? To see their changes, close this window and open the assistant again."),
                  notSaved: tx("Not saved. To see their changes, close this window and open the assistant again."),
                }, msg)
              : await api("POST", "/assistants", body);
            if (!out) return;
            saved?.();
            dlg.close();
            done();
            if (!a) toast(tx("Assistant “{0}” created.", out.name));
            // Another model alias: offer to run its quality tests again. Then what its widgets still need, when
            // something blocking is open (a new assistant has no widgets yet), unless the person has left this
            // page meanwhile (a link in the offer opens a test run). An offer that cannot load says why first.
            if (a) {
              const page = currentPage();
              const failed = (err) => new Promise((closed) => showError(err).addEventListener("close", closed, { once: true }));
              const at = clock();
              const said = tx("Saved at {0} (version {1})", at, out.version);
              // The offer says nothing of the save: the message does, at once.
              const offers = out.modelAlias !== a.modelAlias;
              if (offers) toast(said);
              const rerun = offers
                ? offerQualityRuns([out.id], tx("This assistant now uses the model type {0}, so its answers may change. Run its quality tests to compare with the last results.", typeName(out.modelAlias))).catch(failed)
                : Promise.resolve();
              rerun
                .then(() => saidOnce(said, showReadinessIfOpen({ assistantId: out.id, page, said: tx("Assistant saved at {0} (version {1})", at, out.version) }), { told: offers }))
                .catch(showError);
            }
          } catch (err) {
            for (const id of goneUnseen(err, form)) gone.add(id);
            msg.replaceChildren(...[offered.notice(err, form)].flat());
            // A refused value: its category is shown, and its language's tab when it is a text of another language.
            const bad = form.querySelector('[aria-invalid="true"]');
            if (bad) {
              cats.reveal(bad, false);
              bar.reveal(bad);
              bad.focus();
            }
          }
        }),
    },
    cats.el,
    sectionFoot(
      notes,
      msg,
      canWrite ? h("button", { class: "btn primary", type: "submit", text: a ? tx("Save") : tx("Create") }) : null,
      // The label says what the note is for, with «(optional)» as every optional field; no hint, which would widen the
      // label's column and narrow the box. Not on a new assistant: nothing has changed yet (its history starts with
      // «Created»).
      a ? field(tx("Note for the history (optional)"), f.changeNote) : null,
      { create: !a },
    ),
  );
  // Tab names, counts and the notes follow the form.
  const sync = () => {
    bar.refresh();
    notes.show(languageNotes());
  };
  form.addEventListener("input", sync);
  form.addEventListener("change", sync);
  sync();
  // Escape, Close, Back or the menu ask first when the form has changes that are not saved.
  const saved = canWrite ? guardUnsaved(form) : null;
  const dlg = modal(a ? (canWrite ? tx("Edit {0}", a.name) : a.name) : tx("New assistant"), form, { full: true });
}

/**
 * What visitors see now of the saved suggested questions: each list, where each question came from, whether the
 * sources answer it, and whether it shows while no AI model answers. Read each time it opens (a check may have
 * ended meanwhile), one read at a time.
 */
function suggestionsSeen(a) {
  const body = h("div", {});
  const box = disclosure(tx("What visitors see now"), body);
  let reading = false;
  box.addEventListener("toggle", () => {
    if (!box.open || reading) return;
    reading = true;
    body.replaceChildren(h("p", { class: "muted", text: tx("Loading…") }));
    const show = (v) => body.replaceChildren(...suggestionsShown(v, a, show));
    api("GET", `/assistants/${a.id}/suggestions`)
      .then(show, (err) => body.replaceChildren(notice(errorText(err), true)))
      .finally(() => (reading = false));
  });
  return box;
}

const SUGGESTION_ORIGINS = {
  typed: tx("Typed"),
  "top-question": tx("Visitors' questions (Insights)"),
  feed: tx("Feed"),
  answers: tx("Verified answers people use most"),
};

/** The lists of "What visitors see now"; `show` draws them again after Hide or Show again. */
function suggestionsShown(v, a, show) {
  const when = v.checkedAt ? tx("Checked against the sources on {0}.", fmtDate(v.checkedAt)) : tx("Not checked against the sources yet.");
  const head = [tx("As saved."), when, v.checking ? tx("A check is under way: the marks may change in a moment.") : ""].filter(Boolean).join(" ");
  const badge = (kind, text) => h("span", { class: `badge${kind ? ` ${kind}` : ""}`, text });
  // The marks and the button under the question, in its cell (GitHub's and Linear's list rows): the question keeps the
  // width and shows whole, the marks wrap under it.
  const row = (x) =>
    h(
      "tr",
      { "data-id": x.itemId },
      h(
        "td",
        { "data-label": tx("Suggested question") },
        h("div", { dir: "auto", text: x.text }),
        h(
          "div",
          { class: "row sugg-marks", style: "margin-top:var(--space-1)" },
          x.hidden
            ? badge("", tx("Hidden by the team"))
            : [
                x.answered === null ? badge("", tx("Not checked yet")) : x.answered ? badge("ok", tx("Answered by the sources")) : badge("warn", tx("No answer in the sources")),
                badge("", x.shown.quotes ? tx("Shown when no AI model answers") : tx("Hidden when no AI model answers")),
              ],
          // Feed and verified-answer items: a person may hide one, also from later reads.
          x.itemId && allowed("config:write")
            ? h("button", {
                class: "btn",
                type: "button",
                text: x.hidden ? tx("Show again") : tx("Hide"),
                onclick: safely(async (e) => {
                  const list = e.currentTarget.closest("table").parentElement;
                  show(await api("PATCH", `/assistants/${a.id}/suggestions/${x.itemId}`, { hidden: !x.hidden }));
                  // Drawn again: the focus on the same question's button.
                  if (document.activeElement === document.body) list.querySelector(`tr[data-id="${x.itemId}"] button`)?.focus();
                }),
              })
            : null,
        ),
      ),
      h("td", { class: "small muted", "data-label": tx("Comes from"), text: SUGGESTION_ORIGINS[x.origin] ?? x.origin }),
    );
  const lists = v.lists.filter((l) => l.items.length);
  return [
    h("p", { class: "muted small", text: head }),
    ...lists.flatMap((l) => [
      h("p", { class: "small", style: "margin:12px 0 4px" }, h("strong", { text: l.language ? languageName(l.language) : tx("Main texts") })),
      h("table", { class: "stacked" }, h("tbody", {}, l.items.map(row))),
    ]),
    lists.length ? null : h("p", { class: "muted", text: tx("No suggested questions.") }),
    helpLine(tx("With quotes only, only the questions your knowledge answers show."), tx("While an AI model answers, typed questions always show.")),
    lists.some((l) => l.items.some((x) => x.itemId)) ? h("p", { class: "muted small", text: tx("Feed items and verified answers show only when the sources answer them. Hiding a feed's item hides it for every assistant that shows the feed.") }) : null,
  ].filter(Boolean);
}

/**
 * A small chat that answers with an unsaved configuration (POST /assistants/preview): nothing is stored,
 * and actions, MCP tools and page tools do not run. `config()` returns { assistantId?, draft }.
 */
const answerBody = async (text) => answerNode(text, await loadMarkdown());

/** `refusal(err)`: words of the form for a refusal it knows (a deleted group), else null. */
function previewPane(config, refusal = null) {
  let history = [];
  // Bumped by "Start over", so an answer still on its way does not bring the cleared turns back.
  let generation = 0;
  const log = h("div", { class: "pv-log", "aria-live": "polite" }, h("p", { class: "muted small", text: tx("Uses the settings in the form, also unsaved ones.") }));
  const input = h("textarea", { rows: 2, maxlength: 4000, placeholder: tx("Ask a question…"), "aria-label": tx("Question") });
  const askButton = h("button", { class: "btn primary", type: "submit", text: tx("Ask") });
  const reset = h("button", { class: "btn", type: "button", text: tx("Start over") });
  const turn = (who, cls, ...content) => {
    const el = h("div", { class: `bubble ${cls}` }, h("div", { class: "who", text: who }), ...content);
    log.append(el);
    log.scrollTop = log.scrollHeight;
    keepInView();
    return el;
  };
  // Where the log grows with the page (a phone), the question field and its buttons are kept above the editor's save bar
  // as the turns come in (the dialog's scroll padding, admin.css): the buttons come last, so bringing them into view
  // brings the whole composer. Where it is visible already, nothing moves.
  const buttons = h("div", { class: "row" }, askButton, reset);
  const keepInView = () => {
    if (document.activeElement === input) buttons.scrollIntoView({ block: "nearest" });
  };
  // Tapping the field brings the field into view, as the browser does: its buttons too.
  input.addEventListener("focus", () => requestAnimationFrame(keepInView));
  reset.onclick = () => {
    generation += 1;
    history = [];
    log.replaceChildren(h("p", { class: "muted small", text: tx("Uses the settings in the form, also unsaved ones.") }));
    input.focus();
  };
  const submit = async () => {
    const question = input.value.trim();
    if (!question || askButton.disabled) return;
    if (log.firstChild?.tagName === "P") log.replaceChildren();
    input.value = "";
    askButton.disabled = true;
    const started = generation;
    turn(tx("You"), "visitor", h("div", { class: "body", text: question }));
    const pending = turn(tx("Assistant"), "ai", h("div", { class: "body muted", text: tx("Thinking…") }));
    try {
      const r = await api("POST", "/assistants/preview", { ...config(), question, history });
      const answer = await answerBody(r.answer || "…");
      // Checked after every wait: a reset during either drops this answer.
      if (started !== generation) return;
      const notes = [];
      if (r.guardrail) notes.push(h("span", { class: "badge warn", text: tx("Refused by a guardrail: {0}", GUARDRAIL_LABELS[r.guardrail.kind] ?? r.guardrail.kind) }));
      else if (r.refused) notes.push(h("span", { class: "badge warn", text: tx("Refused") }));
      if (r.handoff) notes.push(h("span", { class: "badge", text: tx("Asked for a person") }));
      const used = r.usage.inputTokens + r.usage.outputTokens;
      // replaceChildren would print a null as text: keep only the parts there are.
      pending.replaceChildren(...[
        h("div", { class: "who", text: tx("Assistant") }),
        answer,
        r.citations.length
          ? h("ol", { class: "pv-cites small" }, r.citations.map((c) => h("li", { value: c.index }, c.url ? h("a", { href: c.url, target: "_blank", rel: "noopener", text: c.title }) : c.title, c.verified ? h("span", { class: "badge ok", text: tx("verified") }) : null)))
          : null,
        h("div", { class: "pv-meta small muted" }, ...notes, used ? tx("{0} tokens · {1}", fmtNumber(used), fmtDuration(r.latencyMs)) : fmtDuration(r.latencyMs)),
      ].filter(Boolean));
      // Refused questions never reach the model, so they stay out of the context of the next one.
      // Earlier turns are limited to 8000 characters each; a longer answer keeps its beginning as context.
      if (!r.guardrail) history = [...history, { role: "user", content: question }, { role: "assistant", content: (r.answer || "…").slice(0, 8000) }].slice(-20);
    } catch (err) {
      if (started !== generation) return;
      pending.replaceChildren(h("div", { class: "who", text: tx("Assistant") }), notice(refusal?.(err) ?? errorText(err), true));
    } finally {
      askButton.disabled = false;
      input.focus();
      keepInView();
    }
  };
  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      submit();
    }
  });
  // Not a <form>: it sits next to the assistant form, and a nested form would submit that one.
  askButton.type = "button";
  askButton.onclick = submit;
  return h(
    "aside",
    { class: "pv", "aria-label": tx("Try it") },
    h("h3", { text: tx("Try it") }),
    h("p", { class: "hint", text: tx("A test: nothing is saved and no action runs.") }),
    log,
    input,
    buttons,
  );
}

const CONFIG_LABELS = {
  name: tx("Name"), instructions: tx("Instructions"), modelAlias: tx("Model type"), greeting: tx("Greeting"), suggestions: tx("Suggested questions"),
  placeholder: tx("Input placeholder"), disclaimer: tx("Disclaimer"), sourceIds: tx("Knowledge sources"), groundedOnly: tx("Sources only"),
  actionIds: tx("Actions"), mcpServerIds: tx("MCP servers"), handoff: tx("Human handoff"), followUps: tx("Follow-up suggestions"),
  queryRewrite: tx("Query rewriting"), agenticSearch: tx("Extra searches"), clientTools: tx("Page tools"), redactPii: tx("Personal data masking"), guardrails: tx("Guardrails"),
  memory: tx("Memory"), playbookIds: tx("Playbooks"), style: tx("Tone, length and time zone"),
  mainLanguage: tx("Language of the main texts"), texts: tx("Texts in other languages"),
  suggestionSources: tx("Suggested questions: also show"),
  lawSources: tx("National laws"), officialSources: tx("Official websites"),
};
/** Labels of the changes in the version list: the server names a part of a field on its own when the field's label does not cover it. */
const CHANGE_LABELS = { ...CONFIG_LABELS, "style.quotesMinRelevance": tx("Answers without an AI model") };

/** Notes the server writes in English (an item deleted elsewhere), in the console's language; other notes as written. */
const SERVER_NOTES = [
  [/^Removed with the deleted source "(.*)"$/s, (n) => tx("Removed with the deleted source \"{0}\"", n)],
  [/^Removed with the deleted action "(.*)"$/s, (n) => tx("Removed with the deleted action \"{0}\"", n)],
  [/^Removed with the deleted MCP server "(.*)"$/s, (n) => tx("Removed with the deleted MCP server \"{0}\"", n)],
  [/^Removed with the deleted playbook "(.*)"$/s, (n) => tx("Removed with the deleted playbook \"{0}\"", n)],
  // A group of people who answer requests, deleted while an assistant offered it (handoff.teamIds, 1.0.56).
  [/^Removed with the deleted group "(.*)"$/s, (n) => tx("Removed with the deleted group \"{0}\"", n)],
];
function noteText(note) {
  for (const [re, say] of SERVER_NOTES) {
    const m = re.exec(note);
    if (m) return say(m[1]);
  }
  return note;
}

const shownValue = (v) => (v === null || v === undefined || v === "" ? "—" : String(v));
const yesNo = (v) => (v ? tx("Yes") : tx("No"));
const listValue = (v) => (Array.isArray(v) && v.length ? v.join("\n") : "—");
/** A built-in visitor text in the console's language, marked as such; any other text as it is written. */
const builtIn = (text) => ({ text, note: tx("Built-in text: each person reads it in their own language.") });
const visitorValue = (kind) => (v) => (isStandardText(kind, v) ? builtIn(standardShown()[kind]) : shownValue(v));
/** A version's texts, one line each, in the order of the form; fields this console does not know by their key. */
function versionShown(v) {
  const labels = {
    name: tx("Name"), greeting: tx("Greeting"), suggestions: tx("Suggested questions"), placeholder: tx("Input placeholder"), disclaimer: tx("Disclaimer"),
    handoffLabel: tx("“Talk to a person” button text"), handoffUrlLabel: tx("Contact link text"), teamName: tx("Team name people see"), refusalMessage: tx("Refusal message"), supportMessage: tx("Message when someone may be at risk of self-harm"),
  };
  const order = Object.keys(labels);
  const at = (k) => (order.includes(k) ? order.indexOf(k) : order.length);
  const entries = Object.entries(v ?? {}).sort(([x], [y]) => at(x) - at(y));
  return entries.length ? entries.map(([k, x]) => `${labels[k] ?? k}: ${Array.isArray(x) ? x.join(" · ") : typeof x === "object" ? JSON.stringify(x) : x}`).join("\n") : "—";
}
const TONES = () => ({ neutral: tx("Neutral"), friendly: tx("Friendly"), formal: tx("Formal") });
const LENGTHS = () => ({ short: tx("Short"), medium: tx("Medium"), detailed: tx("Detailed") });
const ADDRESSES = () => ({ default: tx("Usual for each language"), formal: tx("Formal (Lei, Sie, vous)"), informal: tx("Informal (tu, du)") });

/** The words of the groups an assistant offers, by the organization's choice: offices or groups (views/teams.js). */
const offerWords = (label = me?.teams?.label) =>
  label === "offices"
    ? {
        title: tx("Offices to choose from"),
        more: tx("Applies to the widget, the channels and the office the assistant suggests. Requests already open stay where they are, and an operator can transfer them to any office."),
        gone: [(n) => tx("The office “{0}” was deleted. Untick it and save again.", n), (n) => tx("These offices were deleted: {0}. Untick them and save again.", n), () => tx("An office ticked here was deleted meanwhile. Untick it and save again.")],
      }
    : {
        title: tx("Groups to choose from"),
        more: tx("Applies to the widget, the channels and the group the assistant suggests. Requests already open stay where they are, and an operator can transfer them to any group."),
        gone: [(n) => tx("The group “{0}” was deleted. Untick it and save again.", n), (n) => tx("These groups were deleted: {0}. Untick them and save again.", n), () => tx("A group ticked here was deleted meanwhile. Untick it and save again.")],
      };

/**
 * The groups of people who answer requests that the assistant offers (handoff.teamIds, 1.0.56): all of them, those added
 * later too (null), or only those ticked; none ticked sends requests to the general queue. Two choices, then the ticks
 * (GitHub's «All repositories / Only select repositories»), in the organization's words. Shown with at least one group
 * and either the confirmation card on, where a visitor chooses, or the group chosen automatically (GET /teams `choice`
 * "auto"), where the server sends a clear request to one of them by itself (inbox/teams.ts mayOffer); hidden, the saved
 * value is sent as it is, less a group deleted since. A server that leaves
 * the field out of its answers (older than 1.0.56) gets none: an assistant's own answer says so, a new one's `known`
 * (the list's). `teams`: GET /teams, or null.
 */
let offers = 0;
function offeredTeams(a, teams, confirm, serverKnows = true) {
  const words = offerWords(teams?.label);
  const known = a ? Object.hasOwn(a.handoff ?? {}, "teamIds") : serverKnows;
  const saved = a ? a.handoff?.teamIds : undefined;
  const groups = teams?.teams ?? [];
  // Not named after the path: a refusal of the list is said by notice() below, never inside the label of «All».
  const all = h("input", { type: "radio", name: "team-offer", value: "all", checked: saved == null });
  const only = h("input", { type: "radio", name: "team-offer", value: "only", checked: saved != null });
  // A group deleted since is no longer listed: the server took it off the saved list too.
  const boxes = groups.map((t) => h("input", { type: "checkbox", value: t.id, checked: saved?.includes(t.id) ?? false }));
  const none = h("p", { class: "hint", role: "status", text: tx("None chosen: requests go to the general queue.") });
  const picks = h("div", { class: "team-picks" }, boxes.map((b, i) => tick(b, groups[i].name)));
  const help = helpToggle(words.more);
  // Named by its title alone: «?» is no part of the group's name.
  const title = h("span", { id: `team-offer-${++offers}`, text: words.title });
  const el = h(
    "fieldset",
    { class: "fm-group team-offer", "aria-labelledby": title.id },
    h("legend", {}, h("span", { class: "label-line fm-label" }, title, help.button)),
    help.text,
    tick(all, tx("All, also those added later")),
    tick(only, tx("Only these")),
    picks,
    none,
  );
  all.dataset.label = words.title;
  // Shown also without the confirmation once the server refused the list (its ticks are then what is to fix).
  let refusedHidden = false;
  const sync = () => {
    el.hidden = !(known && groups.length && (confirm.checked || teams?.choice === "auto" || refusedHidden));
    picks.hidden = !only.checked;
    none.hidden = !only.checked || boxes.some((b) => b.checked);
  };
  for (const c of [all, only, confirm, ...boxes]) c.addEventListener("change", sync);
  sync();
  // A group ticked here that someone deleted meanwhile (unknown_team, its id in details[].missing): named as when the form
  // opened, and the person unticks it here and saves again, as the other lists say (ui.js GONE); nothing to reload.
  const onList = (x) => typeof x?.path === "string" && (x.path === "handoff.teamIds" || x.path.startsWith("handoff.teamIds."));
  const lost = (x) => onList(x) && x.reason === "unknown_team";
  const goneSaid = (err) => {
    if (!(err instanceof ApiError) || !Array.isArray(err.details) || !err.details.some(lost)) return null;
    const ids = [...new Set(err.details.filter(lost).flatMap((x) => (Array.isArray(x.missing) ? x.missing : [])))];
    const names = ids.map((id) => groups.find((t) => t.id === id)?.name ?? id);
    if (!names.length) return words.gone[2]();
    return names.length === 1 ? words.gone[0](names[0]) : words.gone[1](nameList(names, LANG, (n) => tx("“{0}”", n)));
  };
  return {
    el,
    /** The part of the handoff body: the choice made, the saved one while hidden, nothing for an older server. */
    value: () => {
      if (!known) return {};
      // Hidden, nothing can be unticked: a group deleted since (not among those read) is left out, as the server leaves
      // it out of a saved list; with the groups not read, the list goes back as it is.
      if (el.hidden) return saved === undefined ? {} : { teamIds: saved && teams?.teams ? saved.filter((id) => groups.some((t) => t.id === id)) : saved };
      return { teamIds: all.checked ? null : boxes.filter((b) => b.checked).map((b) => b.value) };
    },
    /**
     * A refused save in words, as errorNotice says it; a group chosen here that was deleted meanwhile (unknown_team) in
     * this field's own words, marked under its ticks, with the other faults the server found.
     */
    notice: (err, form) => {
      // A list refused while hidden (a group deleted after the form opened, or any other reason): shown, so it can be fixed.
      if (el.hidden && known && groups.length && err instanceof ApiError && Array.isArray(err.details) && err.details.some(onList)) {
        refusedHidden = true;
        sync();
      }
      const said = goneSaid(err);
      if (!said) return errorNotice(err, form);
      const rest = err.details.filter((x) => !lost(x));
      const others = rest.length ? errorNotice(Object.assign(new ApiError(err.status, { error: { code: err.code, message: err.message } }), { details: rest }), form) : null;
      if (!rest.length) for (const el of form.querySelectorAll("[data-error-id]")) unmarkField(el);
      markField(only, said, picks);
      return [notice(said, true), others].filter(Boolean);
    },
    /** The same words for a refusal elsewhere (the test chat), or null when it is not about a deleted group. */
    said: (err) => goneSaid(err),
  };
}

/**
 * The groups offered, as the version comparison reads them: all, their names one a line (a deleted one by its id, as the
 * lists), or none. Groups that could not be read: their ids, none called deleted.
 */
const offeredText = (v, refs) =>
  v == null
    ? tx("All")
    : v.length
      ? v.map((id) => (refs?.teams ? (refs.teams.teams.find((t) => t.id === id)?.name ?? tx("{0} (deleted)", id)) : id)).join("\n")
      : tx("None (general queue)");

/** The settings grouped in one field of the configuration: each part's label and how its value reads. */
const CONFIG_PARTS = (refs = null) => ({
  // Knowledge: the laws read on Normattiva and the official websites searched (views/assistantSources.js).
  lawSources: {
    enabled: [tx("Read the laws on Normattiva"), yesNo],
    provider: [tx("Database of laws"), (v) => (v === "normattiva" ? "Normattiva" : shownValue(v))],
    articles: [tx("Articles for common questions (optional)"), (v) => (Array.isArray(v) && v.length ? v.map((x) => (x.topic ? `${x.topic}: ${x.ref}` : x.ref)).join("\n") : "—")],
    perConversation: [tx("Articles read per conversation, at most"), shownValue],
    perDay: [tx("Articles read per day, at most"), shownValue],
  },
  officialSources: {
    enabled: [tx("Search the official websites"), yesNo],
    domains: [tx("Websites"), listValue],
    perConversation: [tx("Searches per conversation, at most"), shownValue],
    perDay: [tx("Searches per day, at most"), shownValue],
  },
  handoff: {
    enabled: [tx("Offer “Talk to a person”"), yesNo],
    message: [tx("Message shown to the person"), visitorValue("handoff")],
    url: [tx("Contact link address"), shownValue],
    urlLabel: [tx("Contact link text"), (v) => (v ? String(v) : builtIn(tx("Contact page")))],
    label: [tx("“Talk to a person” button text"), shownValue],
    agentName: [tx("Team name people see"), (v) => (v ? String(v) : builtIn(tx("Operator")))],
    confirm: [tx("Ask for confirmation before handing over to a person"), yesNo],
    waitMinutes: [tx("Maximum wait (minutes)"), shownValue],
    afterWait: [tx("After the wait"), (v) => (v === "contacts" ? tx("Show the office's contacts") : shownValue(v))],
    phone: [tx("Office phone"), shownValue],
    email: [tx("Office e-mail"), shownValue],
    messages: [tx("Message in other languages"), (v) => (v && Object.keys(v).length ? Object.entries(v).map(([code, text]) => `${languageName(code)}: ${text}`).join("\n") : "—")],
    teamIds: [offerWords(refs?.teams?.label).title, (v) => offeredText(v, refs)],
  },
  // One row per language whose texts changed; "*" stands for any language.
  texts: { "*": (code) => [languageName(code), versionShown] },
  guardrails: {
    blockedTerms: [tx("Blocked terms"), listValue],
    blockedTopics: [tx("Blocked topics"), listValue],
    moderation: [tx("Refuse harmful requests (violence, weapons, self-harm, sexual content, hate, illegal activity)"), yesNo],
    promptInjection: [tx("Refuse attempts to override the instructions or reveal the prompt"), yesNo],
    checkAnswers: [tx("Replace answers that contain a blocked term"), yesNo],
    refusalMessage: [tx("Refusal message"), visitorValue("refusal")],
    supportMessage: [tx("Message when someone may be at risk of self-harm"), visitorValue("support")],
  },
  style: {
    tone: [tx("Tone"), (v) => TONES()[v] ?? shownValue(v)],
    length: [tx("Answer length"), (v) => LENGTHS()[v] ?? shownValue(v)],
    address: [tx("Form of address"), (v) => ADDRESSES()[v ?? "default"] ?? shownValue(v)],
    timeZone: [tx("Time zone"), (v) => (v ? String(v) : tx("visitor's time zone"))],
    quotesMinRelevance: [tx("Answers without an AI model"), (v) => quotesFloorText(v ?? null)],
  },
});

/** Floors offered for answers that only quote passages (style.quotesMinRelevance); null = the server's setting. */
const QUOTES_FLOORS = () => [
  [null, tx("Server setting")],
  [0, tx("Off")],
  [0.25, tx("Lenient")],
  [0.5, tx("Strict")],
];

/**
 * The hint under the floor: with the server's setting chosen and readable (`server`, as quotesFloorOptions), what it is
 * now and that the assistant follows it; else what the floor does.
 */
function quotesFloorHint(value, server) {
  return value === "" && typeof server === "number"
    ? tx("The server's setting, now {0}: if it changes, this assistant follows it.", quotesFloorText(server))
    : tx("How closely a passage must match the question to be quoted.");
}

/** The floor as the console names it; another value set through the API shows as a number. */
function quotesFloorText(v) {
  return QUOTES_FLOORS().find(([x]) => x === v)?.[1] ?? tx("Custom: {0}", fmtNumber(v));
}

/**
 * The floors to choose from, the saved one kept. The server's setting is named short, to show whole on a phone; what it
 * is now is in the hint under the field (quotesFloorHint).
 */
function quotesFloorOptions(current) {
  const known = QUOTES_FLOORS().some(([x]) => x === current);
  const list = known ? QUOTES_FLOORS() : [...QUOTES_FLOORS(), [current, quotesFloorText(current)]];
  return list.map(([v, text]) => h("option", { value: v === null ? "" : String(v), text, selected: v === current }));
}

/** A config value as readable text: ids become names, lists one per line. */
function configText(key, value, refs) {
  const named = { sourceIds: refs.sources, actionIds: refs.actionList, mcpServerIds: refs.mcpList, playbookIds: refs.playbookList ?? [] }[key];
  if (named) return value.length ? value.map((id) => { const x = named.find((n) => n.id === id); return x ? x.title ?? x.name : tx("{0} (deleted)", id); }).join("\n") : "—";
  if (key === "mainLanguage") return value ? languageName(value) : tx("Not set: each widget's language");
  if (typeof value === "boolean") return yesNo(value);
  if (Array.isArray(value)) return listValue(value);
  if (value && typeof value === "object") return Object.entries(value).map(([k, v]) => `${k}: ${typeof v === "object" ? JSON.stringify(v) : v}`).join("\n");
  return shownValue(value);
}

/** Values compared as the server does: object keys in any order are the same. */
const stable = (v) => JSON.stringify(v, (_k, x) => (x && typeof x === "object" && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort()) : x));

/**
 * The differences between two saved configurations, one row per setting: a grouped field (handoff,
 * guardrails, style) gives a row for each of its parts that changed. [group label, label, old, new].
 */
function configDiff(before, after, refs) {
  const parts = CONFIG_PARTS(refs);
  const rows = [];
  for (const [k, label] of Object.entries(CONFIG_LABELS)) {
    if (stable(before[k]) === stable(after[k])) continue;
    if (!parts[k]) {
      rows.push([null, label, configText(k, before[k], refs), configText(k, after[k], refs)]);
      continue;
    }
    const keys = [...new Set([...Object.keys(parts[k]), ...Object.keys(before[k] ?? {}), ...Object.keys(after[k] ?? {})])].filter((p) => p !== "*");
    for (const p of keys) {
      const was = before[k]?.[p];
      const now = after[k]?.[p];
      // A part an older version did not have yet (absent) reads as its empty value (null): no row for it.
      if (stable(was ?? null) === stable(now ?? null)) continue;
      const [partLabel, show] = parts[k][p] ?? parts[k]["*"]?.(p) ?? [p, (v) => configText(p, v, refs)];
      // A part with a label of its own (see CHANGE_LABELS) is not shown under the group's label.
      rows.push([`${k}.${p}` in CHANGE_LABELS ? null : label, partLabel, show(was), show(now)]);
    }
  }
  return rows;
}

async function versionHistory(a, refs) {
  const body = h("div", {}, h("p", { class: "muted", text: tx("Loading…") }));
  const dlg = modal(tx("History of {0}", a.name), body, { wide: true });
  const canWrite = allowed("config:write");
  let list;
  try {
    list = await api("GET", `/assistants/${a.id}/versions`);
  } catch (err) {
    body.replaceChildren(notice(errorText(err), true));
    return;
  }
  const current = list.items[0]?.version;
  const heads = [tx("Version"), tx("Saved"), tx("Changed"), ""];
  body.replaceChildren(
    h("p", { class: "muted small", text: tx("Every save is kept. Compare any version with the live one, check it with a quality test (Quality tests → Run → Version), or restore it as a new version.") }),
    h(
      "table",
      { class: "stacked" },
      headRow(heads),
      h(
        "tbody",
        {},
        list.items.map((v) => {
          // Said by the row's Restore button: a restore not made, and why.
          const note = h("div", { style: "flex-basis:100%" });
          return h(
            "tr",
            { "data-id": v.version },
            h("td", { "data-label": heads[0] }, h("strong", { text: `v${v.version}` }), v.version === current ? [" ", h("span", { class: "badge ok", text: tx("Live") })] : null),
            h("td", { class: "small", "data-label": heads[1] }, fmtDate(v.createdAt), h("div", { class: "muted", dir: "auto", text: v.createdBy ?? "" })),
            h(
              "td",
              { class: "small", "data-label": heads[2] },
              v.note ? h("div", { dir: "auto", text: noteText(v.note) }) : null,
              h("div", { class: "row", style: "gap:4px;flex-wrap:wrap" }, v.changes.length ? v.changes.map((c) => h("span", { class: "badge", text: CHANGE_LABELS[c] ?? c })) : h("span", { class: "muted", text: v.version === list.items.at(-1)?.version ? tx("first recorded version") : tx("no field changed") })),
            ),
            h(
              "td",
              { class: "row", style: "flex-wrap:wrap" },
              v.version === current ? null : h("button", { class: "btn", type: "button", text: tx("Compare"), onclick: safely(() => compareVersion(a, v.version, current, refs)) }),
              v.version === current || !canWrite
                ? null
                : h("button", {
                    class: "btn",
                    type: "button",
                    text: tx("Restore"),
                    onclick: (e) =>
                      busy(e.currentTarget, async () => {
                        if (!(await confirmAction(ask(tx("Restore v{0} of \"{1}\"? It is saved as a new version and goes live immediately."), v.version, a.name), tx("Restore"), { danger: false }))) return;
                        try {
                          // Restored over the live version this history shows: one saved since is asked about first.
                          const out = await savedMeanwhile("POST", `/assistants/${a.id}/versions/${v.version}/restore`, {}, { revision: current }, {
                            ask: ask(tx("Someone else saved this assistant after you opened the history. Restore v{0} over their version? To see their changes, close the history and open it again."), v.version),
                            notSaved: tx("Not restored. To see their changes, close the history and open it again."),
                            act: tx("Restore anyway"),
                          }, note);
                          if (!out) return;
                          dlg.close();
                          route();
                        } catch (err) {
                          showError(errorText(err));
                        }
                      }),
                  }),
              note,
            ),
          );
        }),
      ),
    ),
  );
}

async function compareVersion(a, version, current, refs) {
  // The groups too, by name, for the groups offered (handoff.teamIds).
  const [old, live, teams] = await Promise.all([api("GET", `/assistants/${a.id}/versions/${version}`), api("GET", `/assistants/${a.id}/versions/${current}`), teamsOf()]);
  const rows = configDiff(old.config, live.config, { ...refs, teams });
  const heads = [tx("Field"), `v${version}`, tx("v{0} (live)", current)];
  const cell = (label, v, field) => {
    const { text, note } = typeof v === "object" ? v : { text: v, note: null };
    // A value taller than its cell (instructions, a long list) scrolls inside it: then the keyboard reaches it too, and it
    // is named by its field and its version (admin.css .cmp-value).
    const value = h("div", { class: "cmp-value", dir: "auto", text });
    if (typeof ResizeObserver === "function")
      new ResizeObserver(() => {
        const scrolls = value.scrollHeight > value.clientHeight + 1;
        for (const [k, x] of [["tabindex", "0"], ["role", "region"], ["aria-label", `${field} · ${label}`]]) scrolls ? value.setAttribute(k, x) : value.removeAttribute(k);
      }).observe(value);
    return h("td", { "data-label": label }, value, note ? h("div", { class: "muted small", text: note }) : null);
  };
  modal(
    tx("v{0} compared with live v{1}", version, current),
    rows.length
      ? h(
          "table",
          { class: "stacked cmp" },
          headRow(heads),
          h("tbody", {}, rows.map(([group, label, was, now]) => h("tr", {}, h("td", { "data-label": heads[0] }, group ? h("div", { class: "muted small", text: group }) : null, h("strong", { text: label })), cell(heads[1], was, label), cell(heads[2], now, label)))),
        )
      : h("p", { class: "muted", text: tx("Same configuration as the live version.") }),
    { wide: true },
  );
}
