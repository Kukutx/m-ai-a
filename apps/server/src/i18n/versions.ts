/**
 * Visitor texts per language in the public widget config (1.0.43): which language the main texts are in, and the
 * versions of each other language the widget can offer, the assistant's and the widget's merged. publicTexts is pure,
 * so the rules are tested on their own; publicTextsOf reads them from the rows.
 */
import { type AssistantTextVersion, baseLanguage, type ContactNames, inLanguage, type PublicTextVersion, type WidgetTextVersion } from "@m-ai-a/protocol";
import { answerLanguagesOf, assistantTextsOf, mainLanguageOf, widgetTextsOf, type AssistantRow, type WidgetRow } from "../db/store.js";
import { templateById, TEMPLATES } from "../templates/assistants.js";
import { isLanguage, LANGUAGE_FILES, type Language } from "./languages/index.js";
import { defaultLanguage, messages } from "./messages.js";

/** The assistant's visitor texts the widget shows, as the single fields of the public config. */
export interface MainAssistantTexts {
  name: string;
  greeting: string;
  suggestions: string[];
  placeholder: string | null;
  disclaimer: string | null;
  /** The handoff button (`handoff.label`); null = the widget's own. */
  handoffLabel: string | null;
  /** The handoff's contact link (`handoff.urlLabel`, 1.0.54); null or absent = the widget's own. */
  handoffUrlLabel?: string | null;
}

export interface TextsInput {
  assistant: { main: MainAssistantTexts; texts: Readonly<Record<string, AssistantTextVersion>>; mainLanguage: string | null };
  /** `answerLanguages`: the only languages it answers in (AnswerLanguages `list`, 1.0.47); absent or null: any. */
  widget: { defaultLocale: string | null; texts: Readonly<Record<string, WidgetTextVersion>>; answerLanguages?: readonly string[] | null | undefined };
  /** DEFAULT_LANGUAGE. */
  defaultLanguage: Language;
}

export interface PublicTexts {
  /** The language of the main texts: the widget's, else the installation's default. */
  mainLocale: string;
  /** The assistant's texts in that language. */
  assistant: MainAssistantTexts;
  /** Each other language the widget can offer, with only the fields that have a version. */
  texts: Record<string, PublicTextVersion>;
  /** `mainLocale` and each key of `texts`: its own name, and the start screen's note while answers are only quotes. */
  languages: Record<string, { name: string; quotesNotice: string }>;
}

const IT = LANGUAGE_FILES.it;
const PUBLIC_IT = templateById("public-services")!;

/**
 * The product's own visitor texts of earlier releases with their current wording: until 1.0.54 the Italian ones
 * addressed the visitor as «tu», now they address nobody, so they fit a formal assistant too. A saved copy (a new
 * assistant's, the seed's, the public services template's) reaches visitors in the current wording; the team's own
 * words are kept as written.
 */
const EARLIER_STOCK = new Map<string, string>([
  ["Come posso aiutarti?", IT.newAssistant.greeting],
  ["Stai parlando con un assistente basato sull'intelligenza artificiale, che può commettere errori: verifica le informazioni importanti.", IT.newAssistant.disclaimer],
  ["Ciao! Chiedimi qualsiasi cosa su questo prodotto.", IT.seed.greeting],
  ["Le risposte sono generate dall'intelligenza artificiale e possono contenere errori. Verifica le informazioni importanti.", IT.seed.disclaimer],
  ["Ciao! Posso aiutarti a trovare servizi online, uffici, orari, scadenze ed eventi.", PUBLIC_IT.text.it.greeting],
  ["Cerchi un servizio? Chiedi pure.", PUBLIC_IT.text.it.teaser],
  ["Risposte generate dall'intelligenza artificiale: verificale sul sito ufficiale. Non inserire dati personali.", PUBLIC_IT.disclaimer.it],
]);

/** A visitor text in its current wording: the product's earlier wording of it (EARLIER_STOCK) is replaced, any other kept. */
export function currentWording<T extends string | null | undefined>(text: T): T | string {
  return (text && EARLIER_STOCK.get(text.trim())) ?? text;
}

/** Fields of an assistant version the widget shows (the others the server picks itself). */
export const ASSISTANT_FIELDS = ["name", "greeting", "placeholder", "disclaimer", "suggestions", "handoffLabel", "handoffUrlLabel"] as const;

