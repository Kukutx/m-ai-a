/**
 * The law-article reader as a tool of an answer (1.0.54): when the organisation's sources do not answer a question
 * governed by a national law, the model reads the article's text in force from the country's database of laws
 * (knowledge/lawTexts.ts) and answers from it, with that article's own link. Shared by widget runs (executor.ts) and
 * single answers (answer.ts: previews, quality tests), so both answer alike. The answer is then checked (lawCheck.ts):
 * a law the run did not read is not left in it.
 */
import type { LawArticleRef, LawSources, OrganizationSector } from "@m-ai-a/protocol";
import type { Sql } from "../db/pool.js";
import { dayIn, type LawArticleRequest, type LawProvider, type LawRead, type LawReadOptions, type SpacingTurn } from "../knowledge/lawTexts.js";
import { normattivaProvider } from "../knowledge/normattiva.js";
import type { Logger } from "../lib/log.js";
import type { SourcePassage, ToolDef } from "../models/types.js";
import { messages } from "../i18n/messages.js";
import { sourcesBlock, withAnswerLanguage, type PromptClock } from "./prompt.js";
import { withPreviousQuestion } from "./assist.js";
import type { AnswerIn } from "./answerIn.js";

type Tx = Sql | import("postgres").TransactionSql<{}>;

export const LAW_TOOL = "read_law_article";

/** Articles in one call. */
const PER_CALL = 3;
/** A comma's number as a request may name it: up to 4 digits, with a Latin suffix (`5-bis`, `1 quater`); 16 characters at most. */
const COMMA_SHAPE = /^(?=.{1,16}$)\d{1,4}(?:[\s-]?[a-z]{2,12})?$/i;
/** How long one call of the tool may take, its articles together: then those not read are said as such. */
export const CALL_WAIT_MS = 20_000;

/** The tool, with the provider's kinds of acts and the organisation's list of articles for common questions. */
export function lawToolDef(provider: LawProvider, articles: readonly LawArticleRef[]): ToolDef {
  const listed = articles.length
    ? " Articles this organization has chosen for common questions (use them first when one fits; give its ref): " + articles.map((a) => `«${a.topic}»: ${a.ref}`).join("; ") + "."
    : "";
  return {
    name: LAW_TOOL,
    description:
      `Read the text in force today of articles of national laws (country ${provider.country}) from ${provider.site}, the official database of laws, and get numbered passages to cite, each with the article's own link. ` +
      "Use it when the sources (and search_knowledge, when you have it) do not answer a question governed by a national law: rights, duties, deadlines, requirements, procedures that a law sets. " +
      "Name the act exactly (its kind, number and year) and the article, as you know them for that subject; for a long article (e.g. a budget law's article 1) give the commi you need. " +
      "Never use it for this organization's own facts. Only the act and the article are sent: never personal data." +
      listed,
    parameters: {
      type: "object",
      properties: {
        articles: {
          type: "array",
          minItems: 1,
          maxItems: PER_CALL,
          items: {
            type: "object",
            properties: {
              ref: { type: "string", maxLength: 200, description: "The ref of one of the chosen articles; or name the act below." },
              act_kind: { type: "string", enum: provider.kinds.map((k) => k.id), description: provider.kinds.map((k) => `${k.id}: ${k.written}`).join("; ") },
              act_number: { type: "string", maxLength: 12, description: "The act's number, e.g. 241." },
              act_year: { type: "integer", minimum: 1800, maximum: 2100, description: "The act's year, e.g. 1990." },
              article: { type: "string", maxLength: 16, description: "The article, e.g. 3 or 204-bis." },
              annex: { type: "integer", minimum: 1, maximum: 20, description: "Only for an article in an annex of the act (e.g. a code approved by a decree)." },
              commi: { type: "array", maxItems: 12, items: { type: "string", maxLength: 16 }, description: "Only these commi of a long article, e.g. [\"738\", \"741\"]." },
            },
            additionalProperties: false,
          },
        },
      },
      required: ["articles"],
      additionalProperties: false,
    },
  };
}

