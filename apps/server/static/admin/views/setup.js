// Getting started on the first page: what is still missing before visitors get good answers, and the installation's own
// examples, offered for removal. What counts is the server's one rule (GET /setup), shared with the new console.
import { allowed, isOwner } from "../lib/auth.js";
import { LANG, plural, tx } from "../lib/i18n.js";
import { route } from "../lib/nav.js";
import { leftToPublish, sentences } from "../lib/readiness.js";
import { toast } from "../lib/saving.js";
import { announce, api, ApiError, busy, confirmAction, fmtNumber, h, icon, opener, showError } from "../lib/ui.js";
import { quickStart } from "./quickstart.js";

/**
 * Each step's words and page; `after`: what is still to do outside the console once it is done; `channel`: what an
 * organization that answers only on channels reads, whose page is Messaging; `notNeeded`: why there is nothing to do.
 */
const STEPS = () => ({
  account: { title: tx("Create your account"), hint: tx("Sign in with your own e-mail; the admin key stays for emergencies."), view: "team" },
  model: { title: tx("Connect an AI model"), hint: tx("Without a model the assistant answers only with quotes from your knowledge."), view: "models" },
  knowledge: { title: tx("Add your knowledge"), hint: tx("A website (start page), a sitemap, files or documents pushed through the API."), view: "knowledge" },
  assistant: { title: tx("Set up an assistant"), hint: tx("Greeting, suggested questions, tone and where to hand off when it cannot help."), view: "assistants" },
  website: { title: tx("Allow your website"), hint: tx("Add your site to a widget and paste the code into its pages."), after: tx("Address allowed. Now paste the code into the pages."), channel: tx("Your assistant already answers on a channel."), view: "widgets" },
  privacy: { title: tx("Link the privacy notice"), hint: tx("Its address in the widget: visitors open it from the chat."), channel: tx("Its address in the channel's settings, under Answers."), view: "widgets", place: "&section=texts&field=privacyUrl" },
  team: { title: tx("Invite who answers"), hint: tx("When a visitor asks for a person, a colleague or the office must hear of it."), notNeeded: tx("Not needed: no assistant hands visitors to a person."), view: "team" },
  questions: { title: tx("Get the first questions"), hint: tx("Open your site and ask something, or use Try on the widget."), view: "widgets" },
});
/** The page of the people needs a permission of its own; the others are read by whoever sees the steps. */
const opens = (view) => view !== "team" || allowed("security:manage");

/** The setup as the server reads it, for who can do the steps; null for the others. */
export const readSetup = async () => (allowed("config:write") ? api("GET", "/setup") : null);

/** Whether to say, among what to check, that nobody has an account of their own: once visitors write, no step does. */
export const accountLeft = (state) => allowed("security:manage") && !!state?.inUse && state.steps.some((s) => s.id === "account" && !s.done);

/**
 * The card of the first steps, or null: once every step is done, or visitors write already (what is left is then among
 * what to check), only the examples are offered, while they are.
 */
export function setupCard({ steps: all, inUse, quickSetup, examples }) {
  const words = STEPS();
  const steps = all.filter((s) => words[s.id]);
  const done = steps.filter((s) => s.done).length;
  const offer = examples?.offered ? examplesOffer(examples) : null;
  if (inUse || done === steps.length) return offer ? h("div", { class: "card" }, h("h2", { text: tx("Examples") }), offer) : null;
  return h(
    "div",
    { class: "card" },
    h("h2", { text: tx("Getting started · {0} of {1} done", done, steps.length) }),
    !quickSetup
      ? null
      : h(
          "div",
          { class: "row", style: "margin:4px 0 12px" },
          // One Quick setup at a time, also on a double click during a slow read (see opener).
          h("button", { class: "btn primary", type: "button", onclick: opener((e, signal) => quickStart(signal)), text: tx("Quick setup") }),
          h("span", { class: "muted small", text: tx("Website, assistant and embed code in one step.") }),
        ),
    h("ol", { class: "steps" }, steps.map((s) => stepRow(s, words[s.id], s === steps.find((x) => !x.done)))),
    offer,
  );
}

