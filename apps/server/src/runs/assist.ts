import type { ModelRegistry } from "../models/registry.js";
import type { SourcePassage, TextTurn } from "../models/types.js";
import type { Logger } from "pino";
import { questionPart } from "../knowledge/answerText.js";
import { coversPassage, GLOSSARY_EXTRA } from "../knowledge/retrieve.js";
import {
  AMBIGUOUS_ACROSS_LANGUAGES,
  ATTRIBUTE_WORDS,
  BEFORE_PRONOUN,
  CONDITION_PREPOSITIONS,
  CONDITIONAL_CONJUNCTIONS,
  NEGATIONS,
  PRIVATIVE_PHRASES,
  GENERIC_SUBJECT_WORDS,
  GROUP_WORDS,
  INTERROGATIVE_DETERMINERS,
  LANGUAGE_OPENERS,
  PHRASE_OPENERS,
  PRONOUN_ARTICLES,
  QUALIFIER_PRONOUNS,
  QUESTION_WORD_KINDS,
  UNDETECTED_OPENERS,
} from "../knowledge/stopwords.js";
import { sameWord } from "../knowledge/relevance.js";
import { cjkPairs, foldLanguage, queryParts, queryTokens, searchTokens, stripAccents, termMatches } from "../knowledge/tokenize.js";
import { EARLIER_NOTHING, LANGUAGES, languageName, messages, type Language } from "../i18n/messages.js";

/**
 * Alias for a helper call (query rewrite, safety check, follow-ups, summaries, judging): `helper`
 * when a language model serves it and it keeps data at least as close as the assistant's alias;
 * otherwise the assistant's own alias. Without a language model there, the helper is skipped.
 */
export function auxAlias(models: ModelRegistry, alias: string, helper = "fast"): string {
  return models.hasLanguageModel(helper) && models.atLeastAsPrivate(helper, alias) ? helper : alias;
}

/**
 * The models for helper calls on `aux` for `alias`'s assistants: every call keeps within the data limit
 * of `alias`, also when the models of `aux` change after it was chosen (its own alias keeps its own rule).
 */
export function helperModels(models: ModelRegistry, alias: string, aux: string): ModelRegistry {
  return aux === alias ? models : models.callsWithin(models.dataLimit(alias));
}

