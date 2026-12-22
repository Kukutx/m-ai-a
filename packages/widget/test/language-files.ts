// The language files the build writes (dist/i18n/<code>.json, and <code>.formal.json and <code>.informal.json in each form
// of address), answered as the server's /widget/ route answers them.
import { STRINGS, textsIn, type AddressForm, type Locale } from "../src/i18n/index.js";

/** A file's texts as build.mjs writes them: the language's, in a form of address where it has texts in it. */
export function languageTexts(code: string, form?: AddressForm): object | undefined {
  if (code === "en" || !Object.prototype.hasOwnProperty.call(STRINGS, code)) return undefined;
  return form ? textsIn(code as Locale, form) : STRINGS[code as Locale];
}

/** The response for a language file's path, or undefined for any other path. */
export function languageFile(path: string): Response | undefined {
  const m = /\/widget\/i18n\/([a-z]+)(?:\.(formal|informal))?\.json$/.exec(path);
  if (!m) return undefined;
  const t = languageTexts(m[1]!, m[2] as AddressForm | undefined);
  return { ok: !!t, status: t ? 200 : 404, headers: new Headers(), json: async () => t ?? { error: { code: "not_found" } } } as unknown as Response;
}
