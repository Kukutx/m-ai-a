/**
 * A draft for a person on the team speaks as that person (1.0.51): never as the AI assistant, and never about the
 * search behind it. The model is told so; what still slips through is found here, the draft is written again once,
 * and the sentences that still say it are left out.
 */

/**
 * Words for the assistant itself in the languages the server speaks, after "I am" / "as", in any letter case. Not a job
 * someone on the team may have («assistente sociale», «come assistente amministrativa»).
 */
const AI_WORDS = [
  "assistente(?!\\s+(?:social[ei]|amministrativ[oa]|sanitari[oa]|tecnic[oa]|di\\s+(?:sala|studio|segreteria)))(?: virtuale| digitale)?",
  "intelligenza artificiale", "chatbot", "bot",
  "(?:virtual |digital )?assistant", "artificial intelligence", "language model",
  "(?:virtuelle[rn]? |digitale[rn]? )?Assistent(?:in)?", "künstliche Intelligenz",
  "assistant(?:e)? (?:virtuel(?:le)?|numérique)", "intelligence artificielle",
  "asistente(?: virtual)?", "inteligencia artificial", "assistente virtual", "inteligência artificial",
];
/** The short names, in capitals only: «ai» is also an Italian preposition («sono ai piani terra», «come ai punti 1 e 2»). */
const AI_ACRONYMS = "(?:AI|IA|KI)";
const ARTICLES = "(?:l['’]\\s*|un['’]?\\s*|una\\s+|il\\s+|lo\\s+|an?\\s+|the\\s+|your\\s+|der\\s+|die\\s+|ein(?:e)?\\s+|le\\s+|la\\s+|el\\s+|o\\s+|a\\s+|um\\s+|uma\\s+)";
const ARTICLE = `(?:${ARTICLES}?)`;
// it, en, de, fr, es, pt: "I am (the) assistant", "as an assistant", "I'm an AI".
const BEFORE = "(?:sono|io sono|mi chiamo|qui è|in quanto|come|I am|I'm|I’m|as|ich bin|als|je suis|en tant qu['’]|soy|como|sou)";
/** A pattern written in lower case that matches its letters in any case, without the `i` flag (escapes stay as they are). */
const anyCase = (pattern: string) => pattern.replace(/\\.|\p{L}/gu, (c) => (c.length > 1 || c.toLowerCase() === c.toUpperCase() ? c : `[${c.toLowerCase()}${c.toUpperCase()}]`));
const SELF = [
  new RegExp(`\\b${BEFORE}\\s+${ARTICLE}(?:${AI_WORDS.join("|")})\\b`, "iu"),
  // zh: 我是…助手 / 作为…助手 / 我是人工智能, within one clause («作为纳税人，您可以使用智能客服» is not one).
  /(?:我是|作为|身为)[^。！？，,\n]{0,12}(?:助手|助理|机器人|人工智能|AI|智能客服)/iu,
  // ja: 私は…アシスタント / AIです
  /(?:私は|わたしは)[^。！？、\n]{0,12}(?:アシスタント|AI|人工知能|ボット)/iu,
];

/**
 * After a word for sources: what makes them sources in the world, a matter of fact («fonti di reddito», «fonti
 * ufficiali», «documenti dell'ufficio», "sources of income"), not the ones behind the draft, which stand alone or are
 * its own («nelle fonti», «fonti a mia disposizione», «fonti di cui dispongo», "my sources").
 */
const IT_FACT = "(?!\\s+(?:di\\b(?!\\s+cui\\b)|d(?:el|ei|egli|ella|elle|ello)\\b|dell['’]|ufficial|normativ|rinnovabil|energetic|legislativ|giuridic|fossil|primari|secondari|pubblic|statistic))";
const EN_FACT = "(?!\\s+of\\b)";
const DE_FACT = "(?!\\s+(?:von|des|der|für)\\b)";
const FR_FACT = "(?!\\s+(?:(?:de|du|des)\\b|d['’]))";
const ES_PT_FACT = "(?!\\s+(?:de|del|do|da|dos|das)\\b)";

/**
 * Lines about the search behind the draft, not about the matter: "I couldn't find it in the sources", "the
 * documentation available to me". Facts stay, even with the same words: «Non ci sono altri documenti da presentare.»,
 * «Tra le fonti di reddito rientrano le pensioni estere.», "Any sources of income must be declared."
 */
const NO_SOURCES = [
  `\\bnon (?:ho trovato|trovo|riesco a trovare)\\b[^.!?\\n]{0,60}\\b(?:nelle fonti|tra le fonti|nei documenti|nella documentazione)\\b${IT_FACT}`,
  `\\b(?:nelle|dalle|tra le) fonti\\b${IT_FACT}`,
  `\\b(?:non ci sono|nessuna) font[ei]\\b${IT_FACT}`,
  "\\b(?:documenti|documentazione|informazioni) (?:a mia disposizione|che (?:ho|posso) consultare)\\b",
  `\\bI (?:could not|couldn't|can't|cannot|did not|didn't) find\\b[^.!?\\n]{0,60}\\b(?:in|among) (?:the|my) (?:sources|documents|documentation)\\b${EN_FACT}`,
  `\\b(?:no|any) sources\\b${EN_FACT}`, `\\b(?:in|from|according to) (?:the|my) sources\\b${EN_FACT}`, "\\bthe (?:sources|documentation) (?:do not|don't|does not|doesn't)\\b",
  "\\b(?:documents|documentation|information) (?:available to me|I (?:have|can) (?:access|consult))\\b",
  "没有找到(?:相关)?(?:来源|资料|文档)", "没有(?:相关)?来源", "(?:来源|资料)中(?:没有|未|并未)",
  `\\bkeine Quellen\\b${DE_FACT}`, `\\bin den (?:Quellen|mir vorliegenden Unterlagen)\\b${DE_FACT}`,
  `\\baucune source\\b${FR_FACT}`, `\\bdans (?:les|mes) sources\\b${FR_FACT}`, "\\bn['’]ai trouvé aucun(?:e)? (?:source|document|information)",
  `\\bno (?:hay|encuentro|encontré) fuentes\\b${ES_PT_FACT}`, `\\ben (?:las|mis) fuentes\\b${ES_PT_FACT}`,
  `\\bnão (?:há|encontrei) fontes\\b${ES_PT_FACT}`, `\\bnas (?:minhas )?fontes\\b${ES_PT_FACT}`,
];

