/**
 * The console's catalogues: one file per page or group of pages and language, `i18n/<lang>/<name>.json`, found here
 * by themselves, so a new page adds its own file and edits nothing else (design §5). The kit's own few texts come
 * from packages/ui. English is the key and needs no file. test/catalog.test.ts checks them against the code.
 */
import { isLang, type Catalog, type Lang } from "@m-ai-a/ui/i18n";
import kitIt from "@m-ai-a/ui/texts/it.json";

/** The kit's catalogue of each language the console has files for. */
const KIT: Partial<Record<Lang, Catalog>> = { it: kitIt };

/** Every catalogue by its file: "it/widgets.json", and the kit's as "ui/it.json". */
export const FILES: Record<string, Catalog> = {
  ...Object.fromEntries(Object.entries(KIT).map(([lang, c]) => [`ui/${lang}.json`, c])),
  ...Object.fromEntries(Object.entries(import.meta.glob<Catalog>("./*/*.json", { eager: true, import: "default" })).map(([path, c]) => [path.slice(2), c])),
};

/**
 * «un'e-mail» never ends a line after its «e-»: a joiner after the hyphen (U+2060: no width, not read out), put here so
 * that a catalogue is written as it reads. A mark in brackets («[e-mail oscurata]») is saved in an answer's text: it stays
 * as it is.
 */
const whole = (text: string) => text.replace(/(?<=[\s'’(«])e-(?=mail)/g, "e-\u2060");

/** Each language's texts: the kit's, then every file of its folder (a key lives in one file only). */
export const CATALOGS: Partial<Record<Lang, Catalog>> = {};
for (const [file, catalog] of Object.entries(FILES)) {
  const lang = file.startsWith("ui/") ? file.slice(3, -".json".length) : file.split("/")[0];
  if (isLang(lang)) CATALOGS[lang] = { ...CATALOGS[lang], ...Object.fromEntries(Object.entries(catalog).map(([key, text]) => [key, whole(text)])) };
}
