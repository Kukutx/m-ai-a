/**
 * A draft for a person on the team speaks as that person (1.0.50): never as the AI assistant, and never about the
 * search behind it. The model is told so; what still slips through is found here, the draft is written again once,
 * and the sentences that still say it are left out.
 */

/** Words for the assistant itself in the languages the server speaks, after "I am" / "as". */
const AI_WORDS = [
  "assistente(?!\\s+social[ei])(?: virtuale| digitale)?", "intelligenza artificiale", "chatbot", "bot", "IA", "AI",
  "(?:virtual |digital |AI )?assistant", "artificial intelligence", "language model",
  "(?:virtuelle[rn]? |digitale[rn]? )?Assistent(?:in)?", "KI", "künstliche Intelligenz",
  "assistant(?:e)? (?:virtuel(?:le)?|numérique)", "intelligence artificielle",
  "asistente(?: virtual)?", "inteligencia artificial", "assistente virtual", "inteligência artificial",
];
const ARTICLE = "(?:(?:l['’]\\s*|un['’]?\\s*|una\\s+|il\\s+|lo\\s+|an?\\s+|the\\s+|your\\s+|der\\s+|die\\s+|ein(?:e)?\\s+|le\\s+|la\\s+|el\\s+|o\\s+|a\\s+|um\\s+|uma\\s+)?)";
const SELF = [
  // it, en, de, fr, es, pt: "I am (the) assistant", "as an assistant", "I'm an AI".
  `\\b(?:sono|io sono|mi chiamo|qui è|in quanto|come|I am|I'm|I’m|as|ich bin|als|je suis|en tant qu['’]|soy|como|sou|como)\\s+${ARTICLE}(?:${AI_WORDS.join("|")})\\b`,
  // zh: 我是…助手 / 作为…助手 / 我是人工智能
  "(?:我是|作为|身为)[^。！？\\n]{0,12}(?:助手|助理|机器人|人工智能|AI|智能客服)",
  // ja: 私は…アシスタント / AIです
  "(?:私は|わたしは)[^。！？\\n]{0,12}(?:アシスタント|AI|人工知能|ボット)",
];

/** Lines about the search instead of the answer: "there are no sources", "the documents do not say". */
const NO_SOURCES = [
  "\\bnon (?:ci sono|ho trovato|trovo|risultano|dispongo di)[^.!?\\n]{0,40}\\b(?:fonti|documenti|informazioni)\\b",
  "\\b(?:nelle|dalle) (?:fonti|documentazione|documenti)\\b",
  "\\b(?:there are no|I (?:could not|couldn't|can't|cannot) find (?:any )?|no) (?:sources|documents)\\b",
  "\\b(?:the|my) (?:sources|documents) (?:do not|don't)\\b",
  "没有(?:找到)?(?:相关)?(?:来源|资料|文档)",
  "\\bkeine (?:Quellen|Dokumente)\\b", "\\baucune (?:source|document)\\b", "\\bno (?:hay|encuentro) (?:fuentes|documentos)\\b", "\\bnão (?:há|encontrei) (?:fontes|documentos)\\b",
];

/**
 * A sentence with the spaces after it: it ends at . ! ? followed by a space or the end of the line (so addresses such as
 * example.com and numbers such as 3.5 stay whole), or at 。！？.
 */
const SENTENCE = /(?:[^.!?。！？]|[.!?](?!\s|$))+(?:[.!?]+(?=\s|$)|[。！？]+)?\s*|[.!?。！？]+\s*/gu;

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** What a draft must not say, for the assistant called `name`. */
export function voicePatterns(name: string | null | undefined): { self: RegExp; noSources: RegExp } {
  const own = name?.trim() ? [`\\b(?:sono|io sono|mi chiamo|I am|I'm|I’m|ich bin|je suis|soy|sou)\\s+${escape(name.trim())}\\b`, `我是\\s*${escape(name.trim())}`] : [];
  return { self: new RegExp([...SELF, ...own].join("|"), "iu"), noSources: new RegExp(NO_SOURCES.join("|"), "iu") };
}

/** What is wrong with a draft's voice: it speaks as the assistant, or about missing sources. */
export function voiceProblems(draft: string, name: string | null | undefined): ("speaks_as_ai" | "mentions_sources")[] {
  const p = voicePatterns(name);
  const out: ("speaks_as_ai" | "mentions_sources")[] = [];
  if (p.self.test(draft)) out.push("speaks_as_ai");
  if (p.noSources.test(draft)) out.push("mentions_sources");
  return out;
}

/** The draft without the sentences that speak as the assistant or about the sources; empty when nothing else is left. */
export function withoutWrongVoice(draft: string, name: string | null | undefined): string {
  const p = voicePatterns(name);
  const kept = draft
    .split(/\n/)
    .map((line) =>
      (line.match(SENTENCE) ?? [])
        .filter((s) => s.trim() && !p.self.test(s) && !p.noSources.test(s))
        .join("")
        .trim(),
    );
  return kept.join("\n").replace(/\n{3,}/g, "\n\n").trim();
}
