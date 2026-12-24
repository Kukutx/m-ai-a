// ------------------------------------------------------------------ which assistants use a source
import { allowed } from "../lib/auth.js";
import { LANG, tx } from "../lib/i18n.js";
import { api, busySubmit, errorNotice, formActions, guardUnsaved, h, modal, notice, opener } from "../lib/ui.js";
import { check } from "../lib/form.js";
import { route } from "../lib/nav.js";
import { toast } from "../lib/saving.js";

/** Giving an assistant a source changes the assistant: owners and admins, not editors. */
const canGive = () => allowed("config:write");
const listOf = (names) => new Intl.ListFormat(LANG, { type: "conjunction" }).format(names);

/** The assistants a source can be given to, read now; none for a role that cannot give it. */
export const assistantsToAsk = async () => (canGive() ? api("GET", "/assistants") : []);

/** «Which assistant should use it?»: a tick box each, the only one there is ticked already; null without assistants. */
export function assistantPicker(assistants) {
  if (!assistants.length) return null;
  const boxes = assistants.map((a) => ({ a, box: h("input", { type: "checkbox", value: a.id, checked: assistants.length === 1 }) }));
  return {
    el: h("fieldset", { class: "box su-pick" }, h("legend", { text: tx("Which assistant should use it?") }), boxes.map(({ a, box }) => check(box, a.name))),
    chosen: () => boxes.filter(({ box }) => box.checked && !box.disabled).map(({ a }) => a),
  };
}

/** Gives a source to these assistants, one after the other; each is added on the server, beside what others changed meanwhile. */
export async function giveSource(source, assistants) {
  for (const a of assistants) await api("POST", `/assistants/${a.id}/sources`, { sourceId: source.id });
}

/** Who uses a source from now on, beside what else is said of it. */
export const usedBy = (assistants) => tx("It is used by {0}.", listOf(assistants.map((a) => a.name)));

/** Said once a source was given to assistants. */
export const givenToast = (source, assistants) => toast(tx("“{0}” is now used by {1}.", source.name, listOf(assistants.map((a) => a.name))));

/**
 * Under the status of a source no assistant uses, which is up to date and changes no answer: that nobody uses it, and
 * the way to choose who does, or whom to ask. Null for the others, and before the server says it (1.0.59).
 */
export function unusedSource(s) {
  if (s.inUse !== false) return null;
  // A feed is not a source assistants answer from: its questions are chosen in the assistant.
  const feed = s.type === "suggestions";
  return h(
    "div",
    { class: "status-line" },
    h("span", { class: "badge warn", text: tx("No assistant uses it") }),
    canGive() && !feed
      ? h("div", {}, h("button", { class: "btn small", type: "button", text: tx("Choose the assistant"), onclick: opener((_, signal) => chooseAssistants(s, signal)) }))
      : h("div", { class: "small", text: canGive() ? tx("Choose it in an assistant, under Suggested questions.") : tx("Ask an administrator to have an assistant use it.") }),
  );
}

async function chooseAssistants(s, signal) {
  const picker = assistantPicker(await assistantsToAsk());
  if (signal.aborted) return;
  const msg = h("div", { "aria-live": "polite" });
  const form = h(
    "form",
    {
      onsubmit: (e) =>
        busySubmit(e, async () => {
          const chosen = picker.chosen();
          if (!chosen.length) return void msg.replaceChildren(notice(tx("Choose at least one assistant."), true));
          try {
            await giveSource(s, chosen);
            dlg.close();
            route();
            givenToast(s, chosen);
          } catch (err) {
            msg.replaceChildren(errorNotice(err, form));
          }
        }),
    },
    picker ? picker.el : notice(tx("There is no assistant yet: create one in Assistants and choose this source there.")),
    picker ? formActions(h("button", { class: "btn primary", type: "submit", text: tx("Save") }), { msg }) : null,
  );
  if (picker) guardUnsaved(form);
  const dlg = modal(tx("{0} · assistants", s.name), form);
}