/**
 * A sentence with the spaces after it: it ends at . ! ? followed by a space or the end of the line (so addresses such as
 * example.com and numbers such as 3.5 stay whole), or at 。！？.
 */
const SENTENCE = /(?:[^.!?。！？]|[.!?](?!\s|$))+(?:[.!?]+(?=\s|$)|[。！？]+)?\s*|[.!?。！？]+\s*/gu;

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Any wording for an AI assistant, anywhere: for texts a person sends as themselves, such as the take-over greeting. */
const AI_ANYWHERE = [
  new RegExp(
    `\\b(?:${[
      "(?:assistente|assistant[e]?|asistente|Assistent(?:in)?)\\s+(?:virtuale?|virtual|digitale?|numérique|virtuel(?:le)?)",
      "virtuelle[rn]?\\s+Assistent(?:in)?", "(?:virtual|digital)\\s+assistant", "chat\\s?bot", "bot",
      "intelligenza artificiale", "artificial intelligence", "künstliche Intelligenz", "intelligence artificielle", "inteligencia artificial",
      "inteligência artificial", "language model", "modello linguistico",
    ].join("|")})\\b`,
    "iu",
  ),
  new RegExp(`\\b${AI_ACRONYMS}\\b`, "u"),
  /人工智能|智能客服|智能助手|机器人|人工知能|ボット|アシスタント/u,
];
export const mentionsAi = (text: string): boolean => AI_ANYWHERE.some((r) => r.test(text));

/** What a draft must not say, for the assistant called `name`. */
export function voicePatterns(name: string | null | undefined): { self: RegExp[]; noSources: RegExp } {
  const own = name?.trim() ? [new RegExp(`\\b(?:sono|io sono|mi chiamo|I am|I'm|I’m|ich bin|je suis|soy|sou)\\s+${escape(name.trim())}\\b|我是\\s*${escape(name.trim())}`, "iu")] : [];
  return { self: [...SELF, ...own], noSources: new RegExp(NO_SOURCES.join("|"), "iu") };
}

/** "I am an AI", the short name in capitals (see AI_ACRONYMS). */
const SELF_ACRONYM = new RegExp(`\\b${anyCase(BEFORE)}\\s+${anyCase(ARTICLE)}${AI_ACRONYMS}\\b`, "u");
/**
 * The same in a sentence written in capitals, where «AI» may be the preposition («SONO AI PIANI TERRA»): only with an
 * article before it («UN'IA», "AN AI", «EINE KI») or at the end of the clause («ICH BIN KI.»).
 */
const SELF_ACRONYM_CAPS = new RegExp(`\\b${anyCase(BEFORE)}\\s+(?:${anyCase(ARTICLES)}${AI_ACRONYMS}\\b|${AI_ACRONYMS}(?=\\s*(?:[.,;:!?)]|$)))`, "u");

const sentencesOf = (text: string) => text.split(/\n/).flatMap((line) => line.match(SENTENCE) ?? []);
const speaksAsAi = (p: ReturnType<typeof voicePatterns>, text: string) =>
  p.self.some((r) => r.test(text)) || sentencesOf(text).some((s) => (/\p{Ll}/u.test(s) ? SELF_ACRONYM : SELF_ACRONYM_CAPS).test(s));

/** What is wrong with a draft's voice: it speaks as the assistant, or about missing sources. */
export function voiceProblems(draft: string, name: string | null | undefined): ("speaks_as_ai" | "mentions_sources")[] {
  const p = voicePatterns(name);
  const out: ("speaks_as_ai" | "mentions_sources")[] = [];
  if (speaksAsAi(p, draft)) out.push("speaks_as_ai");
  if (p.noSources.test(draft)) out.push("mentions_sources");
  return out;
}

/**
 * The draft without the sentences that speak as the assistant or about the sources (`text`, empty when nothing else is
 * left), and how many were left out (`removed`), for the person to be told.
 */
export function withoutWrongVoice(draft: string, name: string | null | undefined): { text: string; removed: number } {
  const p = voicePatterns(name);
  let removed = 0;
  const kept = draft.split(/\n/).map((line) =>
    (line.match(SENTENCE) ?? [])
      .filter((s) => {
        if (!s.trim()) return false;
        const wrong = speaksAsAi(p, s) || p.noSources.test(s);
        if (wrong) removed++;
        return !wrong;
      })
      .join("")
      .trim(),
  );
  return { text: kept.join("\n").replace(/\n{3,}/g, "\n\n").trim(), removed };
}
