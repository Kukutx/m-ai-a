/**
 * Visitor texts in more languages, as data (the classic console's lib/languages.js): what a version of a group of
 * texts sends, what it lacks, and the notes shown before saving. LanguageTabs draws them.
 */
import type { AdminDefaults } from "@m-ai-a/protocol";
import type { I18n } from "@m-ai-a/ui/i18n";
import { isOne } from "../words";
import { hasInterface, languageName } from "./installation";

/** A field of a version as the form holds it: its text, or undefined when empty (visitors then read the main text). */
export type FieldValues = Readonly<Record<string, string | undefined>>;

/**
 * The fields of a version over its saved value: a field that holds something is set, an empty one is left out
 * (visitors read the main text), and keys the form does not show stay as saved.
 */
export function versionValue<T extends Record<string, unknown>>(saved: T | null | undefined, fields: FieldValues): Record<string, unknown> {
  const out: Record<string, unknown> = { ...(saved ?? {}) };
  for (const [key, v] of Object.entries(fields)) {
    if (v === undefined || v.trim() === "") delete out[key];
    else out[key] = v;
  }
  return out;
}

/** Each version's texts as the API takes them: a version with no text left is not sent (it is removed). */
export function versionTexts(versions: ReadonlyMap<string, Record<string, unknown>>): Record<string, Record<string, unknown>> {
  const out: Record<string, Record<string, unknown>> = {};
  for (const [code, text] of versions) if (Object.keys(text).length) out[code] = text;
  return out;
}

/**
 * How many texts of the main version a version lacks: a field counts when the main text is not empty (or `counts`
 * says so) and the version's field is.
 */
export function missingTexts(main: FieldValues, version: FieldValues, counts?: Readonly<Record<string, boolean>>): number {
  let n = 0;
  for (const key of Object.keys(main)) {
    const wanted = counts?.[key] ?? Boolean(main[key]?.trim());
    if (wanted && !version[key]?.trim()) n++;
  }
  return n;
}

/** A version as the notes read it: what it lacks, and whether its texts are shown on screen at all. */
export interface VersionState {
  code: string;
  missing: number;
  /** False for a version that holds only texts the server picks by the visitor's language (used in any language). */
  onScreen: boolean;
}

/**
 * Lines for a version that lacks texts of the main version, or is in a language the chat has no interface for (as
 * the readiness check: a version with only texts the server picks by the language visitors write in lacks nothing
 * on screen).
 */
export function versionNotes({ t, lang }: Pick<I18n, "t" | "lang">, installation: AdminDefaults | null | undefined, versions: readonly VersionState[]): string[] {
  const notes: string[] = [];
  const known = Boolean(installation?.languages.length);
  for (const v of versions) {
    const name = languageName(v.code, installation);
    if (known && !hasInterface(v.code, installation)) {
      if (v.onScreen) notes.push(t("{0}: the chat has no interface in this language, so these texts are kept but not shown.", name));
      continue;
    }
    const missing = v.onScreen ? v.missing : 0;
    if (!missing) continue;
    const n = missing.toLocaleString(lang);
    notes.push(isOne(lang, missing) ? t("{0}: {1} text is only in the main language.", name, n) : t("{0}: {1} texts are only in the main language.", name, n));
  }
  return notes;
}

/** A language's name in the console's language, with a capital ("Albanese" for sq in Italian), or null when unknown. */
export function nameIn(lang: string, code: string): string | null {
  try {
    const name = new Intl.DisplayNames([lang], { type: "language" }).of(code);
    if (name && name !== code) return name.charAt(0).toLocaleUpperCase(lang) + name.slice(1);
  } catch {}
  return null;
}

/**
 * The languages a version can be added in: those the chat has an interface for, less the ones that have a version
 * and the main texts' own (the installation's when the main language is automatic). Each by its name in the
 * console's language (`local`, null when that is its own name) and its own, in the order of the first.
 */
export function languagesToAdd(
  installation: AdminDefaults | null | undefined,
  taken: readonly string[],
  mainLanguage: string | null,
  lang: string,
): { code: string; name: string; local: string | null }[] {
  const used = new Set([...taken, mainLanguage ?? installation?.language ?? ""]);
  return (installation?.languages ?? [])
    .filter((l) => !used.has(l.code))
    .map((l) => {
      const local = nameIn(lang, l.code);
      return { code: l.code, name: l.name, local: local && local.toLocaleLowerCase(lang) !== l.name.toLocaleLowerCase(lang) ? local : null };
    })
    .sort((a, b) => (a.local ?? a.name).localeCompare(b.local ?? b.name, lang));
}