/** What to do is said, and marked, for the next step only (look.css): eight at once would be read by nobody. */
function stepRow(step, words, next) {
  const { title, hint, after, view, place } = step.channel ? { title: words.title, hint: words.channel, after: step.id === "website" ? words.channel : undefined, view: "channels" } : words;
  // A site allowed with items open in its check: what to finish there, before the code goes into the pages.
  const line = step.left ? sentences(tx("Address allowed."), leftToPublish(step.left)) : step.notNeeded ? words.notNeeded : step.done ? after : hint;
  // A step done that leaves something to do outside keeps its link: the page has the code.
  const link = opens(view) && line && !step.notNeeded;
  const href = `#/${view}${step.widgetId ? `?${step.left ? "readiness" : "open"}=${encodeURIComponent(step.widgetId)}${place ?? ""}` : ""}`;
  return h(
    "li",
    { class: step.done ? "done" : next ? "next" : "", "data-step": step.id },
    h("span", { class: `badge ${step.done ? "ok" : next ? "warn" : ""}`, text: step.done ? tx("done") : tx("to do") }),
    " ",
    link ? h("a", { href, text: title }) : h("strong", { text: title }),
    line ? h("div", { class: "muted small", text: line }) : null,
  );
}

const KINDS = () => ({
  widget: { name: tx("Widgets"), count: (n) => plural(n, tx("1 widget"), tx("{0} widgets", fmtNumber(n))) },
  assistant: { name: tx("Assistants"), count: (n) => plural(n, tx("1 assistant"), tx("{0} assistants", fmtNumber(n))) },
  source: { name: tx("Knowledge sources"), count: (n) => plural(n, tx("1 knowledge source"), tx("{0} knowledge sources", fmtNumber(n))) },
  suite: { name: tx("Test sets"), count: (n) => plural(n, tx("1 test set"), tx("{0} test sets", fmtNumber(n))) },
});
/** Why an example stays: a widget and a test set use an assistant, an assistant and a source are used. */
const reason = ({ kind, reason: why, by }) =>
  why === "person"
    ? tx("somebody works only on this site")
    : why === "confirmed"
      ? tx("a check before going live is confirmed on it")
      : kind === "widget" || kind === "suite"
        ? tx("it uses \"{0}\", which is yours", by)
        : tx("\"{0}\" uses it", by);
/** How many of each kind, as a list: «1 widget, 1 assistant and 1 knowledge source». */
const countsOf = (items) => {
  const counts = Object.entries(KINDS()).map(([kind, k]) => [items.filter((x) => x.kind === kind).length, k]).filter(([n]) => n);
  return new Intl.ListFormat(LANG, { type: "conjunction" }).format(counts.map(([n, k]) => k.count(n)));
};

/**
 * Settings' card on the examples, for who may delete them, while there are any: their lasting place, also once the
 * Overview offers them no more.
 */
export async function examplesCard() {
  const examples = isOwner() ? await api("GET", "/setup").then((s) => s.examples, () => null) : null;
  if (!examples) return null;
  const title = h("h2", { text: tx("Examples") });
  const offer = examplesOffer(examples, {
    lasting: true,
    // The card stays, with what became of them, and the focus on its title: a page drawn again would take it to its top.
    onDeleted: () => {
      offer.replaceWith(h("p", { class: "small", "data-state-line": tx("Examples deleted."), text: tx("Examples deleted.") }));
      (title.querySelector("button") ?? Object.assign(title, { tabIndex: -1 })).focus({ preventScroll: true });
      announce(tx("Examples deleted."));
    },
  });
  return h("div", { class: "card set-examples" }, title, offer);
}

/** On the Overview their place goes with them: the page is drawn again, and says so. */
async function goneFromHere() {
  await route();
  toast(tx("Examples deleted."));
}

