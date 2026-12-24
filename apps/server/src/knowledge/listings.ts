/**
 * How many items each list of the site holds («quanti servizi ci sono?», «how many events are there?»), counted at answer
 * time from the assistant's structured sources: an API source holds one document per item the site publishes, so its
 * documents are the list as its last complete read found it. A search hands over a few passages of a list, never its
 * length: a count the model makes from them is wrong, and so is "the site states no total". The count covers only the
 * documents the caller may read (access), as the search does, and counts copies of one event once, as the period search
 * does. A wrong count stated with confidence is worse than none: a list whose stored items may not be the whole list
 * (read up to the source's limit, read in part, refused, read with other settings, or growing while a sync runs) is
 * «at least» when the stored items are a lower bound, and is left out when they are not.
 */
import type { Sql } from "../db/pool.js";
import type { Messages } from "../i18n/languages/types.js";
import type { SourcePassage } from "../models/types.js";
import { apiScopeKey, refusedState, type ApiSyncState } from "./apiSyncState.js";
import type { SourceRow } from "../db/store.js";

/** The document id of the totals passage: not in the index (it is counted when asked), like a law article's `law:…`. */
export const LIST_TOTALS_ID = "lists:totals";

/** Characters of a list's description given with its name: enough to tell what it lists. */
const DESCRIPTION_MAX = 160;

/** Units of time, money and repeats: «quanti anni», «how many days», «combien de temps», «quante volte» ask a duration, an age, a price or how often. */
const UNITS = String.raw`(?:volte|vezes|veces|times|fois|ori|anni|giorni|mesi|ore|minuti|settimane|euro|soldi|years?|days?|hours?|minutes?|weeks?|months?|euros?|dollars?|money|a[ñn]os|d[ií]as|horas|minutos|semanas|meses|reais|dinheiro|dinero|jahre|tage|stunden|minuten|wochen|monate|geld|ans|ann[ée]es|jours|heures|semaines|mois|temps|argent|ani|zile|luni|s[ăa]pt[ăa]m[âa]ni|lei|bani|let|dni|ur|minut|tednov|mesecev|evrov|denarja|[čc]asa|krat|vjet|dit[ëe]?|or[ëe]|muaj|lek[ëe]?|років|днів|годин|хвилин|тижнів|місяців|гривень|грошей|часу|разів)`;
/** Words after «number of» that make it a phone, a file or an account number, not a count. */
const IDS = String.raw`(?:tel[eé]fon\p{L}*|tel|fax|cell\p{L}*|celular|m[oó]vil|telem[oó]vel|mobil\p{L}*|whatsapp|protocol\p{L}*|pratica|processo|expediente|dosar|conto|conta|cuenta|cont|partita|codice|carta|cart[aã]o|tarjeta|card|documento|registro|registo|[îi]nregistrare|identifica\p{L}*|emergen\p{L}*|urgen\p{L}*|centralino|ufficio|sportello|vigili|polizia|carabinieri|comando|segreteria|riferimento|referencia|matricola|civico|ticket|contribuinte|dni|nie|nif|cif|cpf|cnp|iban|passaport\p{L}*|pasaport\p{L}*|passport\p{L}*|patente|licen[cç]\p{L}*|faks\p{L}*|llogari\p{L}*|kart\p{L}*|dokument\p{L}*|emergjenc\p{L}*)`;
/** Words after «the number of the» that make it the number of a place to call or a file, not a count. */
const OFFICE = String.raw`(?:office|registry|desk|department|town\s+hall|city\s+hall|council|police|helpdesk|help\s+desk|switchboard|reception|counter|hotline|line|phone|case|file|ticket|account|card|passport|licen[cs]e|form|application|request|permit|municipality|hospital|school|library|museum|station|pharmacy|clinic|mayor)`;
/** Words of a payment after «totale del»: «il totale del pagamento» is an amount, not a count. */
const PAYMENT = String.raw`(?:pagament\p{L}*|pagare|importo|importi|dovut\p{L}*|versament\p{L}*|cost\p{L}*|spes\p{L}*|rat[ae]|tass\p{L}*|tribut\p{L}*|bollett\p{L}*|fattur\p{L}*|canone|conto|ordine|carrello|acconto|saldo|mult\p{L}*|sanzion\p{L}*)`;
/** Words of a price, a cost or a duration after «wie viel», «koliko», «скільки», «كم». */
const PRICE = String.raw`(?:kostet|kosten|kostest|kostenlos|betr[äa]gt|betragen|bezahl\p{L}*|zahlst|geld|zeit|euro|uhr|geb[üu]hr\p{L}*|zahlt?|zahle|zahlen|dauert|stane|stanejo|stal\p{L}*|ko[sš]ta\p{L}*|коштує|коштують|коштуватиме|платити|سعر|يكلف|تكلف|تكلفة|ثمن|رسوم|الرسوم|الوقت|يوما|يوم|ساعة|ساعات|دقيقة|سنة|عمر|عمري|الساعة)`;

