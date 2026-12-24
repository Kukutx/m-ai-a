// ------------------------------------------------------------------ a widget's answer languages (1.0.47)
// The visitor's language (the default), or only the widget's main language and the ones ticked; and the line under an
// answer that names the language of the official text it cites. The main language is always first in the list, as the
// server asks (languages_default): it follows the widget's language field.
import { tx } from "./i18n.js";
import { h } from "./ui.js";
import { check as tick } from "./form.js";
import { interfaceLanguages, languageName } from "./languages.js";

/** At most this many answer languages, the main one included (the protocol's MAX_ANSWER_LANGUAGES). */
export const MAX_LANGUAGES = 8;

/** The language of a locale tag as the server reads it (`pt-BR`, `PT_br` and `pt` give `pt`), or null (the protocol's baseLanguage). */
export function baseLanguage(locale) {
  const code = String(locale ?? "").trim().toLowerCase().split(/[-_]/)[0];
  return /^[a-z]{2,3}$/.test(code) ? code : null;
}

/**
 * A widget's main language as the server reads it (answerLanguagesProblem): its language field's language, else the
 * installation's (also for "Browser language" and for a stored value that is no language tag, such as "auto"). Null
 * only when neither can be read (the installation's language did not load).
 */
export const mainLanguage = (locale, installation) => baseLanguage(locale) ?? baseLanguage(installation);

let groups = 0;

/**
 * The fieldset and its value as the API takes it (`answerLanguages`). `saved`: the widget's answerLanguages, or null for
 * a new widget. `main()`: the widget's main language code now, or null when it cannot be known (the installation's
 * language could not be read): then only the visitor's language can be chosen, and a saved list is kept as it is.
 * Codes saved that the console does not offer stay listed. Each language keeps its checkbox for the form's life (the
 * main language's is hidden), so leaving the form knows what changed.
 */
export function answerLanguagesField(saved, main) {
  const name = `answer-languages-${++groups}`;
  const visitor = h("input", { type: "radio", name, value: "visitor", checked: saved?.mode !== "list" });
  const listed = h("input", { type: "radio", name, value: "list", checked: saved?.mode === "list" });
  const option = (input, label, hint) => h("label", { class: "choice" }, input, h("span", {}, h("strong", { text: label }), h("span", { class: "small muted", text: hint })));
  const savedList = saved?.mode === "list" ? saved.list.filter(Boolean) : [];
  /** The languages ticked besides the main one, in the order they were saved or ticked. */
  const order = new Set(savedList.filter((code) => code !== main()));
  const mainLine = h("p", { class: "small", id: `${name}-main` });
  const limitLine = h("p", { class: "small muted", id: `${name}-limit`, hidden: true, text: tx("Up to {0} languages, the main one included.", MAX_LANGUAGES) });
  const unknownLine = h("p", { class: "small muted", hidden: true, text: tx("The widget's main language could not be read: reload the page to choose only some languages.") });
  const boxes = h("div", { class: "choices answer-language-list", role: "group" });
  const list = h("div", { class: "choice-box" }, mainLine, boxes, limitLine);
  /** code -> its checkbox and label. */
  const byCode = new Map();
  const ticked = (first) => [...order].filter((code) => code !== first && byCode.get(code)?.box.checked);
  /** Which boxes show and can be ticked; the radios and the boxes only change this. */
  const sync = () => {
    const first = main();
    listed.disabled = !first;
    unknownLine.hidden = !!first;
    list.hidden = !listed.checked || !first;
    const full = ticked(first).length >= MAX_LANGUAGES - 1;
    for (const [code, { box, label }] of byCode) {
      label.hidden = code === first;
      box.disabled = full && !box.checked;
    }
    limitLine.hidden = !full;
    boxes.setAttribute("aria-describedby", full ? `${mainLine.id} ${limitLine.id}` : mainLine.id);
  };
  /** The main language changed, or the console's languages arrived: the sentence, and a box for each new language. */
  const draw = () => {
    const first = main();
    mainLine.textContent = first ? tx("Always in {0}, the widget's main language. Also in:", languageName(first)) : "";
    boxes.setAttribute("aria-label", tx("Also in"));
    for (const code of [...interfaceLanguages().map(([c]) => c), ...savedList]) {
      if (byCode.has(code)) continue;
      const box = h("input", { type: "checkbox", value: code, checked: order.has(code) });
      box.addEventListener("change", () => {
        if (box.checked) order.add(code);
        sync();
      });
      const label = h("label", { class: "check" }, box, h("span", { text: languageName(code), lang: code }));
      byCode.set(code, { box, label });
      boxes.append(label);
    }
    sync();
  };
  visitor.addEventListener("change", sync);
  listed.addEventListener("change", sync);
  const sourceNote = h("input", { type: "checkbox", checked: !!saved?.sourceNote });
  const el = h(
    "fieldset",
    // Named after its place in the API, so a refused list is marked here.
    { class: "fm-group answer-languages", name: "answerLanguages.list", "data-label": tx("Answer languages") },
    h("legend", { text: tx("Answer languages") }),
    option(visitor, tx("The visitor's language"), tx("Answers follow the language each visitor writes in.")),
    option(listed, tx("Only some languages"), tx("A question in another language gets an answer in the page's language when it is one of them, otherwise in the main language, with a note that says so.")),
    unknownLine,
    list,
    tick(sourceNote, tx("Under answers in another language, name the language of the official text"), tx("For example «Official text in Italian: [1]», when the cited pages are in another language than the answer.")),
  );
  draw();
  return {
    el,
    /** The value for the API; in list mode the main language first (the saved list when the main language is not known). */
    value: () => {
      const first = main();
      if (!listed.checked) return { mode: "visitor", list: [], sourceNote: sourceNote.checked };
      return { mode: "list", list: first ? [first, ...ticked(first)] : savedList, sourceNote: sourceNote.checked };
    },
    /** The widget's main language changed. */
    refresh: draw,
  };
}
