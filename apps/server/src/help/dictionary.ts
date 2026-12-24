/**
 * The console's own labels in another language, from its catalog (static/admin/i18n/<language>.json): the English guide's
 * names of pages and buttons as the person reads them on the screen.
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { plain } from "./plain.js";

const CATALOGS = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "static", "admin", "i18n");
const cache = new Map<string, Record<string, string>>();

/** A language's catalog, English text to its own; empty for English and for one the console has not. */
export function catalog(language: string): Record<string, string> {
  if (!/^[a-z]{2,3}$/.test(language)) return {};
  let c = cache.get(language);
  if (!c) {
    try {
      c = JSON.parse(readFileSync(join(CATALOGS, `${language}.json`), "utf8")) as Record<string, string>;
    } catch {
      c = {};
    }
    cache.set(language, c);
  }
  return c;
}

const names = new Map<string, ReadonlySet<string>>();
/** Every text of the console in a language, as its words alone (starters.ts `plain`): what the screen may have written on it. */
export function consoleTexts(lang: string): ReadonlySet<string> {
  const language = lang.toLowerCase().split(/[-_]/)[0]!;
  const own = Object.values(catalog(language));
  const key = own.length ? language : "en";
  if (!names.has(key)) names.set(key, new Set((own.length ? own : Object.keys(catalog("it"))).map(plain)));
  return names.get(key)!;
}