const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n)}…` : s);

/**
 * Turn a follow-up ("and how much does it cost?") into a standalone search query,
 * so retrieval finds the right documents. Uses a fast model when available and
 * enabled, otherwise the question as written: a short follow-up is also searched
 * with the previous question (see turnPassages).
 */
export async function contextualQuery(
  models: ModelRegistry,
  p: { alias: string; question: string; history: TextTurn[]; useModel: boolean; signal?: AbortSignal; beforeFailover?: () => Promise<void> },
): Promise<string> {
  const lastUser = [...p.history].reverse().find((t) => t.role === "user")?.content;
  if (!lastUser) return p.question;
  if (p.useModel) {
    const transcript = p.history
      .slice(-6)
      .map((t) => `${t.role === "user" ? "User" : "Assistant"}: ${clip(t.content.replace(/\s+/g, " "), 500)}`)
      .join("\n");
    const out = await models.complete(p.alias, {
      system:
        "You rewrite the user's latest message into one standalone search query for a documentation search engine. " +
        "Resolve pronouns and references using the conversation. Keep the user's language and key terms. " +
        "If the message is already standalone, return it unchanged. Output only the query, no quotes or explanation.",
      prompt: `<conversation>\n${transcript}\n</conversation>\n\nLatest message: ${p.question}`,
      maxOutputTokens: 120,
      timeoutMs: models.helperTimeouts.rewriteMs,
      ...(p.signal ? { signal: p.signal } : {}),
      ...(p.beforeFailover ? { beforeFailover: p.beforeFailover } : {}),
    });
    const line = out?.split("\n").map((l) => l.trim()).find(Boolean);
    if (line && line.length <= 500) return line.replace(/^["'“]|["'”]$/g, "");
  }
  return p.question;
}

/** A follow-up with fewer search words than this is searched with the previous question too. */
const SHORT_FOLLOW_UP = 6;
/** Passages given for a question, as retrieve gives them. */
const PASSAGES = 6;
/** Passages of the earlier topic without the follow-up's words, when the follow-up finds passages of its own. */
const EARLIER_MOST = 2;
/** The questions of the earlier topic, at most: the latest, and the short ones before it back to the one with a subject. */
const TOPIC_QUESTIONS = 3;

/**
 * The earlier topic's questions with a short follow-up ("e lunedì?" after "a che ora apre l'anagrafe domani?"), for a
 * second search; null for a first question or one with enough words of its own. Short by its search words alone, in
 * any language: a short question with a subject of its own is then searched as a first question (see turnPassages).
 */
export function withPreviousQuestion(question: string, history: TextTurn[]): string | null {
  const previous = earlierQuestions(history);
  if (!previous || queryTokens(question).length >= SHORT_FOLLOW_UP) return null;
  return `${previous} ${question}`;
}

/**
 * The questions of the earlier topic: the latest one before this, and before it the short ones that only went on with
 * it, back to the one that named its subject ("Come si chiede la carta d'identità? E quanto costa?" before "E dove si
 * paga?"), at most TOPIC_QUESTIONS. Null for a first question.
 */
function earlierQuestions(history: TextTurn[]): string | null {
  // A question answered with the «nothing found» text set no topic ("e la carbonara?" between the identity card and
  // "e quanto costa?").
  const asked = history.filter((t, i) => t.role === "user" && t.content.trim() && !unanswered(history[i + 1])).map((t) => t.content);
  const topic: string[] = [];
  for (let i = asked.length - 1; i >= 0 && topic.length < TOPIC_QUESTIONS; i--) {
    topic.unshift(asked[i]!);
    // A verb or adverb ("And where do I collect it?") goes on with it; a thing it names starts it.
    if (queryTokens(asked[i]!).length >= SHORT_FOLLOW_UP || askedIn(asked[i]!).named.length) break;
  }
  return topic.length ? topic.join(" ") : null;
}

let nothingTexts: Set<string> | null = null;
/** Whether an answer is the «nothing found» text of an answer that only quotes, in any language, form of address and sector's wording, today's or an earlier one. */
function unanswered(turn: TextTurn | undefined): boolean {
  if (turn?.role !== "assistant") return false;
  nothingTexts ??= new Set([
    ...LANGUAGES.flatMap((l) => (["default", "formal", "informal"] as const).flatMap((form) => (["general", "public"] as const).map((sector) => messages(l, form, sector).extractiveNothing.trim()))),
    ...EARLIER_NOTHING,
  ]);
  return nothingTexts.has(turn.content.trim());
}

/** A passage's title, section heading and text. */
const wholeText = (x: SourcePassage) => `${x.title} ${x.heading ?? ""} ${x.content}`;
/** What a passage is about: its title and section heading, and a verified answer's question lines. */
const aboutText = (x: SourcePassage) => `${x.title} ${x.heading ?? ""} ${x.verified ? questionPart(x) : ""}`;

/** Whether a passage holds more than half of `words` as the keyword search matches them (its title, heading and text); true without words. */
const holdsMost = (words: string[]) => (x: SourcePassage) => {
  if (!words.length) return true;
  const have = new Set(searchTokens(wholeText(x)));
  return 2 * words.filter((w) => termMatches(w, have)).length > words.length;
};

/** The same with the same words (sameWord, never by prefix) in `text`: what tells what a passage is about. */
const holdsSame =
  (words: string[], language: string | null, text: (x: SourcePassage) => string = wholeText) =>
  (x: SourcePassage) => {
    if (!words.length) return true;
    const have = searchTokens(text(x));
    return 2 * words.filter((w) => have.some((d) => sameWord(w, d, language))).length > words.length;
  };

/** The follow-up's own words, as the keyword search reads them: folded words, CJK pieces as character pairs. */
function ownWords(question: string): string[] {
  const parts = queryParts(question, foldLanguage(question));
  return [...new Set([...parts.words, ...parts.cjk.flatMap(cjkPairs)])];
}

/** A verb with an object pronoun ("chiederla", "pedirlo"): it asks about the earlier topic, it names none. */
const WITH_PRONOUN = /^\p{L}{2,}(?:ar|er|ir)(?:la|le|li|lo|ne|gli|las|les|los)$/u;
let attributeKinds: Map<string, Set<string>> | null = null;
/**
 * What each form of the attribute words (stopwords.ts) asks for, folded as each language folds them and as written
 * without accents: a short question's language is often unclear.
 */
function kindsOfForms(): Map<string, Set<string>> {
  if (attributeKinds) return attributeKinds;
  const languages = [null, ...new Set(Object.values(ATTRIBUTE_WORDS).flatMap((byLanguage) => Object.keys(byLanguage)))];
  const kinds = new Map<string, Set<string>>();
  for (const [kind, byLanguage] of Object.entries(ATTRIBUTE_WORDS)) {
    for (const w of Object.values(byLanguage).flat()) {
      for (const form of new Set([stripAccents(w), ...languages.flatMap((l) => [...queryParts(w, l).words, ...queryParts(stripAccents(w), l).words])])) {
        kinds.set(form, (kinds.get(form) ?? new Set<string>()).add(kind));
      }
    }
  }
  return (attributeKinds = kinds);
}

/** A question's words that name a subject (as written, without accents), what its other words ask for, its language. */
interface Asked {
  subject: string[];
  /**
   * Of `subject`, the words that name a thing: in a question that asks for something, those in a noun phrase ("la TARI"
   * in "Posso pagare la TARI con PagoPA?", "the passport" in "How much is the passport fee?"; none in "Dove devo
   * andare?", "Wie viel zahlt man im Jahr?", "What's the last day to apply?"); in one that asks for nothing, all of them.
   */
  named: string[];
  /** Words inside a condition ("senza SPID", "se smarrisco la tessera"): they never name another service. */
  conditions: string[];
  /**
   * A condition opened by "who" with no preposition before it ("E chi non ha la carta?"): it may also ask who does
   * something with a thing ("E chi può avere la carta d'identità?"), so another page titled by its words says nothing.
   */
  loose: boolean;
  /** The kinds of thing it asks for (ATTRIBUTE_WORDS), without `other`. */
  kinds: Set<string>;
  language: string | null;
}

const OPENERS = new Set(PHRASE_OPENERS);
const PRONOUN_FORMS = new Set(PRONOUN_ARTICLES);
const PRONOUN_AFTER = new Set(BEFORE_PRONOUN);
const ANY_OPENER = new Set([...PHRASE_OPENERS, ...Object.values(LANGUAGE_OPENERS).flat()]);
const ASKING = new Set(INTERROGATIVE_DETERMINERS);
const UNDETECTED = new Set(UNDETECTED_OPENERS);
const CONDITION = new Set(CONDITION_PREPOSITIONS);
const AMBIGUOUS = new Set(AMBIGUOUS_ACROSS_LANGUAGES);
/** A by-language table's words for a language, or with none detected its words that are no other language's common word. */
const inLanguage = (table: Readonly<Record<string, readonly string[]>>, language: string | null) =>
  language !== null ? (table[language] ?? []) : Object.values(table).flat().filter((w) => !AMBIGUOUS.has(w));
/** "de" after "combien" opens no phrase: what follows is what is counted ("Combien d'objets ?"), like "quanti pezzi". */
const COUNTING = new Set(["combien"]);
/** "And" in each language: a follow-up made of it, articles, prepositions and its subject is bare ("E il passaporto?"). */
const AND = new Set(["e", "ed", "and", "und", "y", "et", "o", "or", "oder", "ou", "ma", "but", "aber", "pero", "mais", "mas"]);
/** Whether a word opens a noun phrase: an article or preposition, not an object pronoun ("je la récupère"). */
const opens = (word: string, before: string, language: string | null) =>
  (OPENERS.has(word) || (language === null ? UNDETECTED.has(word) : (LANGUAGE_OPENERS[language] ?? []).includes(word))) &&
  !(PRONOUN_FORMS.has(word) && PRONOUN_AFTER.has(before)) &&
  !(COUNTING.has(before) && (word === "de" || word === "d"));


/**
 * Whether a clause has a negation or a word like "lacks" ("non ha", "n'a plus") before "and", a question word or a
 * condition of its own ("chi paga la TARI se non è residente?" asks who pays). The privative phrases ("falta de") open a
 * condition themselves (askedIn).
 */
const negated = (words: string[], language: string | null) => {
  const no = inLanguage(NEGATIONS, language);
  const conditional = inLanguage(CONDITIONAL_CONJUNCTIONS, language);
  for (const w of words.map(stripAccents)) {
    if (no.includes(w)) return true;
    if (AND.has(w) || QUESTION_WORD_KINDS[w] || conditional.includes(w)) return false;
  }
  return false;
};
/**
 * What a question asks: the words that name a subject, without those that ask for something about it (a cost, a
 * payment, hours, a place, dates, documents, online: stopwords.ts), numbers and verbs with an object pronoun; and the
 * kinds of thing those ask for. No subject for "e quanto costa?" (a cost), "posso farla online?", "and the price?";
 * "tari" for "Posso pagare la TARI con PagoPA?" (a payment).
 */
function askedIn(question: string, conversation: string | null = null): Asked {
  // A follow-up too short to tell goes on in the conversation's language ("Et si je perds ma carte électorale ?").
  const language = foldLanguage(question) ?? conversation;
  const forms = kindsOfForms();
  const subject: string[] = [];
  const conditions: string[] = [];
  const kinds = new Set<string>();
  // Noun phrases: the words after an article or preposition up to the next word of no topic ("con quanto anticipo",
  // "in welchem Saal": an interrogative ends it). An object pronoun ("je la récupère", "edad los aceptan") opens none.
  const phrases: string[][] = [];
  let phrase: string[] | null = null;
  let before = "";
  // A word right after "che", "qué", "what" ("¿Hasta qué edad los aceptan?"): an article form after it is a pronoun.
  let afterSubject = false;
  let afterAsking = false;
  // Inside a condition ("senza SPID", "se non ho lo SPID", "per chi ha l'ISEE basso"): its words name nothing.
  let condition = false;
  // Only "and", articles and prepositions besides its subject ("E per il passaporto?", "And passports?").
  let bare = true;
  let loose = false;
  const said = searchTokens(question);
  for (const [i, token] of said.entries()) {
    const plain = stripAccents(token);
    const last = before;
    const lastWasSubject = afterSubject;
    before = plain;
    afterSubject = false;
    const askedBefore = afterAsking;
    afterAsking = ASKING.has(plain);
    // A condition on the earlier request: a comitative or privative preposition or noun, a conditional conjunction
    // ("¿Y sin cita previa?", "¿Y a falta de cita?", "E se non ho lo SPID?"), up to "and" or a question word.
    if (
      CONDITION.has(plain) ||
      inLanguage(CONDITIONAL_CONJUNCTIONS, language).includes(plain) ||
      inLanguage(PRIVATIVE_PHRASES, language).includes(`${plain} ${stripAccents(said[i + 1] ?? "")}`)
    ) {
      condition = true;
      bare = false;
      phrase = null;
      continue;
    }
    if (AND.has(plain)) condition = false;
    // "who" after a preposition opens a qualifier ("E per chi ha l'ISEE basso?", "And for those who work?"), and after
    // a word it describes ("And the office who handles…", "Et celui qui n'a pas…"); after "and" only with a negation
    // in its clause ("E chi non ha la carta?"), else it asks ("E chi può chiederla?").
    const opensWho = ANY_OPENER.has(last) || (last !== "" && (!AND.has(last) || negated(said.slice(i + 1), language)));
    if (inLanguage(QUALIFIER_PRONOUNS, language).includes(plain) && opensWho) {
      if (!ANY_OPENER.has(last)) loose = true;
      condition = true;
      bare = false;
      phrase = null;
      continue;
    }
    const asks = QUESTION_WORD_KINDS[plain];
    if (asks) {
      for (const kind of asks) kinds.add(kind);
      condition = false;
      phrase = null;
      bare = false;
      continue;
    }
    if (condition) {
      if (queryParts(token, language).words.length && !forms.get(plain) && !WITH_PRONOUN.test(token)) conditions.push(plain);
      continue;
    }
    if (WITH_PRONOUN.test(token) || /^\d+$/.test(token)) {
      bare = false;
      continue;
    }
    const folded = queryParts(token, language).words;
    if (!folded.length) {
      if (!ANY_OPENER.has(plain) && !AND.has(plain)) bare = false;
      if (opens(plain, last, language) && !(lastWasSubject && PRONOUN_FORMS.has(plain))) {
        if (!phrase || phrase.length) phrases.push((phrase = []));
      } else phrase = null;
      continue;
    }
    const of = folded.map((w) => forms.get(w) ?? forms.get(plain));
    if (of.every((k) => k)) for (const k of of) for (const kind of k!) kinds.add(kind);
    else {
      subject.push(plain);
      phrase?.push(plain);
      afterSubject = askedBefore;
    }
  }
  kinds.delete("other");
  const cjk = queryParts(question).cjk.flatMap(cjkPairs);
  // A bare one names all its words; another, those of its noun phrases, and who it is for wherever it stands
  // ("Quanto pagano i pensionati?").
  const named = bare ? subject : subject.filter((w) => phrases.some((x) => x.includes(w)) || isGroup(w));
  return { subject: [...new Set([...subject, ...cjk])], named: [...new Set([...named, ...cjk])], conditions: [...new Set(conditions)], kinds, language, loose };
}

/** The words of a question that name a subject (askedIn). */
/**
 * Whether a rewrite changed only case, accents, punctuation, spaces or stop words ("Per i pensionati?" for "E per i
 * pensionati?"): it is then the question as written.
 */
export function sameQuestion(a: string, b: string): boolean {
  const words = (s: string) => queryTokens(s).map(stripAccents).join(" ");
  return words(a) === words(b);
}

/** Kinds that answer each other: a price answer tells what to pay. */
const PEER_KINDS: Readonly<Record<string, string>> = { cost: "payment", payment: "cost" };
const kindsMeet = (a: Set<string>, b: Set<string>) => [...a].some((k) => b.has(k) || (PEER_KINDS[k] !== undefined && b.has(PEER_KINDS[k]!)));

const GENERIC = new Set(GENERIC_SUBJECT_WORDS.map(stripAccents));
/** A subject's own words, without those that only say what kind of body it is ("servizio", "comunale"), unless it has no others. */
const ownSubject = (words: string[]) => {
  const own = words.filter((w) => !GENERIC.has(stripAccents(w)));
  return own.length ? own : words;
};
/** What each question line of a verified answer asks. */
const questionLines = (x: SourcePassage): Asked[] =>
  questionPart(x)
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean)
    .map((l) => askedIn(l));
/** Whether a word says only who something is for ("pensionati", "students"; stopwords.ts). */
const isGroup = (w: string) => GROUP_WORDS.some((g) => sameWord(w, g));

/**
 * Whether a verified answer answers the follow-up, by its question lines alone (never by words only its answer has):
 * when the follow-up asks for something, one of them asks the same kind of thing or its peer (a price answer is no
 * answer about the hours, but tells what to pay); they ask the follow-up's own subject, if it names one; and, unless
 * the follow-up is a new topic (`alone`), one of them is about the earlier service: more than half of its own subject
 * words (those that only say what kind of body, "servizio", "comunale", aside) were asked, in the follow-up or the
 * earlier questions, and it names the service itself when the follow-up only asks something about it ("e quanto
 * costa?", "dove?"), only says who it is for ("e per i pensionati?") or one of its words was not asked. So another
 * service ("piscina", "trasporto") never comes in by one shared word. Never for a follow-up that asks nothing of its
 * own ("e quella?").
 */
const answersTurn =
  (asked: Asked, earlier: Asked, service: string[], alone: boolean) =>
  (x: SourcePassage): boolean => {
    if (!x.verified) return true;
    if (!asked.subject.length && !asked.kinds.size) return false;
    const question = questionPart(x);
    const lines = questionLines(x);
    if (asked.kinds.size && !lines.some((l) => kindsMeet(asked.kinds, l.kinds))) return false;
    if (asked.subject.length && !holdsSame(asked.subject, asked.language, () => question)(x)) return false;
    if (alone) return asked.subject.length > 0 && lines.some((l) => halfIn(asked.subject)(ownSubject(l.subject)));
    const known = [...asked.subject, ...earlier.subject];
    const core = ownSubject(service);
    const namesService = (l: Asked) => l.subject.some((w) => core.some((s) => sameWord(w, s)));
    const onlyAbout = !asked.subject.length || asked.subject.every(isGroup);
    // One that asks only the follow-up's own words ("Come chiedo un rimborso?" for «e il rimborso?» after the TARI)
    // says of which service it is by naming it, in its question or its answer.
    const ofEarlier = (l: Asked) => namesService(l) || (core.length > 0 && holdsSame(core, earlier.language)(x));
    return lines.some((l) => {
      const words = ownSubject(l.subject);
      const asks = words.filter((w) => known.some((k) => sameWord(w, k))).length;
      if (2 * asks <= words.length) return false;
      if (onlyAbout || asks < words.length) return namesService(l);
      return ownSubject(l.named).some((w) => !asked.subject.some((k) => sameWord(w, k))) || ofEarlier(l);
    });
  };

/** Whether at least half of `words`, one at least, are among `known` (sameWord). */
const halfIn = (known: string[]) => (words: string[]) => {
  const n = words.filter((w) => known.some((k) => sameWord(w, k))).length;
  return n > 0 && 2 * n >= words.length;
};
/** Whether a page's title or section heading has at least half of `words`, one at least: it is about them. */
const titleAbout = (t: string, words: string[]) => {
  const own = ownSubject(askedIn(t).subject);
  return halfIn(searchTokens(t))(words) && 2 * own.filter((w) => words.some((k) => sameWord(w, k))).length > own.length;
};
/**
 * Whether a long title is about `words`, two or more things a follow-up names ("e il permesso ZTL?"): it has them all,
 * one in its head and one in its last noun phrase ("Richiedere permesso di accesso ad area ZTL"), and they are at least
 * half of its own words. Its other words say how, not what; with more of them it may be about another matter ("Permit
 * to film a commercial inside the library" for "and the permit for the library?"). Not one that has them in passing
 * ("Certificato medico per attività sportiva" for "e il certificato medico?"), and never by one word: "e il rimborso?"
 * may ask about the earlier service.
 */
const titleSpans = (t: string, words: string[]) => {
  const { subject, kinds } = askedIn(t);
  const own = ownSubject(subject);
  // What it says besides, except that it is requested ("Tessera sconto…", not "Richiedere…"), is its own too.
  const besides = [...kinds].filter((k) => k !== "application").length;
  const phrases: string[][] = [[]];
  for (const token of searchTokens(t).map(stripAccents)) {
    if (ANY_OPENER.has(token)) phrases.push([]);
    else if (own.includes(token)) phrases.at(-1)!.push(token);
  }
  const filled = phrases.filter((x) => x.length);
  const names = (phrase: string[]) => words.some((w) => phrase.some((d) => sameWord(w, d)));
  const asked = own.filter((d) => words.some((w) => sameWord(w, d)));
  return (
    words.length > 1 &&
    filled.length > 1 &&
    2 * asked.length >= own.length + besides &&
    words.every((w) => own.some((d) => sameWord(w, d))) &&
    names(filled[0]!) &&
    names(filled.at(-1)!)
  );
};
/**
 * Whether a title or section heading is about `words`: whole, or by its head ("TARI - Tassa sui rifiuti"). One whose
 * own subject is a single word ("Certificati", "Refunds", "RIMBORSI - Ufficio tributi") says nothing of which service:
 * it counts only when the follow-up itself writes that word as a name, in capitals ("e la TARI?").
 */
const titledBy = (words: string[], names: ReadonlySet<string>) => (x: SourcePassage) =>
  [x.title, x.heading ?? ""].some((t) => {
    const head = t.split(/\s[-–—|]\s|\s?:\s|\s?\(/)[0]!.trim();
    return [t, head].some((part, i) => {
      if ((i === 1 && head === t.trim()) || !(titleAbout(part, words) || titleSpans(part, words))) return false;
      const own = ownSubject(askedIn(part).subject);
      return own.length > 1 || own.some((w) => names.has(stripAccents(w)));
    });
  });
/** The words a question writes in capitals ("e la TARI?"): names, not common words. */
const capitalised = (text: string) =>
  new Set(
    text
      .split(/[^\p{L}\p{N}]+/u)
      .filter((w) => /^\p{Lu}{2,}$/u.test(w))
      .map((w) => stripAccents(w.toLowerCase())),
  );
/**
 * Whether a passage is about a word, not only mentions it ("vale al posto del passaporto" further on the identity
 * card's page): by its title or section heading (a verified answer's question), or its opening sentence or line.
 */
const aboutWord = (w: string, language: string | null) => (x: SourcePassage) =>
  [aboutText(x), opening(x.content)].some((t) => searchTokens(t).some((d) => sameWord(w, d, language) || pluralOf(w, d)));
/** Whether a passage's title or section heading (a verified answer's question) has a word: what a named thing needs. */
const titledWord = (w: string, language: string | null) => (x: SourcePassage) => searchTokens(aboutText(x)).some((d) => sameWord(w, d, language) || pluralOf(w, d));
/**
 * Whether a page's title or heading, whole or by its head ("Sportello TARI", "TARI - Tassa sui rifiuti"), is about a word
 * the follow-up names: it has the word, and at least half of its own subject words are the follow-up's. A heading with a
 * head part counts only by its head: one that lists other things or is a path ("Vedi anche: IMU", "Documenti ›
 * Passaporto") is not.
 */
const headAbout = (w: string, language: string | null, mine: string[]) => (x: SourcePassage) =>
  x.verified
    ? titledWord(w, language)(x)
    : [x.title, x.heading ?? ""].some((t, i) => {
        const head = t.split(/\s[-–—|›>»/]\s|\s?:\s|\s?\(/)[0]!.trim();
        // A section heading with a head part counts by its head only ("Vedi anche: IMU", "Documenti › Passaporto"); a
        // page's title whole too, since its other part may name the same office in another language ("Ufficio
        // Anagrafe - Meldeamt").
        return (i === 1 && head !== t.trim() ? [head] : [t, head]).some((part) => {
          if (!searchTokens(part).some((d) => sameWord(w, d, language) || pluralOf(w, d))) return false;
          const own = ownSubject(askedIn(part).subject);
          return 2 * own.filter((o) => mine.some((k) => sameWord(o, k, language))).length >= own.length;
        });
      });
/** A page's opening sentence or line. */
const opening = (content: string) => content.split(/(?<=[.!?])\s|\n/)[0] ?? "";
/** Whether `d` is `w` with a plural ending sameWord does not fold ("Rezepte" for "Rezept", "passports"). */
const pluralOf = (w: string, d: string) => w.length >= 4 && d.length === w.length + 1 && d.startsWith(w) && /[es]$/.test(d);

/**
 * Whether a verified answer's question is one a changed rewrite asks: one of its lines has more than half of its own
 * subject words (those that only say what kind of body aside) in the rewrite or the earlier questions ("Quanto costa
 * la mensa?" for "Quanto costa il servizio di mensa scolastica?"; not "Quanto costa il servizio della piscina
 * comunale?", nor the identity card's answer for the waste tax).
 */
const askedBy =
  (asked: Asked, earlier: Asked) =>
  (x: SourcePassage): boolean => {
    // A page names its subject ("Quanto costa il passaporto?": never the identity card's page).
    if (!x.verified) {
      const own = ownSubject(asked.subject);
      return !own.length || 2 * own.filter((w) => titledWord(w, asked.language)(x)).length >= own.length;
    }
    const known = [...asked.subject, ...earlier.subject];
    return questionPart(x)
      .split("\n")
      .map((l) => l.trim())
      .filter(Boolean)
      .some((l) => {
        const words = ownSubject(askedIn(l).subject);
        return 2 * words.filter((w) => known.some((k) => sameWord(w, k))).length > words.length;
      });
  };

/**
 * The service a follow-up goes on with: the earlier topic's own subject words that the title (or a verified answer's
 * question lines) of a page found with its questions has, the page that has most of them, first found on a tie
 * ("mensa", "scolastica" after "come iscrivo mio figlio alla mensa scolastica?", not "iscrivo" or "figlio"; not
 * "presa" of a section heading "Presa in carico": headings are the site's template).
 */
const serviceOf = (earlier: Asked, topic: SourcePassage[]): string[] => {
  const own = ownSubject(earlier.subject);
  let best: string[] = [];
  for (const x of topic) {
    const have = searchTokens(`${x.title} ${x.verified ? questionPart(x) : ""}`);
    const named = own.filter((w) => have.some((d) => sameWord(w, d, earlier.language)));
    if (named.length > best.length) best = named;
  }
  return best;
};

/** The passages of a turn, and where they come from. */
export interface TurnPassages {
  sources: SourcePassage[];
  /** What the second search looked for (the previous question with the follow-up), if it ran and answered. */
  also: string | null;
  /**
   * Of `sources`, the passages only the earlier topic gave: neither found by the follow-up's own search nor holding
   * its words. An answer that has only these and cites none counts as one without an answer (insights/unanswered.ts).
   */
  earlierOnly: number;
}

/**
 * The passages for a turn: those found for its query and, for a short follow-up that goes on with the earlier topic,
 * also those found for the earlier topic's questions with it (`findWords`: by words only, no model called).
 *
 * Never another service's answer with confidence: when unsure, nothing or the earlier service's own passages.
 *
 * A changed rewrite names the topic: its own passages, verified answers whose question it asks (askedBy), first; then
 * the ordinary passages of the second search that hold the follow-up's words and name the rewrite's subject (or, for a
 * rewrite that names none, are of the earlier topic's service).
 *
 * A follow-up as written (or rewritten only in case, accents, punctuation or stop words) that names a subject of its
 * own is a new topic when its own search finds a page about it (title, section heading or a verified answer's question
 * lines) that is not of the earlier topic, and no page of the earlier topic is about it or names it ("Posso pagare la
 * TARI con PagoPA?" after the identity card's price): its own passages, verified answers judged on its subject alone.
 * Otherwise it goes on with the earlier topic, which gives only its passages that name the subject and are of the
 * earlier service, first, then the follow-up's own ("e la carbonara?" after the waste tax: the recipe page or nothing).
 * One that only says who it is for ("e per i pensionati?", "and for students?": GROUP_WORDS) asks the earlier question
 * for them: never a new topic, only passages of the earlier service; when none names them, a model gets the service's
 * pages as context (never quoted), an answer that only quotes nothing. A thing of its own that no passage names gets
 * nothing, with a model too.
 *
 * A follow-up that only asks about the earlier topic ("e quanto costa?", "dove?", "and the price?") or asks nothing of
 * its own goes on with it: first the passages of the second search that hold more than half of the follow-up's own
 * words ("e lunedì?": the office's Monday hours), then its own passages and, in turn, the other ordinary passages of
 * the earlier topic, at most EARLIER_MOST of those when the follow-up found passages itself; of a known service, only
 * passages of it.
 *
 * Verified answers on the way: answersTurn, on every path, also when the search with the earlier topic fails.
 *
 * Up to the passages of one search; the follow-up's own passages as they were when nothing is added or left out. When
 * the search with the earlier topic fails (logged), the follow-up's own passages, verified answers judged as above.
 */
export async function turnPassages(
  find: (q: string) => Promise<SourcePassage[]>,
  findWords: (q: string) => Promise<SourcePassage[]>,
  p: { query: string; question: string; history: TextTurn[]; log?: Pick<Logger, "warn">; forModel?: boolean },
): Promise<TurnPassages> {
  const also = withPreviousQuestion(p.question, p.history);
  const previous = earlierQuestions(p.history);
  if (!also || !previous) return { sources: await find(p.query), also: null, earlierOnly: 0 };
  const rewritten = !sameQuestion(p.query, p.question);
  const earlier = askedIn(previous);
  const written = askedIn(rewritten ? p.query : p.question, earlier.language);
  // As written, its subject is what it names; its other words say more about what it asks of the earlier topic.
  const asked = rewritten ? written : { ...written, subject: written.named };
  // The earlier topic alone tells whether a follow-up as written leaves it.
  const needTopic = !rewritten && written.subject.length > 0;
  const [own, searched] = await Promise.all([
    find(p.query),
    Promise.all([findWords(also), needTopic ? findWords(previous) : Promise.resolve([])]).catch((err: unknown) => {
      p.log?.warn({ err: err instanceof Error ? err.message : String(err) }, "search with the previous question failed; the follow-up's own passages only");
      return null;
    }),
  ]);
  let service = searched ? serviceOf(earlier, [...searched[1], ...searched[0]]) : [];
  // No title names the earlier service ("buttare il divano" against "Ritiro ingombranti"): its own pages bound it.
  if (searched && !rewritten && !service.length && !needTopic) {
    searched[1] = await findWords(previous).catch(() => []);
    service = serviceOf(earlier, [...searched[1], ...searched[0]]);
  }
  // A changed rewrite names its topic: its own passages as a first question gets them, and the verified answers whose
  // question it asks.
  if (rewritten && !searched) {
    const given = own.filter(askedBy(asked, earlier));
    return { sources: given.length === own.length ? own : renumbered(given), also: null, earlierOnly: 0 };
  }
  const fits = answersTurn(asked, earlier, service, false);
  const mine = own.filter(fits);
  const as = (list: SourcePassage[]) => (list.length === own.length ? own : renumbered(list));
  if (!searched) return { sources: as(mine), also: null, earlierOnly: 0 };
  const [searchedFound, topicPassages] = searched;
  const topic = new Set(topicPassages.map((x) => x.documentId));
  // Of the earlier service: a passage holds most of the service's own words.
  const core = ownSubject(service);
  const ofService = (x: SourcePassage) => service.length > 0 && holdsSame(core, earlier.language)(x);
  const holdsOwn = holdsMost(ownWords(p.question));
  // Of the second search, a passage only the search glossary found (1.0.55) only with the follow-up's own words.
  const found = searchedFound.filter((x) => !x.glossary || holdsOwn(x));
  /** Earlier passages only the earlier question's words brought, as the answer's own sources do not hold them. */
  const onlyEarlier = (sources: SourcePassage[], theirs: SourcePassage[]) => {
    const keys = new Set(theirs.flatMap((x) => [x, ...(x.copies ?? [])]).map(passageKey));
    return sources.filter((x) => ![x, ...(x.copies ?? [])].some((c) => keys.has(passageKey(c)))).length;
  };
  if (rewritten) {
    // Passages about the rewrite's subject, not those that only mention it.
    const names = asked.subject.length ? askedBy(asked, earlier) : ofService;
    const more = found.filter((x) => !x.verified && holdsOwn(x) && names(x));
    const given = own.filter(askedBy(asked, earlier));
    return { sources: more.length ? merged([...given, ...more], queryTokens(also)) : as(given), also, earlierOnly: 0 };
  }
  // Of a known service, only its passages (and verified answers answersTurn let through).
  // With no title naming the earlier service ("buttare il divano" against "Ritiro ingombranti"), the earlier search's
  // page when it found one document. Words never choose between documents (a market page that says "divano vecchio"
  // against the bulky waste pickup): several, none.
  const topicDocs = new Set(topicPassages.map((x) => x.documentId));
  const topicOwn = topicDocs.size === 1 ? topicDocs : new Set<string>();
  const ofIt = (x: SourcePassage) => x.verified || (service.length ? ofService(x) : topicOwn.has(x.documentId));
  // Names it writes in capitals ("e la TARI?"): a title of one word counts only for those.
  // Only in a question with lower-case letters too, and only when that word is all it names ("E la TARI?"): a question
  // typed in capitals, or a word in a longer one ("E qualora non avessi lo SPID?"), names no service by a one-word title.
  const typed = rewritten ? p.query : p.question;
  const capitals = /\p{Ll}/u.test(typed) && ownSubject(written.subject).filter((w) => !isGroup(w)).length === 1 ? capitalised(typed) : new Set<string>();
  // It leaves the earlier topic only when it names another: its own search finds a page of another topic about its
  // words (title or section heading) or a verified answer that asks only what it names, and no page of the earlier topic
  // is about them or names them ("Posso pagare la TARI con PagoPA?" after the identity card's price, with the waste
  // tax's page). Then its own passages, as for a first question. Never by one who it is for ("e per i pensionati?").
  // A page about the follow-up's words: by its title or section heading, or a verified answer by its question.
  // A verified answer whose question names nothing beyond the follow-up's words ("Come chiedo un rimborso?" for «e il
  // rimborso?») does not say of which service it is.
  const asksOf = (words: string[]) => (l: Asked) => {
    const own = ownSubject(l.subject);
    return halfIn(words)(own) && ownSubject(l.named).some((w) => !words.some((k) => sameWord(w, k)));
  };
  const aboutWords = (words: string[]) => (x: SourcePassage) => (x.verified ? questionLines(x).some(asksOf(words)) : titledBy(words, capitals)(x));
  const another = (words: string[]) => (x: SourcePassage) => !topic.has(x.documentId) && aboutWords(words)(x);
  // A thing it names is had by a page only by its title or section heading; a word inside a condition, which never
  // switches the service, also by the page's opening.
  const has = (x: SourcePassage, w: string) =>
    written.conditions.includes(w) ? aboutWord(w, written.language)(x) : headAbout(w, written.language, itsWords)(x);
  const itsWords = ownSubject([...written.subject, ...written.named, ...written.conditions]);
  // Its own words: not those that only say what kind of body ("cittadino", "servizio") or who it is for.
  const words = rewritten ? [] : ownSubject(written.subject).filter((w) => !isGroup(w));
  if (words.length) {
    // The earlier topic keeps it when its pages have a word the other page matched ("E per chi ha l'ISEE basso?" after
    // the TARI reductions, whose page names the ISEE).
    const leaving = own.filter(another(words));
    const matched = words.filter((w) => leaving.some((x) => searchTokens(aboutText(x)).some((d) => sameWord(w, d, written.language))));
    // Only when the other page's title or heading has every word it names of its own («E in mancanza della carta
    // d'identità?» names «mancanza» too: it stays).
    if (leaving.length && matched.length === words.length && !topicPassages.some((x) => matched.some((w) => has(x, w)))) {
      return { sources: as(own.filter(answersTurn(written, earlier, service, true))), also: null, earlierOnly: 0 };
    }
  }
  // A thing it names that no passage of the earlier service has is one the site has no page for («costo passaporto?»,
  // «E se smarrisco la tessera elettorale?» after the identity card): nothing, with a model too.
  // What it names inside a condition too: never another service, and nothing when the service lacks it.
  // After a "who" that may ask («E chi può avere la carta d'identità?»), only the earlier service's passages count.
  const things = rewritten ? [] : ownSubject([...written.named, ...written.conditions]).filter((w) => !isGroup(w));
  const pool = [...found, ...topicPassages, ...own].filter((x) => (x.verified ? fits(x) : ofIt(x) || (!written.loose && aboutWords(things)(x))));
  if (things.some((w) => !pool.some((x) => has(x, w)))) {
    // A verified answer of its own search does not say of which service it is («Come chiedo il rimborso?» of the
    // canteen, after the TARI); a page titled by the thing would have taken it there already.
    return { sources: [], also, earlierOnly: 0 };
  }
  if (asked.subject.length) {
    // Only who it is for ("e per i pensionati?"): the earlier question for them.
    const narrows = !things.length;
    // Passages about the thing it names, not those that only mention it.
    const names = narrows ? holdsSame(asked.subject, asked.language) : (x: SourcePassage) => 2 * things.filter((w) => has(x, w)).length > things.length;
    const first = found.filter((x) => names(x) && ofService(x) && fits(x));
    // Of its own passages, those of the service and those about what it names ("e la TARI?" after the registry, whose
    // page has a TARI desk: that desk first, then the waste tax's pages).
    const kept = mine.filter((x) => (narrows ? x.verified || ofService(x) : ofIt(x) || aboutWords(things)(x)));
    const given = first.length ? merged([...first, ...kept], queryTokens(also)) : kept;
    // Only who it is for, when nothing given names them: a model also gets the earlier service's pages (the earlier
    // topic's, when no title names its service), as context it may use and an answer that only quotes never quotes
    // ("e per i pensionati?": the model says what the pages say, or that they do not say). Never another service's.
    // A thing of its own that nothing names ("e per il passaporto?" after the identity card) gets none: the service's
    // pages would answer for another thing (its price, how to pay it), so the answer says the site has nothing on it.
    const namesAny = (x: SourcePassage) => searchTokens(wholeText(x)).some((d) => asked.subject.some((w) => sameWord(w, d, asked.language)));
    const context = p.forModel && narrows && !given.some(namesAny)
      ? found
          .filter((x) => !x.verified && (ofService(x) || (!service.length && topicOwn.has(x.documentId))) && !given.some((g) => passageKey(g) === passageKey(x)))
          .slice(0, EARLIER_MOST)
          .map((x) => ({ ...x, context: true }))
      : [];
    if (!first.length && !context.length) return { sources: as(kept), also, earlierOnly: 0 };
    const sources = merged([...given.slice(0, PASSAGES - context.length), ...context], queryTokens(also));
    return { sources, also, earlierOnly: onlyEarlier(sources, [...own, ...first]) };
  }
  // It only asks about the earlier topic, or says more about what it asks ("Dove devo andare?"): of a known service,
  // only passages of it.
  const kept = mine.filter(ofIt);
  const first = found.filter((x) => holdsOwn(x) && fits(x) && ofIt(x));
  const rest = found.filter((x) => !holdsOwn(x) && !x.verified && ofIt(x)).slice(0, kept.length ? EARLIER_MOST : undefined);
  if (!first.length && !rest.length) return { sources: as(kept), also, earlierOnly: 0 };
  const sources = merged([...first, ...inTurn(kept, rest)], queryTokens(also));
  return { sources, also, earlierOnly: onlyEarlier(sources, [...own, ...first]) };
}

/**
 * The text answers that only quote passages judge them against: with the previous question's words when they were
 * searched for a follow-up searched as written (or rewritten only in case, accents or punctuation); the rewrite alone
 * when the question was rewritten (it names its topic).
 */
export function quotesQueryOf(turn: Pick<TurnPassages, "also"> | null, query: string, question: string): string {
  return turn?.also && sameQuestion(query, question) ? turn.also : query;
}

/** `a` and `b` taken in turn, `a` first. */
const inTurn = <T>(a: T[], b: T[]): T[] => Array.from({ length: Math.max(a.length, b.length) }, (_, i) => [a[i], b[i]]).flat().filter((x): x is T => x !== undefined);

const passageKey = (x: SourcePassage) => x.chunkId ?? `${x.documentId}:${x.content.slice(0, 200)}`;

/** Whether `a` gives `b`, another passage of its page: `a` is the page whole, or two passages of it that `b` is or has. */
const gives = (a: SourcePassage, b: SourcePassage) => {
  if (a.given?.includes(a.documentId)) return true;
  const ids = b.given ?? (b.chunkId ? [b.chunkId] : []);
  return !!a.given && ids.length > 0 && ids.every((id) => a.given!.includes(id));
};

/**
 * Passages in order, each once: not one given already or set aside as a copy of one, nor another page's copy of a
 * given one (coversPassage, `tokens` the words asked), at most two of a document (one of a verified answer), up to
 * PASSAGES, numbered again. A short page given whole or by two passages (`given`, what a search gives of it) once: a
 * passage of it given already that way is left out, and the page whole, or two passages of it, take the place of the
 * passages of it taken before that they give (whole before two passages, two passages before one of them). Then the
 * passages only the search glossary found (1.0.55) by the same rules, in the places left free or, when the others
 * filled them, up to GLOSSARY_EXTRA more, as retrieve gives them: none takes a place of the searches' own.
 */
function merged(list: SourcePassage[], tokens: string[]): SourcePassage[] {
  const taken = new Set<string>();
  const perDoc = new Map<string, number>();
  const out: SourcePassage[] = [];
  /** Takes `x` when it may come, up to `most`; "full" when it may not because `most` are taken. */
  const take = (x: SourcePassage, most: number): "full" | void => {
    const page = out.filter((o) => o.documentId === x.documentId);
    if (page.some((o) => gives(o, x))) return;
    const held = page.filter((o) => gives(x, o));
    if (!held.length && (taken.has(passageKey(x)) || x.copies?.some((c) => taken.has(passageKey(c))))) return;
    if (held.length) {
      out.splice(out.indexOf(held[0]!), 1, x);
      for (const o of held.slice(1)) out.splice(out.indexOf(o), 1);
      for (const c of [x, ...(x.copies ?? [])]) taken.add(passageKey(c));
      perDoc.set(x.documentId, page.length - held.length + 1);
      return;
    }
    if (out.length >= most) return "full";
    if ((perDoc.get(x.documentId) ?? 0) >= (x.verified ? 1 : 2)) return;
    if (coversPassage(out.filter((o) => o.documentId !== x.documentId), x, tokens)) return;
    for (const c of [x, ...(x.copies ?? [])]) taken.add(passageKey(c));
    perDoc.set(x.documentId, (perDoc.get(x.documentId) ?? 0) + 1);
    out.push(x);
  };
  for (const x of list) if (!x.glossary && take(x, PASSAGES) === "full") break;
  const most = out.length < PASSAGES ? PASSAGES : PASSAGES + GLOSSARY_EXTRA;
  for (const x of list) if (x.glossary && take(x, most) === "full") break;
  return renumbered(out);
}

/** Passages numbered again in their order (as `merged` numbers them), copies under the number of their passage. */
const renumbered = (list: SourcePassage[]): SourcePassage[] =>
  list.map((x, i) => ({ ...x, index: i + 1, ...(x.copies ? { copies: x.copies.map((c) => ({ ...c, index: i + 1 })) } : {}) }));

/** What may follow a question mark: closing quotes and brackets, emphasis, spaces, invisible characters. */
const CLOSERS = String.raw`[\p{Pe}\p{Pf}\p{Pi}\p{Cf}"'*_\s\uFE0E\uFE0F]*`;
const MARKED = new RegExp(String.raw`(?:[?？؟‽፧⁇⁈⁉❓❔]|[か吗嗎][。.]?)${CLOSERS}$`, "u");
const GREEK = /\p{Script=Greek}/u;
const GREEK_MARK = new RegExp(String.raw`[;\u037e]${CLOSERS}$`, "u");
const STATEMENT_END = new RegExp(`[:：.]${CLOSERS}$`, "u");
const UNMARKED = [/\p{Script=Thai}/u, /\p{Script=Lao}/u, /\p{Script=Khmer}/u, /\p{Script=Myanmar}/u];

/** Whether the line's last letter (or mark) is in `script`: a question in it may still name an office in Latin letters. */
function endsIn(line: string, script: RegExp): boolean {
  const letters = line.match(/[\p{L}\p{M}]/gu);
  return !!letters && script.test(letters[letters.length - 1]!);
}

/**
 * Whether a line the model gave is a question: it ends with its writing's question mark (? ？ ؟ ‽ ⁇ ❓ ፧, Greek ;),
 * Japanese か or Chinese 吗 (a full stop, closing quotes or brackets, or emphasis may follow), or holds Armenian ՞.
 * Thai, Lao, Khmer and Burmese mark no question: a line whose last letter is in one of those scripts counts when the
 * visitor's question is in it too, unless it ends like a statement or a heading (. : ：). Lists of keywords, and the
 * model's notes on why it has nothing to suggest, are not questions (in those four scripts, a note that ends with a
 * word in the script still passes).
 */
export function isQuestionLine(line: string, question: string): boolean {
  if (MARKED.test(line) || line.includes("՞")) return true;
  if (GREEK.test(line) && GREEK_MARK.test(line)) return true;
  if (STATEMENT_END.test(line)) return false;
  return UNMARKED.some((script) => script.test(question) && endsIn(line, script));
}

/** Quotes and brackets a model may put around a whole question. */
const WRAPPERS = ['""', "''", "“”", '"”', '“"', "„“", "‚‘", "‘’", "«»", "»«", "‹›", "「」", "『』", "（）", "()"];

/**
 * A line of the model's reply as the visitor reads it: without invisible formatting characters (the joiners Persian
 * or Sinhala spelling needs stay), list marker (a dash, a number not followed by a digit, a star followed by a
 * space), or bold or italics and quotes or brackets around it, also one inside the other.
 */
export function plainFollowUp(line: string): string {
  let s = line
    .replace(/(?![\u200C\u200D])[\p{Cf}\uFE0E\uFE0F]/gu, "")
    .replace(/^\s*(?:[-•]\s*|\*\s+|\d+[.)](?!\d)\s*)/u, "")
    .trim();
  for (let round = 0; round < 3; round++) {
    const before = s;
    s = s.replace(/^(\*\*|__|\*|_)(.+)\1$/u, "$2").trim();
    const pair = WRAPPERS.find(([open, close]) => s.length > 2 && s.startsWith(open!) && s.endsWith(close!) && !s.slice(1, -1).includes(close!));
    if (pair) s = s.slice(1, -1).trim();
    if (s === before) break;
  }
  return lone(s);
}