/**
 * Words that ask how many there are, in the languages the server speaks. A price or a fee («quanto costa», «wie viel
 * kostet», «il totale del pagamento», «多少钱», «收费多少»), a duration, an age or how often («quanti anni», «combien de temps»,
 * «quante volte», «koliko je ura») and a phone, file or ID number («numero di telefono», «número de DNI», «the number of
 * the office», «手机号多少») are not counts and do not match.
 */
const HOW_MANY = new RegExp(
  [
    // Italian, Portuguese, Spanish (with and without the accent)
    String.raw`\bquant[ie]\b(?!\s+${UNITS}\b)`,
    String.raw`\bquant[oa]s\b(?!\s+${UNITS}\b)`,
    String.raw`\bcu[aá]nt[oa]s\b(?!\s+${UNITS}(?![\p{L}]))`,
    String.raw`\btotale\s+(?:de[il]|degli|delle|di)\s+(?!${PAYMENT}(?![\p{L}]))\p{L}`,
    String.raw`\bnumero\s+(?:totale|complessivo)\b`,
    String.raw`\bnumero\s+(?:di|dei|degli|delle)\s+(?!${IDS}(?![\p{L}]))\p{L}`,
    String.raw`\bn[uú]mero\s+(?:total\s+)?(?:de|dos|das)\s+(?!${IDS}(?![\p{L}]))\p{L}`,
    // English, French, German
    String.raw`\bhow\s+many\b(?!\s+${UNITS}\b)`,
    String.raw`(?<!\b(?:phone|telephone|fax|mobile|contact|case|reference|account|registration|tax|id|tracking|order|ticket|house|street)\s+)\bnumber\s+of\b(?!\s+(?:your|my|our|his|her|their)\b)(?!\s+(?:the|this|that|an?)\s+(?:${OFFICE})\b)`,
    String.raw`\btotal\s+number\b`,
    String.raw`\bcombien\s+(?:de\s+|d['’]\s*)(?!${UNITS}(?![\p{L}]))`,
    String.raw`\bcombien\s+(?:y\s+a[\s-]+t[\s-]+il|il\s+y\s+a|sont|en\s+(?:a[\s-]+t[\s-]+il|existe|compte))`,
    String.raw`\b(?:le|un|du|au)\s+nombre\s+(?:total\s+)?(?:de\b|d['’])`,
    String.raw`\bwie\s*viele\b(?!\s+(?:${UNITS}|male)(?![\p{L}]))`,
    String.raw`\bwie\s*viel\b(?!\s+${PRICE}(?![\p{L}]))(?!\s+(?:ist|sind|muss|m[üu]ssen|wird|werden)\b)`,
    String.raw`\b(?:anzahl\s+(?:der|an|von)|gesamtzahl)\b`,
    // Romanian (ț and the older ţ), Slovenian, Albanian
    String.raw`(?<![\p{L}])c[âa](?:te|[țţt]i)(?![\p{L}])(?!\s+${UNITS}(?![\p{L}]))`,
    String.raw`(?<![\p{L}])num[ăa]rul\s+(?:total\s+)?(?:de|al|a)\s+(?!${IDS}(?![\p{L}]))\p{L}`,
    String.raw`\bkoliko\b(?!\s+(?:je\s+|so\s+|bo\s+)?(?:${PRICE}|${UNITS}|ura)(?![\p{L}]))`,
    String.raw`(?<![\p{L}])število(?![\p{L}])`,
    String.raw`\bnumri\s+(?:total\b|i\s+(?!${IDS}(?![\p{L}]))\p{L})`,
    String.raw`(?<![\p{L}])sa\s+(?:shum[eë]\s+)?\p{L}+\s+(?:ka|ke|kemi|keni|kan[eë]|jan[eë]|ekzistojn[eë])(?![\p{L}])`,
    // Ukrainian, Arabic (a word, not «كم» inside one such as «يمكنكم»)
    String.raw`(?<![\p{L}])скільки(?![\p{L}])(?!\s+(?:${PRICE}|${UNITS})(?![\p{L}]))`,
    String.raw`(?<![\p{L}])кількість(?![\p{L}])`,
    String.raw`(?<![\p{L}])كم(?![\p{L}])(?!\s+(?:من\s+)?${PRICE}(?![\p{L}]))`,
    String.raw`(?<![\p{L}])(?:و|ب|ال|وال)?عدد(?![\p{L}])`,
    // Japanese, Chinese (not «多少钱», nor «号码是多少», a number asked for)
    String.raw`いくつ|何件|何個|何種類|件数|何人|何名|何か所|何カ所|何ヶ所|何箇所|総数`,
    String.raw`(?<!(?:号码|號碼|号|號|电话|電話|费用|費用|收费|收費|价格|價格|价钱|價錢|时间|時間|地址|邮编|郵編|交|付|缴|繳|花)(?:是|要|大概|大约|大約)?)多少(?!钱|錢|费|費|元|块|塊|时间|時間|天|小时|小時|分钟|分鐘|岁|歲|号|號)`,
    String.raw`[几幾](?:个|個|项|項|场|場|家|种|種|类|類|位|所|次|条|條|篇|件|座|间|間|处|處|名)|数量|數量|总数|總數|总共有|總共有`,
  ].join("|"),
  "iu",
);