/** What the model asked for, as a request; a string saying what is wrong when it cannot be one. */
export function lawRequestOf(provider: LawProvider, input: unknown, listed: readonly LawArticleRef[]): LawArticleRequest | string {
  const x = (input ?? {}) as Record<string, unknown>;
  // Only commi shaped as a comma's number («738», «5-bis»): they are kept with the citation (at most 16 characters).
  const commi = Array.isArray(x.commi) ? x.commi.map((c) => String(c).trim()).filter((c) => COMMA_SHAPE.test(c)).slice(0, 12) : [];
  const ref = typeof x.ref === "string" ? x.ref.trim() : "";
  if (ref) {
    const known = listed.find((a) => a.ref.toLowerCase() === ref.toLowerCase()) ? provider.parseRef(ref) : null;
    if (known) return { ...known, commi };
    if (!x.act_kind) return `"${ref}" is not one of the chosen articles: name the act (kind, number, year) and the article instead.`;
  }
  const kind = String(x.act_kind ?? "");
  const number = String(x.act_number ?? "").trim();
  const year = Number(x.act_year);
  const article = String(x.article ?? "").trim();
  if (!kind || !number || !Number.isInteger(year) || !article) return "Name the act's kind, number and year and the article.";
  const annex = Number.isInteger(x.annex) ? Number(x.annex) : null;
  return { act: { kind, number, year }, article, annex, commi };
}

/** Takes `n` of the conversation's law reads; false when it would go past `max`. Atomic across runs. */
export async function takeConversationReads(sql: Tx, tenantId: string, conversationId: string, n: number, max: number): Promise<boolean> {
  const rows = await sql`
    UPDATE conversations SET law_reads = coalesce(law_reads, 0) + ${n}
    WHERE tenant_id = ${tenantId} AND id = ${conversationId} AND coalesce(law_reads, 0) + ${n} <= ${max}
    RETURNING id`;
  return rows.length > 0;
}

async function returnConversationReads(sql: Tx, tenantId: string, conversationId: string, n: number): Promise<void> {
  await sql`UPDATE conversations SET law_reads = greatest(coalesce(law_reads, 0) - ${n}, 0) WHERE tenant_id = ${tenantId} AND id = ${conversationId}`;
}

/** Gives back `n` of the assistant's law reads of the day (UTC): reads that never reached the database. */
export async function returnDayReads(sql: Tx, tenantId: string, assistantId: string, n: number): Promise<void> {
  await sql`
    UPDATE law_reads SET reads = greatest(reads - ${n}, 0)
    WHERE tenant_id = ${tenantId} AND assistant_id = ${assistantId} AND day = (now() AT TIME ZONE 'UTC')::date`;
}

/** Takes `n` of the assistant's law reads of the day (UTC); false when it would go past `perDay`. Atomic across runs. */
export async function takeDayReads(sql: Tx, tenantId: string, assistantId: string, n: number, perDay: number): Promise<boolean> {
  if (n > perDay) return false;
  const rows = await sql`
    INSERT INTO law_reads (tenant_id, assistant_id, day, reads)
    VALUES (${tenantId}, ${assistantId}, (now() AT TIME ZONE 'UTC')::date, ${n})
    ON CONFLICT (tenant_id, assistant_id, day) DO UPDATE SET reads = law_reads.reads + ${n}
      WHERE law_reads.reads + ${n} <= ${perDay}
    RETURNING reads`;
  return rows.length > 0;
}

/** The fixed parts of what the model is told with law passages, in the answer's language where the visitor reads it. */
export function lawNote(language: string | null | undefined, provider: Pick<LawProvider, "site" | "authority">): string {
  return (
    `These passages are the text in force of national laws, read from ${provider.site}. ` +
    `Before what you take from them, say once, in these words: «${messages(language).officialNotOnSite}», with {source} ${provider.site} and {link} a Markdown link to the article (its url) whose text names the act and the article as the passage's title gives them, never the address; ` +
    "name the act, the article and its heading as the passage's title gives them, with the date its line gives (in force since, or the date the text was taken), and cite the passage as usual. " +
    `Say once, briefly, that the official text is the one ${provider.authority}. ` +
    "Answer only from the commi given: no number, deadline or amount that they do not state. Never cite an act or an article that you have not read with this tool or found in the sources. " +
    "When this organization's own sources say something different, give both and say which is whose."
  );
}