/** Without a stray quote at either end: one whose partner is nowhere in the line («"Quanto costa?»); «"SPID" come si attiva?» keeps its quotes. */
function lone(s: string): string {
  if (/^["“]/.test(s) && !/["”]/.test(s.slice(1))) s = s.slice(1);
  else if (/^'/.test(s) && !/'(?!\p{L})/u.test(s.slice(1))) s = s.slice(1);
  if (/["”]$/.test(s) && !/["“]/.test(s.slice(0, -1))) s = s.slice(0, -1);
  else if (/'$/.test(s) && !/(?<!\p{L})'/u.test(s.slice(0, -1))) s = s.slice(0, -1);
  return s.trim();
}

/** Up to three short follow-up questions, in the user's language; none for an answer without passages. */
export async function suggestFollowUps(
  models: ModelRegistry,
  p: {
    alias: string;
    question: string;
    answer: string;
    sources: SourcePassage[];
    signal?: AbortSignal;
    beforeFailover?: () => Promise<void>;
    /** The answer's language by English name, when the widget chose it (answer languages in list mode); else the question's. */
    language?: string | undefined;
  },
): Promise<string[]> {
  // Without passages nothing grounds a follow-up (the model can only say so), so the model is not asked.
  if (!p.answer.trim() || !p.sources.length) return [];
  const titles = [...new Set(p.sources.map((s) => s.title))].slice(0, 8).join("; ");
  const out = await models.complete(p.alias, {
    system:
      "You suggest follow-up questions a website visitor might ask next. " +
      (p.language ? `Write each in ${p.language}, the language of the answer, ` : "Write each in the same language as the visitor's question, ") +
      "from the visitor's point of view, at most 12 words, answerable from the listed documentation topics. " +
      "Output 2 or 3 questions, one per line, with no numbering or extra text. Output nothing if no useful follow-up exists.",
    prompt: `Visitor question: ${clip(p.question, 600)}\n\nAnswer given: ${clip(p.answer, 2000)}\n\nDocumentation topics: ${titles || "(none)"}`,
    maxOutputTokens: 200,
    timeoutMs: models.helperTimeouts.suggestionsMs,
    ...(p.signal ? { signal: p.signal } : {}),
    ...(p.beforeFailover ? { beforeFailover: p.beforeFailover } : {}),
  });
  if (!out) return [];
  return out
    .split("\n")
    .map(plainFollowUp)
    .filter((l) => l.length >= 3 && l.length <= 140 && isQuestionLine(l, p.question))
    .slice(0, 3);
}

