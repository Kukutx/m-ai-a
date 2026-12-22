/**
 * Which group a request for a person clearly belongs to (1.0.56, «automatic by topic»). No model, no network: the same
 * words give the same group. A wrong group told with confidence is worse than one question, so:
 *
 * - only the topics an administrator named on a group decide, and a group's name when the visitor asks for that office
 *   («vorrei parlare con la Polizia locale»); the words of a group's sentence and single words of its name never do: they
 *   only put the likelier groups first on the card;
 * - the visitor's newest message with a subject decides alone. A subject no group has is a question, never the group of
 *   the subject before;
 * - a text that denies, leaves something aside or looks back (fitWords.ts) is a question, also where it is not clear what
 *   such a word governs, and so is one about two groups,
 *   one too long to be about one thing, and one in a language whose denials are not known;
 * - what stands after «davanti a», «dopo» is a place or a time, not the subject;
 * - a topic with a word of those in it («nulla osta», «PAS», «NIE») is read before them.
 *
 * Words are compared as the answers compare them (knowledge/relevance.ts sameWord, without compounds): without accents,
 * singular and plural, never by how a word starts («residenza» is not «residente», «tari» is not «tariffa»). Each word is
 * looked up, never compared with every other: the time grows with what is written, not with one times the other.
 */
import { textLanguage } from "../i18n/messages.js";
import { numberForms } from "../knowledge/relevance.js";
import { isTopicWord, searchTokens, stripAccents } from "../knowledge/tokenize.js";
import { asksForAPersonWord, isAboutWord, isRequestWord } from "../runs/personRequest.js";
import { doubtfulWithoutSpaces, hasCue, isEveryday, knowsLanguage, mayBeAName, phraseAt, withNe } from "./fitWords.js";

/** What is read of a group to tell whether a request is its own. */
export interface TeamSubject {
  id: string;
  name: string;
  description: string;
  topics: readonly string[];
}

/** What showed the group: a topic named on it, or its name asked for. */
export type FitBy = "topic" | "name";

export interface TeamFit {
  /** The group the request clearly belongs to; null: ask. */
  team: string | null;
  /** While asking: every group some word points to, the likeliest first: the card lists them before the others, unmarked. */
  likely: string[];
  by: FitBy | null;
  /** With `by: "topic"`: the topic, as the administrator wrote it. */
  topic: string | null;
}

export interface Said {
  /** The message that asks for a person; empty for the person button. */
  now: string[];
  /** What the visitor wrote before it, newest first. */
  before: string[];
}

/** How many of the visitor's messages before the request are read: older ones are about something else more often than not. */
export const MESSAGES_READ = 4;
/** How many words of a message are read; one with more is about more than one thing: a question. */
const WORDS_READ = 200;
/** No more characters of a message than these are read (it has at most 4,000). */
const CHARACTERS_READ = 1600;
/** A message that names more topics than this names no one of them. */
const TOPICS_NAMED = 50;

export const ASK: TeamFit = { team: null, likely: [], by: null, topic: null };

/** Words for «office» in a group's name: a visitor who asks for the group often leaves them out («con i tributi»). */
const OFFICE = new Set("ufficio uffici sportello servizio reparto office offices desk department team teams group gruppo gruppi amt buro bureau service oficina departamento gabinete setor".split(" "));
/** A group with only such a name is asked for with a word for «office» («l'ufficio personale»): alone it means people. */
const PEOPLE = new Set("personale personal personnel persone people staff".split(" "));
/** After an office's name: what it is wanted for, a courtesy, or nothing; anything else may make it another name («la scuola media»). */
const AFTER_NAME = new Set(
  ("per for about regarding concerning su sul sulla sui sugli sulle sull riguardo circa pour sur concernant uber wegen fur bezuglich para sobre acerca respecto perche because weil parce porque " +
    "favore favor please pls grazie thanks thank bitte danke merci gracias obrigado obrigada s subito ora adesso now urgente urgently today oggi").split(" "),
);
/** Right after «parlare»: about it, not to it («parlare dei tributi»), as isAboutWord. */
const ABOUT_IT = new Set("dei degli dello delle dell dos das".split(" "));
/** Not between asking and the office's name («parlare con voi per i tributi»). */
const ABOUT_ANYWHERE = new Set("about regarding riguardo uber sobre per for pour fur para".split(" "));