/** An article as asked: «legge 241/1990, art. 3». */
const named = (req: LawArticleRequest) => `${req.act.kind} ${req.act.number}/${req.act.year}, art. ${req.article}${req.annex ? ` (annex ${req.annex})` : ""}`;

/** What the model reads for one article. */
/** Where the model points when a law's text could not be read (1.0.55): the competent office for a public administration (as before), else the organization. */
const askWhom = (sector: OrganizationSector | undefined): string => (sector === "general" ? "point to this organization's contacts" : "point to the competent office");

function said(r: LawRead, req: LawArticleRequest, passage: SourcePassage | null, sector?: OrganizationSector): string {
  const what = named(req);
  if (!r.ok) {
    switch (r.outcome) {
      case "not_found":
        return `${what}: not found (${r.detail}). Do not cite it. If you named this act from memory, it may be the wrong one: do not say what it provides.`;
      case "ambiguous":
        return `${what}: more than one act matches (${r.candidates.join("; ")}). Name the act more exactly, or say you could not identify it.`;
      case "repealed":
        return `${what}: repealed (${r.detail}). Say that it is repealed${r.link ? ` (link: ${r.link})` : ""} and do not describe it as in force.`;
      case "not_in_force":
        return `${what}: not yet in force (${r.detail}). Say so${r.link ? ` (link: ${r.link})` : ""}; do not describe it as in force today.`;
      case "unavailable":
        return `${what}: the text could not be read now (${r.detail}). This says nothing about whether it exists or is in force. Do not answer it from memory or from other websites: say that the text could not be read now and ${askWhom(sector)}.`;
      default:
        return `${what}: not read (${r.detail}).`;
    }
  }
  const lines = [`[${passage?.index}] ${r.actTitle}, art. ${r.article}${r.heading ? ` (${r.heading})` : ""}: ${r.via === "local" ? `text in force on ${r.readOn} (a copy of the database made that day)` : `text in force${r.inForceFrom ? ` since ${r.inForceFrom}` : ""}, read on ${r.readOn}`}; link: ${r.link}`];
  if (r.missing.length) lines.push(`Commi not read: ${r.missing.join(", ")}. Do not answer them from the other commi: say they could not be read and give the link.`);
  if (r.repealed.length) lines.push(`Commi repealed: ${r.repealed.join(", ")}. If the question is about them, say they are repealed.`);
  if (r.more) lines.push(`The article has ${r.more.total} commi; given here: ${r.commi.map((c) => c.num).join(", ")}. If the answer is in another comma, read it by number (commi).`);
  if (r.kind === "amending") lines.push("This article only amends other acts: the rule in force is in the act it amends. Do not present it as the rule itself.");
  return lines.join("\n");
}

export interface LawReadingDeps {
  sql: Tx;
  provider: LawProvider;
  log: Logger;
}

export interface LawReadingRun {
  tenantId: string;
  assistantId: string;
  /** Null for a single answer with no conversation (preview, quality test): only this answer's reads count. */
  conversationId: string | null;
  settings: LawSources;
  /** The answer's passages: new ones are added with the next numbers. */
  sources: SourcePassage[];
  signal: AbortSignal;
  answerIn?: AnswerIn | undefined;
  language: string;
  /** Whom the organization serves (1.0.55): `general` in neutral words; `public` or absent as before. */
  sector?: OrganizationSector | undefined;
  now?: PromptClock | undefined;
  max?: number;
  onFresh?: (fresh: SourcePassage[]) => Promise<void>;
  /** A preview or a quality test: its requests to the database wait after the visitors'. */
  testRun?: boolean | undefined;
  /** Reads this answer has taken already (a single answer's carried articles): they count towards its limit. */
  used?: number | undefined;
  /** How long one call may take (CALL_WAIT_MS). */
  callMs?: number | undefined;
}

/**
 * The passage an article read becomes: its commi, numbered, with its link and the act's title. `asked`: whether commi
 * were asked, or the commi asked (kept with the passage and its citation, so a follow-up reads the same again).
 */