/** A field holds something: a list some items, a text some characters. */
export const holds = (x: unknown): boolean => (Array.isArray(x) ? x.length > 0 : x !== undefined && x !== null && x !== "");

/** Only the fields that hold something; `suggestions` only when the list has some. Texts in their current wording. */
function present(v: Partial<Record<string, unknown>>): PublicTextVersion {
  return Object.fromEntries(Object.entries(v).filter(([, x]) => holds(x)).map(([k, x]) => [k, typeof x === "string" ? currentWording(x) : x])) as PublicTextVersion;
}

/** The main texts with the product's earlier wording replaced (EARLIER_STOCK). */
const currentMain = (m: MainAssistantTexts): MainAssistantTexts => ({
  ...m,
  greeting: currentWording(m.greeting),
  placeholder: currentWording(m.placeholder),
  disclaimer: currentWording(m.disclaimer),
});

const pick = <T extends object, K extends keyof T>(o: T | null | undefined, keys: readonly K[]): Partial<Pick<T, K>> =>
  Object.fromEntries(keys.filter((k) => o && o[k] !== undefined).map((k) => [k, o![k]])) as Partial<Pick<T, K>>;

/** The language of a widget's main texts: its own (`pt-BR` reads `pt`), else the installation's default. */
export const widgetLanguage = (defaultLocale: string | null | undefined, fallback: string = defaultLanguage()): string => baseLanguage(defaultLocale) ?? fallback;

/** A, the language of an assistant's main texts in a widget: its `mainLanguage`, else the widget's (W). */
export const mainTextsLanguage = (mainLanguage: string | null, defaultLocale: string | null | undefined, fallback: string = defaultLanguage()): string =>
  mainLanguage ?? widgetLanguage(defaultLocale, fallback);

/** A language whose version the widget offers: one it has an interface for, other than its main language W. */
export const offersLanguage = (L: string, W: string): boolean => L !== W && isLanguage(L);

/** A language's own name: from its file, else the runtime's (a widget language the server has no file for). */
export function languageOwnName(code: string): string {
  if (isLanguage(code)) return LANGUAGE_FILES[code].name;
  try {
    const name = new Intl.DisplayNames([code], { type: "language" }).of(code);
    return name ? name.charAt(0).toLocaleUpperCase(code) + name.slice(1) : code;
  } catch {
    return code;
  }
}

/**
 * The texts of the public config. W, the main language, is the widget's (`pt-BR` reads `pt`), else the default;
 * A, the language of the assistant's main texts, is its `mainLanguage`, else W.
 * - The single fields hold W: the assistant's main texts when A = W, else its version W field by field over them;
 *   suggestions only from that version (a list in another language would bring answers in it).
 * - `texts[L]` for another language L the widget ships: the assistant's main texts when L = A, else its version L,
 *   with the widget's version L on top. A widget version keyed by W is left out (its main texts are W), and so is
 *   a language whose merged version shows nothing (offering it would only switch the interface).
 */
export function publicTexts(p: TextsInput): PublicTexts {
  const W = widgetLanguage(p.widget.defaultLocale, p.defaultLanguage);
  const A = mainTextsLanguage(p.assistant.mainLanguage, p.widget.defaultLocale, p.defaultLanguage);
  const main = currentMain(p.assistant.main);
  let assistant = main;
  if (A !== W) {
    const v = inLanguage(p.assistant.texts, W) ?? {};
    assistant = currentMain({
      name: v.name ?? main.name,
      greeting: v.greeting ?? main.greeting,
      placeholder: v.placeholder ?? main.placeholder,
      disclaimer: v.disclaimer ?? main.disclaimer,
      suggestions: v.suggestions ?? [],
      handoffLabel: v.handoffLabel ?? main.handoffLabel,
      handoffUrlLabel: v.handoffUrlLabel ?? main.handoffUrlLabel,
    });
  }
  const candidates = new Set([...Object.keys(p.assistant.texts), ...Object.keys(p.widget.texts), ...(A !== W ? [A] : [])]);
  const texts: Record<string, PublicTextVersion> = {};
  for (const L of [...candidates].sort()) {
    // Only languages the widget has an interface for (it could not offer the others) and, when it lists the languages
    // it answers in, one of them: offering another would only switch the interface.
    if (!offersLanguage(L, W) || (p.widget.answerLanguages && !p.widget.answerLanguages.includes(L))) continue;
    const own = L === A ? main : pick(p.assistant.texts[L], ASSISTANT_FIELDS);
    const merged = present({ ...own, ...(p.widget.texts[L] ?? {}) });
    if (Object.keys(merged).length) texts[L] = merged;
  }
  const languages = Object.fromEntries([W, ...Object.keys(texts)].map((l) => [l, { name: languageOwnName(l), quotesNotice: LANGUAGE_FILES[isLanguage(l) ? l : p.defaultLanguage].messages.quotesModeNotice }]));
  return { mainLocale: W, assistant, texts, languages };
}

