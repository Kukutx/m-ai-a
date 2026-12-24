// ------------------------------------------------------------------ Quick setup
// One dialog from nothing to a chat on the visitor's website: what it is for (a template), the
// website to learn from and allow, a name. It creates a knowledge source, an assistant and a
// widget with the same API calls as the separate pages, then shows the embed code.
import { LANG, LANGS, tx } from "../lib/i18n.js";
import { installation, installationLanguage, newAssistantTexts } from "../lib/languages.js";
import { api, busySubmit, copyButton, errorNotice, formActions, guardUnsaved, h, modal, notice } from "../lib/ui.js";
import { field } from "../lib/form.js";
import { route } from "../lib/nav.js";
import { me } from "../lib/auth.js";
import { leftToPublish, readinessBox, sentences } from "../lib/readiness.js";

/** The language a template's texts are read in: templates have them in the console's languages, else English. */
export const templateLocale = (code) => (code && Object.hasOwn(LANGS, code) ? code : "en");

/**
 * Visitor texts with a built-in wording. Stored in English, the server shows them to each visitor in their
 * own language; a changed text is shown as it is written. `shown` is the wording in the console's language.
 */
export const STANDARD_TEXTS = {
  refusal: "Sorry, I can't help with that. Is there something else I can help you with?",
  handoff: "I've passed your request to a member of staff. We'll get back to you as soon as possible.",
  support:
    "It sounds like you may be going through a hard time. You don't have to face it alone: please reach out to someone you trust, " +
    "or contact a local crisis line or emergency services if you are in danger.",
};
export const standardShown = () => ({
  refusal: tx("Sorry, I can't help with that. Is there something else I can help you with?"),
  handoff: tx("I've passed your request to a member of staff. We'll get back to you as soon as possible."),
  support: tx("It sounds like you may be going through a hard time. You don't have to face it alone: please reach out to someone you trust, or contact a local crisis line or emergency services if you are in danger."),
});
/** Built-in wordings of earlier releases, still stored on older assistants: shown and treated as built-in. */
const EARLIER_STANDARD = { handoff: ["I've passed this conversation to our team. Someone will get back to you as soon as possible.", "I've passed this conversation to our team."] };
/** Whether a stored visitor text is the built-in one (current or earlier wording). */
export const isStandardText = (kind, stored) =>
  typeof stored === "string" && (stored.trim() === STANDARD_TEXTS[kind] || (EARLIER_STANDARD[kind] ?? []).includes(stored.trim()));
/** A stored visitor text as the console shows it: a built-in one in the console's language. */
export const shownText = (kind, stored) => (isStandardText(kind, stored) ? standardShown()[kind] : stored);

/**
 * A numbered step of one field: its label in the look of a step's heading (fieldset.qs legend), with the number before
 * it, which the control's name leaves out (the label's own words name it, as in the other dialogs).
 */
function step(n, label) {
  const line = label.querySelector(".fm-label");
  line.style.cssText = "font-weight:600;font-size:var(--text-sm)";
  // Before the label's own words, outside what names the control.
  line.prepend(h("b", { "aria-hidden": "true", style: "font-weight:inherit", text: `${n}. ` }));
  // The room for its «?» at the end of the words (form.css gives it to the line's first span, now the number).
  if (label.fmParts.help) label.fmParts.name.style.paddingInlineEnd = "24px";
  return h("div", { class: "qs-step", style: "margin-bottom:16px" }, label);
}

