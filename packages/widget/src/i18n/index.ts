/**
 * The interface languages the widget ships: one file each, and one line in this table. A new language is a file
 * `<code>.ts` (`satisfies Strings`) plus its entry here; the loader's own texts (launcher.ts) are typed by these
 * codes, so the build names a language missing there. The build writes each language but English to
 * `dist/i18n/<code>.json`, fetched only for the language in use; English is in the chat UI. No DOM: Node can import it.
 */
import ar from "./ar.js";
import de from "./de.js";
import en from "./en.js";
import es from "./es.js";
import fr from "./fr.js";
import it from "./it.js";
import ja from "./ja.js";
import pt from "./pt.js";
import ro from "./ro.js";
import sl from "./sl.js";
import sq from "./sq.js";
import type { Strings } from "./types.js";
import uk from "./uk.js";
import zh, { formal as zhFormal } from "./zh.js";

export type { Strings } from "./types.js";

/** Every interface language, by code (lowercase, no region). */
export const STRINGS = { en, it, zh, es, fr, de, ja, pt, sl, ro, sq, ar, uk } satisfies Record<string, Strings>;

export type Locale = keyof typeof STRINGS;
/** The codes of the languages the widget ships. */
export const LOCALES = Object.keys(STRINGS) as Locale[];

/** A form of address: the polite "you" (Lei, Sie, vous, usted, 您) or the familiar one (tu, du, tú, 你). */
export type AddressForm = "formal" | "informal";
export const ADDRESS_FORMS: readonly AddressForm[] = ["formal", "informal"];

/**
 * Each language's texts in the form of address its usual texts do not use (1.0.47), only those that change, for an
 * assistant set to that form. build.mjs writes every language but English in both forms (`dist/i18n/<code>.formal.json`
 * and `.informal.json`), with the usual texts where a language has none here, so a form never asks for a missing file.
 */
export const VARIANTS: { readonly [L in Locale]?: { readonly [F in AddressForm]?: Partial<Strings> } } = {
  // Italian has none: its texts for visitors address nobody (no «tu», no «Lei»), so they fit either form.
  zh: { formal: zhFormal },
};

/** A language's texts in a form of address, as its file holds them: its version in that form over its usual texts. */
export const textsIn = (lang: Locale, form: AddressForm): Strings => ({ ...STRINGS[lang], ...VARIANTS[lang]?.[form] });