/** Each AI notice the product writes itself (a new assistant's, the seed's), with the languages it is in. */
const STOCK_NOTICES = new Map<string, Set<string>>();
for (const [lang, file] of Object.entries(LANGUAGE_FILES))
  for (const text of [file.newAssistant.disclaimer, file.seed.disclaimer]) STOCK_NOTICES.set(text, (STOCK_NOTICES.get(text) ?? new Set()).add(lang));

/**
 * The AI notice the widget shows in `lang` (1.0.54): a notice the product wrote in another language, saved unchanged, is
 * left out, so the widget shows its own in the visitor's language (an English notice under an Italian chat before).
 * The team's own words are kept as written.
 */
export function shownNotice(text: string | null, lang: string): string | null {
  const stock = text ? STOCK_NOTICES.get(text.trim()) : undefined;
  return stock && !stock.has(baseLanguage(lang) ?? lang) ? null : text;
}

/** The notices the product writes, each with its short line (a template's own; "": the widget's). */
const PRODUCT_NOTICES = new Map<string, string>([
  ...[...STOCK_NOTICES.keys()].map((text): [string, string] => [text, ""]),
  ...TEMPLATES.flatMap((t) => (["en", "it", "zh"] as const).map((l): [string, string] => [t.disclaimer[l], t.disclaimerShort?.[l] ?? ""])),
]);

/**
 * The notices of the public config the product wrote (a new assistant's, a template's, the seed's), saved unchanged, with
 * their short lines (1.0.56): the widget shows that line, the whole text on a press. Any other is the site's and stands as written.
 */
export function productNotices(texts: readonly (string | null | undefined)[]): Record<string, string> {
  return Object.fromEntries(texts.flatMap((x) => (x && PRODUCT_NOTICES.has(x.trim()) ? [[x.trim(), PRODUCT_NOTICES.get(x.trim())!]] : [])));
}

/** The texts of the public config of a widget and its assistant, as saved (the public config, the readiness check). */
export function publicTextsOf(a: AssistantRow, w: Pick<WidgetRow, "id" | "default_locale" | "texts"> & Partial<Pick<WidgetRow, "answer_languages">>): PublicTexts {
  const answerLanguages = answerLanguagesOf({ id: w.id, answer_languages: w.answer_languages ?? null, source_language_note: false });
  return publicTexts({
    assistant: {
      main: { name: a.name, greeting: a.greeting, suggestions: a.suggestions, placeholder: a.placeholder, disclaimer: a.disclaimer, handoffLabel: a.handoff.label, handoffUrlLabel: a.handoff.urlLabel ?? null },
      texts: assistantTextsOf(a),
      mainLanguage: mainLanguageOf(a),
    },
    widget: { defaultLocale: w.default_locale, texts: widgetTextsOf(w), answerLanguages: answerLanguages.mode === "list" ? answerLanguages.list : null },
    defaultLanguage: defaultLanguage(),
  });
}

/**
 * The contact link's own text in language L (1.0.54): the assistant's main text where L is the language of its main
 * texts in this widget (A, see publicTexts), else its version in L; null without one, so that a text in one language
 * (a card, a channel's reply) names the contact page in that language instead of in another one.
 */
export function urlLabelIn(a: AssistantRow, defaultLocale: string | null | undefined, L: string): string | null {
  const main = baseLanguage(L) === baseLanguage(mainTextsLanguage(mainLanguageOf(a), defaultLocale));
  return (main ? a.handoff.urlLabel : inLanguage(assistantTextsOf(a), L)?.handoffUrlLabel)?.trim() || null;
}

/** The words of the office's contacts in language L on a card (1.0.54, `contacts`): the server's, with the contact link's own text (urlLabelIn). */
export function contactNamesIn(a: AssistantRow, defaultLocale: string | null | undefined, L: string): ContactNames {
  const names = messages(L).contactNames;
  return { ...names, page: urlLabelIn(a, defaultLocale, L) ?? names.page };
}
