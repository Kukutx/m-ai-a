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

/** Whose request waits in the queue to a database: one queue per key (a tenant), served in turn. */
export interface SpacingTurn {
  key: string;
  /** A preview or a quality test: served after every visitor waiting. */
  test?: boolean | undefined;
}

/** How one article is read. */
export interface LawReadOptions {
  signal?: AbortSignal | undefined;
  today: string;
  /** Whose reading it is (the queue's turn); none: one shared turn. */
  who?: SpacingTurn | undefined;
  /** Called as each request leaves for the database (never for a text from the cache or a local copy). */
  onRequest?: (() => void) | undefined;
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
  /** How far apart its requests to the database are, at least (ms); absent: not spaced. */
  gapMs?: number;
  read(request: LawArticleRequest, opts: LawReadOptions): Promise<LawRead>;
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
  lane: Map<string, Waiter[]>;
  key: string;
}

/**
 * Requests to one public database spaced out across the whole server: at most one every `gapMs` (its users come
 * first). Each key (a tenant) has its own queue, in the order asked, and the keys take turns (the one served least
 * recently first), so one busy tenant or a quality-test run never holds the others' places; tests are served after
 * every visitor waiting. One
 * stopped while it waits leaves its queue at once, so the ones after it move up. A request that would wait longer
 * than `maxWaitMs` is refused (SpacingBusy) instead of queued.
 */
export class Spacing {
  /** When the last request was let through. */
  private last = Number.NEGATIVE_INFINITY;
  /** Visitors' requests, then tests', by key. */
  private readonly visitors = new Map<string, Waiter[]>();
  private readonly tests = new Map<string, Waiter[]>();
  /** When each key was last served (a count of requests let through): the key served least recently goes first. */
  private readonly served = new Map<string, number>();
  private turns = 0;
  private timer: ReturnType<typeof setTimeout> | null = null;
  constructor(
    readonly gapMs: number,
    private readonly now: () => number = Date.now,
    private readonly maxWaitMs = Number.POSITIVE_INFINITY,
  ) {}

  /** Requests waiting now. */
  get waiting(): number {
    return count(this.visitors) + count(this.tests);
  }

  take(signal?: AbortSignal, who: SpacingTurn = { key: "" }): Promise<void> {
    signal?.throwIfAborted();
    const lane = who.test ? this.tests : this.visitors;
    // The wait it would have: the gap after the last one, then one gap for each request served before it: its key's
    // own, at most one more per turn of each other key in its lane and, for a test, every visitor's.
    const own = lane.get(who.key)?.length ?? 0;
    let ahead = own + (who.test ? count(this.visitors) : 0);
    for (const [key, q] of lane) if (key !== who.key) ahead += Math.min(q.length, own + 1);
    const wait = Math.max(0, this.last + this.gapMs - this.now()) + ahead * this.gapMs;
    if (wait > this.maxWaitMs) return Promise.reject(new SpacingBusy());
    return new Promise<void>((resolve, reject) => {
      const w: Waiter = { resolve, signal, onAbort: undefined, lane, key: who.key };
      if (signal) {
        w.onAbort = () => {
          const q = w.lane.get(w.key);
          const i = q ? q.indexOf(w) : -1;
          if (i >= 0) q!.splice(i, 1);
          if (q && !q.length) w.lane.delete(w.key);
          if (!this.waiting && this.timer) {
            clearTimeout(this.timer);
            this.timer = null;
          }
          reject(signal.reason);
        };
        signal.addEventListener("abort", w.onAbort, { once: true });
      }
      const q = lane.get(who.key);
      if (q) q.push(w);
      else lane.set(who.key, [w]);
      this.pump();
    });
  }

  /** The next request to let through: a visitor's, else a test's; of the key served least recently. */
  private next(): Waiter | null {
    for (const lane of [this.visitors, this.tests]) {
      let pick: [string, Waiter[]] | null = null;
      for (const entry of lane) if (!pick || (this.served.get(entry[0]) ?? 0) < (this.served.get(pick[0]) ?? 0)) pick = entry;
      if (!pick) continue;
      const [key, q] = pick;
      const w = q.shift()!;
      if (!q.length) lane.delete(key);
      this.served.set(key, ++this.turns);
      // Only the keys waiting, and a few others, need remembering.
      if (this.served.size > 1000) for (const k of this.served.keys()) if (!this.visitors.has(k) && !this.tests.has(k)) this.served.delete(k);
      return w;
    }
    return null;
  }

  /** Lets the next request through when its moment has come, else waits for it. */
  private pump(): void {
    if (this.timer || !this.waiting) return;
    const wait = this.last + this.gapMs - this.now();
    if (wait > 0) {
      this.timer = setTimeout(() => {
        this.timer = null;
        this.pump();
      }, wait);
      return;
    }
    const w = this.next()!;
    if (w.onAbort) w.signal?.removeEventListener("abort", w.onAbort);
    this.last = this.now();
    w.resolve();
    this.pump();
  }
}

const count = (lane: Map<string, Waiter[]>) => {
  let n = 0;
  for (const q of lane.values()) n += q.length;
  return n;
};

/**
 * A cache of what was read, kept for a day (the text in force changes rarely); failures that are the source's own are
 * kept a minute. At most `max` items and, with `size`, at most `size.most` of their weight (the oldest go first; an
 * item heavier than that is not kept).
 */
export class DayCache<T> {
  private readonly items = new Map<string, { at: number; ttl: number; value: T; weight: number }>();
  private weight = 0;
  constructor(
    private readonly max = 500,
    private readonly now: () => number = Date.now,
    private readonly size: { weigh: (value: T) => number; most: number } | null = null,
  ) {}
  get(key: string): T | undefined {
    const hit = this.items.get(key);
    if (!hit) return undefined;
    if (this.now() - hit.at > hit.ttl) {
      this.drop(key);
      return undefined;
    }
    return hit.value;
  }
  set(key: string, value: T, ttlMs: number): void {
    this.drop(key);
    const weight = this.size ? this.size.weigh(value) : 0;
    if (this.size && weight > this.size.most) return;
    while (this.items.size && (this.items.size >= this.max || (this.size && this.weight + weight > this.size.most))) this.drop(this.items.keys().next().value!);
    this.items.set(key, { at: this.now(), ttl: ttlMs, value, weight });
    this.weight += weight;
  }
  private drop(key: string): void {
    const hit = this.items.get(key);
    if (!hit) return;
    this.weight -= hit.weight;
    this.items.delete(key);
  }
}