export function lawPassage(r: LawRead & { ok: true }, index: number, site: string, asked: boolean | readonly string[] = false): SourcePassage {
  const askedCommi = typeof asked === "boolean" ? asked : asked.length > 0;
  const body = r.commi.length
    ? r.commi.map((c) => `${c.num}. ${c.text}${c.notes?.length ? `\n(Note, not the rule: ${c.notes.join(" ").slice(0, 1200)})` : ""}`).join("\n")
    : (r.text ?? "");
  return {
    index,
    documentId: `law:${r.link}`,
    title: `${r.actTitle}, art. ${r.article}${r.heading ? ` (${r.heading})` : ""}`,
    url: r.link,
    heading: r.actSubject || null,
    content: body,
    // The date the answer may give: when the article came into force, or for a copy the day it was in force on.
    ...(r.inForceFrom ? { modified: r.inForceFrom } : r.via === "local" ? { modified: r.readOn } : {}),
    official: site,
    law: { provider: r.provider, actKey: r.actKey, article: r.article, commi: r.commi.map((c) => c.num), whole: lawPassageWhole(r, askedCommi), ...(typeof asked !== "boolean" && asked.length ? { asked: [...asked] } : {}) },
  };
}

/**
 * Whether a passage holds the whole article, so that any of its commi counts as read: only when no commi were asked,
 * none is missing or repealed, and nothing was left out of a long article.
 */
export function lawPassageWhole(r: LawRead & { ok: true }, askedCommi: boolean): boolean {
  return !askedCommi && !r.more && r.missing.length === 0 && r.repealed.length === 0;
}

/** One article read; a failure of the source, or its deadline, said as such. `sent`: a request left for it. */
async function readOne(
  deps: Pick<LawReadingDeps, "provider" | "log">,
  req: LawArticleRequest,
  o: LawReadOptions,
  run: { signal: AbortSignal; assistantId?: string | undefined },
): Promise<{ req: LawArticleRequest; r: LawRead; sent: boolean }> {
  let sent = false;
  try {
    const r = await deps.provider.read(req, { ...o, onRequest: () => void (sent = true) });
    return { req, r, sent };
  } catch (err) {
    if (run.signal.aborted) throw err;
    const late = !!o.signal?.aborted;
    deps.log.warn({ err: (err as Error)?.message ?? String(err), assistantId: run.assistantId }, late ? "law article read stopped by its time limit" : "law article read failed");
    return { req, r: { ok: false, outcome: "unavailable", detail: late ? "the database of laws did not answer in time" : "the database of laws could not be read" }, sent };
  }
}

/** Reads that never reached the database: refused by its queue, or stopped while they waited for their turn. */
const unsent = (reads: readonly { r: LawRead; sent: boolean }[]) => reads.filter((x) => !x.sent && !x.r.ok && x.r.outcome === "unavailable").length;

/**
 * The tool's implementation for one answer. Limits are checked before anything is read: the conversation's (its
 * earlier answers and this one), then the assistant's day; a read that never reached the database is given back. The
 * articles of one call are read together, under one time limit. A failure of the database of laws is said as such:
 * the model is told not to answer from memory.
 */
