// @vitest-environment happy-dom
/**
 * Console (1.0.55): a widget's answer languages in its editor. Each language keeps its checkbox while the form is open,
 * so leaving it asks first after a tick the radios or the main language hid and showed again; no more languages can be
 * ticked than the API takes; a saved language that is not the main one stays ticked; the main language is read as the
 * server reads it, and none is guessed. The control runs on happy-dom, in English; its wiring is read in widgets.js.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { baseLanguage as serverBaseLanguage, MAX_ANSWER_LANGUAGES } from "@m-ai-a/protocol";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const NAMES: Record<string, string> = { it: "Italiano", en: "English", de: "Deutsch", fr: "Français", es: "Español", pt: "Português", ro: "Română", sl: "Slovenščina", ja: "日本語", uk: "Українська" };
// The installation's interface languages, as GET /defaults gives them.
vi.mock("../static/admin/lib/languages.js", () => ({
  interfaceLanguages: () => Object.entries(NAMES),
  languageName: (code: string) => NAMES[code] ?? code,
}));

let ui: any;
let field: any;

beforeAll(async () => {
  localStorage.setItem("m-ai-a-admin-lang", "en");
  ui = await import("../static/admin/lib/ui.js");
  field = await import("../static/admin/lib/answerLanguages.js");
});
beforeEach(() => {
  document.body.replaceChildren();
});

type Saved = { mode: "visitor" | "list"; list: string[]; sourceNote: boolean } | null;
const turn = () => new Promise((r) => setTimeout(r, 0));

/** The control in a guarded form, as the widget editor draws it; `main` is the widget's main language now. */
async function drawField(saved: Saved, main: { code: string | null }) {
  const control = field.answerLanguagesField(saved, () => main.code);
  const form = ui.h("form", {}, control.el);
  document.body.append(form);
  ui.guardUnsaved(form);
  await turn();
  const el: HTMLFieldSetElement = control.el;
  const [visitor, listed] = [...el.querySelectorAll<HTMLInputElement>('input[type="radio"]')];
  const box = (code: string) => el.querySelector<HTMLInputElement>(`.answer-language-list input[value="${code}"]`)!;
  const shown = () => [...el.querySelectorAll<HTMLInputElement>(".answer-language-list input")].filter((b) => !b.closest("label")!.hidden).map((b) => b.value);
  return { control, form, el, visitor, listed, box, shown };
}
/** A click as the browser gives it: the value changes, then a bubbling change event. */
function pick(input: HTMLInputElement, checked = true) {
  input.checked = checked;
  input.dispatchEvent(new Event("change", { bubbles: true }));
}
const changed = (form: HTMLFormElement) => form.dataset.dirty === "1";

describe("answer languages: leaving the form knows about a tick", () => {
  it("a tick stays a change after the radios hide and show the list", async () => {
    const { form, visitor, listed, box } = await drawField({ mode: "list", list: ["it"], sourceNote: false }, { code: "it" });
    const english = box("en");
    pick(english);
    pick(visitor);
    pick(listed);
    expect(box("en")).toBe(english);
    expect(english.checked).toBe(true);
    expect(changed(form)).toBe(true);
    pick(english, false);
    expect(changed(form)).toBe(false);
  });

  it("a tick stays a change after the main language changes and comes back", async () => {
    const main = { code: "it" as string | null };
    const { control, form, box, shown } = await drawField({ mode: "list", list: ["it"], sourceNote: false }, main);
    const english = box("en");
    pick(english);
    main.code = "de";
    control.refresh();
    expect(shown()).not.toContain("de");
    expect(shown()).toContain("it");
    main.code = "it";
    control.refresh();
    expect(box("en")).toBe(english);
    expect(changed(form)).toBe(true);
    expect(control.value()).toEqual({ mode: "list", list: ["it", "en"], sourceNote: false });
  });

  it("the main language is first in the list, and its own box is hidden", async () => {
    const main = { code: "it" as string | null };
    const { control, box, shown } = await drawField({ mode: "list", list: ["it", "en"], sourceNote: true }, main);
    expect(shown()).not.toContain("it");
    expect(control.value()).toEqual({ mode: "list", list: ["it", "en"], sourceNote: true });
    main.code = "en";
    control.refresh();
    expect(box("it").checked).toBe(false);
    expect(control.value().list).toEqual(["en"]);
    pick(box("de"));
    expect(control.value().list).toEqual(["en", "de"]);
  });
});

