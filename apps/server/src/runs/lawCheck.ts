/**
 * The answer check for law texts (1.0.54, «a wrong law cited with confidence is worse than none»). With law texts on,
 * every act and article an answer names must be one the run read (read_law_article), one the organisation's own sources
 * name, one an official website's page it cites names, or one an article read refers to, repeated as that article says
 * it (not what the other article provides); every number, deadline or amount of a sentence that relies on a law must be
 * in the passages its references match (in what it cites only when it names no law). A
 * sentence that fails goes, whole (the claim, not only its reference), with the list it introduces; the answer then
 * says, in the visitor's language, that the law's text was not found, with the link of an article that was read.
 * The check proves that the words were read, not that the law is the right one for the question: the chosen articles
 * and the tool's description steer that.
 */
import type { LawProvider, LawReference } from "../knowledge/lawTexts.js";
import { LANGUAGES, messages } from "../i18n/messages.js";
import type { SourcePassage } from "../models/types.js";

/** A part of the answer as checked: a sentence (or a list item) and the space after it. */
interface Unit {
  text: string;
  after: string;
  /** Starts a line that is a list item («- …», «1. …»). */
  item: boolean;
}

const LIST_MARKER = /^\s*(?:[-*•]|\d{1,2}[.)])\s+/;
/** The unit a line leads into unit `i` from: the line above it, or above its list, when that line ends with no . ! ? ;. */
function leadOf(units: Unit[], i: number): number {
  const first = (k: number) => k === 0 || units[k - 1]!.after.includes("\n");
  if (i === 0 || !first(i)) return -1;
  let k = i - 1;
  if (units[i]!.item)
    for (;;) {
      let s = k;
      while (!first(s)) s--;
      if (!units[s]!.item) break;
      if (s === 0) return -1;
      k = s - 1;
    }
  return !units[k]!.text.trim() || /[.!?;]["»”)\]*]*\s*$/.test(units[k]!.text) ? -1 : k;
}
/** Splits the answer into sentences and list items, keeping everything between them so it can be put back. */
export function answerUnits(text: string): Unit[] {
  const units: Unit[] = [];
  const lines = text.split(/(\n+)/);
  for (let i = 0; i < lines.length; i += 2) {
    const line = lines[i] ?? "";
    const gap = lines[i + 1] ?? "";
    // A list item's marker («- », «1. ») stays with its first sentence: «1.» is not a sentence.
    const marker = /^\s*(?:[-*•]|\d{1,2}[.)])\s+/.exec(line)?.[0] ?? "";
    const item = !!marker;
    // A sentence ends at . ! ? followed by a space and a capital, a quote or a bracket (not «art. 3», «n. 241», «D.Lgs. 33»).
    const parts = line.slice(marker.length).split(/(?<=[.!?])(\s+)(?=[A-ZÀ-ÖØ-Þ«"“(*\[])/);
    parts[0] = marker + (parts[0] ?? "");
    for (let j = 0; j < parts.length; j += 2) {
      const last = j + 2 >= parts.length;
      units.push({ text: parts[j] ?? "", after: last ? gap : (parts[j + 1] ?? " "), item: item && j === 0 });
    }
  }
  return units;
}

// Italian number words up to a few thousand, as law texts write deadlines («entro trenta giorni»).
const UNITS = ["zero", "uno", "due", "tre", "quattro", "cinque", "sei", "sette", "otto", "nove"];
const TEENS = ["dieci", "undici", "dodici", "tredici", "quattordici", "quindici", "sedici", "diciassette", "diciotto", "diciannove"];
const TENS = ["", "", "venti", "trenta", "quaranta", "cinquanta", "sessanta", "settanta", "ottanta", "novanta"];
function italianWords(n: number): string[] {
  if (n < 10) return [UNITS[n]!];
  if (n < 20) return [TEENS[n - 10]!];
  if (n < 100) {
    const t = TENS[Math.floor(n / 10)]!;
    const u = n % 10;
    if (!u) return [t];
    return u === 1 || u === 8 ? [t.slice(0, -1) + UNITS[u]] : [t + UNITS[u]];
  }
  if (n < 1000) {
    const h = Math.floor(n / 100) === 1 ? "cento" : UNITS[Math.floor(n / 100)] + "cento";
    const r = n % 100;
    if (!r) return [h];
    return italianWords(r).flatMap((w) => (w.startsWith("o") ? [h + w, h.slice(0, -1) + w] : [h + w]));
  }
  const th = Math.floor(n / 1000);
  const head = th === 1 ? "mille" : `${UNITS[th]}mila`;
  const r = n % 1000;
  return r ? italianWords(r).map((w) => head + w) : [head];
}
const NUMBER_WORDS = new Map<string, number>([["un", 1], ["una", 1], ["mezzo", 0.5]]);
for (let n = 0; n <= 3000; n++) for (const w of italianWords(n)) NUMBER_WORDS.set(w, n);

/** Number words that are also other words («sei» you are, «un» a, «mezzo» means): claims only in digits. */
const AMBIGUOUS_WORDS = new Set(["un", "una", "uno", "sei", "mezzo", "zero"]);
const fold = (s: string) => s.toLowerCase().normalize("NFD").replace(/\p{M}+/gu, "");

/** A number as compared: «1.000» and «1000» alike, «16,79» as 16.79, «1°» as 1. */
function numberKey(raw: string): string {
  let s = raw.replace(/°/g, "");
  if (/^\d{1,3}(?:\.\d{3})+(?:,\d+)?$/.test(s)) s = s.replace(/\./g, "");
  s = s.replace(",", ".");
  const v = Number(s);
  return Number.isFinite(v) ? String(v) : raw;
}

/** The text with addresses blanked, at the same length: an address is neither a reference («…~art43») nor a number
 * («!vig=2026-12-17», «www1.interno.gov.it»). */
function withoutLinks(text: string): string {
  return text
    .replace(/https?:\/\/[^\s()[\]]+/g, (m) => " ".repeat(m.length))
    .replace(/\b(?:[a-z0-9-]+\.)+(?:it|eu|com|org|net|gov|int|info|edu|io)\b(?:\/[^\s()[\]]*)?/gi, (m) => " ".repeat(m.length));
}

/** The last words of the server's «taken from <site>» line before the site, in every language («l'ho presa dal sito»). */
const SITE_LEADS = LANGUAGES.map((l) => fold(messages(l).officialNotOnSite.split("{source}")[0]!).trim().split(/\s+/).slice(-3).join(" ")).filter(Boolean);
const apostrophes = (s: string) => s.replace(/[’‘`]/g, "'");
/** Whether a part of the answer is the «taken from <site>» line: it names the site in the server's words, or says nothing
 * but the site and its links («Fonte: [normattiva.it](…)»). A sentence next to a link («hai sessanta giorni ([fonte](…))»)
 * or a pointer to the site («puoi leggerlo su [normattiva.it](…)») is not: it is judged as law. */
function attributionLine(unit: string, site: string): boolean {
  const u = apostrophes(fold(unit));
  if (!u.includes(site)) return false;
  if (SITE_LEADS.some((l) => u.includes(apostrophes(l)))) return true;
  const rest = u.replace(/\[[^\]]*\]\([^)]*\)/g, " ").replace(/https?:\/\/\S+/g, " ").split(site).join(" ").replace(/[^\p{L}\d]+/gu, " ").trim();
  return !rest || /^(?:fonte|fonti|source|sources|testo|text)$/.test(rest);
}

/** Words that link, attribute or point, not what a sentence says: they are left out when it is compared with a passage. */
const LINK_WORDS = new Set(
  (
    "della delle dello degli dalla dalle dallo dagli nella nelle nello negli sulla sulle sullo sugli alla alle allo agli dall dell nell sull coll quell " +
    "anche come solo soltanto quando quindi cioe ovvero oppure invece pertanto dunque inoltre infatti tuttavia pero perche poiche mentre dove " +
    "essere sono siano sara saranno stato stata puoi possono deve devono devi viene vengono hanno avere questo questa questi queste quello quella " +
    "quelli quelle ogni tutti tutte tutto altro altri altre loro tale tali quale quali presente medesimo medesima stesso stessa stessi legge leggi " +
    "decreto decreti articolo articoli comma commi lettera lettere testo norma norme normativa previsto previsti prevista previste stabilito stabiliti " +
    "stabilita stabilite indicato indicati indicata indicate disposto disposta disposti richiama richiamato richiamati rinvia rinvio rimanda menziona " +
    "citato citati secondo sensi base letto letta trovato trovata potuto riuscito riuscita normattiva sito presso salvo fatto fatta seguito seguenti " +
    "relativo relativa relativi relative riferimento qualora purche nonche affinche circa oltre senza entro dopo prima durante sempre ancora molto modo parte"
  ).split(" "),
);
/** Verbs that say what an act provides («l'art. 46 consente …»). */
const PROVIDES =
  "prevede|prevedono|stabilisce|stabiliscono|dispone|dispongono|consente|consentono|permette|permettono|vieta|vietano|impone|impongono|elenca|elencano|disciplina|disciplinano|regola|regolano|indica|indicano|precisa|specifica|definisce|definiscono|chiarisce|esclude|escludono|ammette|riguarda|riguardano|contempla|individua|fissa|fissano|obbliga|attribuisce|afferma|dice|garantisce|tutela|richiede|limita|prescrive|sancisce|riconosce|assegna|determina|introduce";
for (const v of PROVIDES.split("|")) LINK_WORDS.add(v);
/**
 * Words that turn or narrow what a sentence says («non è mai ammesso», «senza motivazione», «solo per i residenti»),
 * short or linking words the stems leave out: a sentence on an article not read keeps each only when the line of the
 * article read that makes the reference says it too. Words of one meaning count as one («salvo», «tranne», «ad
 * eccezione di»); «non» that says what was not read («che non ho letto») is no part of the claim.
 */
const QUALIFIER_CLASSES: [RegExp, string][] = [
  [/^(?:solo|soltanto|solamente|unicamente|esclusivamente)$/, "only"],
  [/^(?:salv[oaie]|tranne|eccett[oaie]|eccettuat[oaie]|esclus[oaie]|eccezion[ei])$/, "except"],
  [/^nessun[oa]?$/, "nessun"],
  [/^(?:niente|nulla)$/, "niente"],
  [/^(?:gratuit[oaie]|gratuitamente|gratis)$/, "free"],
  [/^(?:oneros[oaie]|apagamento)$/, "paid"],
  [/^(?:non|mai|né|senza|entro|oltre|dopo|prima|sempre|anche|fuori|chiunque|qualsiasi|qualunque)$/, ""],
];
/**
 * What may, must or must not be done, whatever the words («può», «è ammesso», «è consentito» alike), and what is left to
 * whoever does it («facoltativo»: neither a duty nor only a permission).
 */
const DEONTIC_CLASSES: [RegExp, "may" | "must" | "forbid" | "optional"][] = [
  [/^(?:può|puo|possono|potrà|potra|potranno|ammess[oaie]|ammette|ammettono|consentit[oaie]|consente|consentono|permess[oaie]|permette|permettono|facoltà|facolta|lecit[oaie])$/, "may"],
  [/^(?:deve|devono|debbono|devi|dovrà|dovra|dovranno|obblig\p{L}*|occorre|occorrono|bisogna|dovere|doveri)$/u, "must"],
  [/^(?:vietat[oaie]|vieta|vietano|divieto|divieti|proibit[oaie]|proibisce|proibiscono)$/, "forbid"],
  [/^facoltativ(?:[oaie]|amente)$/, "optional"],
];
/** Modal verbs: what they say is of the verb that follows («deve rifiutare», «può essere rifiutato»). */
const MODALS = /^(?:può|puo|possono|potrà|potra|potranno|deve|devono|debbono|devi|dovrà|dovra|dovranno)$/;
/** Words between «non» and what it turns («non è mai ammesso», «non si può»). */
const NEGATION_GAP = /^(?:è|e|sono|si|mai|gli|lo|la|le|li|ne|ci|vi|essere|stat[oaie])$/;
/** Where a sentence or a line starts another clause: its punctuation, or «e», «ma» … before a verb («… e debbono essere motivati»). */
const CLAUSE_BREAK = /[.;:!?](?:\s|$)|,?\s+(?:e|ed|ma|mentre|oppure|però|pero)\s+(?=(?:non\s+)?(?:debb|dev|poss|può|puo|pot|dovr|è|sono|va|vanno|vien|veng|rest)\p{L}*)/u;
const NOT_READ = /\b(?:che\s+)?non\s+(?:l['’]\s*)?(?:ho|abbiamo|è\s+stat[oa]|sono\s+(?:stat[oa]|riuscit[oa])|si\s+è\s+potut[oa])\s+(?:potuto\s+|riuscit[oa]\s+a\s+)?(?:legger\p{L}*|lett[oa]|trovat[oa]|trovar\p{L}*|consultat[oa]|consultar\p{L}*|verificat[oa]|verificar\p{L}*)/giu;
const deonticOf = (w: string) => DEONTIC_CLASSES.find(([re]) => re.test(w))?.[1] ?? null;
/** «è necessario», «è possibile», «è tenuto a»: what may or must be done only after «è», «sono» («i documenti necessari» says neither). */
const deonticAt = (ws: string[], j: number) => {
  const own = deonticOf(ws[j]!);
  if (own || !/^(?:è|e|sono|risulta|risultano)$/.test(ws[j - 1] ?? "")) return own;
  if (/^possibil[ei]$/.test(ws[j]!)) return "may";
  if (/^necessari[oaie]$/.test(ws[j]!) || (/^tenut[oaie]$/.test(ws[j]!) && /^(?:a|ad)$/.test(ws[j + 1] ?? ""))) return "must";
  return null;
};
/** Object pronouns, alone or joined («glielo», «gliene», «se ne»): what they stand for is not named. */
const PRONOUN = "lo|la|li|le|ne|gli|(?:glie|me|te|se|ce|ve)(?:lo|la|li|le|ne)";
const PRONOUN_BEFORE = new RegExp(`^(?:${PRONOUN}|l)$`);
/** An infinitive with its object pronoun («limitarlo», «delegarglielo», «rifiutargli»). */
const CLITIC_INFINITIVE = new RegExp(`^\\p{L}{2,}r(?:${PRONOUN})$`, "u");
const GOES = /^(?:va|vanno|andrà|andra|andranno)$/;
/** Verbs that permit, oblige or ban, which an object pronoun may go before («lo può differire», «lo consente»). */
const DEONTIC_VERB = /^(?:può|puo|possono|potrà|potra|potranno|deve|devono|debbono|devi|dovrà|dovra|dovranno|consente|consentono|permette|permettono|ammette|ammettono|vieta|vietano|proibisce|proibiscono|obbliga|obbligano)$/;
/**
 * The participle each «va»/«vanno» of a text governs, in order: the next word past adverbs («va sempre presentata») or
 * past one insert between commas («va, a pena di inammissibilità e decadenza, presentata»); null when that word is no
 * participle («va avanti fino alla decisione motivata», «va presso l'ufficio»): not known whether it is a duty.
 */
const goesTo = (t: string): (string | null)[] => {
  const toks = apostrophes(t.toLowerCase()).match(/\p{L}+|[,.;:!?]/gu) ?? [];
  const out: (string | null)[] = [];
  for (let i = 0; i < toks.length; i++) {
    if (!GOES.test(toks[i]!)) continue;
    // Past adverbs and «tutto» («va tutta allegata»).
    const skip = (k: number) => {
      while (k < toks.length && (ADVERB.test(toks[k]!) || /^tutt[oaie]$/.test(toks[k]!))) k++;
      return k;
    };
    let k = skip(i + 1);
    if (toks[k] === ",") {
      let e = k + 1;
      while (e < toks.length && e <= k + 16 && !/^[,.;:!?]$/.test(toks[e]!)) e++;
      k = toks[e] === "," ? skip(e + 1) : toks.length;
    }
    const w = toks[k] ?? "";
    out.push(PARTICIPLE.test(w) && !NOT_PARTICIPLE.test(w) ? w : null);
  }
  return out;
};
const qualifierWords = (t: string) =>
  apostrophes(t.toLowerCase())
    .replace(NOT_READ, " ")
    .replace(/\bin\s+(?:ogni|qualsiasi|qualunque)\s+caso\b/gu, " sempre ")
    .replace(/\ba\s+pagamento\b/gu, " apagamento ")
    .split(/[^\p{L}]+/u)
    .filter(Boolean);
/** A word a modal governs, as compared: the first that says something («essere», «anche» and the like say nothing). */
const governedAt = (words: string[], from: number): number => {
  for (let j = from; j < words.length; j++) {
    const f = fold(words[j]!);
    if (f.length >= 4 && !LINK_WORDS.has(f) && !deonticOf(words[j]!)) return j;
  }
  return -1;
};
/** Articles that start a noun phrase; after a preposition one starts a complement («del rifiuto», «per il Comune»). */
const ARTICLES = new Set(["il", "lo", "la", "i", "gli", "le", "l", "un", "uno", "una"]);
const PREPOSITIONS = new Set(["di", "a", "ad", "da", "in", "con", "su", "per", "tra", "fra", "secondo", "dopo", "prima", "oltre", "entro", "verso", "contro", "senza", "presso", "fino", "tramite", "mediante", "nonostante", "durante", "circa", "riguardo", "malgrado", "sotto", "sopra", "avverso", "attraverso", "sino"]);
/** A complement after a noun («dell'accesso», «ai documenti», «di accesso»). */
const COMPLEMENT = /^(?:di|d|(?:de|a|da|ne|su)(?:l|llo|lla|i|gli|lle|ll))$/;
/** A verb right before an article: the noun phrase after it is its object («chi ha ricevuto il rifiuto»), no subject. */
const VERB_BEFORE = /^(?:ha|hanno|ho|abbiamo|avete|è|sono|era|erano|sia|siano|\p{L}+(?:at|it|ut)[oaie]|\p{L}+(?:are|ere|ire))$/u;
/** A past participle, regular or not («presentata», «trasmessa», «resa», «richiesti», «fatto»). */
const PARTICIPLE = /^\p{L}+(?:at|it|ut|ss|s|st|tt)[oaie]$/u;
const NOT_PARTICIPLE = /^(?:spess[oaie]|adesso|stess[oaie]|presto|cosa|cose|casa|case|presso|quest[oaie]|giust[oaie])$/;
/** Words between «va» and its participle, or a modal's «essere» and its participle («va sempre presentata»). */
const ADVERB = /^(?:sempre|comunque|inoltre|anche|solo|soltanto|poi|quindi|pure|\p{L}+mente)$/u;
const INFINITIVE = /^\p{L}+(?:are|ere|ire|rre)(?:lo|la|li|le|ne|si|gli)?$/u;
/** Words that join noun phrases («il rifiuto e il differimento», «il ricorso nonché il rifiuto», «il ricorso, come il rifiuto,»). */
const JOIN = /^(?:e|ed|o|od|oppure|ovvero|nonché|nonche|come|né|sia)$/;
/** Words between what a word permits, obliges or bans and that word («l'accesso non è mai ammesso», «il Comune lo consente»). */
const SUBJECT_GAP = /^(?:è|e|sono|viene|vengono|venga|vengano|risulta|risultano|resta|restano|rimane|rimangono|sia|siano|essere|stat[oaie]|sempre|mai|non|anche|solo|comunque|pure|si|lo|la|li|le|gli|ne|ci)$/;
/** Words that end its subject, going back («… che l'accesso è consentito»). */
const SUBJECT_STOP = /^(?:che|quando|se|perché|perche|poiché|poiche|dove|mentre|ma|qualora|purché|purche|affinché|affinche)$/;
const OBJECT_GAP = /^(?:di|a|ad|anche|sempre|solo|soltanto|comunque|essere|stat[oaie])$/;
const headStem = (w: string | undefined): string | null => {
  const f = w ? fold(w) : "";
  return f.length >= 4 && !LINK_WORDS.has(f) && !deonticOf(w!) ? f.slice(0, 5) : null;
};
const leadArticle = (ws: string[], j: number) => ARTICLES.has(ws[j] ?? "") && !(j > 0 && PREPOSITIONS.has(ws[j - 1]!));
/** Where the head of a noun phrase that ends at `end` is: «il differimento», «il rifiuto dell'accesso»; else -1. */
const headEndingAt = (ws: string[], end: number): number => {
  if (end >= 1 && leadArticle(ws, end - 1)) return end;
  if (end >= 3 && COMPLEMENT.test(ws[end - 1]!) && leadArticle(ws, end - 3)) return end - 2;
  return -1;
};
/**
 * The subject of a word that permits, obliges or bans (`ws[k]`): the heads of the nearest noun phrase before it and of
 * those joined to it («il rifiuto, il differimento e la limitazione dell'accesso sono ammessi»: rifiuto, differimento,
 * limitazione; never «accesso», a complement, nor «il rifiuto» of «il rifiuto va motivato e l'accesso è consentito»), as
 * stems. None when it is not found whole: no noun phrase, a word that is no head, an object («chi ha ricevuto il
 * rifiuto è ammesso»).
 */
/** Where the noun phrase nearest before `ws[k]` in its clause starts, past the words between; -1 when there is none. */
function nounBefore(ws: string[], k: number): number {
  let i = k - 1;
  while (i >= 0 && SUBJECT_GAP.test(ws[i]!)) i--;
  for (let j = i - 1; j >= 0 && !SUBJECT_STOP.test(ws[j]!); j--) if (leadArticle(ws, j)) return j;
  return -1;
}
function subjectAt(ws: string[], k: number, of?: Map<string, string>): string[] {
  let s = nounBefore(ws, k);
  if (s < 0) return [];
  const heads = [headStem(ws[s + 1])];
  const comps = [COMPLEMENT.test(ws[s + 2] ?? "") ? headStem(ws[s + 3]) : null];
  for (;;) {
    const end = JOIN.test(ws[s - 1] ?? "") ? s - 2 : s - 1;
    const h = end >= 0 ? headEndingAt(ws, end) : -1;
    if (h < 0) break;
    heads.push(headStem(ws[h]));
    comps.push(h === end - 2 ? headStem(ws[end]) : null);
    s = h - 1;
  }
  if (s > 0 && VERB_BEFORE.test(ws[s - 1]!)) return [];
  // Inside a relative clause («chi riceve il rifiuto è ammesso»): its object, no subject; «di cui all'art.» names one.
  // Another noun phrase earlier in the clause, up to a verb («il ricorso, così come il rifiuto, è ammesso»): not sure
  // which is the subject, none.
  let verb = false;
  for (let j = s - 1; j >= 0 && !SUBJECT_STOP.test(ws[j]!); j--) {
    if (/^(?:chi|quale|quali)$/.test(ws[j]!) || (ws[j] === "cui" && !(ws[j - 1] === "di" && /^(?:a|al|all|allo|alla|ai|agli|alle)$/.test(ws[j + 1] ?? "")))) return [];
    verb ||= VERB_BEFORE.test(ws[j]!) || !!deonticOf(ws[j]!);
    if (!verb && leadArticle(ws, j)) return [];
  }
  if (!heads.every((h) => h)) return [];
  // «il rifiuto, il differimento e la limitazione dell'accesso»: the last one's complement is of each with none.
  if (of) heads.forEach((h, n) => (comps[n] ?? comps[0]) && of.set(h!, (comps[n] ?? comps[0])!));
  return heads as string[];
}
/**
 * What follows such a word, as stems: a verb («è obbligatorio presentare») or noun phrases joined («è vietato il
 * rifiuto», «sono consentiti il rifiuto e l'accesso»); with `bare`, also a noun with no article («è ammesso ricorso»).
 * Each one's complement goes in `of` («il rifiuto dell'accesso»: accesso).
 */
function objectAt(ws: string[], k: number, bare = false, of?: Map<string, string>): string[] {
  let j = k + 1;
  while (j < ws.length && OBJECT_GAP.test(ws[j]!)) j++;
  if (j < ws.length && INFINITIVE.test(ws[j]!)) {
    const h = headStem(ws[j]);
    return h ? [h] : [];
  }
  const heads: string[] = [];
  const comps: (string | null)[] = [];
  while (j < ws.length && ARTICLES.has(ws[j]!)) {
    const h = headStem(ws[j + 1]);
    if (!h) return [];
    heads.push(h);
    j += 2;
    comps.push(COMPLEMENT.test(ws[j] ?? "") ? headStem(ws[j + 1]) : null);
    if (COMPLEMENT.test(ws[j] ?? "")) j += 2;
    if (JOIN.test(ws[j] ?? "")) j++;
  }
  if (!heads.length && bare) {
    while (j < ws.length && ADVERB.test(ws[j]!)) j++;
    const w = ws[j] ?? "";
    const h = PREPOSITIONS.has(w) || COMPLEMENT.test(w) || SUBJECT_STOP.test(w) || JOIN.test(w) || VERB_BEFORE.test(w) || deonticOf(w) ? null : headStem(w);
    if (!h) return [];
    heads.push(h);
    comps.push(COMPLEMENT.test(ws[j + 1] ?? "") ? headStem(ws[j + 2]) : null);
  }
  const last = comps[comps.length - 1];
  if (of) heads.forEach((h, n) => (comps[n] ?? last) && of.set(h, (comps[n] ?? last)!));
  return heads;
}
/**
 * The words of a text that turn or narrow what it says: the qualifiers (`words`, each word's class or the word), and
 * what may, must or must not be done (`deontic`), with the verb a modal governs («deve rifiutare»: must, «rifiu»).
 * «non» before what may be done is what must not («non può», «non è ammesso»), before what must not be done it is what
 * may, and before a modal of duty it is what must not («non deve»).
 */
/**
 * One word that permits, obliges or bans: its class; the verb a modal governs; whether that verb is passive («deve
 * essere motivato»: then the subject is what it is said of); the subject; and what it is said of (`heads`): for a modal
 * active verb none but the verb, for a passive one its subject, otherwise its subject and what follows it.
 */
type Deontic = {
  cls: string;
  verb: string | null;
  passive: boolean;
  subject: string[];
  heads: string[];
  /** An active modal's verbs («può rifiutare o limitare»: rifiu, limit) and what they govern («l'accesso»). */
  verbs: string[];
  object: string[];
  /** Each head's complement («il rifiuto dell'accesso»: rifiu → acces). */
  of: Map<string, string>;
  /** What it is said of is a pronoun with no object named («può limitarlo», «lo può differire», «lo consente»): not known. */
  unresolved: boolean;
  /** No noun phrase before it in its clause: it may take the subject of the clause or word before. */
  orphan: boolean;
};
function turnsIn(t: string): { words: Set<string>; deontic: Deontic[] } {
  const words = new Set<string>();
  const deontic: Deontic[] = [];
  const ws = qualifierWords(t);
  const goesList = goesTo(t);
  let nth = 0;
  for (let i = 0; i < ws.length; i++) {
    const w = ws[i]!;
    // «va presentata», «va, di norma, presentata»: a duty, as «deve essere presentata»; a «va» whose participle is not
    // found is a modal not known (`unknown`): nothing it says backs what may or must be done.
    let p = -1;
    if (GOES.test(w)) {
      const to = goesList[nth++] ?? null;
      p = to ? ws.indexOf(to, i + 1) : -1;
      if (p < 0) {
        words.add("unknown");
        continue;
      }
    }
    const goes = p >= 0;
    let cls = goes ? "must" : deonticAt(ws, i);
    let at = i;
    if (w === "non") {
      let j = i + 1;
      while (j < ws.length && NEGATION_GAP.test(ws[j]!)) j++;
      const next = j < ws.length ? deonticAt(ws, j) : null;
      // «non deve» bans, «non è obbligatorio» leaves it optional, «non è facoltativo» makes it a duty.
      const turned =
        next === "may" ? "forbid" : next === "forbid" ? "may" : next === "must" ? (MODALS.test(ws[j]!) ? "forbid" : "optional") : next === "optional" ? "must" : null;
      if (turned) {
        cls = turned;
        at = j;
        i = j;
      }
    }
    if (cls) {
      words.add(cls);
      // «è possibile rifiutare», «ha l'obbligo di motivare», «è tenuto a motivare»: as «può rifiutare», «deve motivare».
      let like = -1;
      if (!goes && !MODALS.test(ws[at]!)) {
        let j = at + 1;
        if (/^(?:a|ad|di|d)$/.test(ws[j] ?? "")) j++;
        if (INFINITIVE.test(ws[j] ?? "") || CLITIC_INFINITIVE.test(ws[j] ?? "")) like = j;
      }
      const modal = goes || MODALS.test(ws[at]!) || like >= 0;
      let g = like >= 0 ? like : at + 1;
      while (g < ws.length && /^(?:non|anche|sempre|solo|comunque)$/.test(ws[g]!)) g++;
      const passive = goes || (modal && /^(?:essere|venire)$/.test(ws[g] ?? ""));
      // Its participle: «va trasmessa», «può essere differito»; the subject may follow it («può essere differito il rifiuto»).
      let part = goes ? p : g + 1;
      if (!goes) while (part < ws.length && ADVERB.test(ws[part]!)) part++;
      const of = new Map<string, string>();
      const before = subjectAt(ws, at, of);
      const subject = passive && !before.length ? objectAt(ws, part, true, of) : before;
      let v = goes ? p : modal ? governedAt(ws, like >= 0 ? like : at + 1) : -1;
      const first = v;
      const verb = v >= 0 ? headStem(ws[v]) : null;
      const verbs = verb ? [verb] : [];
      let object: string[] = [];
      let unresolved = DEONTIC_VERB.test(ws[at]!) && PRONOUN_BEFORE.test(ws[at - 1] ?? "");
      // Every pronoun but a plain «gli» stands for the object or part of it, and a noun phrase after the verb may be its
      // subject («lo può convocare il richiedente», «ne può convocare il richiedente»): it stays unknown. Only «gli
      // può rifiutare l'accesso», «può rifiutargli l'accesso» leave the object to the noun phrase right after the verb.
      let direct = unresolved && ws[at - 1] !== "gli";
      if (modal && !passive && verb) {
        unresolved ||= CLITIC_INFINITIVE.test(ws[v]!);
        direct ||= CLITIC_INFINITIVE.test(ws[v]!) && !/rgli$/.test(ws[v]!);
        // «può rifiutare o limitare l'accesso»: both verbs, one object; «può limitare, nei casi previsti, il rifiuto»: the
        // first noun phrase on in the clause.
        for (; JOIN.test(ws[v + 1] ?? "") && INFINITIVE.test(ws[v + 2] ?? ""); v += 2) {
          verbs.push(headStem(ws[v + 2]) ?? "");
          unresolved ||= CLITIC_INFINITIVE.test(ws[v + 2]!);
        }
        object = objectAt(ws, v, true);
        for (let j = v + 1; !object.length && j < ws.length && !SUBJECT_STOP.test(ws[j]!); j++) if (leadArticle(ws, j)) object = objectAt(ws, j - 1);
        // With its object named right after its own verb («gli può rifiutare l'accesso», «può rifiutarlo, l'accesso»), a
        // pronoun leaves nothing unknown; never past «come», «e», «pure» …, nor with a second verb («lo può differire o
        // limitare l'accesso»: the pronoun is the first one's).
        if (!direct && ARTICLES.has(ws[first + 1] ?? "") && objectAt(ws, first).length) unresolved = false;
      }
      const heads = modal ? (passive ? subject : []) : [...subject, ...objectAt(ws, at, !before.length, of)];
      deontic.push({ cls, verb, passive, subject, heads, verbs, object, of, unresolved, orphan: nounBefore(ws, at) < 0 });
      continue;
    }
    const c = QUALIFIER_CLASSES.find(([re]) => re.test(w));
    if (c) words.add(c[1] || w);
  }
  return { words, deontic };
}
type Turns = ReturnType<typeof turnsIn> & { clauses: string[] };
/** The periods of references («art. 25», «D.P.R. 445/2000», «L. 241/1990», «lett. b») end no clause. */
const REFERENCE_DOTS = /(?<![\p{L}.])(?:artt?|co|c|nn?|lett|l|cfr|ecc|d\.\s?p\.\s?c\.\s?m|d\.\s?p\.\s?r|d\.\s?lgs|d\.\s?m|d\.\s?l|dpr|dlgs)\./giu;
const clausesOf = (t: string) => t.replace(REFERENCE_DOTS, (m) => m.replace(/\./g, " ")).split(CLAUSE_BREAK);
const turnsOf = (unit: string): Turns => ({ ...turnsIn(unit), clauses: clausesOf(unit) });
/**
 * Whether a line says every word that turns or narrows a sentence (`unit`), and what may, must or must not be done of
 * the same thing, in one of its clauses: a modal active verb by the verb it governs and its object («Il Comune può
 * rifiutare l'accesso» on «Il rifiuto … dell'accesso sono ammessi»; not «può limitare il rifiuto», nor «deve rifiutare»
 * on «… e debbono essere motivati»); any other by what it is said of
 * (`Deontic.heads`), every one of them, as the line says it of them (a line's modal by its verb: «può essere differito»
 * permits the deferral, not access): «il rifiuto dell'accesso è consentito» on «Il rifiuto … dell'accesso sono ammessi»,
 * not «l'accesso è consentito», not «l'esame dei documenti deve essere motivato». A clause of the line with no subject
 * of its own has the one of the clause right before («… sono ammessi … e debbono essere motivati»). When the sentence's words show no
 * subject, nothing backs it. Whatever it cannot establish backs nothing: an object pronoun, a modal it does not read,
 * a line with no word for what may or must be done.
 */
/**
 * Each clause of a text with what it may, must or must not do, a clause with no subject taking the one of the clause
 * right before: its own (a word's, before it or after it: «è consentito il differimento»), else the noun phrase it
 * starts with («Il differimento è comunicato …»), else, when it has a word with no subject, the one it took.
 */
const clauseTurns = (text: string) => {
  let prev: string[] = [];
  return clausesOf(text).map((c) => {
    const t = turnsIn(c);
    // In the clause, the word right before passes its own on too («il rifiuto, che è ammesso, deve essere motivato»).
    let cur = prev;
    let own: string[] | null = null;
    const ds = t.deontic.map((x) => {
      if (x.subject.length || x.heads.length) cur = own = x.subject.length ? x.subject : x.heads;
      return x.subject.length || x.heads.length || (x.verb && !x.passive) || !x.orphan ? x : { ...x, subject: cur, heads: cur, of: new Map<string, string>() };
    });
    const ws = qualifierWords(c);
    const lead = leadArticle(ws, 0) ? headStem(ws[1]) : null;
    prev = own ?? (lead ? [lead] : t.deontic.length ? prev : []);
    return { turns: t.words, deontic: ds, stems: new Set(contentStems(c)) };
  });
};
const qualifiedAs = (unit: Turns, line: string) => {
  const own = turnsIn(line);
  if (![...unit.words].every((w) => own.words.has(w))) return false;
  if (!unit.deontic.length) return true;
  // Each word of the sentence with its own clause's subject, in order («il rifiuto è ammesso e il ricorso è consentito»).
  const mine = clauseTurns(unit.clauses.join(". ")).flatMap((c) => c.deontic);
  if (mine.length !== unit.deontic.length) return false;
  // What may or must be done of a pronoun, clause by clause, in the sentence or the line, or a modal not read in the
  // line: nothing backs it.
  const clauses = clauseTurns(line);
  if (mine.some((d) => d.unresolved) || own.words.has("unknown") || clauses.some((c) => c.deontic.some((d) => d.unresolved))) return false;
  return mine.every((m) => {
    // A modal active verb by the line's word of the same class with the same verb and the same object: «può rifiutare
    // l'accesso», «l'accesso può essere rifiutato», «il rifiuto dell'accesso è ammesso»; never «può limitare il rifiuto»
    // by «la limitazione dell'accesso». With no object found, nothing backs it.
    if (m.verb && !m.passive)
      return (
        m.object.length > 0 &&
        clauses.some((c) =>
          c.deontic.some((x) => {
            if (x.cls !== m.cls) return false;
            const theirs = x.verb ? (!x.verbs.includes(m.verb!) ? [] : x.passive ? x.subject : x.object) : x.heads.includes(m.verb!) ? [x.of.get(m.verb!) ?? ""] : [];
            return m.object.every((o) => theirs.includes(o));
          }),
        )
      );
    // A passive verb or any other word by what it is said of; with no subject found, nothing backs it.
    if (!m.heads.length) return false;
    return clauses.some((c) => {
      // A passive modal by a passive modal of the line with the same verb («deve essere motivato», «debbono essere
      // motivati»), never by the line's nouns («può essere differito» on «il differimento … sono ammessi»).
      const theirs = c.deontic
        .filter((x) => x.cls === m.cls && (!m.verb || (x.passive && x.verb === m.verb)))
        .flatMap((x) => (m.verb ? x.subject : x.verb ? [x.verb] : x.heads));
      return m.heads.every((h) => theirs.includes(h));
    });
  });
};

/** The stems (first five letters) of the words a text says, without the linking ones. */
function contentStems(t: string): string[] {
  return [...new Set(apostrophes(fold(t)).split(/[^\p{L}]+/u).filter((w) => w.length >= 4 && !LINK_WORDS.has(w)).map((w) => w.slice(0, 5)))];
}
/** A reference made as the source of what the sentence says: «secondo l'art. 46», «come previsto dall'art. 5-bis», «ai
 * sensi dell'», or «l'art. 46 consente …». «nei casi previsti dall'art. 24», «di cui all'art. 46» only name it. */
const ATTRIBUTED_BEFORE = /(?:\bsecondo|\bai\s+sensi|\bin\s+base|\ba\s+norma|\bin\s+forza|\bin\s+virtu|\bsulla\s+base|\bstando|\bcome|\bquanto)(?:\s+\p{L}+)?\s+(?:\p{L}+'\s*|\p{L}+\s+)?$/u;
const ATTRIBUTED_AFTER = new RegExp(String.raw`^\s*(?:\[\d+\]\s*)*(?:,[^,.;:]{0,60},\s*)?(?:\p{L}+\s+)?(?:${PROVIDES})\b`, "u");
function attributes(text: string, r: { start: number; end: number }): boolean {
  return ATTRIBUTED_BEFORE.test(apostrophes(fold(text.slice(Math.max(0, r.start - 60), r.start)))) || ATTRIBUTED_AFTER.test(fold(text.slice(r.end, r.end + 80)));
}

/** The numbers a text states, in digits or in (Italian) words. */
export function numbersIn(text: string): Set<string> {
  const out = new Set<string>();
  for (const m of text.matchAll(/\d+(?:[.,]\d+)*/g)) out.add(numberKey(m[0]));
  for (const m of fold(text).matchAll(/\p{L}+/gu)) {
    const n = NUMBER_WORDS.get(m[0]);
    if (n !== undefined) out.add(String(n));
  }
  return out;
}

/** A unit with what is not a claim of a number blanked out: references, citation marks, addresses, link targets, a list
 * item's number, and parts of references («comma 3», «lettera b)», «art. 5», «n. 241»). */
function numberText(unit: string, refs: LawReference[]): string {
  let t = unit;
  const blank = (a: number, b: number) => (t = t.slice(0, a) + " ".repeat(b - a) + t.slice(b));
  for (const r of refs) blank(r.start, r.end);
  return t
    .replace(/(?<=\])\([^)]*\)/g, (m) => " ".repeat(m.length))
    .replace(/https?:\/\/\S+/g, (m) => " ".repeat(m.length))
    .replace(/\[\d+\]/g, (m) => " ".repeat(m.length))
    .replace(/^\s*\d{1,2}[.)]\s/, (m) => " ".repeat(m.length))
    .replace(/\b(?:comm[ai]|co\.|art(?:icol[oi])?\.?|lettera|n\.)\s*\d+(?:[\s-]?(?:bis|ter|quater))?/gi, (m) => " ".repeat(m.length));
}

/** A unit after a number word: time, money, a share, a count of times («tre giorni», «cinque euro», «due volte»). */
const UNIT_AFTER = /^\s+(?:\p{L}+\s+)?(?:di\s+)?(?:second[io]|minut[io]|or[ae]|giorn[io]|settiman[ae]|mes[ei]|ann[io]|euro|centesim[io]|volt[ae]|per\s?cento)\b/u;
/** A fraction after a number word («due terzi», «tre quarti»). */
const FRACTION_AFTER = /^\s+(?:terz|quart|quint|sest|settim|ottav|non|decim)[io]\b/;
/** A definite article or an articulated preposition right before a number word («le due parti», «alle due parti», «i tre moduli»). */
const ARTICLE_BEFORE = /(?:^|[^\p{L}])(?:il|lo|la|i|gli|le|l'|(?:de|a|da|ne|su)(?:l|llo|lla|i|gli|lle)|col|coi)\s*$/u;
/** A quantity word before that article («entro i tre giorni», «fino ai due anni», «oltre le tre»). */
const QUANTITY_BEFORE = /(?:^|[^\p{L}])(?:entro|oltre|almeno|massimo|minimo|fino|non\s+piu|piu|meno|superiore|inferiore)(?:\s+(?:a|di))?\s+\p{L}+'?\s*$/u;

/**
 * The numbers of a blanked text, in digits and in words; never words that are also others («sei», «un», «mezzo»).
 * As claims (`claims`), a counting word from two to ten that names the things counted the way any sentence does («le
 * due parti», «alle due parti», «i tre moduli»: after a definite article) is none, when what it counts is named where
 * the sentence relies on (`named`, by its stem: «le due parti» on an article that speaks of «parti»); it is one before
 * a unit («nei tre giorni») or a fraction («dei due terzi»), after a quantity word («entro i tre giorni»), of what the
 * passages never name («i due testimoni previsti»), and anywhere else («servono due testimoni», «in tre rate», «al
 * massimo tre osservazioni»).
 */
function numbersOf(t: string, claims = false, named?: (stem: string) => boolean): string[] {
  const digits = [...t.matchAll(/\d+(?:[.,]\d+)*°?/g)].map((m) => numberKey(m[0]));
  const folded = apostrophes(fold(t));
  const words = [...folded.matchAll(/\p{L}+/gu)].filter((m) => !AMBIGUOUS_WORDS.has(m[0])).flatMap((m) => {
    const n = NUMBER_WORDS.get(m[0]);
    if (n === undefined) return [];
    if (claims && n >= 2 && n <= 10) {
      const before = folded.slice(Math.max(0, m.index - 40), m.index);
      const after = folded.slice(m.index + m[0].length);
      const noun = /^\s+(\p{L}+)/u.exec(after)?.[1];
      const counts = !named || (!!noun && named(noun.slice(0, 5)));
      if (counts && ARTICLE_BEFORE.test(before) && !QUANTITY_BEFORE.test(before) && !UNIT_AFTER.test(after) && !FRACTION_AFTER.test(after)) return [];
    }
    return [String(n)];
  });
  return [...digits, ...words];
}

/**
 * The numbers and months a passage states, read as an answer's claims are read: not the numbers of its commi («1. …»),
 * the references it makes, its update notes, nor «un»/«una»; of a law passage's title only the article's heading.
 * Otherwise «1» would be stated by every article, «2» by any article with a comma 2-bis, «30» by any that cites a
 * decree of 30 June.
 */
const statedCache = new WeakMap<SourcePassage, { numbers: Set<string>; months: Set<string> }>();
function statedIn(s: SourcePassage, references: LawProvider["references"]): { numbers: Set<string>; months: Set<string> } {
  const cached = statedCache.get(s);
  if (cached) return cached;
  const v = { numbers: new Set<string>(), months: new Set<string>() };
  // A law passage's title is the act's (its date, number, Gazzetta) and the article's heading: only the heading states.
  const heading = s.law ? (/\(([^()]*)\)\s*$/.exec(s.title)?.[1] ?? "") : s.title;
  for (let line of `${heading}\n${s.content}`.split("\n")) {
    if (s.law) {
      if (/^\s*\(Note, not the rule:/.test(line)) continue;
      line = line.replace(/^\s*\d{1,4}(?:[\s-]?[a-z]{2,15})?\.\s/i, (m) => " ".repeat(m.length));
    }
    // A shape that is always a reference («44/2011», «22 gennaio 2008, n. 37») states nothing, known act or not.
    const t = numberText(line.replace(REFERENCE_SHAPES, (m) => " ".repeat(m.length)), references(line));
    for (const n of numbersOf(t)) v.numbers.add(n);
    // «entro un anno» states 1, though «un» alone is no number.
    if (/\bun[oa]?\s+(?:anno|mese|giorno|settimana|ora|volta)\b|\bun['’]ora\b/i.test(t)) v.numbers.add("1");
    for (const m of t.matchAll(MONTH_NAMES)) v.months.add(m[1]!.toLowerCase());
  }
  statedCache.set(s, v);
  return v;
}

interface Read {
  index: number;
  actKey: string;
  article: string;
  commi: Set<string>;
  whole: boolean;
  link: string | null;
}

const key = (s: string) => s.toLowerCase().replace(/[\s-]+/g, "").replace(/^0+(?=\d)/, "");

/** Month names, as dates in law texts write them: a date in the answer must name the month its passage names. */
const MONTHS_IT = ["gennaio", "febbraio", "marzo", "aprile", "maggio", "giugno", "luglio", "agosto", "settembre", "ottobre", "novembre", "dicembre"];
const DATES = new RegExp(String.raw`\b(?:(\d{1,2})°?\s+(${MONTHS_IT.join("|")})\s+(\d{4})|(\d{1,2})[/.](\d{1,2})[/.](\d{4})|(\d{4})-(\d{2})-(\d{2}))\b`, "gi");
const pad = (n: string | number) => String(n).padStart(2, "0");
/** The text with each whole date that is one of `days` (YYYY-MM-DD) blanked out, at the same length. */
function withoutDates(text: string, days: Set<string>): string {
  if (!days.size) return text;
  return text.replace(DATES, (all, d1, month, y1, d2, m2, y2, y3, m3, d3) => {
    const iso = y1 ? `${y1}-${pad(MONTHS_IT.indexOf(String(month).toLowerCase()) + 1)}-${pad(d1)}` : y2 ? `${y2}-${pad(m2)}-${pad(d2)}` : `${y3}-${m3}-${d3}`;
    return days.has(iso) ? " ".repeat(all.length) : all;
  });
}
/** Shapes that are always references, whatever act they name and whether or not the reader knows it: «44/2011»,
 * «(UE) 2016/679», «22 gennaio 2008, n. 37», «n. 12 del 2015», «legge regionale 12 del 2015». A numeric date
 * («15/04/2016») is none of them. */
const REFERENCE_SHAPES = new RegExp(
  [
    String.raw`(?<![\d/.])\d{1,4}\s*\/\s*\d{4}(?![\d/])`,
    String.raw`(?<![\d/.])(?:19|20)\d{2}\s*\/\s*\d{1,4}(?![\d/])`,
    String.raw`\b\d{1,2}°?\s+(?:${MONTHS_IT.join("|")})\s+\d{4}\s*,?\s*n\.\s*\d+`,
    String.raw`\bn\.\s*\d+\s+del(?:l['’])?\s*\d{4}\b`,
    String.raw`\blegg[ei]\s+(?:regional|provincial)[ei]\b[^.;\n\d]{0,40}?\d+\s+del\s+\d{4}\b`,
  ].join("|"),
  "gi",
);

/** An act's own date or year right after its name («il regolamento anagrafico del 1989», «decreto legislativo del 30
 * aprile 1992»): not a claim when it is the date of an act the sentence relies on («dal 1992 puoi pagare» still is). */
const ACT_DATE = new RegExp(
  String.raw`\b(?:legge|decreto(?:\s+legislativo|\s+legge|\s+del\s+presidente\s+della\s+repubblica)?|regolamento|codice|testo\s+unico|d\.\s?lgs\.?|d\.\s?p\.\s?r\.?|dpr|d\.\s?l\.)(?:\s+[\p{L}'’]+){0,2}?\s+(?:del|dell['’])\s*((?:(\d{1,2})°?\s+(${MONTHS_IT.join("|")})\s+)?(\d{4}))\b`,
  "giu",
);
function withoutActDates(text: string, dates: Set<string>): string {
  if (!dates.size) return text;
  return text.replace(ACT_DATE, (all: string, date: string, d: string | undefined, month: string | undefined, y: string) => {
    if (!(d ? dates.has(`${Number(d)} ${month!.toLowerCase()} ${y}`) : dates.has(y))) return all;
    return all.slice(0, all.length - date.length) + " ".repeat(date.length);
  });
}
/** A reference shape as compared: its number and year, in either order («37/2008», «22 gennaio 2008, n. 37», «(UE) 2016/679» and «679/2016» alike). */
function shapeKey(shape: string): string {
  const dated = /(\d{4})\s*,?\s*n\.\s*(\d+)\s*$/i.exec(shape);
  const nums = dated ? [dated[2]!, dated[1]!] : [...shape.matchAll(/\d+/g)].map((x) => x[0]).slice(-2);
  return nums
    .map(Number)
    .sort((a, b) => a - b)
    .join(",");
}
const shapeCache = new WeakMap<SourcePassage, Set<string>>();
/** The reference shapes a page makes, as compared (not in its addresses). */
function shapesOf(s: SourcePassage): Set<string> {
  let v = shapeCache.get(s);
  if (!v) shapeCache.set(s, (v = new Set([...withoutLinks(`${s.title}\n${s.content}`).matchAll(REFERENCE_SHAPES)].map((m) => shapeKey(m[0])))));
  return v;
}
/** The act's name right before a reference shape («D.M.», «decreto ministeriale», «regolamento (UE)», «circolare n.»). */
const ACT_NAME_BEFORE =
  /(?:\bd\.\s?m\.|\bd\.\s?p\.\s?c\.\s?m\.|\bdecreto(?:\s+\p{L}+){0,2}|\bregolamento(?:\s+\p{L}+)?(?:\s*\((?:ue|ce)\))?|\bdirettiva(?:\s*\((?:ue|ce)\))?|\bcircolare|\bdelibera(?:zione)?(?:\s+\p{L}+)?|\bordinanza|\bdetermina(?:zione)?|\blegg[ei](?:\s+\p{L}+)?|\bl\.\s?r\.)\s*(?:n\.\s*)?$/iu;
/** Where a reference shape starts with the act's name before it, for whether a text makes it its source. */
function shapeSpan(text: string, at: number, length: number): { start: number; end: number } {
  const m = ACT_NAME_BEFORE.exec(text.slice(Math.max(0, at - 50), at));
  return { start: m ? at - m[0].length : at, end: at + length };
}

const ACT_TITLE_DATE = new RegExp(String.raw`\b(\d{1,2})°?\s+(${MONTHS_IT.join("|")})\s+(\d{4})`, "i");

/** Words of an unknown act's name that say nothing of which act it is. */
const NAME_STOPWORDS = new Set(["della", "delle", "dello", "degli", "dalla", "dalle", "nella", "nelle", "sulla", "sulle", "sugli", "alla", "alle", "agli", "presente", "questo", "questa"]);

/** The kinds of act a bare «decreto» may be. */
const DECREE_KINDS = new Set(["decreto.legislativo", "decreto.legge", "dpr", "dpcm", "regio.decreto"]);

const MONTH_NAMES = /\b(gennaio|febbraio|marzo|aprile|maggio|giugno|luglio|agosto|settembre|ottobre|novembre|dicembre)\b/gi;

export interface LawCheckResult {
  text: string;
  /** The parts taken out, as they were written (logged with the run, for the quality review). */
  dropped: string[];
}

interface CheckInput {
  sources: readonly SourcePassage[];
  provider: Pick<LawProvider, "references" | "site" | "linkRef">;
}

/** What a sentence is checked against: the law passages read, the organisation's own ones, and their references. */
function lawContext(o: CheckInput) {
  const lawPassages = o.sources.filter((s) => s.law);
  const read: Read[] = lawPassages.map((s) => ({ index: s.index, actKey: s.law!.actKey, article: key(s.law!.article), commi: new Set(s.law!.commi.map(key)), whole: s.law!.whole, link: s.url }));
  const lawIndexes = new Set(lawPassages.map((s) => s.index));
  // Pages that are not law texts read: the organisation's own, and official websites searched.
  const pages = o.sources.filter((s) => !s.law).map((s) => ({ s, refs: o.provider.references(withoutLinks(`${s.title}\n${s.content}`)) }));
  /** The references a law passage's own text makes, line by line («nei casi … stabiliti dall'articolo 24»); `actless`
   * when it names no act («dall'articolo 46»: of the same act, or of one the passage named before, «del medesimo codice»). */
  const quotes = new Map<SourcePassage, { ref: LawReference; actless: boolean; line: string }[]>();
  const quotesOf = (s: SourcePassage) => {
    let q = quotes.get(s);
    if (!q) {
      q = [];
      for (const line of s.content.split("\n")) for (const x of o.provider.references(line)) if (!x.unknownAct) q.push({ ref: x, actless: !x.actKey, line });
      quotes.set(s, q);
    }
    return q;
  };
  const stems = new Map<SourcePassage, Set<string>>();
  const stemsOf = (s: SourcePassage) => {
    let v = stems.get(s);
    if (!v) stems.set(s, (v = new Set(contentStems(`${s.title} ${s.content.split("\n").filter((l) => !/^\s*\(Note, not the rule:/.test(l)).join(" ")}`))));
    return v;
  };
  /** The acts and articles that links to the site open: a link is a reference, and the words around it are judged. */
  const linkRefs = (text: string): LawReference[] => {
    const out: LawReference[] = [];
    for (const m of text.matchAll(/https?:\/\/[^\s()[\]]+/g)) {
      const r = o.provider.linkRef(m[0]);
      if (r) out.push({ ...r, comma: null, start: m.index, end: m.index + m[0].length });
    }
    return out;
  };
  /**
   * «decreto 36/2023» without its kind: the one decree with that number and year that the run read or, when it read
   * none, that the organisation's pages or an official website's page the sentence cites name («D.Lgs. 36/2023»), when
   * exactly one fits; never a law («decreto 241/1990»). One that fits none, or whose decree backs nothing, is judged as
   * the shape it is («37/2008», `shapedIn`).
   */
  const decreesOf = (keys: (string | null)[], n: string | undefined, y: string | undefined) =>
    [...new Set(keys)].filter((k): k is string => !!k && DECREE_KINDS.has(k.split(":")[0]!) && k.split(":")[1] === n && k.split(":")[2] === y);
  const resolved = (r: LawReference, cited: Set<number>): LawReference => {
    const [kind, n, y] = (r.actKey ?? "").split(":");
    if (kind !== "decreto") return r;
    const fits = decreesOf(read.map((x) => x.actKey), n, y);
    const named = fits.length ? fits : decreesOf(pages.filter((p) => !p.s.official || cited.has(p.s.index)).flatMap((p) => p.refs.map((x) => x.actKey)), n, y);
    return named.length === 1 ? { ...r, actKey: named[0]! } : r;
  };
  /** A «decreto N/YYYY» as written: its number and year as a reference shape. */
  const looseShape = (r: LawReference): string | null => {
    const [kind, n, y] = (r.actKey ?? "").split(":");
    return kind === "decreto" && n && y ? `${n}/${y}` : null;
  };
  const sameArticle = (r: LawReference, x: { actKey: string | null; article: string | null }) =>
    (r.actKey ? x.actKey === r.actKey : true) && (r.article ? !!x.article && key(x.article) === key(r.article) : true);

  /** The passages read that a reference names (its comma among those read), or none. */
  const readFor = (r: LawReference): Read[] => (r.unknownAct ? [] : read.filter((x) => sameArticle(r, x) && (!r.comma || x.whole || x.commi.has(key(r.comma)))));
  /** Pages that name the same act and article (as the page says it, it stays): the organisation's own, and an official
   * website's when the sentence cites it. */
  const pagesFor = (r: LawReference, cited: Set<number>) =>
    pages.filter((p) => (!p.s.official || cited.has(p.s.index)) && p.refs.some((x) => (r.unknownAct ? !!x.article && key(x.article) === key(r.article ?? "") : sameArticle(r, x) && (!r.actKey ? !!x.article : true))));
  /** Whether a reference a passage makes is `r`: an act-less one is of the passage's act or of one the passage names. */
  const quoteIs = (r: LawReference, x: { ref: LawReference; actless: boolean }, s: SourcePassage) => {
    const act = !r.actKey || x.ref.actKey === r.actKey || (x.actless && (r.actKey === s.law!.actKey || quotesOf(s).some((y) => y.ref.actKey === r.actKey)));
    if (!act) return false;
    return r.article ? !!x.ref.article && key(x.ref.article) === key(r.article) : !!r.actKey && x.ref.actKey === r.actKey;
  };
  /**
   * Articles read that themselves refer to `r`, when the sentence says what that article says of it: «nei casi previsti
   * dall'art. 24» after art. 25 «nei casi … stabiliti dall'articolo 24». The sentence must say little that the article
   * does not (a quarter of its words at most), and when it makes `r` its source («secondo l'art. 46», «l'art. 46
   * consente») the article must make it a source too; otherwise it says what the other article provides, unread.
   */
  const quotedIn = (r: LawReference, unit: string, words: string[], anchors: readonly SourcePassage[]): SourcePassage[] => {
    if (r.unknownAct) return [];
    const attributed = attributes(unit, r);
    const turns = turnsOf(unit);
    return anchors.filter((s) => {
      const qs = quotesOf(s).filter((x) => quoteIs(r, x, s) && qualifiedAs(turns, x.line));
      if (!qs.length || (attributed && !qs.some((x) => attributes(x.line, x.ref)))) return false;
      const own = stemsOf(s);
      return words.filter((w) => !own.has(w)).length <= Math.max(1, Math.ceil(words.length / 4));
    });
  };
  /**
   * Whether what a sentence relies on makes a reference shape it names (an act the reader does not know, «D.M. 37/2008»),
   * by the same number and year: the organisation's pages, an official website's page it cites, or an article it relies
   * on that names it as the sentence does: as its source when the sentence makes it its source, with little the article
   * does not say (as `quotedIn`).
   */
  const shapedIn = (shape: string, span: { start: number; end: number }, unit: string, words: string[], anchors: readonly SourcePassage[], cited: Set<number>): boolean => {
    const k = shapeKey(shape);
    if (pages.some((p) => (!p.s.official || cited.has(p.s.index)) && shapesOf(p.s).has(k))) return true;
    const attributed = attributes(unit, span);
    const turns = turnsOf(unit);
    return anchors.some((s) => {
      const names = s.content
        .split("\n")
        .some((l) => qualifiedAs(turns, l) && [...l.matchAll(REFERENCE_SHAPES)].some((x) => shapeKey(x[0]) === k && (!attributed || attributes(l, shapeSpan(l, x.index, x[0].length)))));
      if (!names) return false;
      const own = stemsOf(s);
      return words.filter((w) => !own.has(w)).length <= Math.max(1, Math.ceil(words.length / 4));
    });
  };
  /** Cited articles read, of the same number, whose title names the act the reader does not know («Statuto del contribuente»). */
  const titledIn = (r: LawReference, cited: SourcePassage[]) => {
    // The name's first two words that say which act it is («statuto», «contribuente»); what follows may be the sentence's.
    const words = fold(r.actName ?? "").split(/[^a-z]+/).filter((w) => w.length >= 4 && !NAME_STOPWORDS.has(w)).slice(0, 2);
    if (!r.unknownAct || !r.article || !words.length) return [];
    return cited.filter((s) => s.law && key(s.law.article) === key(r.article!) && words.every((w) => fold(`${s.title} ${s.heading ?? ""}`).split(/[^a-z]+/).includes(w)));
  };

  // The official pages read (not laws): a link to one carries the page's name, which may name a law («Accesso
  // documentale - Legge 241/1990») without the sentence stating it.
  const pageKey = (u: string) => u.replace(/#.*$/, "").replace(/\/+$/, "").toLowerCase();
  const officialPages = new Set(o.sources.flatMap((s) => (s.official && !s.law && s.url ? [pageKey(s.url)] : [])));
  /** The text with the names of the official pages it links blanked, its length kept. */
  const unlinked = (text: string) =>
    officialPages.size ? text.replace(/\[([^\]\n]*)\]\(([^)\s]+)\)/g, (m, label: string, url: string) => (officialPages.has(pageKey(url)) ? `[${" ".repeat(label.length)}${m.slice(label.length + 1)}` : m)) : text;

  /** "law": a sentence that relies on a law and passes; "fails": it names a law not read, or a number or month its passages do not state; "plain": it names no law. */
  const judge = (sentence: string): "law" | "fails" | "plain" => {
    // The names of the official pages it links are no claims; addresses are blanked: a link to an article
    // («…~art43!vig=2026-12-17») is not a reference nor a number.
    const text = unlinked(sentence);
    const bare = withoutLinks(text);
    // What it cites: its [n] marks, and the websites' pages whose address it links («[testo del D.P.R.](https://…)»).
    const marks = new Set([...text.matchAll(/\[(\d+)\]/g)].map((m) => Number(m[1])));
    for (const s of o.sources) if (!s.law && s.url && text.includes(s.url)) marks.add(s.index);
    const written = [...o.provider.references(bare), ...linkRefs(text)];
    const refs = written.map((r) => resolved(r, marks));
    if (!refs.length && ![...marks].some((n) => lawIndexes.has(n))) return "plain";
    const cited = o.sources.filter((s) => marks.has(s.index));
    // What backs it: for a sentence that names a law, the passages its references match, never a passage it cites for
    // something else (a wrong [n] lends no number and no date); for one that names none, what it cites.
    const backing = new Set<SourcePassage>(refs.length ? [] : cited);
    const found = refs.map((r) => lawPassages.filter((s) => readFor(r).some((x) => x.index === s.index)));
    // The articles it relies on, whose text may refer to another it repeats; every one read when it names or cites none.
    const relied = [...found.flat(), ...cited.filter((s) => s.law)];
    const anchors = relied.length ? relied : lawPassages;
    const words = contentStems(numberText(bare, refs));
    // The «decreto N/YYYY» that stand by their shape alone, as the organisation's page or an article relied on names them.
    const loose: string[] = [];
    for (const [i, r] of refs.entries()) {
      const named = pagesFor(r, marks).map((p) => p.s);
      const quoted = found[i]!.length || named.length ? [] : quotedIn(r, bare, words, anchors);
      const titled = r.unknownAct ? titledIn(r, cited) : [];
      const all = [...found[i]!, ...named, ...quoted, ...titled];
      if (!all.length) {
        // «decreto 37/2008» that fits no decree the run read or the pages name, named as the organisation's page
        // («D.M. 37/2008») or an article it relies on names it. An article not read fails, of a decree that fits one
        // («art. 5 del decreto 445/2000», as «art. 5 del D.P.R. 445/2000») or not («art. 7 del decreto 37/2008»).
        const shape = r.actKey === written[i]!.actKey && !written[i]!.article ? looseShape(written[i]!) : null;
        if (shape && shapedIn(shape, { start: r.start, end: r.end }, bare, words, anchors, marks)) {
          loose.push(shape);
          continue;
        }
        return "fails";
      }
      for (const s of all) backing.add(s);
    }
    // Such a decree is a shape: a sentence that names nothing else is backed by what it cites, as one that names
    // «D.M. 37/2008»; next to a law, by the pages that name the shape.
    const onlyShapes = refs.length > 0 && loose.length === refs.length;
    if (onlyShapes) for (const s of cited) backing.add(s);
    else
      for (const k of loose.map(shapeKey))
        for (const p of pages) if ((!p.s.official || marks.has(p.s.index)) && shapesOf(p.s).has(k)) backing.add(p.s);
    // An article it relies on may leave the rule to another the run read («L'opposizione è regolata dall'articolo 7 del
    // decreto legislativo … n. 150»): that one states the numbers too.
    for (const s of [...backing])
      if (s.law)
        for (const x of quotesOf(s)) {
          const q = x.actless ? { ...x.ref, actKey: s.law.actKey } : x.ref;
          for (const t of lawPassages) if (readFor(q).some((y) => y.index === t.index)) backing.add(t);
        }
    // Its numbers and months must be in the passages it cites or names, not anywhere in the run's. A whole date equal to
    // the date in force of a law passage it cites or names («in vigore dal 15 aprile 2016») is that passage's own.
    const stated = new Set<string>();
    const months = new Set<string>();
    for (const b of backing) {
      const v = statedIn(b, o.provider.references);
      v.numbers.forEach((n) => stated.add(n));
      v.months.forEach((m) => months.add(m));
    }
    // A shape that is always a reference («D.M. 37/2008», «(UE) 2016/679», «circolare n. 15 del 2016») names an act
    // the reader does not: what the sentence relies on must name it too (`shapedIn`); then its numbers are no claims.
    let shaped = bare;
    for (const m of bare.matchAll(REFERENCE_SHAPES)) {
      if (refs.some((r) => m.index < r.end && m.index + m[0].length > r.start)) continue;
      if (!shapedIn(m[0], shapeSpan(bare, m.index, m[0].length), bare, words, anchors, marks)) return "fails";
      shaped = shaped.slice(0, m.index) + " ".repeat(m[0].length) + shaped.slice(m.index + m[0].length);
    }
    const inForce = new Set([...backing].filter((s) => s.law && s.modified).map((s) => s.modified!.slice(0, 10)));
    // The dates of the acts it relies on, as their titles give them: «del 1989», «del 30 maggio 1989» after the act's name.
    const actDates = new Set<string>();
    for (const b of backing) {
      if (!b.law) continue;
      actDates.add(b.law.actKey.split(":")[2] ?? "");
      const d = ACT_TITLE_DATE.exec(b.title);
      if (d) actDates.add(`${Number(d[1])} ${d[2]!.toLowerCase()} ${d[3]}`);
    }
    const claims = numberText(withoutActDates(withoutDates(shaped, inForce), actDates), refs);
    const backed = [...backing];
    if (numbersOf(claims, true, (stem) => backed.some((b) => stemsOf(b).has(stem))).some((n) => !stated.has(n))) return "fails";
    if ([...claims.matchAll(MONTH_NAMES)].some((m) => !months.has(m[1]!.toLowerCase()))) return "fails";
    // Backed by no law text read, it names no law: as «D.M. 37/2008» would be.
    return onlyShapes && !backed.some((s) => s.law) ? "plain" : "law";
  };
  /** The link of an article a sentence names or cites that was read, for the notice when the sentence goes. */
  const linkFor = (text: string): string | null => {
    const marks = new Set([...text.matchAll(/\[(\d+)\]/g)].map((m) => Number(m[1])));
    const named = o.provider.references(withoutLinks(unlinked(text))).flatMap((r) => (r.unknownAct ? [] : read.filter((x) => sameArticle(r, x))));
    return (named[0] ?? read.find((x) => marks.has(x.index)))?.link ?? null;
  };
  /**
   * A part as the end and the hold see it: the «taken from <site>» line is "site" (it stays only while some law stays),
   * unless its own words name or cite an article read («l'ho presa da normattiva.it ([art. 10-bis della legge
   * 241/1990](…))», «… secondo l'art. 10-bis hai dieci giorni [2]»): then it is law that stays. A link's target alone
   * («Fonte: [normattiva.it](…~art2)») does not make it law.
   */
  const verdict = (unit: string): "law" | "plain" | "fails" | "site" => {
    const v = judge(unit);
    if (v === "fails" || !attributionLine(unit, o.provider.site)) return v;
    const words = unlinked(unit).replace(/(?<=\])\([^)]*\)/g, (m) => " ".repeat(m.length)).replace(/https?:\/\/\S+/g, (m) => " ".repeat(m.length));
    return judge(words) === "law" ? "law" : "site";
  };
  return { judge, linkFor, verdict };
}

/**
 * How the check at the end will see a sentence (or list item), against the passages read so far: "law" (it relies on a
 * law and stays), "plain" (it stays), "fails" (it goes), or "site": the «taken from <site>» sentence, which stays only
 * while some of the law stays.
 */
// The context of a run's passages, built again only when passages are added (the hold judges every sentence).
const contexts = new WeakMap<object, { n: number; provider: CheckInput["provider"]; ctx: ReturnType<typeof lawContext> }>();

export function lawUnitVerdict(unit: string, o: CheckInput): "law" | "plain" | "fails" | "site" {
  let c = contexts.get(o.sources);
  if (!c || c.n !== o.sources.length || c.provider !== o.provider) contexts.set(o.sources, (c = { n: o.sources.length, provider: o.provider, ctx: lawContext(o) }));
  return c.ctx.verdict(unit);
}

/**
 * The answer with every sentence that names a law the run did not read, or a number its law passages do not state,
 * taken out; unchanged when there is none.
 */
export function lawChecked(text: string, o: CheckInput & { language: string | null | undefined }): LawCheckResult {
  const { verdict, linkFor } = lawContext(o);
  const units = answerUnits(text);
  const drop = new Set<number>();
  // The «taken from <site>» line that names no article read is no law of its own: it stays only while some law stays.
  const verdicts = units.map((u) => verdict(u.text));
  verdicts.forEach((v, i) => v === "fails" && drop.add(i));
  // A line that ends with no . ! ? («Nei casi previsti dall'art. 24:», «… il dirigente, lo») leads into the next line or
  // into each item of the list after it: judged together too, taken out when the two fail together (with the lead when
  // the break cuts one sentence).
  units.forEach((u, i) => {
    const lead = leadOf(units, i);
    if (lead < 0 || drop.has(i)) return;
    if (verdict(`${units[lead]!.text.trim().replace(/:$/, "")} ${u.text.replace(LIST_MARKER, "").trim()}`) !== "fails") return;
    drop.add(i);
    if (!/:\s*$/.test(units[lead]!.text)) drop.add(lead);
  });
  // A sentence that introduces a list («Secondo l'art. 22 …:») takes the list with it.
  for (const i of [...drop]) {
    if (!/:\s*$/.test(units[i]!.text)) continue;
    for (let j = i + 1; j < units.length && units[j]!.item; j++) drop.add(j);
  }
  const failed = drop.size;
  const lawLeft = verdicts.filter((v, i) => v === "law" && !drop.has(i)).length;
  // The «not on the site, taken from <site>» sentence is left only while some of the law is left.
  if (!lawLeft) verdicts.forEach((v, i) => v === "site" && !drop.has(i) && drop.add(i));
  if (!drop.size) return { text, dropped: [] };
  const dropped = [...drop].sort((a, b) => a - b).map((i) => units[i]!.text);
  let out = "";
  units.forEach((u, i) => {
    if (drop.has(i)) {
      // Keep a paragraph break that the dropped part held.
      if (u.after.includes("\n") && !/\n\s*$/.test(out)) out += u.after;
      return;
    }
    out += u.text + u.after;
  });
  const m = messages(o.language);
  // The link of an article the part taken out named or cited, when it was read.
  const link = dropped.map(linkFor).find((l): l is string => !!l && !out.includes(l)) ?? null;
  const notice = link ? `${m.lawNotRead} ${m.lawNotReadLink.replace("{link}", `[${o.provider.site}](${link})`)}` : m.lawNotRead;
  out = out.replace(/\n{3,}/g, "\n\n").trim();
  // Only the «taken from <site>» line went (no law was stated): no law was left out to say so.
  if (!failed && out) return { text: out, dropped };
  return { text: out ? `${out}\n\n${notice}` : notice, dropped };
}

/**
 * The sentences of an answer that relies on a law (some of it stays) that state a number without naming or citing a
 * law («Hai sessanta giorni.»): the check leaves them, since nothing says whose number it is. Counted for the log, so
 * that how often they come is measured before any rule takes them out.
 */
export function lawUncheckedNumbers(text: string, o: CheckInput): number {
  const { judge } = lawContext(o);
  const judged = answerUnits(text).map((u) => ({ text: u.text, v: judge(u.text) }));
  if (!judged.some((x) => x.v === "law")) return 0;
  /** Whether the pages a sentence cites that are not law texts (the organisation's own) state all its numbers. */
  const ownNumbers = (t: string, numbers: string[]) => {
    const marks = new Set([...t.matchAll(/\[(\d+)\]/g)].map((m) => Number(m[1])));
    const cited = o.sources.filter((s) => !s.law && (marks.has(s.index) || (!!s.url && t.includes(s.url))));
    if (!cited.length) return false;
    const stated = new Set(cited.flatMap((s) => [...statedIn(s, o.provider.references).numbers]));
    return numbers.every((n) => stated.has(n));
  };
  return judged.filter((x) => {
    if (x.v !== "plain" || attributionLine(x.text, o.provider.site)) return false;
    const numbers = numbersOf(numberText(withoutLinks(x.text), []), true);
    return numbers.length > 0 && !ownNumbers(x.text, numbers);
  }).length;
}

/** Where the first sentence (or line) of a text ends, after its full stop or line break; -1 when none has ended yet. */
function sentenceEnd(text: string): number {
  const ends = /[.!?](?=\s+[A-ZÀ-ÖØ-Þ«"“(*\[])|\n/g;
  for (let m = ends.exec(text); m; m = ends.exec(text)) {
    // «1. » at the start of a line is a numbered list's marker, not a sentence.
    if (m[0] !== "\n" && /^\s*\d{1,2}$/.test(text.slice(text.lastIndexOf("\n", m.index) + 1, m.index))) continue;
    return m.index + 1;
  }
  return -1;
}

/**
 * Holds back what the visitor would see of an answer while it can still be taken out by the check: complete sentences
 * and list items go out as they come while each passes the check against the passages read so far (passages are only
 * added, so it still passes at the end). The «taken from <site>» sentence waits, with what follows it, until a sentence
 * that relies on a law passes (then it stays at the end too). From the first sentence that does not pass, the rest waits
 * for the check at the end, whose text then replaces what was shown (message.completed).
 */
export class LawHold {
  private buffer = "";
  /** Sentences waiting for a sentence of law after the «taken from <site>» one. */
  private waiting = "";
  private lawShown = false;
  private holding = false;
  constructor(private readonly verdict: (unit: string) => "law" | "plain" | "fails" | "site") {}

  /** Takes a piece of the answer; returns what may be sent now. */
  take(piece: string): string {
    if (this.holding) return "";
    this.buffer += piece;
    let out = "";
    for (;;) {
      // The next sentence end (a full stop before a capital, not «art. 3» or «D.P.R. 445») or line break.
      const cut = sentenceEnd(this.buffer);
      if (cut < 0) return out;
      const unit = this.buffer.slice(0, cut);
      this.buffer = this.buffer.slice(cut);
      if (!this.next(unit)) return out;
      out += this.ready();
    }
  }

  /** At the end: what is left when it passes and nothing waits, else "" (the check's text replaces it). */
  rest(): string {
    if (this.holding) return "";
    const r = this.buffer;
    this.buffer = "";
    if (!this.next(r)) return "";
    const out = this.ready();
    if (this.waiting.trim()) this.holding = true;
    return out;
  }

  /** Whether part of the answer waited for the check. */
  get held(): boolean {
    return this.holding;
  }

  private shown = "";
  /** Judges one sentence; false once the rest must wait for the end. */
  private next(unit: string): boolean {
    if (!unit.trim()) {
      (this.waiting ? (s: string) => (this.waiting += s) : (s: string) => (this.shown += s))(unit);
      return true;
    }
    const v = this.verdict(unit);
    if (v === "fails") {
      this.holding = true;
      return false;
    }
    if (v === "law") this.lawShown = true;
    if (this.waiting || (v === "site" && !this.lawShown)) this.waiting += unit;
    else this.shown += unit;
    if (this.waiting && this.lawShown) {
      this.shown += this.waiting;
      this.waiting = "";
    }
    return true;
  }

  private ready(): string {
    const r = this.shown;
    this.shown = "";
    return r;
  }
}
