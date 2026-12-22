/**
 * Which group a request for a person clearly belongs to (1.0.56, «automatic by topic»): by the topics an administrator
 * named on each group, then by the group's name, then by the words of its sentence. No model, no network: the same words
 * give the same group. A wrong group told with confidence is worse than one question, so whatever is not clear, or fits
 * two groups, is no group: the visitor is asked, with the likelier one marked.
 *
 * Words are compared as the answers compare them (knowledge/relevance.ts sameWord): without accents, singular and plural,
 * never by how a word starts («residenza» is not «residente», «tari» is not «tariffa»).
 */
import { sameWord } from "../knowledge/relevance.js";
import { isTopicWord, searchTokens, stripAccents } from "../knowledge/tokenize.js";
import { asksForAPersonWord } from "../runs/personRequest.js";

/** What is read of a group to tell whether a request is its own. */
export interface TeamSubject {
  id: string;
  name: string;
  description: string;
  topics: readonly string[];
}

/** What showed the group: a topic named on it, its name, the words of its sentence, or the assistant's own choice. */
export type FitBy = "topic" | "name" | "words" | "assistant";

export interface TeamFit {
  /** The group the request clearly belongs to; null: ask. */
  team: string | null;
  /** While asking: the likelier group, marked on the card; null when none is. */
  suggested: string | null;
  /** While asking: every group some word points to, the likeliest first: the card lists them before the others. */
  likely: string[];
  by: FitBy | null;
  /** With `by: "topic"`: the topic, as the administrator wrote it. */
  topic: string | null;
}

export interface Said {
  /** The message that asks for a person, and the reason the assistant gives for it; empty for the person button. */
  now: string[];
  /** What the visitor wrote before it, newest first. */
  before: string[];
}

/** How many of the visitor's messages before the request are read: older ones are about something else more often than not. */
export const MESSAGES_READ = 4;

export const ASK: TeamFit = { team: null, suggested: null, likely: [], by: null, topic: null };

/** Words for «office» in a group's name: a visitor who names the group often leaves them out («i tributi»). */
const OFFICE = new Set("ufficio uffici sportello office offices desk department team teams group gruppo gruppi amt buro bureau oficina departamento gabinete".split(" "));

/**
 * A sentence that says what the request is not about («non riguarda la TARI», "this is not about my invoice"): nothing in
 * it shows a group. «Non ho ricevuto la carta d'identità» is about the card and is read.
 */