/** Whether the text asks how many there are of something. */
export function asksHowMany(text: string | null | undefined): boolean {
  return !!text && HOW_MANY.test(text.normalize("NFC"));
}

/** One list of the site: what it is called and holds, and how many items it has now. */
export interface ListTotal {
  sourceId: string;
  name: string;
  description: string;
  items: number;
  /** Of its items, the events on now or later (last day today or after); null for a list without event days, or «at least». */
  current: number | null;
  /** The stored items are part of the list (its limit, or a read that stored fewer): the list has at least `items`. */
  atLeast: boolean;
}

type ListRow = Pick<SourceRow, "type" | "url" | "config" | "max_pages" | "sync_state"> & {
  id: string;
  name: string;
  description: string | null;
  /** All the source's documents, whoever may read them. */
  held: number;
  items: number;
  dated: number;
  current: number;
};

/**
 * What can be said of a list's count from what its syncs stored: exact when the last read that removed what was gone
 * (the sync state's goodItems) used the current settings and the source holds exactly the items it listed; «at least»
 * when the last read stopped at the source's limit (the items read are a lower bound) or stored fewer than it listed;
 * nothing otherwise (no complete read yet, other settings since, a list refused, a read in part for another reason, or
 * more documents than that read listed: items added since, by a sync under way or one that failed, while those gone
 * may not have been removed).
 */
export function countOf(r: Pick<ListRow, "type" | "url" | "config" | "max_pages" | "sync_state" | "held" | "items">): { items: number; atLeast: boolean } | null {
  const state = r.sync_state as ApiSyncState | null | undefined;
  const scope = apiScopeKey(r);
  if (refusedState(r)) return null;
  const notes = state?.partial?.scope === scope && Array.isArray(state.partial.notes) ? state.partial.notes : [];
  const limit = notes.find((n) => n.code === "page_limit")?.params?.limit;
  if (notes.length) return notes.length === 1 && Number.isInteger(limit) && (limit as number) > 0 ? { items: Math.min(r.items, limit as number), atLeast: true } : null;
  if (state?.goodItems === undefined || state.scope !== scope || r.held > state.goodItems) return null;
  return { items: r.items, atLeast: r.held < state.goodItems };
}

/**
 * The lists among these sources (API sources with at least one item the caller may read), by name. `today` is the
 * answer's day (YYYY-MM-DD, in its time zone), for the events on now or later.
 */
