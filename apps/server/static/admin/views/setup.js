// Getting started on the first page: what is still missing before visitors get good answers, and the installation's own
// examples, offered for removal. What counts is the server's one rule (GET /setup), shared with the new console.
import { allowed } from "../lib/auth.js";
import { LANG, plural, tx } from "../lib/i18n.js";
import { route } from "../lib/nav.js";
import { leftToPublish, sentences } from "../lib/readiness.js";
import { announce, api, ApiError, busy, confirmAction, fmtNumber, h, opener, showError } from "../lib/ui.js";
import { quickStart } from "./quickstart.js";

/** Each step's words and page; `after`: what is still to do outside the console once it is done. */
const STEPS = () => ({
  account: { title: tx("Create your account"), hint: tx("Sign in with your own e-mail; the admin key stays for emergencies."), view: "team" },
  model: { title: tx("Connect an AI model"), hint: tx("Without a model the assistant answers only with quotes from your knowledge."), view: "models" },
  knowledge: { title: tx("Add your knowledge"), hint: tx("A website (start page), a sitemap, files or documents pushed through the API."), view: "knowledge" },
  assistant: { title: tx("Set up an assistant"), hint: tx("Greeting, suggested questions, tone and where to hand off when it cannot help."), view: "assistants" },
  website: { title: tx("Allow your website"), hint: tx("Add your site to a widget and paste the code into its pages."), after: tx("Address allowed. Now paste the code into the pages."), view: "widgets" },
  privacy: { title: tx("Link the privacy notice"), hint: tx("Its address in the widget: visitors open it from the chat."), view: "widgets", place: "&section=texts&field=privacyUrl" },
  team: { title: tx("Invite who answers"), hint: tx("When a visitor asks for a person, a colleague or the office must hear of it."), view: "team" },
  questions: { title: tx("Get the first questions"), hint: tx("Open your site and ask something, or use Try on the widget."), view: "widgets" },
});
/** The page of the people needs a permission of its own; the others are read by whoever sees the steps. */
const opens = (view) => view !== "team" || allowed("security:manage");

/** The card, or null once every step is done and no example is offered. */
export async function setupCard() {
  const { steps: all, quickSetup, examples } = await api("GET", "/setup");
  const words = STEPS();
  const steps = all.filter((s) => words[s.id]);
  const done = steps.filter((s) => s.done).length;
  const offer = examples?.offered ? examplesOffer(examples) : null;
  if (done === steps.length) return offer ? h("div", { class: "card" }, h("h2", { text: tx("Examples") }), offer) : null;
  return h(
    "div",
    { class: "card" },
    h("h2", { text: tx("Getting started · {0} of {1} done", done, steps.length) }),
    !quickSetup || !allowed("config:write")
      ? null
      : h(
          "div",
          { class: "row", style: "margin:4px 0 12px" },
          // One Quick setup at a time, also on a double click during a slow read (see opener).
          h("button", { class: "btn primary", type: "button", onclick: opener((e, signal) => quickStart(signal)), text: tx("Quick setup") }),
          h("span", { class: "muted small", text: tx("Website, assistant and embed code in one step.") }),
        ),
    h("ol", { class: "steps" }, steps.map((s) => stepRow(s, words[s.id]))),
    offer,
  );
}

function stepRow(step, { title, hint, after, view, place }) {
  // A site allowed with items open in its check: what to finish there, before the code goes into the pages.
  const line = step.left ? sentences(tx("Address allowed."), leftToPublish(step.left)) : step.done ? after : hint;
  // A step done that leaves something to do outside keeps its link: the page has the code.
  const link = opens(view) && line;
  const href = `#/${view}${step.widgetId ? `?${step.left ? "readiness" : "open"}=${encodeURIComponent(step.widgetId)}${place ?? ""}` : ""}`;
  return h(
    "li",
    { class: step.done ? "done" : "", "data-step": step.id },
    h("span", { class: `badge ${step.done ? "ok" : "warn"}`, text: step.done ? tx("done") : tx("to do") }),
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
const REASONS = () => ({
  person: tx("somebody works only on this site"),
  confirmed: tx("a check before going live is confirmed on it"),
  used: tx("something that stays uses it"),
});

/** What the examples are, in one line, with the two choices. */
function examplesOffer(examples) {
  const kinds = KINDS();
  const counts = Object.entries(kinds).map(([kind, k]) => [examples.remove.filter((x) => x.kind === kind).length, k]).filter(([n]) => n);
  const list = new Intl.ListFormat(LANG, { type: "conjunction" }).format(counts.map(([n, k]) => k.count(n)));
  const remove = h("button", { class: "btn", type: "button", text: tx("Delete the examples"), onclick: () => void busy(remove, () => removeExamples(examples)).catch(showError) });
  const keep = h("button", {
    class: "btn ghost",
    type: "button",
    text: tx("Keep them"),
    onclick: () => void busy(keep, async () => {
      await api("POST", "/examples/keep");
      await route();
    }).catch(showError),
  });
  return h(
    "div",
    { class: "examples-offer" },
    h("p", { class: "small", text: tx("Examples to try the product: {0}.", list) }),
    h("div", { class: "row" }, remove, keep),
  );
}

/** Asks with the whole list of what goes, and what stays; when anything of it changed meanwhile, nothing went: asks again. */
async function removeExamples(shown) {
  for (let now = shown, changed = false; ; changed = true) {
    if (!now?.remove.length || !(await confirmAction(tx("Delete the examples? What you changed is yours and stays. This cannot be undone."), tx("Delete the examples"), { details: listed(now, changed) }))) break;
    try {
      await api("DELETE", `/examples?revision=${encodeURIComponent(now.revision)}`);
      announce(tx("Examples deleted."));
      break;
    } catch (err) {
      if (!(err instanceof ApiError) || err.details?.reason !== "changed") throw err;
      now = (await api("GET", "/setup")).examples;
    }
  }
  await route();
}

function listed({ remove, conversations, stay }, changed) {
  const kinds = KINDS();
  const reasons = REASONS();
  const rows = Object.entries(kinds).map(([kind, k]) => [k.name, remove.filter((x) => x.kind === kind).map((x) => x.name)]).filter(([, names]) => names.length);
  return h(
    "div",
    { class: "small examples-list" },
    changed ? h("p", { class: "notice", text: tx("Something changed meanwhile, so nothing was deleted. This is the list now.") }) : null,
    h("dl", {}, rows.flatMap(([name, names]) => [h("dt", { text: tx("{0} ({1})", name, fmtNumber(names.length)) }), h("dd", { dir: "auto", text: names.join(", ") })])),
    conversations ? h("p", { text: plural(conversations, tx("The trial conversation on them goes too."), tx("The {0} trial conversations on them go too.", fmtNumber(conversations))) }) : null,
    stay.length ? [h("p", { text: tx("These stay, being in use:") }), h("ul", {}, stay.map((x) => h("li", { dir: "auto", text: tx("{0}: {1}", x.name, reasons[x.reason] ?? reasons.used) })))] : null,
  );
}