/** What the examples are, in one line, with what can be done: try them, delete them, or (not in their lasting place) keep them. */
function examplesOffer(examples, { lasting = false, onDeleted = goneFromHere } = {}) {
  const widgets = examples.remove.filter((x) => x.kind === "widget");
  // One is tried on its page; the example sites have one of their own, with all of them.
  const attempt = widgets.length
    ? h("a", { class: "btn", href: widgets.length > 1 ? "/demo" : `/demo?widget=${encodeURIComponent(widgets[0].id)}`, target: "_blank", rel: "noopener" }, widgets.length > 1 ? tx("Try the examples") : tx("Try the example"), icon("external"))
    : null;
  const remove = h("button", { class: "btn", type: "button", text: tx("Delete the examples"), onclick: () => void busy(remove, () => removeExamples(examples, onDeleted)).catch(showError) });
  const keep = h("button", {
    class: "btn ghost",
    type: "button",
    text: tx("Keep them"),
    onclick: () => void busy(keep, async () => {
      await api("POST", "/examples/keep");
      await route();
      toast(tx("The examples stay. You can delete them in Settings."));
    }).catch(showError),
  });
  return h(
    "div",
    { class: "examples-offer" },
    h("p", { class: "small", "data-state-line": countsOf(examples.remove), text: tx("Examples to try the product: {0}.", countsOf(examples.remove)) }),
    h("div", { class: "row" }, attempt, remove, lasting ? null : keep),
  );
}

/** Asks with the whole list of what goes, and what stays; when anything of it changed meanwhile, nothing went: asks again. */
async function removeExamples(shown, onDeleted) {
  for (let now = shown, changed = false; ; changed = true) {
    // Not deleted: the page stays as it is, unless its list is no longer the one there is.
    if (!now?.remove.length || !(await confirmAction(tx("Delete the examples? What you changed is yours and stays. This cannot be undone."), tx("Delete the examples"), { details: listed(now, changed) }))) return changed ? route() : undefined;
    try {
      await api("DELETE", `/examples?revision=${encodeURIComponent(now.revision)}`);
      break;
    } catch (err) {
      if (!(err instanceof ApiError) || err.details?.reason !== "changed") throw err;
      now = (await api("GET", "/setup")).examples;
    }
  }
  await onDeleted();
}

const day = (iso) => new Date(iso).toLocaleDateString(LANG, { day: "numeric", month: "long", year: "numeric" });

function listed({ remove, conversations, since, testRuns, stay }, changed) {
  const rows = Object.entries(KINDS()).map(([kind, k]) => [k.name, remove.filter((x) => x.kind === kind).map((x) => x.name)]).filter(([, names]) => names.length);
  return h(
    "div",
    { class: "small examples-list" },
    changed ? h("p", { class: "notice", text: tx("Something changed meanwhile, so nothing was deleted. This is the list now.") }) : null,
    // How much goes, and what stays, before a long list of names.
    rows.some(([, names]) => names.length > 1) ? h("p", { text: tx("To delete: {0}.", countsOf(remove)) }) : null,
    conversations ? h("p", { text: plural(conversations, tx("1 conversation goes with them, held on {0}.", day(since)), tx("{0} conversations go with them, the first held on {1}.", fmtNumber(conversations), day(since))) }) : null,
    testRuns ? h("p", { text: plural(testRuns, tx("The results of 1 past test run go with them."), tx("The results of {0} past test runs go with them.", fmtNumber(testRuns))) }) : null,
    stay.length ? [h("p", { text: tx("These stay, being in use:") }), h("ul", {}, stay.map((x) => h("li", { dir: "auto", text: tx("{0}: {1}", x.name, reason(x)) })))] : null,
    h("dl", {}, rows.flatMap(([name, names]) => [h("dt", { text: tx("{0} ({1})", name, fmtNumber(names.length)) }), h("dd", { dir: "auto", text: names.join(", ") })])),
  );
}