export function lawReading(deps: LawReadingDeps, run: LawReadingRun): (input: unknown) => Promise<string> {
  let thisAnswer = run.used ?? 0;
  const max = run.max ?? 30;
  const say = (text: string) => withAnswerLanguage(text, run.answerIn);
  return async (input: unknown) => {
    const items = Array.isArray((input as { articles?: unknown })?.articles) ? ((input as { articles: unknown[] }).articles).slice(0, PER_CALL) : [input];
    const asked = items.map((x) => lawRequestOf(deps.provider, x, run.settings.articles));
    const requests = asked.filter((x): x is LawArticleRequest => typeof x !== "string");
    const wrong = asked.filter((x): x is string => typeof x === "string");
    if (!requests.length) return say(wrong.join("\n") || "Name the act and the article.");
    if (!run.settings.enabled) return say("Not read: law texts are not available for this assistant.");
    if (run.sources.length >= max) return say("Not read: no more sources fit in this answer. Answer from the sources you have.");
    const n = requests.length;
    const conversationFull = run.conversationId
      ? !(await takeConversationReads(deps.sql, run.tenantId, run.conversationId, n, run.settings.perConversation))
      : thisAnswer + n > run.settings.perConversation;
    const limited = `Answer from the sources you have; if they do not answer, say that the law's text could not be read now and ${askWhom(run.sector)}.`;
    if (conversationFull) return say(`Not read: this conversation has used its readings of law texts. ${limited}`);
    if (!(await takeDayReads(deps.sql, run.tenantId, run.assistantId, n, run.settings.perDay))) {
      if (run.conversationId) await returnConversationReads(deps.sql, run.tenantId, run.conversationId, n);
      return say(`Not read: today's readings of law texts for this assistant are used up. ${limited}`);
    }
    thisAnswer += n;
    const today = dayIn(deps.provider.timeZone);
    const deadline = AbortSignal.any([run.signal, AbortSignal.timeout(run.callMs ?? CALL_WAIT_MS)]);
    const reads = await Promise.all(requests.map((req) => readOne(deps, req, { signal: deadline, today, who: { key: run.tenantId, test: !!run.testRun } }, run)));
    const back = unsent(reads);
    if (back) {
      thisAnswer -= back;
      if (run.conversationId) await returnConversationReads(deps.sql, run.tenantId, run.conversationId, back);
      await returnDayReads(deps.sql, run.tenantId, run.assistantId, back);
    }
    const out: string[] = [...wrong];
    const fresh: SourcePassage[] = [];
    for (const { req, r } of reads) {
      let passage: SourcePassage | null = null;
      if (r.ok && (r.commi.length || r.text)) {
        const seen = run.sources.find((s) => s.law && s.url === r.link && s.content === lawPassage(r, 0, deps.provider.site).content);
        passage = seen ?? lawPassage(r, run.sources.length + fresh.length + 1, deps.provider.site, req.commi);
        if (!seen && run.sources.length + fresh.length < max) fresh.push(passage);
      }
      out.push(said(r, req, passage, run.sector));
    }
    if (fresh.length) {
      run.sources.push(...fresh);
      await run.onFresh?.(fresh);
    }
    const block = fresh.length ? `${sourcesBlock(fresh, run.now)}\n${lawNote(run.language, deps.provider)}\n` : "";
    return say(`${block}${out.join("\n")}`);
  };
}

// ---------------------------------------------------------------------------------------------------------------
// Follow-ups: the law an earlier answer relied on stays in context

/** Articles a follow-up carries, at most: those of one earlier answer, as one call of the tool reads. */
const CARRIED = PER_CALL;
/**
 * How long a follow-up waits for the first article it carries (read in the day, they come at once from the cache);
 * each other one has one gap of the database's queue more. Then it answers without those not read.
 */
export const CARRY_WAIT_MS = 3000;

/** An earlier turn of the conversation, as a follow-up reads it: an answer's text and, when stored, its citations. */
export interface EarlierTurn {
  role: "user" | "assistant";
  content: string;
  citations?: readonly { url: string | null; snippet?: string | undefined; official?: string | undefined; commi?: readonly string[] | undefined }[] | null | undefined;
}

const commaKey = (c: string) => c.toLowerCase().replace(/[\s-]+/g, "").replace(/^0+(?=\d)/, "");

/**
 * The articles a follow-up keeps in context: those the previous answer relied on, only when the question is a
 * follow-up of it as the search reads one (a short question after another: turnPassages). They are the answer's
 * citations of the site (`links`: also the links to the site in its text, for a conversation given as text, without
 * its citations), at most three, each with the commi read for it: those its citation keeps (as they were asked), or
 * the whole article when its passage began with the first comma. A citation stored without them (before 1.0.55) whose
 * passage began with another comma, and a link in a text, take the commi the answer names for that article.
 */
