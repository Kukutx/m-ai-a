/**
 * Law texts read at answer time (1.0.54): the text in force today of an article of a national law, read from the
 * country's official database of laws through a provider (`normattiva` for Italy; another country's database is another
 * provider). The model names the act and the article; the provider finds the act, reads the article and gives it back
 * as numbered commi with the article's own link. Nothing is guessed: an act that is not found, an article that cannot be
 * read now, a repealed article, a comma that the text does not hold each come back as such, never as text.
 * Only the act's kind, number, year and the article leave the server, never words of the visitor.
 */

/** An act as the model or the configuration names it. */
export interface LawActName {
  /** One of the provider's kinds (e.g. `legge`, `decreto.legislativo`). */
  kind: string;
  /** The act's number as published ("241", "5-bis" is not a number: digits only, letters kept as written). */
  number: string;
  /** Year of the act; with `date` unknown the provider finds the act by kind, number and year. */
  year: number;
}

export interface LawArticleRequest {
  act: LawActName;
  /** The article as numbered in the act: "3", "204-bis", "1". */
  article: string;
  /** The annex holding the article (acts approved by a decree, e.g. a code): its number; null for the act itself. */
  annex: number | null;
  /** Only these commi, when the article is long (as written in the act: "1", "5-bis"); empty = the whole article. */
  commi: string[];
}

/** One comma of an article as read. */
export interface LawComma {
  num: string;
  text: string;
  /** Notes the text points to from this comma (amendments with exceptions), given with it but not as the rule. */
  notes?: string[];
}

/** An article read: what the model is given and what the answer check compares the answer with. */
export interface LawArticleText {
  provider: string;
  /** The act's identity as the answer check compares it: `kind:number:year`. */
  actKey: string;
  /** The act's full title as published ("LEGGE 7 agosto 1990, n. 241") and its subject. */
  actTitle: string;
  actSubject: string;
  article: string;
  annex: number | null;
  /** The article's own heading, when it has one ("Motivazione del provvedimento"). */
  heading: string | null;
  /** The commi given (all of them, or the ones asked); empty for an article without numbered commi (`text` holds it). */
  commi: LawComma[];
  /** The article's text when it has no numbered commi. */
  text: string | null;
  /** Commi asked for that the text read does not hold (cut, or no such comma): never answered from the others. */
  missing: string[];
  /** Commi given or asked that are repealed: said as such, never given as the rule. */
  repealed: string[];
  /** Whether the article holds more commi than were given (the model may ask for others). */
  more: { total: number; numbers: string[] } | null;
  /** The address that opens this article, in the version read (the visitor's link). */
  link: string;
  /**
   * When this version of the article came into force (YYYY-MM-DD), when the source says. A local copy does not: its
   * file's date is the whole act's version, so its article is said in force on the copy's day (`readOn`).
   */
  inForceFrom: string | null;
  /** The day the text was read or, for a local copy, downloaded (YYYY-MM-DD). */
  readOn: string;
  via: "local" | "api" | "page";
  /** `amending`: the article only changes other acts; the rule in force is in the act it changes. */
  kind: "rule" | "amending";
}

/** Why an article could not be given. `unavailable` is never «does not exist»: the source did not answer. */
export type LawReadFailure =
  | { outcome: "not_found"; detail: string }
  | { outcome: "ambiguous"; detail: string; candidates: string[] }
  | { outcome: "repealed"; detail: string; link: string | null }
  | { outcome: "not_in_force"; detail: string; link: string | null }
  | { outcome: "unavailable"; detail: string }
  | { outcome: "refused"; detail: string };

export type LawRead = ({ ok: true } & LawArticleText) | ({ ok: false } & LawReadFailure);

/** An act or article reference found in an answer (for the answer check). */
export interface LawReference {
  /** `kind:number:year`, or null when only an article is named ("l'art. 46"). */
  actKey: string | null;
  article: string | null;
  comma: string | null;
  /** An article of an act the reader does not know («art. 3 dello Statuto del contribuente»): it matches no act read. */
  unknownAct?: boolean;
  /** The words naming that unknown act («Statuto del contribuente»), to compare with the title of an article read. */
  actName?: string;
  /** Where it is in the text. */
  start: number;
  end: number;
}