describe("answer languages: at most as many as the API takes", () => {
  it("the console's limit is the protocol's", () => {
    expect(field.MAX_LANGUAGES).toBe(MAX_ANSWER_LANGUAGES);
  });

  it("once the list is full the other boxes are off and a line says why", async () => {
    const { control, el, box } = await drawField({ mode: "list", list: ["it"], sourceNote: false }, { code: "it" });
    const extra = ["en", "de", "fr", "es", "pt", "ro", "sl"];
    expect(extra).toHaveLength(MAX_ANSWER_LANGUAGES - 1);
    for (const code of extra) pick(box(code));
    expect(control.value().list).toEqual(["it", ...extra]);
    expect(box("ja").disabled).toBe(true);
    expect(box("uk").disabled).toBe(true);
    expect(extra.every((code) => !box(code).disabled)).toBe(true);
    const line = [...el.querySelectorAll("p")].find((p) => p.textContent === `Up to ${MAX_ANSWER_LANGUAGES} languages, the main one included.`)!;
    expect(line.hidden).toBe(false);
    const group = el.querySelector('[role="group"]')!;
    expect(group.getAttribute("aria-describedby")!.split(" ")).toContain(line.id);
    pick(box("sl"), false);
    expect(box("ja").disabled).toBe(false);
    expect(line.hidden).toBe(true);
    expect(group.getAttribute("aria-describedby")!.split(" ")).not.toContain(line.id);
  });

  it("a refused list is marked on the control, by its name in the API", async () => {
    const { form, el } = await drawField(null, { code: "it" });
    expect(el.getAttribute("name")).toBe("answerLanguages.list");
    expect(el.dataset.label).toBe("Answer languages");
    expect(form.querySelector('[name="answerLanguages.list"]')).toBe(el);
  });

  it("the group of boxes is described by the sentence on the main language", async () => {
    const { el } = await drawField({ mode: "list", list: ["it"], sourceNote: false }, { code: "it" });
    const group = el.querySelector('[role="group"]')!;
    const ids = group.getAttribute("aria-describedby")!.split(" ");
    expect(document.getElementById(ids[0])!.textContent).toBe("Always in Italiano, the widget's main language. Also in:");
    expect(group.getAttribute("aria-label")).toBe("Also in");
  });
});

describe("answer languages: what was saved is kept", () => {
  it("saved languages are ticked again, the old first one too when it is no longer the main one", async () => {
    const { control, box } = await drawField({ mode: "list", list: ["it", "de"], sourceNote: false }, { code: "en" });
    expect(box("it").checked).toBe(true);
    expect(box("de").checked).toBe(true);
    expect(control.value()).toEqual({ mode: "list", list: ["en", "it", "de"], sourceNote: false });
  });

  it("a saved language the console does not offer stays listed and kept", async () => {
    const { control, box } = await drawField({ mode: "list", list: ["it", "eu"], sourceNote: false }, { code: "it" });
    expect(box("eu").checked).toBe(true);
    expect(control.value().list).toEqual(["it", "eu"]);
  });

  it("the visitor's language sends an empty list", async () => {
    const { control, visitor } = await drawField({ mode: "list", list: ["it", "en"], sourceNote: true }, { code: "it" });
    pick(visitor);
    expect(control.value()).toEqual({ mode: "visitor", list: [], sourceNote: true });
  });

  it("with the main language unknown, only the visitor's language can be chosen and a saved list is sent as it was", async () => {
    const fresh = await drawField(null, { code: null });
    expect(fresh.listed.disabled).toBe(true);
    const why = [...fresh.el.querySelectorAll("p")].find((p) => p.textContent!.startsWith("The widget's main language could not be read"))!;
    expect(why.hidden).toBe(false);
    expect(fresh.control.value()).toEqual({ mode: "visitor", list: [], sourceNote: false });
    const saved = await drawField({ mode: "list", list: ["it", "de"], sourceNote: false }, { code: null });
    expect(saved.control.value()).toEqual({ mode: "list", list: ["it", "de"], sourceNote: false });
  });
});

describe("answer languages: the main language as the server reads it", () => {
  it("the console's rule gives what the protocol's gives", () => {
    for (const locale of ["it", "pt-BR", "PT_br", "EN", " de ", "zh-Hant-TW", "", "x", "english", "auto", "1t", null, undefined]) {
      expect(field.baseLanguage(locale), String(locale)).toBe(serverBaseLanguage(locale));
    }
  });

  it("the language field's language, else the installation's, as the server falls back", () => {
    expect(field.mainLanguage("de", "it")).toBe("de");
    expect(field.mainLanguage("pt_BR", "it")).toBe("pt");
    // "Browser language", and stored values that are no language tag: the installation's.
    for (const locale of ["", null, "auto", "english"]) expect(field.mainLanguage(locale, "it"), String(locale)).toBe("it");
    expect(field.mainLanguage("auto", "en-GB")).toBe("en");
    // Only when the installation's language did not load is there none.
    expect(field.mainLanguage("auto", null)).toBe(null);
    expect(field.mainLanguage("fr", null)).toBe("fr");
  });
});

describe("answer languages: the widget editor's wiring", () => {
  const widgets = readFileSync(join(import.meta.dirname, "..", "static", "admin", "views", "widgets.js"), "utf8");

  it("the control's value is saved", () => {
    expect(widgets).toMatch(/\banswerLanguages: answerLanguages\.value\(\),/);
  });

  it("the control is in the form, after the default UI language", () => {
    expect(widgets).toMatch(/field\(tx\("Default UI language"\), f\.locale[^\n]*\n\s*answerLanguages\.el,/);
  });

  it("the main language is the language field's, or the installation's, by the server's rule, with no guess", () => {
    expect(widgets).toMatch(/answerLanguagesField\(w\?\.answerLanguages \?\? null, \(\) => mainLanguage\(f\.locale\.value, installationLanguage\(\)\)\)/);
  });

  it("a change of the language field redraws the control", () => {
    expect(widgets).toMatch(/f\.locale\.addEventListener\("change", \(\) => \{[^}]*answerLanguages\.refresh\(\);/);
  });
});