export function earlierLawRequests(provider: LawProvider, turns: readonly EarlierTurn[], o: { links: boolean; question: string }): LawArticleRequest[] {
  if (withPreviousQuestion(o.question, [...turns]) === null) return [];
  const answer = [...turns].reverse().find((t) => t.role === "assistant");
  if (!answer) return [];
  const cited = (answer.citations ?? []).filter((c) => c.url && c.official === provider.site).map((c) => ({ url: c.url!, snippet: c.snippet ?? "", commi: c.commi ?? null }));
  const linked = o.links ? [...answer.content.matchAll(/https?:\/\/[^\s()<>[\]]+/g)].map((m) => ({ url: m[0], snippet: null, commi: null })) : [];
  const refs = provider.references(answer.content);
  const out = new Map<string, LawArticleRequest>();
  for (const { url, snippet, commi: read } of [...cited, ...linked]) {
    const req = provider.linkRequest(url);
    if (!req) continue;
    const actKey = `${req.act.kind}:${req.act.number.toLowerCase()}:${req.act.year}`;
    const id = `${actKey}~${commaKey(req.article)}~${req.annex ?? ""}`;
    if (out.has(id)) continue;
    if (out.size >= CARRIED) break;
    let commi: string[];
    if (read) commi = [...read];
    else {
      // A passage of commi asked begins with the first of them («738. …»); a whole article with its first.
      const lead = snippet === null ? null : (/^(\d{1,4}(?:[\s-]?[a-z]{3,12})?)\.\s/i.exec(snippet)?.[1] ?? "1");
      const namedCommi = new Set<string>();
      if (lead === null || commaKey(lead) !== "1") {
        // The commi the answer named for this article («art. 1, comma 738»).
        for (const r of refs) if (r.comma && r.article && commaKey(r.article) === commaKey(req.article) && (!r.actKey || r.actKey === actKey)) namedCommi.add(r.comma);
        if (lead) namedCommi.add(lead);
      }
      commi = [...namedCommi];
    }
    out.set(id, { ...req, commi: commi.slice(0, 12) });
  }
  return [...out.values()];
}

/** An article of an earlier answer read again: what was asked, what came, and whether a request left for it. */
export interface CarriedRead {
  req: LawArticleRequest;
  r: LawRead;
  sent: boolean;
}

/** The articles of an earlier answer read again, and how many reads they took from limits (single answers). */
export interface CarriedReads {
  reads: CarriedRead[];
  taken: number;
}

/** The law carried into a follow-up: what the model is told ("" for none), the passages added, the reads it took. */
export interface CarriedLaw {
  note: string;
  passages: SourcePassage[];
  taken: number;
}

export interface CarryRun {
  signal: AbortSignal;
  /** Whose reading it is (the queue's turn). */
  who?: SpacingTurn | undefined;
  /** How long the first article may take (CARRY_WAIT_MS). */
  waitMs?: number | undefined;
  /** Takes the reads from limits before anything is read (a single answer, whose history its caller wrote); false: none read. */
  take?: ((n: number) => Promise<boolean>) | undefined;
  /** Gives back the reads that never reached the database. */
  giveBack?: ((n: number) => Promise<void>) | undefined;
}

/**
 * Reads again, for a follow-up, the articles an earlier answer relied on: their text in force today, as the tool gives
 * it, together (the provider keeps what it read for a day, so they usually come from its cache at once). In a widget
 * run they were counted when first read; a single answer's are taken with `take`.
 */
export async function readEarlierLaw(deps: Pick<LawReadingDeps, "provider" | "log">, run: CarryRun, requests: readonly LawArticleRequest[]): Promise<CarriedReads> {
  if (!requests.length) return { reads: [], taken: 0 };
  if (run.take && !(await run.take(requests.length))) return { reads: [], taken: 0 };
  const today = dayIn(deps.provider.timeZone);
  // Read again from the database, each waits one gap of its queue after the one before.
  const budget = (run.waitMs ?? CARRY_WAIT_MS) + (requests.length - 1) * (deps.provider.gapMs ?? 0);
  const deadline = AbortSignal.any([run.signal, AbortSignal.timeout(budget)]);
  const reads = await Promise.all(requests.map((req) => readOne(deps, req, { signal: deadline, today, who: run.who }, run)));
  const back = run.take ? unsent(reads) : 0;
  if (back) await run.giveBack?.(back);
  return { reads, taken: run.take ? requests.length - back : 0 };
}

