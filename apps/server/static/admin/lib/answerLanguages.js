// ------------------------------------------------------------------ a widget's answer languages (1.0.47)
// The visitor's language (the default), or only the widget's main language and the ones ticked; and the line under an
// answer that names the language of the official text it cites. The main language is always first in the list, as the
// server asks (languages_default): it follows the widget's language field.
import { tx } from "./i18n.js";
import { h } from "./ui.js";
import { check as tick } from "./form.js";
import { interfaceLanguages, languageName } from "./languages.js";

let groups = 0;

/**
 * The fieldset and its value as the API takes it (`answerLanguages`). `saved`: the widget's answerLanguages, or null for
 * a new widget. `main()`: the widget's main language code now. Codes saved that the console does not offer stay listed.
 */
export function answerLanguagesField(saved, main) {
  const name = `answer-languages-${++groups}`;
  const visitor = h("input", { type: "radio", name, value: "visitor", checked: saved?.mode !== "list" });
  const listed = h("input", { type: "radio", name, value: "list", checked: saved?.mode === "list" });
  const option = (input, label, hint) => h("label", { class: "choice" }, input, h("span", {}, h("strong", { text: label }), h("span", { class: "small muted", text: hint })));
  /** The ticked languages besides the main one, as the form holds them. */
  const ticked = new Set((saved?.mode === "list" ? saved.list.slice(1) : []).filter(Boolean));
  const mainLine = h("p", { class: "small" });
  const boxes = h("div", { class: "choices answer-language-list", role: "group" });
  const list = h("div", { class: "choice-box" }, mainLine, boxes);
  const draw = () => {
    const first = main();
    mainLine.textContent = tx("Always in {0}, the widget's main language. Also in:", languageName(first));
    boxes.setAttribute("aria-label", tx("Also in"));
    const codes = [...new Set([...interfaceLanguages().map(([code]) => code), ...ticked])].filter((code) => code !== first);
    boxes.replaceChildren(
      ...codes.map((code) => {
        const box = h("input", { type: "checkbox", value: code, checked: ticked.has(code) });
        box.addEventListener("change", () => (box.checked ? ticked.add(code) : ticked.delete(code)));
        return h("label", { class: "check" }, box, h("span", { text: languageName(code), lang: code }));
      }),
    );
    list.hidden = !listed.checked;
  };
  visitor.addEventListener("change", draw);
  listed.addEventListener("change", draw);
  const sourceNote = h("input", { type: "checkbox", checked: !!saved?.sourceNote });
  const el = h(
    "fieldset",
    { class: "fm-group answer-languages" },
    h("legend", { text: tx("Answer languages") }),
    option(visitor, tx("The visitor's language"), tx("Answers follow the language each visitor writes in.")),
    option(listed, tx("Only some languages"), tx("A question in another language gets an answer in the page's language when it is one of them, otherwise in the main language, with a note that says so.")),
    list,
    tick(sourceNote, tx("Under answers in another language, name the language of the official text"), tx("For example «Official text in Italian: [1]», when the cited pages are in another language than the answer.")),
  );
  draw();
  return {
    el,
    /** The value for the API; in list mode the main language first. */
    value: () => {
      const first = main();
      return {
        mode: listed.checked ? "list" : "visitor",
        list: listed.checked ? [first, ...[...ticked].filter((code) => code !== first)] : [],
        sourceNote: sourceNote.checked,
      };
    },
    /** The widget's main language changed. */
    refresh: draw,
  };
}
