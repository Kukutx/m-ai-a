// ------------------------------------------------------------------ settings: the installation's language and the organization's name
import { LANG, LANGS, setLang, tx } from "../lib/i18n.js";
import { allowed } from "../lib/auth.js";
import { api, busySubmit, errorNotice, guardUnsaved, h, helpLine } from "../lib/ui.js";
import { field, row, saveBar } from "../lib/form.js";
import { readout } from "../lib/readout.js";

/** GET /settings/installation; null when it cannot be read (an older server has none). */
export const readInstallation = () =>
  api("GET", "/settings/installation").then(
    (v) => (Array.isArray(v?.languages) ? v : null),
    () => null,
  );

/**
 * The installation's language and the organization's name (PUT /settings/installation). `firstRun`: the overview's
 * card of a new installation, which asks them once and then opens the console in the language chosen; otherwise the
 * Settings card, read-only when the operator of the server sets them.
 */
export function installationCard(view, { firstRun = false } = {}) {
  // Set by the operator of the server: the two values as text.
  if (!view.editable && !firstRun) {
    return h(
      "section",
      { class: "card set-installation", "aria-labelledby": "installation-title" },
      h("h2", { id: "installation-title", text: tx("Language and organization") }),
      helpLine(
        tx("The language of this installation and your organization's name."),
        tx("New assistants and widgets start in this language, the console's e-mails are written in it, and visitors read it when a text has no version in their language."),
        "muted",
      ),
      h("p", { class: "notice small", text: tx("Set by the operator of this server.") }),
      readout([
        [tx("Installation language"), view.languages.find((l) => l.code === view.language)?.name ?? view.language],
        [tx("Organization name"), view.organization],
      ]),
    );
  }
  const ro = !view.editable;
  // The first run proposes the language the person reads the console in, unless the server's is one the console has not;
  // and no name: the first setup's says nothing of the organization, and as it is it would stay.
  const proposed = firstRun && view.language in LANGS && view.languages.some((l) => l.code === LANG) ? LANG : view.language;
  const language = h(
    "select",
    // Not "language": the sign-in page card of the same Settings page has a control of that name.
    { name: "installationLanguage", required: true, disabled: ro },
    view.languages.map((l) => h("option", { value: l.code, lang: l.code, text: l.name, selected: l.code === proposed })),
  );
  const organization = h("input", { name: "organization", value: firstRun ? "" : view.organization, maxlength: 120, required: true, readonly: ro, autocomplete: "organization", placeholder: tx("e.g. Example S.r.l.") });
  const msg = h("div");
  const form = h(
    "form",
    {
      onsubmit: (e) =>
        busySubmit(e, async () => {
          try {
            const next = await api("PUT", "/settings/installation", { language: language.value, organization: organization.value.trim() });
            done();
            // The first run opens the console in the language chosen, when the console has it.
            if (firstRun && next.language !== LANG && next.language in LANGS) return setLang(next.language);
            // The organization's name is in the menu and the organization switcher: shown again from the start.
            if (firstRun || next.organization !== view.organization) return location.reload();
            msg.replaceChildren();
            bar.saved();
          } catch (err) {
            msg.replaceChildren(errorNotice(err, form));
          }
        }),
    },
    helpLine(
      firstRun ? tx("Choose the language of this installation and enter your organization's name. You can change them later in Settings.") : tx("The language of this installation and your organization's name."),
      // Only the first run writes the first setup's texts again in the language chosen (see setUpInstallation).
      firstRun
        ? tx("New assistants and widgets start in this language, the console's e-mails are written in it, and visitors read it when a text has no version in their language. Texts of the first setup that nobody changed are written again in the language chosen.")
        : tx("New assistants and widgets start in this language, the console's e-mails are written in it, and visitors read it when a text has no version in their language."),
      "muted",
    ),
    ro ? h("p", { class: "notice small", text: tx("Set by the operator of this server.") }) : null,
    row(field(tx("Installation language"), language), field(tx("Organization name"), organization, tx("Shown in the console and in its e-mails."))),
    // The first run asks once and has nothing saved to compare with: its button can always be pressed.
    firstRun ? [msg, h("div", { class: "row" }, h("button", { class: "btn primary", type: "submit", text: tx("Save and start") }))] : null,
  );
  const bar = firstRun || ro ? null : saveBar(form, h("button", { class: "btn primary", type: "submit", text: tx("Save") }), { msg });
  if (bar) form.append(bar.el);
  const done = guardUnsaved(form);
  const id = firstRun ? "first-run-title" : "installation-title";
  // A named region, so assistive technology (and tests) find it by its title.
  return h(
    "section",
    { class: `card ${firstRun ? "first-run" : "set-installation"}`, "aria-labelledby": id },
    h("h2", { id, text: firstRun ? tx("Set up this installation") : tx("Language and organization") }),
    form,
  );
}

/** The overview's first-run card: for people who manage settings, on a new installation they may set up; else null. */
export async function firstRunCard() {
  if (!allowed("security:manage")) return null;
  const view = await readInstallation();
  return view?.firstRun && view.editable ? installationCard(view, { firstRun: true }) : null;
}