/** Each word of a text, in lower case and without accents, «ß» as «ss». */
const wordsOf = (text: string): string[] => (/^[\w\s'",.()/&-]*$/.test(text) ? (text.toLowerCase().match(/[a-z0-9]+/g) ?? []) : searchTokens(text).map((w) => stripAccents(w).replaceAll("ß", "ss")));
const isSubjectWord = (w: string): boolean => isTopicWord(w) && !asksForAPersonWord(w);

/** The subject's words of a topic: none when it says nothing by itself («informazioni»), so it would never be found. */
export const topicWords = (topic: string): string[] => [...topicOf(topic).words];

/** The words of topics, names and sentences seen lately: they change rarely, and a hundred on each group are read again at every request. */
const SUBJECTS_KEPT = 20_000;
const subjects = new Map<string, readonly string[]>();
function subjectOf(text: string): readonly string[] {
  let words = subjects.get(text);
  if (!words) {
    words = wordsOf(text).filter(isSubjectWord);
    if (subjects.size >= SUBJECTS_KEPT) subjects.clear();
    subjects.set(text, words);
  }
  return words;
}

interface Topic {
  words: readonly string[];
  /** All its words, when one of them may also deny, leave aside or look back («nulla osta»): looked for before those. */
  first: readonly string[] | null;
  /** The same in a language without spaces («不用品»). */
  whole: string | null;
}
const topicsSeen = new Map<string, Topic>();
function topicOf(text: string): Topic {
  let topic = topicsSeen.get(text);
  if (!topic) {
    const all = wordsOf(text);
    const words = all.filter(isSubjectWord);
    // «PAS» is a stop word of another language: a short word in capitals is a name.
    const name = !words.length && all.length === 1 && /^\s*\p{Lu}{2,4}\s*$/u.test(text) && mayBeAName(all[0]!) && !isRequestWord(all[0]!) && !asksForAPersonWord(all[0]!);
    topic = { words: name ? all : words, first: name || (words.length && hasCue(all)) ? all : null, whole: doubtfulWithoutSpaces(text) ? text.trim() : null };
    if (topicsSeen.size >= SUBJECTS_KEPT) topicsSeen.clear();
    topicsSeen.set(text, topic);
  }
  return topic;
}

/** The topics of these groups to look for before anything else: by their first word, and those without spaces. */
interface First {
  by: Map<string, (readonly string[])[]>;
  whole: string[];
}
function topicsFirst(teams: readonly TeamSubject[]): First {
  const found: First = { by: new Map(), whole: [] };
  for (const t of teams)
    for (const topic of t.topics) {
      const { first, whole } = topicOf(topic);
      if (first) found.by.get(first[0]!)?.push(first) ?? found.by.set(first[0]!, [first]);
      if (whole) found.whole.push(whole);
    }
  return found;
}

/** A visitor's message, as it is read. */
interface Message {
  /** Its words with a subject, each form of them, and where they stand (a place after «davanti a» apart). */
  at: Map<string, number[]>;
  aside: Map<string, number[]>;
  /** The place of the first word of the last sentence with a subject; -1: the message has none. */
  last: number;
  words: string[];
  /** Where a clause ends: the place after its last word. */
  ends: Set<number>;
  /** It denies, leaves something aside or looks back, or cannot be told. */
  doubt: boolean;
  /** It denies anything, also only that something works. */
  denies: boolean;
  language: string | null;
}

/** The forms a topic may write a word in, the word itself first; «buca» for «buche» too. */
const formsOf = (word: string): string[] => [word, ...numberForms(word, 2)];

function read(text: string, { by: first, whole }: First): Message {
  // To a whole word: half a word may be another one.
  const cut = text.length > CHARACTERS_READ ? text.slice(0, CHARACTERS_READ).replace(/\S*$/u, "") : text;
  const language = textLanguage(cut);
  const m: Message = { at: new Map(), aside: new Map(), last: -1, words: [], ends: new Set(), doubt: cut !== text || doubtfulWithoutSpaces(whole.reduce((t, topic) => t.replaceAll(topic, " "), cut)) || (language !== null && !knowsLanguage(language)), denies: false, language };
  const add = (map: Map<string, number[]>, word: string, place: number) => {
    for (const form of formsOf(word)) map.get(form)?.push(place) ?? map.set(form, [place]);
  };
  // Places count only words with a subject («carta d'identità» is two together), with a gap between sentences.
  let place = 0;
  /** Which of its words are a subject. */
  const subjects = new Set<number>();
  /** Which belong to a topic read first; `perhaps`: a topic of one word that is an everyday one in the text's language (PAS in a French text), or may be. */
  const topical = new Set<number>();
  const perhaps = new Set<number>();
  for (const sentence of withNe(cut, language).split(/[.!?;\n。！？；]+/u)) {
    const start = m.words.length;
    let own = -1;
    for (const clause of sentence.split(/[,:()\u2013\u2014、，：]+/u)) {
      const from = m.words.length;
      m.words.push(...wordsOf(clause));
      const words = m.words;
      m.ends.add(words.length);
      for (let i = from; first.size && i < words.length; i++)
        for (const topic of first.get(words[i]!) ?? []) {
          if (!topic.every((w, k) => words[i + k] === w)) continue;
          if (topic.length > 1 || (language ? !isEveryday(topic[0]!, language) : inCapitals(topic[0]!, clause, cut))) topic.forEach((_, k) => topical.add(i + k));
          else perhaps.add(i);
        }
      for (let i = from; i < words.length; i++) {
        if (topical.has(i)) continue;
        const denial = phraseAt("deny", words, i, language);
        if (denial) {
          m.denies = true;
          if (!troubled(words, i, i + denial, from, language)) m.doubt = true;
        }
        if (phraseAt("other", words, i, language) || phraseAt("over", words, i, language)) m.doubt = true;
        else if (phraseAt("settled", words, i, language) && !words.slice(Math.max(from, i - 3), i).some((_, k, near) => phraseAt("deny", near, k, language))) m.doubt = true;
      }
    }
    // The subject's words, without denials («nn» is no subject) and fixed phrases, those of a place apart. A place lasts for the next three words of the sentence.
    let hidden = 0;
    let empty = 0;
    let beside = 0;
    for (let i = start; i < m.words.length; i++) {
      const word = m.words[i]!;
      if (perhaps.has(i)) add(m.aside, word, place);
      if (topical.has(i)) {
        if (!isSubjectWord(word) && !first.get(word)?.some((topic) => topic.length === 1)) continue;
        add(i < beside ? m.aside : m.at, word, place);
        subjects.add(i);
        if (own < 0) own = place;
        place++;
        continue;
      }
      hidden = Math.max(hidden, i + phraseAt("fixed", m.words, i, language), i + phraseAt("deny", m.words, i, language));
      empty = Math.max(empty, i + phraseAt("empty", m.words, i, language));
      const cue = phraseAt("beside", m.words, i, language);
      if (cue) beside = i + cue + 3;
      if (i < hidden || !isSubjectWord(word)) continue;
      add(i < beside && !cue ? m.aside : m.at, word, place);
      if (!cue && !isRequestWord(word) && i >= empty) {
        subjects.add(i);
        if (own < 0) own = place;
      }
      place++;
    }
    if (own >= 0) m.last = own;
    place += 10;
  }
  if (m.words.length > WORDS_READ || turnsAway(m, subjects, topical)) m.doubt = true;
  return m;
}

/** Whether a word stands in capitals in a clause of a text that is not all in capitals. */
const inCapitals = (word: string, clause: string, text: string): boolean => /\p{Ll}/u.test(text) && (clause.match(/\p{Lu}{2,}/gu) ?? []).some((w) => stripAccents(w.toLowerCase()) === word);

/** Whether thanks or a «now» turn away from the subject: thanks for it, or either between it and the asking for a person. */
function turnsAway({ words, ends, language }: Message, subjects: ReadonlySet<number>, topical: ReadonlySet<number>): boolean {
  if (!subjects.size) return false;
  const [first] = subjects;
  // The next word that is a subject or asks for a person: in the message, and in the same clause.
  let next: "subject" | "asks" | null = null;
  let near: "subject" | "asks" | null = null;
  for (let i = words.length - 1; i >= 0; i--) {
    if (ends.has(i + 1)) near = null;
    const thanks = !topical.has(i) && phraseAt("thanks", words, i, language) > 0;
    if (thanks || (!topical.has(i) && phraseAt("now", words, i, language))) {
      if ((first! < i && next === "asks") || (thanks && near === "subject")) return true;
    } else if (asksForAPersonWord(words[i]!) || subjects.has(i)) next = near = subjects.has(i) ? "subject" : "asks";
  }
  return false;
}

/** Whether a denial only says that something does not work or did not come: such a word close after it, or before it («funktioniert nicht»). */
function troubled(words: string[], at: number, after: number, from: number, language: string | null): boolean {
  if (phraseAt("trouble", words, at, language)) return true;
  for (let i = after; i < Math.min(words.length, after + 4); i++) if (phraseAt("trouble", words, i, language)) return true;
  if (language !== "de" && language !== "fr") return false;
  for (let i = Math.max(from, at - 4); i < at; i++) if (phraseAt("trouble", words, i, language)) return true;
  return false;
}

/**
 * Where a phrase stands in a message: every word of it, in any order, with at most one other word with a subject among
 * them («carta d'identità elettronica», «carta elettronica d'identità»); the last such place, or -1.
 */
function holds(at: Map<string, number[]>, phrase: readonly string[]): number {
  const places = phrase.map((w) => at.get(w));
  if (!phrase.length || places.some((p) => !p)) return -1;
  if (phrase.length === 1) return places[0]!.at(-1)!;
  let found = -1;
  for (const start of places.flat() as number[]) {
    if (start > found && places.every((p) => p!.some((x) => x >= start && x <= start + phrase.length))) found = start;
  }
  return found;
}

/** Whether the visitor asks for the group by its name: «passatemi l'ufficio tributi», «parlare con la Polizia locale», "Steueramt sprechen". */
function askedByName(m: Message, team: TeamSubject): boolean {
  // Whatever is denied, an office in the same message may be the one it is not for.
  if (m.denies) return false;
  const all = subjectOf(team.name);
  const name = all.filter((w) => !OFFICE.has(w));
  const own = name.length ? name : all;
  if (!own.length) return false;
  const people = own.every((w) => PEOPLE.has(w));
  const { words, ends, language } = m;
  const between = (w: string) => !isTopicWord(w) || OFFICE.has(w) || asksForAPersonWord(w);
  const clauseEnd = (i: number) => {
    let end = i;
    while (!ends.has(end) && end < words.length) end++;
    return end;
  };
  for (let i = 0; i < words.length; i++) {
    const verb = phraseAt("talk", words, i, language);
    if (!verb) continue;
    const start = i + verb;
    if (ends.has(start) || isAboutWord(words[start]!) || ABOUT_IT.has(words[start]!)) continue;
    const end = clauseEnd(start);
    let k = start;
    let office = false;
    while (k < end && k - start < 7 && !own.includes(words[k]!) && between(words[k]!) && !ABOUT_ANYWHERE.has(words[k]!)) office ||= OFFICE.has(words[k++]!);
    let n = 0;
    for (; k < end && n < own.length; k++) {
      if (words[k] === own[n]) n++;
      else if (isTopicWord(words[k]!)) break;
    }
    if (n < own.length) continue;
    while (k < end && OFFICE.has(words[k]!)) (office = true), k++;
    if ((k >= end || AFTER_NAME.has(words[k]!)) && (!people || office)) return true;
  }
  return false;
}

/** Whether every word of `a` is in `b`, which has more: «residenza» in «cambio di residenza». */
const within = (a: readonly string[], b: readonly string[]) => b.length > a.length && a.every((w) => formsOf(w).some((x) => b.includes(x)));

interface Named {
  id: string;
  by: FitBy;
  topic: string | null;
  words: readonly string[];
  place: number;
}

/** What of each group a message names as its subject, a shorter topic left out where a longer one of another group holds it. */
function named(teams: readonly TeamSubject[], m: Message): Named[] {
  const all: Named[] = [];
  for (const t of teams) {
    for (const topic of t.topics) {
      const { words } = topicOf(topic);
      const place = holds(m.at, words);
      if (place >= 0) all.push({ id: t.id, by: "topic", topic, words, place });
    }
    if (askedByName(m, t)) all.push({ id: t.id, by: "name", topic: null, words: [], place: Infinity });
  }
  if (all.length > TOPICS_NAMED) return all;
  return all.filter((f) => f.by === "name" || !all.some((o) => o.id !== f.id && within(f.words, o.words)));
}

/** The group one message shows, or null: none, two of them, or a later sentence about something no group has. */
function shownBy(teams: readonly TeamSubject[], m: Message): Pick<TeamFit, "team" | "by" | "topic"> | null {
  const found = named(teams, m);
  if (m.doubt || !found.length || found.length > TOPICS_NAMED || found.some((f) => f.id !== found[0]!.id)) return null;
  if (!found.some((f) => f.place >= m.last)) return null;
  const best = found.filter((f) => f.by === "topic").reduce<Named | null>((a, b) => (a && a.words.length >= b.words.length ? a : b), null) ?? found[0]!;
  return best.by === "topic" && touched(teams, m, best) ? null : { team: best.id, by: best.by, topic: best.topic };
}

/** Whether a word of another group's name or sentence stands right beside the topic: «residenza per anziani», «anziani» being in another group's sentence. */
function touched(teams: readonly TeamSubject[], m: Message, topic: Named): boolean {
  const own = teams.find((t) => t.id === topic.id)!;
  const mine = new Set([...subjectOf(own.name), ...subjectOf(own.description), ...topic.words].flatMap(formsOf));
  const near = (w: string) => !OFFICE.has(w) && !mine.has(w) && m.at.get(w)?.some((x) => x >= topic.place - 1 && x <= topic.place + topic.words.length);
  return teams.some((t) => t !== own && [t.name, t.description].some((text) => subjectOf(text).some(near)));
}

/**
 * Every group the messages have a word of, the likeliest first: those of the newest message, then of the one before it. In a
 * message a topic counts first, then a part of one («divorzio» for «separazione e divorzio», «Ausweis» for
 * «Personalausweis»), then the words of a group's name and sentence that no other group has.
 */
function hinted(teams: readonly TeamSubject[], messages: readonly Message[]): string[] {
  // Which messages have a word, as one bit each: every topic is looked up once, whatever the number of messages.
  const said = new Map<string, number>();
  const ends = new Map<string, number>();
  const mark = (map: Map<string, number>, w: string, bit: number) => map.set(w, (map.get(w) ?? 0) | bit);
  messages.forEach((m, i) => {
    for (const w of [...m.at.keys(), ...m.aside.keys()]) {
      mark(said, w, 1 << i);
      for (const end of suffixes(w)) mark(ends, end, 1 << i);
    }
  });
  const parts = new Map<string, number>();
  const part = (w: string): number => {
    let bits = parts.get(w);
    if (bits === undefined) parts.set(w, (bits = suffixes(w).reduce((b, end) => b | (said.get(end) ?? 0), (said.get(w) ?? 0) | (ends.get(w) ?? 0))));
    return bits;
  };
  const score = messages.map(() => new Map<string, number>());
  const own = messages.map(() => new Map<string, Map<string, number>>());
  const add = (i: number, id: string, points: number) => score[i]!.set(id, (score[i]!.get(id) ?? 0) + points);
  for (const t of teams) {
    const points = messages.map(() => 0);
    for (const topic of t.topics) {
      const { words } = topicOf(topic);
      let bits = 0;
      for (const w of words) bits |= part(w);
      if (bits) messages.forEach((m, i) => bits & (1 << i) && points[i]! < 1000 && (points[i] = holds(m.at, words) >= 0 ? 1000 : 100));
    }
    points.forEach((n, i) => n && add(i, t.id, n));
    for (const [text, weight] of [[t.name, 2], [t.description, 1]] as const)
      for (const w of subjectOf(text)) {
        const bits = OFFICE.has(w) ? 0 : (said.get(w) ?? 0);
        if (!bits) continue;
        const key = formsOf(w).sort()[0]!;
        messages.forEach((_, i) => {
          if (!(bits & (1 << i))) return;
          const by = own[i]!.get(key) ?? new Map<string, number>();
          own[i]!.set(key, by.set(t.id, Math.max(by.get(t.id) ?? 0, weight)));
        });
      }
  }
  own.forEach((words, i) => words.forEach((by) => by.size === 1 && by.forEach((weight, id) => add(i, id, weight))));
  const order = teams.map((t) => t.id);
  return score.flatMap((by) => [...by].sort((a, b) => b[1] - a[1] || order.indexOf(a[0]) - order.indexOf(b[0])).map(([id]) => id));
}

/** The words a compound may end in («mensa» of «schulmensa»): five letters or more after four or more. */
const suffixes = (w: string): string[] => (w.length < 9 || !/^[a-z]+$/.test(w) ? [] : Array.from({ length: w.length - 8 }, (_, i) => w.slice(4 + i)));

/**
 * The group a request goes to, or null to ask. `choice`: what the assistant answered when it passed the request on with its
 * tool: the group it named, null when it named none (it was unsure); absent when no model was asked (the person button, a
 * request handed over at once). It never decides alone: none, or another one than the words show, is a question.
 */
export function fitTeam(teams: readonly TeamSubject[], said: Said, choice?: string | null): TeamFit {
  const known = choice && teams.some((t) => t.id === choice) ? choice : null;
  const first = topicsFirst(teams);
  const messages = [...said.now, ...said.before.slice(0, MESSAGES_READ)].map((text) => read(text, first));
  let found: Pick<TeamFit, "team" | "by" | "topic"> | null = null;
  for (const m of messages) {
    found = shownBy(teams, m);
    // The newest message that has a subject decides alone; one that only denies or looks back leaves nothing to go by.
    if (found || m.doubt || m.last >= 0) break;
  }
  if (found && (choice === undefined || known === found.team)) return { ...ASK, ...found };
  return { ...ASK, likely: [...new Set([...(known ? [known] : []), ...hinted(teams, messages)])] };
}
