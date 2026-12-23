/**
 * The console's own labels as a dictionary, for a console language the guide is not written in: its catalog
 * (static/admin/i18n/<language>.json) pairs each English label, which the English guide uses, with the words the person
 * reads. A new console language helps the search with no list of its own.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const CATALOGS = fileURLToPath(new URL("../../static/admin/i18n/", import.meta.url));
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

/** A label: at most three English words, without values or sentences. */
const LABEL = /^[A-Za-z][A-Za-z-]*(?: [A-Za-z-]+){0,2}$/;
const labels = new Map<string, [own: string, english: string][]>();

/** The English labels whose words in `language` are in `text`, the longest first, none inside another. */
export function labelsIn(text: string, language: string): string[] {
  let list = labels.get(language);
  if (!list) {
    list = Object.entries(catalog(language))
      .filter(([english, own]) => LABEL.test(english) && [...own].length >= 2)
      .map(([english, own]): [string, string] => [own.toLowerCase(), english])
      .sort((x, y) => y[0].length - x[0].length);
    labels.set(language, list);
  }
  let rest = text.toLowerCase();
  const out: string[] = [];
  for (const [own, english] of list) {
    if (!rest.includes(own)) continue;
    out.push(english);
    rest = rest.replaceAll(own, " ");
  }
  return out;
}