export async function listTotals(
  sql: Sql,
  p: { tenantId: string; sourceIds: string[]; access: string[] },
  today: string,
): Promise<ListTotal[]> {
  if (!p.sourceIds.length || !p.access.length) return [];
  // An event is one item per title and first day, as the period search counts it (eventsInRange); others per document.
  const rows = await sql<ListRow[]>`
    SELECT s.id, s.name, s.description, s.type, s.url, s.config, s.max_pages, s.sync_state,
      (SELECT count(*) FROM documents h WHERE h.source_id = s.id)::int AS held,
      count(DISTINCT k.item)::int AS items,
      count(DISTINCT k.item) FILTER (WHERE d.event_start IS NOT NULL)::int AS dated,
      count(DISTINCT k.item) FILTER (WHERE d.event_start IS NOT NULL AND coalesce(d.event_end, d.event_start) >= ${today})::int AS current
    FROM knowledge_sources s
    JOIN documents d ON d.source_id = s.id AND d.tenant_id = s.tenant_id
    CROSS JOIN LATERAL (
      SELECT CASE WHEN d.event_start IS NULL THEN d.id::text
        ELSE lower(regexp_replace(d.title, '[^[:alnum:]]+', ' ', 'g')) || '|' || d.event_start END AS item) k
    WHERE s.tenant_id = ${p.tenantId} AND s.id = ANY(${p.sourceIds}) AND s.type = 'api'
      AND EXISTS (SELECT 1 FROM chunks c WHERE c.document_id = d.id AND c.access && ${p.access})
    GROUP BY s.id
    ORDER BY lower(s.name), s.id`;
  return rows.flatMap((r) => {
    const count = r.items > 0 ? countOf(r) : null;
    if (!count) return [];
    return [
      {
        sourceId: r.id,
        name: r.name.trim(),
        description: (r.description ?? "").replace(/\s+/g, " ").trim(),
        items: count.items,
        // Of part of a list, the events on now or later are unknown: none rather than a count too low.
        current: r.dated > 0 && !count.atLeast ? r.current : null,
        atLeast: count.atLeast,
      },
    ];
  });
}

/**
 * The sources without the lists' totals: what a run shows the browser before the answer and counts as found. The totals
 * hold the admins' names and descriptions of the sources (never shown to visitors otherwise) and are counted when asked,
 * whatever was found: a question the search found nothing for is still one without an answer. Shown only when cited.
 */
export function withoutListTotals(sources: SourcePassage[]): SourcePassage[] {
  return sources.filter((s) => s.documentId !== LIST_TOTALS_ID);
}

/** A description cut at a word, with "…" when cut. */
function clipped(s: string): string {
  if (s.length <= DESCRIPTION_MAX) return s;
  const cut = s.slice(0, DESCRIPTION_MAX);
  const at = cut.lastIndexOf(" ");
  return `${(at > DESCRIPTION_MAX / 2 ? cut.slice(0, at) : cut).replace(/[\s,;:.]+$/u, "")}…`;
}

/**
 * The lists' totals as one passage, in the site's language (`words`): its index is set by the caller. Null without lists.
 * "- Servizi (Servizi comunali: a chi sono rivolti…): 129" and, for events, "…: 51, di cui 12 in corso o in programma da oggi".
 */
export function totalsPassage(totals: ListTotal[], words: Messages["listTotals"]): Omit<SourcePassage, "index"> | null {
  if (!totals.length) return null;
  const lines = totals.map((t) => {
    const count = t.atLeast ? words.atLeast.replace("{count}", String(t.items)) : String(t.items);
    const current = t.current !== null ? ` ${words.current.replace("{count}", String(t.current))}` : "";
    const about = t.description && t.description.toLowerCase() !== t.name.toLowerCase() ? ` (${clipped(t.description)})` : "";
    return `- ${t.name}${about}: ${count}${current ? `,${current}` : ""}`;
  });
  return {
    documentId: LIST_TOTALS_ID,
    title: words.title,
    url: null,
    heading: null,
    content: `${words.intro}\n${lines.join("\n")}`,
  };
}

/**
 * Adds the lists' totals to an answer's sources once, numbered after them, when `asked` asks how many there are (any of
 * the texts: the question, and the search's own words). The new passage, or null when none was added.
 */
export async function addListTotals(
  sources: SourcePassage[],
  asked: (string | null | undefined)[],
  load: () => Promise<Omit<SourcePassage, "index"> | null>,
): Promise<SourcePassage | null> {
  if (!asked.some(asksHowMany) || sources.some((s) => s.documentId === LIST_TOTALS_ID)) return null;
  const passage = await load();
  if (!passage || sources.some((s) => s.documentId === LIST_TOTALS_ID)) return null;
  const added = { ...passage, index: sources.length + 1 };
  sources.push(added);
  return added;
}