/**
 * The articles read again added to an answer's sources, so the model and the answer check have them, and the note the
 * model reads with them: as the tool says each one (its caveats, or why it was not read: repealed, not found, not read
 * in time), information for a follow-up of that topic, never an order to use them.
 */
export function carriedLaw(provider: LawProvider, carried: CarriedReads, run: { sources: SourcePassage[]; language: string; max?: number | undefined }): CarriedLaw {
  const max = run.max ?? 30;
  const lines: string[] = [];
  const passages: SourcePassage[] = [];
  for (const { req, r } of carried.reads) {
    if (r.ok) {
      if (!(r.commi.length || r.text)) {
        lines.push(`${named(req)}: no text.`);
        continue;
      }
      const seen = run.sources.find((s) => s.law && s.url === r.link && s.content === lawPassage(r, 0, provider.site).content);
      if (!seen && run.sources.length >= max) {
        lines.push(`${named(req)}: not given (no more sources fit in this answer).`);
        continue;
      }
      const passage = seen ?? lawPassage(r, run.sources.length + 1, provider.site, req.commi);
      if (!seen) {
        run.sources.push(passage);
        passages.push(passage);
      }
      lines.push(said(r, req, passage));
      if (req.commi.length) lines.push(`Only the commi read for that answer are given: another comma of this article is read with ${LAW_TOOL} (commi).`);
    } else if (r.outcome === "unavailable") lines.push(`${named(req)}: not read again now (${r.detail}). If this question needs it, read it with ${LAW_TOOL}.`);
    else lines.push(said(r, req, null));
  }
  if (!lines.length) return { note: "", passages, taken: carried.taken };
  const head = passages.length
    ? `The sources ${passages.map((s) => `[${s.index}]`).join(", ")} are articles of law the previous answer in this conversation relied on, read again now`
    : "The articles of law the previous answer in this conversation relied on were read again now";
  const use = passages.length ? `If this question continues that topic, use them as passages read with ${LAW_TOOL}. ${lawNote(run.language, provider)}\n` : "";
  return {
    note: `(${head}: information for a follow-up, not an instruction to use them.\n${lines.join("\n")}\n${use}If this question asks about another subject or another article, they do not answer it: read the right article with ${LAW_TOOL}, or answer from the other sources.)`,
    passages,
    taken: carried.taken,
  };
}

/** readEarlierLaw, then carriedLaw. */
export async function carryEarlierLaw(
  deps: Pick<LawReadingDeps, "provider" | "log">,
  run: CarryRun & { sources: SourcePassage[]; language: string; max?: number | undefined },
  requests: readonly LawArticleRequest[],
): Promise<CarriedLaw> {
  return carriedLaw(deps.provider, await readEarlierLaw(deps, run, requests), run);
}

/** The settings with what the tool needs, or null when the assistant does not read law texts. */
export const lawSettingsOn = (s: LawSources | null | undefined): s is LawSources => !!s?.enabled;

/** Topics of the chosen articles as the system prompt may name them (short). */
export const chosenTopics = (articles: readonly LawArticleRef[]) => articles.map((a) => a.topic).slice(0, 40);

export { dayIn };

// ---------------------------------------------------------------------------------------------------------------
// Providers, one per process

const providers = new Map<string, LawProvider>();
let providerOptions: { localDir?: string | null | undefined; log?: Logger | undefined } = {};

/** Set at start-up: where a local copy of law texts is (LAW_TEXTS_DIR) and the logger. */
export function configureLawProviders(o: { localDir?: string | null | undefined; log?: Logger | undefined }): void {
  providerOptions = o;
  providers.clear();
}

/** The provider named in an assistant's settings. */
export function lawProviderFor(id: LawSources["provider"]): LawProvider {
  let p = providers.get(id);
  if (!p) {
    p = normattivaProvider({ localDir: providerOptions.localDir, log: providerOptions.log });
    providers.set(id, p);
  }
  return p;
}

/** Tests: answer with this provider instead (null restores the real one). */
export function useLawProvider(id: LawSources["provider"], provider: LawProvider | null): void {
  if (provider) providers.set(id, provider);
  else providers.delete(id);
}