/** "https://www.example.com/help/" -> its origin and a short name, or null when it is not a web address. */
function site(value) {
  const v = value.trim();
  if (!v) return null;
  try {
    const u = new URL(/^https?:\/\//i.test(v) ? v : `https://${v}`);
    if (u.protocol !== "https:" && u.protocol !== "http:") return null;
    if (!u.hostname.includes(".") && u.hostname !== "localhost") return null;
    return { url: u.href, origin: u.origin, host: u.hostname.replace(/^www\./, "") };
  } catch {
    return null;
  }
}

/** Opens Quick setup once its templates are read; not when `signal` (see opener) was aborted meanwhile. */
export async function quickStart(signal) {
  // Listed in the console's language; what is created speaks the installation's (English when a template has none in it).
  await installation();
  const locale = templateLocale(installationLanguage() ?? LANG);
  const [templates, own, existing] = await Promise.all([
    api("GET", `/assistant-templates?locale=${LANG}`).catch(() => []),
    locale === LANG ? null : api("GET", `/assistant-templates?locale=${locale}`).catch(() => null),
    // Not read: the suggestion is the template's name, which the server makes free as it creates the assistant.
    api("GET", "/assistants").catch(() => null),
  ]);
  const ownOf = (t) => (t.id && own?.find((o) => o.id === t.id)) || t;
  // The language the template texts used are in (the console's when the other list could not be read).
  const textsLanguage = own ? locale : LANG;
  const choices = [...templates, { id: "", name: tx("Something else"), description: tx("Start with plain instructions and write your own."), assistant: null, widget: null }];
  // Nothing chosen to start with: a template is the organization's own choice, and a radio chosen for the person is
  // easily left as it is (GOV.UK: do not pre-select). The list has no generic template; «Something else» is the blank one.
  let picked = null;
  const radios = choices.map((t) =>
    h(
      "label",
      { class: "choice" },
      h("input", {
        type: "radio",
        name: "qs-template",
        value: t.id,
        required: true,
        onchange: () => {
          const before = picked;
          picked = t;
          if (!f.name.value.trim() || f.name.value === defaultName(before)) f.name.value = defaultName(t);
        },
      }),
      h("span", {}, h("strong", { text: t.name }), h("span", { class: "small muted", text: t.description })),
    ),
  );
  // A name another assistant has gets a number, so two quick setups of one template can be told apart in the list.
  const taken = new Set((existing ?? []).map((a) => a.name));
  const unique = (name) => {
    if (!taken.has(name)) return name;
    let n = 2;
    while (taken.has(`${name} (${n})`)) n++;
    return `${name} (${n})`;
  };
  const baseName = (t) => (t?.id ? ownOf(t).name : tx("Assistant"));
  const defaultName = (t) => unique(baseName(t));
  const f = {
    website: h("input", { type: "text", inputmode: "url", autocomplete: "url", placeholder: tx("e.g. {0}", "https://www.example.com") }),
    name: h("input", { required: true, maxlength: 100, value: defaultName(picked) }),
  };
  const msg = h("div", { "aria-live": "polite" });
  const submit = h("button", { class: "btn primary", type: "submit", text: tx("Create") });
  // What a failed attempt already created: a retry finishes the rest instead of creating it twice.
  const made = {};

  const form = h(
    "form",
    {
      onsubmit: (e) =>
        busySubmit(e, async () => {
          // The browser asks for a choice first (required); this covers a form sent without its checks.
          if (!picked) {
            msg.replaceChildren(notice(tx("Choose what the assistant will help with."), true));
            return radios[0].querySelector("input").focus();
          }
          const s = site(f.website.value);
          if (f.website.value.trim() && !s) {
            msg.replaceChildren(notice(tx("That does not look like a web address. Try something like https://www.example.com."), true));
            return f.website.focus();
          }
          // The suggestion, left as it is, goes as one: the server takes its first free «name (n)» in the same step as it
          // creates the assistant, so another setup meanwhile, or a list not read, never gives two assistants one name,
          // and nothing waits in between. A name typed is created as typed.
          const suggested = f.name.value === defaultName(picked);
          msg.replaceChildren(notice(tx("Creating…")));
          try {
            const result = await create(ownOf(picked), s, suggested ? baseName(picked) : f.name.value.trim(), made, textsLanguage, suggested);
            clean();
            const shown = done(result, s);
            form.replaceWith(shown);
            // The focus on what the dialog says now, not left on the page behind it.
            shown.querySelector(".notice")?.focus();
          } catch (err) {
            msg.replaceChildren(errorNotice(err));
            // The answers that went into what was created can no longer change.
            if (made.sourceIds?.length || made.assistant) for (const x of form.querySelectorAll("fieldset")) x.disabled = true;
            submit.textContent = tx("Try again");
          }
        }),
    },
    h("p", { class: "muted", text: tx("Three steps. You can change everything later.") }),
    h("fieldset", { class: "qs" }, h("legend", { text: tx("1. What will it help with?") }), h("div", { class: "choices" }, radios)),
    // A step with one field asks its question in the field's label, not in a heading over a label that repeats it
    // (GOV.UK's question pages); the optional one says so in its label.
    step(2, field(tx("Address of your website (optional)"), f.website, tx("The assistant reads the site's pages."), tx("Up to 200 pages, updated every week, and the chat is allowed on the site. Empty: add knowledge later."))),
    step(3, field(tx("Name of the assistant"), f.name, tx("The chat's title."))),
    formActions(submit, { msg }),
  );
  if (signal?.aborted) return;
  const clean = guardUnsaved(form);
  const dlg = modal(tx("Quick setup"), form, { wide: true });
  dlg.addEventListener("close", () => route());
  radios[0].querySelector("input").focus();
}

/**
 * Knowledge, then the assistant that answers from it, then the widget that shows it. Each step
 * is kept in `made`, so a retry after a failure skips what already exists.
 */
async function create(t, s, name, made, templateLanguage, suggested = false) {
  made.sourceIds ??= s ? [(await api("POST", "/sources", { name: s.host.slice(0, 100), type: "website", url: s.url, maxPages: 200, syncIntervalHours: 168 })).id] : [];
  const sourceIds = made.sourceIds;
  const x = t.assistant;
  // A template's own refusal, or the built-in one, which each visitor reads in their language.
  const refusalMessage = x?.refusalMessage || STANDARD_TEXTS.refusal;
  const language = installationLanguage();
  const starting = newAssistantTexts();
  made.assistant ??= await api("POST", "/assistants", {
    name,
    ...(suggested ? { nameIsSuggestion: true } : {}),
    sourceIds,
    // The language its texts are written in: the template's, else the installation's.
    mainLanguage: x ? templateLanguage : language,
    ...(x
      ? {
          instructions: x.instructions,
          greeting: x.greeting,
          suggestions: x.suggestions,
          placeholder: x.placeholder,
          disclaimer: x.disclaimer,
          handoff: x.handoff,
          style: x.style,
          // Optional template settings; the API defaults apply when a template leaves them out.
          ...(x.redactPii !== undefined ? { redactPii: x.redactPii } : {}),
          guardrails: {
            blockedTopics: x.blockedTopics,
            ...(x.promptInjection !== undefined ? { promptInjection: x.promptInjection } : {}),
            ...(x.moderation !== undefined ? { moderation: x.moderation } : {}),
            refusalMessage,
          },
          // The readiness check compares the assistant's safeguards with the template's.
          templateId: t.id,
        }
      : {
          greeting: starting?.greeting ?? tx("Hi! How can I help you today?"),
          // Say that visitors talk to an AI assistant (AI Act art. 50), in words the readiness check knows; editable later.
          disclaimer: starting?.disclaimer ?? tx("You are talking to an AI assistant. It can make mistakes: check important information."),
          handoff: { enabled: false, message: STANDARD_TEXTS.handoff, url: null, label: null },
          guardrails: { refusalMessage },
        }),
  });
  const assistant = made.assistant;
  // The console's own address too, so the demo page can show the chat before the site has the code.
  const origins = [...new Set([...(s ? [s.origin] : []), location.origin])];
  const widget = await api("POST", "/widgets", {
    assistantId: assistant.id,
    // The name the server gave the assistant: a suggestion it numbered names the widget the same way.
    name: (s ? s.host : assistant.name).slice(0, 100),
    allowedOrigins: origins,
    // A template's own choice, else the language of the assistant's texts (the installation's without a template):
    // a template without texts in the installation's language gives an English widget, not mixed languages.
    ...(t.widget?.defaultLocale || (x ? templateLanguage : language) ? { defaultLocale: t.widget?.defaultLocale || (x ? templateLanguage : language) } : {}),
    ...(t.widget
      ? {
          // The template's sector values too (1.0.55, e.g. public services: tab storage, keeping and the question at close).
          theme: { teaser: t.widget.teaser, ...(t.widget.preset ? { preset: t.widget.preset } : {}), ...t.widget.theme },
          // Attachments start off whatever the template (1.0.50): the site owner turns them on when they decide to.
          features: { helpCenter: t.widget.helpCenter, ...t.widget.features, attachments: false },
        }
      : {}),
  });
  // The template's word for groups (1.0.55: «Offices» for public services), while the organization has none: a word
  // someone already uses stays. Not saved is no reason to stop: it is a setting on the groups page.
  if (t.teams?.label && !me?.teams?.count && me?.teams?.label !== t.teams.label)
    await api("PUT", "/team-settings", { label: t.teams.label }).then(() => me?.teams && (me.teams.label = t.teams.label), () => {});
  return { assistant, widget: widget.widget, snippet: widget.embedSnippet, sourceIds };
}

function done(r, s) {
  const demo = `${location.origin}/demo?widget=${encodeURIComponent(r.widget.id)}`;
  // One state, the check's: ready only when nothing blocks, and said again after each confirmation in the list below.
  const state = h("div", { class: "notice", role: "status", tabindex: "-1", text: tx("Your assistant is created.") });
  const told = (check) => (state.textContent = check.ready ? tx("Your assistant is ready.") : sentences(tx("Your assistant is created."), leftToPublish(check.open.blocking)));
  return h(
    "div",
    { class: "qs-done" },
    state,
    h(
      "ul",
      { class: "steps" },
      s ? h("li", {}, h("span", { class: "badge", text: tx("started") }), " ", tx("Reading {0} takes a few minutes, in the background. Until it ends, the assistant answers only from the pages read so far; progress is under Knowledge.", s.host)) : null,
      h("li", {}, h("span", { class: "badge ok", text: tx("done") }), " ", tx("Assistant \"{0}\"", r.assistant.name)),
      h("li", {}, h("span", { class: "badge ok", text: tx("done") }), " ", tx("Chat widget, allowed on {0}", r.widget.allowedOrigins.join(", "))),
    ),
    h(
      "div",
      { class: "row" },
      h("a", { class: "btn", href: demo, target: "_blank", rel: "noopener", text: tx("Try it on a sample page") }),
      // Opens the assistant just made; leaving the page closes this dialog (lib/ui.js, modal).
      h("a", { class: "btn", href: `#/assistants?open=${encodeURIComponent(r.assistant.id)}`, text: tx("Fine-tune the assistant") }),
    ),
    h("h3", { text: tx("Readiness check") }),
    readinessBox(r.widget.id, { openOnly: true, told }),
    // Last, as it is the last thing to do: what is missing comes first.
    h("h3", { text: tx("Add it to your website") }),
    // The links above leave this window: where the code is afterwards.
    h("p", { class: "muted small" }, tx("Paste this code before </body> on every page where the chat should appear, or in your site builder's custom code setting."), " ", tx("You will find it again in Widgets → Embed.")),
    h("pre", { text: r.snippet }),
    h("div", { class: "row" }, copyButton(r.snippet)),
  );
}