const NOT_ABOUT = /\bnon\s+(?:mi\s+)?(?:riguarda|si\s+tratta|parlo|c['’ ]entra|(?:e|è)['’]?\s+(?:per|sulla?|sul|sui|sulle))\b|\b(?:not|isn['’]?t|nothing)\s+(?:about|related|to\s+do\s+with|regarding)\b/iu;

/** The words of a text that carry a subject, in order: «human» in «talk to a human» does not mean Human resources. */
const subjectWords = (text: string): string[] => searchTokens(text).map(stripAccents).filter((w) => isTopicWord(w) && !asksForAPersonWord(w));

/** The sentences of the visitor's messages, each as its subject's words. */
function sentences(texts: string[]): string[][] {
  return texts
    .flatMap((t) => t.split(/[.!?;\n。！？；]+/u))
    .filter((s) => !NOT_ABOUT.test(s))
    .map(subjectWords)
    .filter((w) => w.length > 0);
}

/**
 * Whether a phrase is in a sentence: every word of it, in any order, with at most one other word among them («carta
 * d'identità elettronica», «carta elettronica d'identità», never «carta» here and «identità» at the other end).
 */
function holds(sentence: string[], phrase: string[]): boolean {
  if (!phrase.length) return false;
  const span = phrase.length > 1 ? phrase.length + 1 : 1;
  for (let i = 0; i < sentence.length; i++) {
    const near = sentence.slice(i, i + span);
    if (phrase.every((w) => near.some((n) => sameWord(w, n)))) return true;
  }
  return false;
}

/** Whether every word of `a` is in `b`, which has more: «residenza» in «cambio di residenza». */
const within = (a: string[], b: string[]) => b.length > a.length && a.every((w) => b.some((x) => sameWord(w, x)));

interface Found {
  id: string;
  by: "topic" | "name" | "words";
  topic: string | null;
  words: string[];
}

/** The subject's words of a topic: none when it says nothing by itself («informazioni»), so it would never be found. */
export const topicWords = (topic: string): string[] => subjectWords(topic);

/** What of each group the sentences name: its topics and its name, a shorter phrase left out where a longer one holds it. */
function named(teams: readonly TeamSubject[], said: string[][]): Found[] {
  const all: Found[] = [];
  for (const t of teams) {
    for (const topic of t.topics) {
      const words = subjectWords(topic);
      if (said.some((s) => holds(s, words))) all.push({ id: t.id, by: "topic", topic, words });
    }
    const name = subjectWords(t.name);
    const own = name.filter((w) => !OFFICE.has(w));
    const words = own.length ? own : name;
    if (said.some((s) => holds(s, words))) all.push({ id: t.id, by: "name", topic: null, words });
  }
  return all.filter((f) => !all.some((o) => o.id !== f.id && within(f.words, o.words)));
}

/**
 * How many words of each group's name (counted twice) and sentence the sentences hold, only words no other group has:
 * «certificati» in two sentences says nothing about which.
 */
function counted(teams: readonly TeamSubject[], said: string[][]): Map<string, number> {
  const spoken = said.flat();
  const name = teams.map((t) => subjectWords(t.name).filter((w) => !OFFICE.has(w)));
  const every = teams.map((t, i) => [...name[i]!, ...subjectWords(t.description), ...t.topics.flatMap(subjectWords)]);
  const scores = new Map<string, number>();
  teams.forEach((t, i) => {
    const words = [...new Set([...name[i]!, ...subjectWords(t.description)])].filter(
      (w) => spoken.some((s) => sameWord(w, s)) && !every.some((other, j) => j !== i && other.some((o) => sameWord(w, o))),
    );
    scores.set(t.id, words.reduce((n, w) => n + (name[i]!.includes(w) ? 2 : 1), 0));
  });
  return scores;
}

/** A sentence shows its group with this many words of its own (its name's count twice), and no other group has one. */
const ENOUGH_WORDS = 2;

/** The groups with a topic that shares a word with the sentences («divorzio» for «separazione e divorzio»): a hint, never a fit. */
const hinted = (teams: readonly TeamSubject[], texts: string[]): string[] => {
  const spoken = sentences(texts).flat();
  return teams.filter((t) => t.topics.some((topic) => subjectWords(topic).some((w) => spoken.some((s) => sameWord(w, s))))).map((t) => t.id);
};

/** What some texts say: the group they clearly point to, and every group they have a word of (`near`, the likeliest first). */
function fitOf(teams: readonly TeamSubject[], texts: string[]): TeamFit & { near: Set<string> } {
  const said = sentences(texts);
  if (!said.length) return { ...ASK, near: new Set() };
  const found = named(teams, said);
  const ranked = [...counted(teams, said)].filter(([, n]) => n > 0).sort((a, b) => b[1] - a[1]);
  const groups = [...new Set(found.map((f) => f.id))];
  const near = new Set([...groups, ...ranked.map(([id]) => id)]);
  if (groups.length === 1) {
    const id = groups[0]!;
    const best = found.find((f) => f.by === "topic") ?? found[0]!;
    // Another group's sentence has a word of these too («residenza per anziani»): not clear.
    if (near.size > 1) return { ...ASK, suggested: id, near };
    return { ...ASK, team: id, by: best.by, topic: best.topic, near };
  }
  const [first, second] = ranked;
  if (groups.length || !first) return { ...ASK, near };
  if (!second && first[1] >= ENOUGH_WORDS) return { ...ASK, team: first[0], by: "words", near };
  return { ...ASK, suggested: !second || first[1] >= 2 * second[1] ? first[0] : null, near };
}

/**
 * The group a request goes to, or null to ask. The message that asks decides alone when it names a subject; else all of
 * the visitor's latest messages must point to one group: two subjects are a question, the latest one marked. `choice`: the
 * group the assistant names itself (its handoff tool), taken only where no word points to another.
 */
export function fitTeam(teams: readonly TeamSubject[], said: Said, choice: string | null = null): TeamFit {
  const fit = ({ near: _near, ...found }: ReturnType<typeof fitOf>): TeamFit => found;
  const now = fitOf(teams, said.now);
  if (now.team) return fit(now);
  const known = teams.some((t) => t.id === choice) ? choice : null;
  const before = said.before.slice(0, MESSAGES_READ);
  const all = fitOf(teams, before);
  /** The group, when no word of the visitor's messages points to another one. */
  const alone = (id: string) => [...now.near, ...all.near].every((n) => n === id);
  if (all.team && alone(all.team) && (!known || known === all.team)) return fit(all);
  if (known && alone(known)) return { ...ASK, team: known, by: "assistant" };
  const latest = now.near.size ? null : before.map((t) => fitOf(teams, [t])).find((f) => f.team ?? f.suggested);
  const suggested = known ?? now.suggested ?? latest?.team ?? latest?.suggested ?? null;
  const likely = [...(suggested ? [suggested] : []), ...now.near, ...all.near, ...hinted(teams, said.now), ...hinted(teams, before)];
  return { ...ASK, suggested, likely: [...new Set(likely)] };
}
