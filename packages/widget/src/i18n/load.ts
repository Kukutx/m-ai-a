/**
 * The interface texts in the chat UI: English is in it; each other language is a file next to it (`dist/i18n/<code>.json`,
 * written by build.mjs from index.ts), fetched the first time it is used. English stands in for a file that cannot be read.
 * An assistant with a form of address other than the usual one (1.0.47) reads `<code>.formal.json` or
 * `<code>.informal.json`: the language's texts in that form where it has them (index.ts VARIANTS), else the same texts.
 */
import en from "./en.js";
import type { Strings } from "./types.js";

/**
 * A language file's texts over English: only the widget's own keys, only text. A file from another version keeps
 * English for what it lacks; one with none of the keys (an error page, anything else) is no language file: null.
 */
export function stringsFrom(data: unknown): Strings | null {
  if (!data || typeof data !== "object") return null;
  const t: Strings = { ...en };
  let found = false;
  for (const k of Object.keys(en) as (keyof Strings)[]) {
    const v = (data as Record<string, unknown>)[k];
    if (typeof v === "string" && v.trim()) {
      t[k] = v;
      found = true;
    }
  }
  return found ? t : null;
}

/** The name of a language's texts file in a form of address ("" for the usual one, ".formal", ".informal"); English has one. */
export const textsFile = (lang: string, form: string): string => (lang === "en" ? lang : lang + form);

/**
 * The languages the chat UI may use (1.0.47): those the widget ships and, with answer languages set, only those listed,
 * so its interface is in one of them, also when data-locale or the page names another (the server sends texts in no
 * other). For shared.ts chooseLanguage, which the loader runs without it: its button keeps its order, in its budget.
 */
export const answerShips =
  (only: readonly string[] | undefined, ships: (code: string) => boolean) =>
  (code: string): boolean =>
    ships(code) && (!only || only.includes(code));

/** How long the chat waits for a language file before it goes on in English (the request is then stopped). */
export const LANGUAGE_FILE_WAIT_MS = 3000;

/**
 * Texts by file (textsFile: a language, in a form of address): English, the one the loader fetched already, the others
 * fetched once from `base`.
 */
export class StringsStore {
  private readonly loaded = new Map<string, Strings>([["en", en]]);
  private readonly loading = new Map<string, Promise<Strings | null>>();

  /** `base`: the folder of the language files, ending in "/". */
  constructor(private readonly base: string) {}

  /** The texts of a language if they are here already, else null. */
  now(lang: string): Strings | null {
    return this.loaded.get(lang) ?? null;
  }

  /** A language file's content read elsewhere (the loader fetches the first one beside the chat UI). */
  put(lang: string, data: unknown) {
    const t = stringsFrom(data);
    if (t) this.loaded.set(lang, t);
  }

  /**
   * The texts of a language (one of the codes the widget ships); null when its file cannot be read, or has not come
   * within LANGUAGE_FILE_WAIT_MS of its request (then stopped: a stalled request never holds the chat up), and a later
   * call tries again.
   */
  get(lang: string): Promise<Strings | null> {
    const ready = this.loaded.get(lang);
    if (ready) return Promise.resolve(ready);
    let p = this.loading.get(lang);
    if (!p) {
      const stop = new AbortController();
      let timer: ReturnType<typeof setTimeout> | undefined;
      // Null at the end of the wait also where something on the page drops the request's signal.
      const late = new Promise<null>((r) => {
        timer = setTimeout(() => {
          stop.abort();
          r(null);
        }, LANGUAGE_FILE_WAIT_MS);
      });
      const file = fetch(`${this.base}${lang}.json`, { credentials: "omit", signal: stop.signal })
        .then((r) => (r.ok ? r.json() : null))
        .then(stringsFrom, () => null);
      p = Promise.race([file, late]).then((t) => {
        clearTimeout(timer);
        this.loading.delete(lang);
        if (t) this.loaded.set(lang, t);
        return t;
      });
      this.loading.set(lang, p);
    }
    return p;
  }
}