export interface LawProvider {
  /** As named in the settings (`normattiva`). */
  id: string;
  /** The website shown to visitors as the source (normattiva.it). */
  site: string;
  /** The country whose laws it holds (ISO code), for the tool's description. */
  country: string;
  /** The time zone whose day decides the text in force. */
  timeZone: string;
  /** Where the official text is, as the answer says it once («published in the Gazzetta Ufficiale»). */
  authority: string;
  /** The act kinds the model may name, with how they are usually written. */
  kinds: readonly { id: string; written: string }[];
  read(request: LawArticleRequest, opts: { signal?: AbortSignal | undefined; today: string }): Promise<LawRead>;
  /** Act and article references in a text, in the provider's language (the answer check). */
  references(text: string): LawReference[];
  /** An act's key from an article reference the configuration holds (`ref`), or null when it cannot be read. */
  parseRef(ref: string): LawArticleRequest | null;
  /** The act and article a link to the site opens (article null for the whole act), or null when it opens neither. */
  linkRef(url: string): { actKey: string; article: string | null } | null;
  /** The article a link to the site opens, as a request to read it again (a follow-up); null for any other link. */
  linkRequest(url: string): LawArticleRequest | null;
}

/** Today's date (YYYY-MM-DD) in a time zone; the laws' own country decides the day in force. */
export function dayIn(timeZone: string, at = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(at);
}

/** Too many requests wait for the database already: this one is not queued (the text could not be read now). */
export class SpacingBusy extends Error {
  constructor() {
    super("too many readings wait for the database of laws");
  }
}

interface Waiter {
  resolve: () => void;
  signal: AbortSignal | undefined;
  onAbort: (() => void) | undefined;
}

/**
 * Requests to one public database spaced out across the whole server: at most one every `gapMs` (its users come
 * first), in the order asked. A request asked while others wait takes its place in the queue; one stopped while it
 * waits leaves the queue at once, so the ones after it move up. A request that would wait longer than `maxWaitMs`
 * is refused (SpacingBusy) instead of queued.
 */
export class Spacing {
  /** When the last request was let through. */
  private last = Number.NEGATIVE_INFINITY;
  private readonly queue: Waiter[] = [];
  private timer: ReturnType<typeof setTimeout> | null = null;
  constructor(
    private readonly gapMs: number,
    private readonly now: () => number = Date.now,
    private readonly maxWaitMs = Number.POSITIVE_INFINITY,
  ) {}

  /** Requests waiting now. */
  get waiting(): number {
    return this.queue.length;
  }

  take(signal?: AbortSignal): Promise<void> {
    signal?.throwIfAborted();
    // The wait it would have: the gap after the last one, then one gap for each request ahead of it.
    const wait = Math.max(0, this.last + this.gapMs - this.now()) + this.queue.length * this.gapMs;
    if (wait > this.maxWaitMs) return Promise.reject(new SpacingBusy());
    return new Promise<void>((resolve, reject) => {
      const w: Waiter = { resolve, signal, onAbort: undefined };
      if (signal) {
        w.onAbort = () => {
          const i = this.queue.indexOf(w);
          if (i >= 0) this.queue.splice(i, 1);
          if (!this.queue.length && this.timer) {
            clearTimeout(this.timer);
            this.timer = null;
          }
          reject(signal.reason);
        };
        signal.addEventListener("abort", w.onAbort, { once: true });
      }
      this.queue.push(w);
      this.pump();
    });
  }

  /** Lets the first request through when its moment has come, else waits for it. */
  private pump(): void {
    if (this.timer || !this.queue.length) return;
    const wait = this.last + this.gapMs - this.now();
    if (wait > 0) {
      this.timer = setTimeout(() => {
        this.timer = null;
        this.pump();
      }, wait);
      return;
    }
    const w = this.queue.shift()!;
    if (w.onAbort) w.signal?.removeEventListener("abort", w.onAbort);
    this.last = this.now();
    w.resolve();
    this.pump();
  }
}

/** A cache of what was read, kept for a day (the text in force changes rarely); failures that are the source's own are kept a minute. */
export class DayCache<T> {
  private readonly items = new Map<string, { at: number; ttl: number; value: T }>();
  constructor(private readonly max = 500, private readonly now: () => number = Date.now) {}
  get(key: string): T | undefined {
    const hit = this.items.get(key);
    if (!hit) return undefined;
    if (this.now() - hit.at > hit.ttl) {
      this.items.delete(key);
      return undefined;
    }
    return hit.value;
  }
  set(key: string, value: T, ttlMs: number): void {
    if (this.items.size >= this.max) this.items.delete(this.items.keys().next().value!);
    this.items.set(key, { at: this.now(), ttl: ttlMs, value });
  }
}
