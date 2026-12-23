/**
 * The console's own labels in another language, from its catalog (static/admin/i18n/<language>.json): the English guide's
 * names of pages and buttons as the person reads them on the screen.
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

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