/** Between the two languages of a summary, on a line of its own. */
const NEXT_LANGUAGE = "=====";

/**
 * A short summary of a conversation for human agents (handoff): in `language`, and, when it is another one, in `also` too
 * (1.0.60), written by the same call. `also` is null when the model gave one text only.
 */
export async function summarizeForHandoff(
  models: ModelRegistry,
  p: { alias: string; transcript: { role: string; content: string }[]; reason: string | null; language: Language; also?: Language; beforeFailover?: () => Promise<void> },
): Promise<{ text: string; also: string | null } | null> {
  if (!p.transcript.length) return null;
  const also = p.also && p.also !== p.language ? p.also : null;
  const text = p.transcript
    .slice(-20)
    .map((t) => `${t.role === "user" ? "Visitor" : "Assistant"}: ${clip(t.content.replace(/\s+/g, " "), 800)}`)
    .join("\n");
  const out = await models.complete(p.alias, {
    system:
      `Summarize a support conversation for the human agent taking over. Write in ${languageName(p.language)}, at most 5 short bullet points: ` +
      "what the visitor wants, relevant details they gave, what the assistant already tried or answered, and what is still open." +
      (also ? ` Then write a line with only ${NEXT_LANGUAGE} and, after it, the same points in ${languageName(also)}.` : ""),
    prompt: `${p.reason ? `Handoff reason: ${p.reason}\n\n` : ""}${text}`,
    maxOutputTokens: also ? 600 : 300,
    timeoutMs: models.helperTimeouts.handoffSummaryMs,
    ...(p.beforeFailover ? { beforeFailover: p.beforeFailover } : {}),
  });
  if (!out) return null;
  if (!also) return { text: out, also: out };
  const [first, second] = out.split(/^\s*={3,}\s*$/m).map((part) => part.trim());
  return first ? { text: first, also: second || null } : null;
}

/** A summary as the lines the console shows: without the marks the model writes a list with, nor a line that only announces it. */
export function summaryPoints(text: string): string[] {
  const lines = text
    .split("\n")
    .map((line) => line.replace(/^\s*(?:[-*•–]|\d{1,2}[.)])\s+/, "").replace(/\*\*/g, "").replace(/^#+\s*/, "").trim())
    .filter(Boolean);
  return (lines.length > 1 && lines[0]!.endsWith(":") ? lines.slice(1) : lines).slice(0, 8).map((line) => clip(line, 600));
}
