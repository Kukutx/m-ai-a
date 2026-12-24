/**
 * One grounded answer without a conversation: the same guardrails, retrieval,
 * prompt and knowledge search as a widget run, but no stored messages and no
 * side effects. Actions, MCP tools and page tools never run here; a handoff is
 * only recorded. Used by evaluations and the MCP `ask` tool.
 */
import { baseLanguage, type Citation, type GuardrailKind } from "@m-ai-a/protocol";
import type { Logger } from "pino";
import { guardrailsOf, lawSourcesOf, mainLanguageOf, officialSourcesOf, styleOf, type AssistantRow } from "../db/store.js";
import type { Sql } from "../db/pool.js";
import { coversPassage, eventsInRange, keptApart, parallelSections, retrieve, type PeriodEvents, type SearchModels } from "../knowledge/retrieve.js";
import { searchPeriod } from "../knowledge/eventDates.js";
import { addListTotals, listTotals, totalsPassage, withoutListTotals } from "../knowledge/listings.js";
import { onlyCourtesy, type AnswerFacts } from "../insights/unanswered.js";
import { queryTokens } from "../knowledge/tokenize.js";
import { metrics } from "../lib/metrics.js";
import { quoteSettingsOf } from "../models/extractive.js";
import type { FirstModel, ModelRegistry } from "../models/registry.js";
import type { ChatTurn, SourcePassage, TextTurn, ToolCall, ToolResult } from "../models/types.js";
import { auxAlias, contextualQuery, helperModels, quotesQueryOf, turnPassages } from "./assist.js";
import { AnswerWatch, checkQuestion, TermMatcher } from "./guardrails.js";
import { answerTimeZone, buildSystemPrompt, buildUserTurn, citedAnswer, citedPassages, relativeDay, sourcesBlock, todayOf, trimHistory, withAnswerLanguage, withoutCitationMarks, type PromptClock } from "./prompt.js";
import { HANDOFF_TOOL, handoffResult, handoffToolFor, PAST_STEP_CALLS, SEARCH_TOOL, searchToolDef, STEP_CALLS, toolFacts } from "./tools.js";
import { cachedSector } from "../lib/sector.js";
import { indexedPage } from "../knowledge/pages.js";
import { SOURCE_PAGE_TOOL, sourcePageToolDef, pageOpener } from "./pageTools.js";
import { validateArguments } from "../lib/jsonSchema.js";
import { OFFICIAL_TOOL, officialSearch, officialSearchAlias, officialToolDef } from "./officialSearch.js";
import { LAW_TOOL, carryEarlierLaw, earlierLawRequests, lawProviderFor, lawReading, lawToolDef, returnDayReads, takeDayReads } from "./lawArticles.js";
import { lawChecked } from "./lawCheck.js";
import type { OfficialPageReader } from "../knowledge/officialSources.js";
import { placeholdersGiven, visitorText } from "./visitorText.js";
import { listPlaybooks, openPlaybook, PLAYBOOK_TOOL, playbookToolDef } from "../playbooks/playbooks.js";
import { addressOf, answerLanguage, handoffForeign, handoffMessage, localizedDefault, messages, ownVersion, statedLanguage, visitorLanguage } from "../i18n/messages.js";
import { withPageNames } from "../i18n/phrases.js";

const MAX_STEPS = 4;

export interface AnswerDeps {
  sql: Sql;
  models: ModelRegistry;
  log: Logger;
  /** Reads a page of an official website (tests replace it); unset = readOfficialPage. */
  officialReader?: OfficialPageReader;
}

export interface AnswerInput {
  tenantId: string;
  assistant: AssistantRow;
  question: string;
  /** Access groups for retrieval (always includes `public`). */
  access: string[];
  history?: TextTurn[];
  maxOutputTokens?: number;
  signal?: AbortSignal;
  /** Fallback answer language when the question does not show one (e.g. the eval's or caller's locale). */
  locale?: string | null;
  /** Each piece of answer text as it streams (e.g. to keep a partial answer when a time limit stops it). */
  onText?: (piece: string) => void;
  /** A preview or an evaluation (not a visitor's question): its searches of official websites count on their own. */
  testRun?: boolean;
  /** Answer with quotes of the sources only, without a language model (as RunJob.extractiveOnly). */
  extractiveOnly?: boolean;
}

export interface AnswerResult {
  answer: string;
  citations: Citation[];
  /** Every passage the answer cites, one each, before passages of one page become one citation (citedPassages). */
  cited: Citation[];
  sources: SourcePassage[];
  guardrail: { kind: GuardrailKind; detail: string } | null;
  /** The model asked to hand over to a person. */
  handoff: boolean;
  refused: boolean;
  usage: { inputTokens: number; outputTokens: number };
  deploymentId: string | null;
  /** The model that wrote the answer, as it was when it answered (registry.ts RoutedChunk.model); null: none. */
  model: FirstModel | null;
  /** The answer only quotes the sources: the built-in extractive mode wrote it, asked for or for want of a model. */
  quotes: boolean;
  latencyMs: number;
  /**
   * What Insights read to count a question without an answer (insights/unanswered.ts): the passages found; of those,
   * the ones a short follow-up got only from the topic before; whether the model looked in its sources again; whether it
   * had more than the passages to draw on (a playbook, the official websites); whether the question is only a greeting
   * or a thank-you.
   */
  facts?: Required<Pick<AnswerFacts, "passages" | "earlier" | "searched" | "otherMaterial" | "courtesy">>;
}

/** A period a search asks about (both days included, YYYY-MM-DD). */
export type SearchPeriod = { from: string; to: string };

/** The period in a search tool call: null without one; "invalid" when `from` or `to` is given but not a day. */
export function periodOf(input: Record<string, unknown>): SearchPeriod | null | "invalid" {
  if (input.from === undefined && input.to === undefined) return null;
  return searchPeriod(input.from, input.to) ?? "invalid";
}

/** Pages without event days that a search by period hands over with its list, found by the same words. */
const UNDATED_PAGES = 6;

/** The search tool's answer to `from` or `to` that is not a day. */
export const INVALID_PERIOD = "Not searched: write `from` and `to` as days, YYYY-MM-DD (for example 2026-12-20).";

/** An event's days as the list of a period shows them, with how far they are from today when the clock is known. */
function eventDays(e: Pick<SourcePassage, "eventStart" | "eventEnd">, now: PromptClock | undefined): string {
  const days = e.eventEnd ? `${e.eventStart} to ${e.eventEnd}` : `${e.eventStart}`;
  const when = now && e.eventStart ? relativeDay(e.eventStart, now.date, now.timeZone) : null;
  return when ? `${days} (starts ${when})` : days;
}

/**
 * Extra knowledge searches append passages with new numbers so earlier
 * citations stay valid. Returns the text for the model and the new passages.
 * With a period (and `opts.period`), the search lists the events dated in it instead: all of them in date order,
 * how many there are, and a passage of each not given yet (as many as fit under `max`).
 */
export function knowledgeSearch(
  sources: SourcePassage[],
  find: (q: string, exclude: string[]) => Promise<SourcePassage[]>,
  opts: {
    max?: number;
    now?: PromptClock;
    period?: (p: SearchPeriod) => Promise<PeriodEvents>;
    /** The totals of the site's lists, added to a search for how many there are (listTotalsFor). */
    totals?: () => Promise<Omit<SourcePassage, "index"> | null>;
  } = {},
) {
  const max = opts.max ?? 30;
  const seen = new Set(sources.map((x) => `${x.documentId}:${x.content.slice(0, 200)}`));
  /**
   * The search by words: passages not given yet, numbered after the others. `keep` leaves some out (with a period:
   * the documents that state event days, which the period's own list has or leaves out by their days).
   */
  const byWords = async (q: string, keep: (f: SourcePassage) => boolean = () => true, most = Infinity): Promise<{ text: string; fresh: SourcePassage[] }> => {
    // Passages already given, and the copies of their text set aside for them, are left out of the search itself:
    // its per-document limit goes to new passages, and a copy set aside (often an older summary) does not come back as new.
    // A same-named section of another page set aside with them ("Opening hours" of another office) holds that page's own facts: it stays findable,
    // and so does a copy with a word of this question that the given passage lacks (another office's name or e-mail).
    const query = q.slice(0, 300);
    const asked = queryTokens(query);
    // A short page given whole is named by its document (none of its passages is new), one given by two passages by both.
    const given = sources
      .flatMap((s) => [s, ...(s.copies ?? []).filter((c) => !parallelSections(s, c) && !keptApart(asked, c, s))])
      .flatMap((s) => s.given ?? (s.chunkId ? [s.chunkId] : []));
    const found = await find(query, given);
    const fresh: SourcePassage[] = [];
    for (const f of found) {
      const k = `${f.documentId}:${f.content.slice(0, 200)}`;
      if (!keep(f) || seen.has(k) || sources.length + fresh.length >= max || fresh.length >= most) continue;
      // A passage of a page the model opened (read_source_page) is in that page already.
      if (sources.some((s) => !s.chunkId && s.documentId === f.documentId && s.content.includes(f.content.trim()))) continue;
      // Another page's copy of text the model already has (a listing repeating an article) adds nothing.
      if (coversPassage([...sources, ...fresh].filter((x) => x.documentId !== f.documentId), f, asked)) continue;
      seen.add(k);
      fresh.push({ ...f, index: sources.length + fresh.length + 1 });
    }
    sources.push(...fresh);
    if (!fresh.length) {
      // The passages given were left out of the search, so finding nothing may only mean they were all it would find.
      const text = found.length
        ? "No new passages (the results were already provided as sources)."
        : given.length
          ? "No new passages beyond the sources already provided."
          : "No matching passages found.";
      return { text, fresh };
    }
    return { text: sourcesBlock(fresh), fresh };
  };
  const byPeriod = async (q: string, p: SearchPeriod, list: (p: SearchPeriod) => Promise<PeriodEvents>): Promise<{ text: string; fresh: SourcePassage[] }> => {
    const { total, events, pages } = await list(p);
    const span = p.from === p.to ? `on ${p.from}` : `from ${p.from} to ${p.to}`;
    const caveat =
      "Only documents that state event days are in this list and count: give this count as the number of events with a stated date, never one you add up yourself. " +
      "An event that began before the period and has not ended is on during it: list it with its last day, never leave it out as past.";
    const fresh: SourcePassage[] = [];
    // Room kept for the pages without event days found by the same words, the same in every period (see below).
    const room = q.trim().length >= 2 ? Math.min(UNDATED_PAGES, Math.floor(max / 4)) : 0;
    const today = opts.now ? todayOf(opts.now) : null;
    const lines = events.map((e) => {
      // An event already given keeps its number; a new one gets a passage while there is room.
      let index = sources.find((x) => x.documentId === e.documentId)?.index ?? fresh.find((x) => x.documentId === e.documentId)?.index;
      if (index === undefined && sources.length + fresh.length < max - room) {
        index = sources.length + fresh.length + 1;
        fresh.push({ ...e, index });
        seen.add(`${e.documentId}:${e.content.slice(0, 200)}`);
      }
      const ref = index === undefined ? "" : `[${index}] `;
      // Begun before the period: on during it; "still on" only when it has not ended by today.
      const last = e.eventEnd ?? e.eventStart;
      const on = e.eventStart && e.eventStart < p.from ? (today && last && last >= today ? " (began before the period, still on)" : " (began before the period)") : "";
      return `- ${ref}${e.title}${index === undefined && e.url ? ` (${e.url})` : ""}: ${eventDays(e, opts.now)}${on}`;
    });
    sources.push(...fresh);
    // Pages the same words find that state no event days (a page without event markup): the same for every period asked
    // with the same words (at most UNDATED_PAGES, in the room kept for them), so a longer period never hands over less
    // than a shorter one, and none depends on the model choosing to search again.
    const undated = room ? await byWords(q, (f) => !f.eventStart, room) : { text: "", fresh: [] };
    const others = undated.fresh.length
      ? `\nPages found by the words of this search that state no event days (a date, if any, is only in their text): ` +
        `add an event of one only when a day in its text falls in the period, and do not count it in the number above.\n${undated.text}`
      : " If other pages may describe more events, also search by keywords, and add only events whose day in the text falls in the period.";
    if (!total) return { text: `No document states an event date ${span}. ${caveat}${others}`, fresh: undated.fresh };
    const capped = events.length < total;
    const shown = capped ? `, the first ${events.length} by date below` : "";
    const rest = !capped
      ? ""
      : pages?.length
        ? `\nSay that there are ${total}, that these are the first ${events.length}, and give the page that lists them all: ${pages.join(" ")}`
        : `\nSay that there are ${total} and that these are the first ${events.length}; for the others, a shorter period can be asked.`;
    const text =
      `Events dated ${span} (an event over several days counts when any of its days is in the period): ${total} in all${shown}. In date order:\n` +
      `${lines.join("\n")}${rest}\n${caveat}` +
      (fresh.length ? `\n${sourcesBlock(fresh, opts.now)}` : "") +
      others;
    return { text, fresh: [...fresh, ...undated.fresh] };
  };
  return async (q: string, period?: SearchPeriod | null): Promise<{ text: string; fresh: SourcePassage[] }> => {
    if (period && opts.period) return byPeriod(q, period, opts.period);
    const found = await byWords(q);
    // A search for how many there are also gets the totals of the site's lists, once per answer (knowledge/listings.ts).
    const lists = opts.totals && sources.length < max ? await addListTotals(sources, [q], opts.totals) : null;
    if (!lists) return found;
    const fresh = [...found.fresh, lists];
    return { text: sourcesBlock(fresh, opts.now), fresh };
  };
}

/** The totals of the site's lists for one answer, in the site's language (knowledge/listings.ts). */
export function listTotalsFor(sql: Sql, scope: { tenantId: string; sourceIds: string[]; access: string[] }, a: Pick<AssistantRow, "main_language">, now: PromptClock) {
  return async () => totalsPassage(await listTotals(sql, scope, todayOf(now)), messages(mainLanguageOf(a)).listTotals);
}

/**
 * The locale of a preview or an evaluation, as a widget's answer has its widget's: the language its texts take when
 * the question does not show one. The assistant's main language, else that of its first widget that has one; else
 * none, as a widget without a language (the installation's default then applies to the texts only).
 */
export async function testLocale(sql: Sql, tenantId: string, a: Pick<AssistantRow, "id" | "main_language">): Promise<string | null> {
  const main = mainLanguageOf(a);
  if (main) return main;
  const [w] = await sql<{ default_locale: string }[]>`
    SELECT default_locale FROM widgets
    WHERE tenant_id = ${tenantId} AND assistant_id = ${a.id} AND default_locale IS NOT NULL
    ORDER BY created_at, id LIMIT 1`;
  return baseLanguage(w?.default_locale) ?? null;
}

export async function answerOnce(base: AnswerDeps, p: AnswerInput): Promise<AnswerResult> {
  // The tenant's console-connected models first, then the server's.
  const own = base.models.forTenant(p.tenantId);
  const deps = { ...base, models: p.extractiveOnly ? own.extractiveOnly() : own };
  const started = Date.now();
  const signal = p.signal ?? AbortSignal.timeout(120_000);
  const a = p.assistant;
  const g = guardrailsOf(a);
  const terms = new TermMatcher(g.blockedTerms);
  // Models see the visitor's text masked when the assistant masks personal data.
  // Earlier answers lose their citation markers: the numbers belonged to their own search.
  const visitor = visitorText(a, p.question, (p.history ?? []).map((t) => (t.role === "assistant" ? { ...t, content: withoutCitationMarks(t.content) } : t)));
  const { question, history } = visitor;
  const aux = auxAlias(deps.models, a.model_alias);
  const helpers = helperModels(deps.models, a.model_alias, aux);
  const access = [...new Set(["public", ...p.access])];
  const usage = { inputTokens: 0, outputTokens: 0 };
  const language = answerLanguage(question, p.locale);
  // Whom the organization serves (1.0.55): the prompt, the handoff tool and the built-in texts, as in a widget run.
  const sector = await cachedSector(deps.sql, p.tenantId);
  const handoffDef = handoffToolFor(false, [], sector);
  // For texts written per language (handoff message, refusals): the language of the visitor's latest messages, as written.
  const latest = [p.question, ...(p.history ?? []).filter((t) => t.role === "user").slice(-2).reverse().map((t) => t.content)];
  const spoken = { language, found: visitorLanguage(latest, p.locale).found };
  const result = (over: Partial<AnswerResult>): AnswerResult => ({
    answer: "",
    citations: [],
    cited: [],
    sources: [],
    guardrail: null,
    handoff: false,
    refused: false,
    usage,
    deploymentId: null,
    model: null,
    quotes: false,
    latencyMs: Date.now() - started,
    ...over,
  });

  // Search models only as private as the assistant's own.
  const searchModels = deps.models.searchFor(a.model_alias);
  const find = (q: string, exclude: string[] = [], m: SearchModels = searchModels) =>
    retrieve(deps.sql, m, deps.log, { tenantId: p.tenantId, sourceIds: a.source_ids, access, query: q, exclude });
  const lastUser = [...history].reverse().find((t) => t.role === "user")?.content;
  /** The text the search used: answers that only quote passages judge them against it. */
  let searched: string = question;
  /** What asked for the search (the question and its rewrite), when the sources were searched: a «how many» among them adds the lists' totals. */
  let asked: string[] = [];
  /** Passages a short follow-up got only from the topic before it (turnPassages). */
  let earlierOnly = 0;
  const [blocked, sources] = await Promise.all([
    checkQuestion({ ...deps, models: helpers }, { alias: aux, question, previous: lastUser, guardrails: g, terms, signal, language, own: { assistant: a, visitor: spoken } }),
    (async () => {
      if (!a.source_ids.length || terms.find(p.question)) return [] as SourcePassage[];
      const q = await contextualQuery(helpers, { alias: aux, question, history, useModel: a.query_rewrite, signal });
      // As a widget run: a short follow-up is searched with the previous question too, by its words only, in the
      // history as a run reads it.
      const turn = await turnPassages((x) => find(x), (x) => find(x, [], { embeddings: null }), { query: q, question, history: trimHistory(history), log: deps.log, forModel: deps.models.hasLanguageModel(a.model_alias) });
      searched = quotesQueryOf(turn, q, question);
      asked = [question, q];
      earlierOnly = turn.earlierOnly;
      return turn.sources;
    })(),
  ]);
  if (blocked) return result({ answer: blocked.message, guardrail: { kind: blocked.kind, detail: blocked.detail }, refused: true });

  const now = { date: new Date(), timeZone: answerTimeZone(styleOf(a).timeZone, null) };
  const period = (r: SearchPeriod) => eventsInRange(deps.sql, { tenantId: p.tenantId, sourceIds: a.source_ids, access }, r);
  const totals = listTotalsFor(deps.sql, { tenantId: p.tenantId, sourceIds: a.source_ids, access }, a, now);
  await addListTotals(sources, asked, totals);
  const search = knowledgeSearch(sources, find, { now, period, totals });
  const open = pageOpener(sources, (ref, part) => indexedPage(deps.sql, { tenantId: p.tenantId, sourceIds: a.source_ids, access }, ref, { part }), { now });
  const canUseTools = deps.models.hasLanguageModel(a.model_alias);
  // Playbooks only read text, so they run here too (evaluations test them).
  const playbooks = canUseTools && a.playbook_ids.length ? (await listPlaybooks(deps.sql, p.tenantId, a.playbook_ids)).filter((r) => r.enabled) : [];
  // Official websites beyond the organisation's own (1.0.50): only when set and a model of the assistant can search.
  const official = officialSourcesOf(a);
  const officialAlias = canUseTools && official.enabled && official.domains.length ? officialSearchAlias(helpers, a.model_alias, aux) : null;
  const officialDef = officialAlias ? officialToolDef(official.domains) : null;
  // National law texts (1.0.54), as in a widget run.
  const law = lawSourcesOf(a);
  const lawProvider = canUseTools && law.enabled ? lawProviderFor(law.provider) : null;
  const lawDef = lawProvider ? lawToolDef(lawProvider, law.articles) : null;
  // A preview or an evaluation counts on a day's counter of its own, as official searches do.
  const lawCounter = p.testRun ? `${a.id}:test` : a.id;
  // As a widget run: a follow-up keeps the law the previous answer relied on (here given as text: its links to the
  // site). The caller wrote that history, so the articles are read for this answer: taken from its limit and the day's
  // before anything is read, given back when they never reached the database.
  const lawCarried = lawProvider
    ? await carryEarlierLaw(
        { provider: lawProvider, log: deps.log },
        {
          sources,
          signal,
          language,
          who: { key: p.tenantId, test: !!p.testRun },
          take: async (n) => n <= law.perConversation && (await takeDayReads(deps.sql, p.tenantId, lawCounter, n, law.perDay)),
          giveBack: (n) => returnDayReads(deps.sql, p.tenantId, lawCounter, n),
        },
        earlierLawRequests(lawProvider, p.history ?? [], { links: true, question }),
      )
    : null;
  const tools = [
    ...(canUseTools && a.agentic_search && a.source_ids.length ? [searchToolDef, sourcePageToolDef] : []),
    ...(canUseTools && a.handoff.enabled ? [handoffDef] : []),
    ...(playbooks.length ? [playbookToolDef(playbooks)] : []),
    ...(officialDef ? [officialDef] : []),
    ...(lawDef ? [lawDef] : []),
  ];
  const system = buildSystemPrompt({
    assistantName: a.name,
    instructions: a.instructions,
    groundedOnly: a.grounded_only,
    tools: tools.length
      ? { search: tools.includes(searchToolDef), handoff: tools.includes(handoffDef), actions: false, official: !!officialDef, law: !!lawDef, page: tools.includes(sourcePageToolDef) }
      : undefined,
    style: styleOf(a),
    playbooks,
    masked: placeholdersGiven(visitor.masked, { history, memory: undefined, files: undefined, page: undefined }),
    sector,
  });
  const answerIn = statedLanguage(question, p.locale);
  const transcript: ChatTurn[] = [...history, { role: "user", content: buildUserTurn({ question, sources, context: undefined, now, answerIn }) + (lawCarried?.note ? `\n\n${lawCarried.note}` : "") }];
  const confirmation = handoffMessage(a, spoken);
  const searchOfficial = officialAlias
    ? officialSearch({ sql: deps.sql, models: helpers, log: deps.log, ...(deps.officialReader ? { read: deps.officialReader } : {}) }, {
        tenantId: p.tenantId,
        // A preview or an evaluation counts on a day's counter of its own: tests never use up the visitors' searches.
        assistantId: p.testRun ? `${a.id}:test` : a.id,
        testRun: p.testRun,
        conversationId: null,
        settings: official,
        sourceIds: a.source_ids,
        alias: officialAlias,
        modelAlias: a.model_alias,
        sources,
        signal,
        answerIn,
        language,
        sector,
        now,
      })
    : null;

  const readLaw = lawProvider
    ? lawReading({ sql: deps.sql, provider: lawProvider, log: deps.log }, {
        tenantId: p.tenantId,
        assistantId: lawCounter,
        conversationId: null,
        settings: law,
        sources,
        signal,
        answerIn,
        language,
        sector,
        now,
        testRun: !!p.testRun,
        used: lawCarried?.taken ?? 0,
      })
    : null;

  const watch = new AnswerWatch(terms);
  let text = "";
  /** Where the text after the last tool call starts. */
  let answerStart = 0;
  let deploymentId: string | null = null;
  let model: FirstModel | null = null;
  let quotes = false;
  let handoff = false;
  let refused = false;
  let answerTerm: string | null = null;
  /** The passages an answer that only quotes cites, when it says (a copy may stand in for a passage). */
  let cited: SourcePassage[] | null = null;
  /** The tools the model called, for the facts Insights read. */
  const called = new Set<string>();
  for (let step = 0; step < MAX_STEPS && !answerTerm; step++) {
    const lastStep = step === MAX_STEPS - 1;
    let stepText = "";
    const calls: ToolCall[] = [];
    let raw: { provider: string; deployment: string; content: unknown } | undefined;
    for await (const { deploymentId: dep, model: by, builtin, chunk } of deps.models.stream(a.model_alias, {
      system,
      messages: transcript,
      question,
      sources,
      ...quoteSettingsOf(styleOf(a), deps.models),
      quotesQuery: searched,
      maxOutputTokens: p.maxOutputTokens ?? 2048,
      signal,
      language,
      sector,
      ...(addressOf(a) !== "default" ? { address: addressOf(a) } : {}),
      // The last step keeps the tools defined (the transcript holds tool calls) but lets none be called: the model answers.
      ...(tools.length ? { tools, ...(lastStep ? { toolChoice: "none" as const } : {}) } : {}),
    })) {
      deploymentId = dep;
      model = by;
      quotes = builtin;
      if (chunk.type === "text") {
        const piece = (stepText === "" && text && !text.endsWith("\n") ? "\n\n" : "") + chunk.text;
        stepText += chunk.text;
        text += piece;
        p.onText?.(piece);
        if (g.checkAnswers && (answerTerm = watch.push(piece))) break;
      } else if (chunk.type === "usage") {
        usage.inputTokens += chunk.inputTokens;
        usage.outputTokens += chunk.outputTokens;
      } else if (chunk.type === "refusal") refused = true;
      else if (chunk.type === "tool_call") calls.push(chunk.call);
      else if (chunk.type === "raw") raw = { provider: chunk.provider, deployment: dep, content: chunk.content };
      else if (chunk.type === "sources") cited = chunk.sources;
    }
    // A provider that calls a tool all the same on the last step: no tool runs, the answer is what it wrote.
    if (lastStep && calls.length) deps.log.warn({ deployment: deploymentId, tools: calls.map((c) => c.name) }, "tool calls on the last step not run");
    if (!calls.length || refused || answerTerm || lastStep) break;
    transcript.push({ role: "assistant", content: stepText, toolCalls: calls, ...(raw ? { raw } : {}) });
    const results: ToolResult[] = [];
    if (calls.length > STEP_CALLS) deps.log.warn({ deployment: deploymentId, calls: calls.length }, "more tool calls in one step than are run");
    for (const [n, call] of calls.entries()) {
      if (n >= STEP_CALLS) {
        results.push({ callId: call.id, name: call.name, content: PAST_STEP_CALLS, isError: true });
        continue;
      }
      called.add(call.name);
      let content: string;
      if (call.name === SEARCH_TOOL) {
        const asked = periodOf(call.input);
        content = asked === "invalid" ? INVALID_PERIOD : withAnswerLanguage((await search(String(call.input.query ?? ""), asked)).text, answerIn);
      }
      else if (call.name === SOURCE_PAGE_TOOL && tools.includes(sourcePageToolDef)) {
        // Checked as the widget's runs check every tool's arguments (runs/executor.ts).
        const invalid = validateArguments(sourcePageToolDef.parameters, call.input);
        content = invalid ? `Invalid arguments: ${invalid}` : withAnswerLanguage((await open(call.input)).text, answerIn);
      }
      else if (call.name === HANDOFF_TOOL) {
        handoff = true;
        content = handoffResult({ message: confirmation, url: a.handoff.url, sector }, answerIn, handoffForeign(a, spoken, confirmation));
      } else if (call.name === PLAYBOOK_TOOL) content = withAnswerLanguage(openPlaybook(playbooks, String(call.input.name ?? "")).content, answerIn);
      else if (call.name === OFFICIAL_TOOL && searchOfficial) content = await searchOfficial(String(call.input.query ?? ""));
      else if (call.name === LAW_TOOL && readLaw) content = await readLaw(call.input);
      else content = `Unknown tool "${call.name}".`;
      results.push({ callId: call.id, name: call.name, content, isError: false });
    }
    transcript.push({ role: "tool", results });
    answerStart = text.length;
  }
  if (answerTerm) {
    metrics.guardrails.inc({ result: "blocked", rule: "answer_term" });
    return result({ answer: ownVersion(a, "refusalMessage", spoken) ?? localizedDefault(g.refusalMessage, language, "guardrailRefusal", addressOf(a)), sources, guardrail: { kind: "answer_term", detail: answerTerm }, refused: true, deploymentId, model, handoff });
  }
  // The model failed after a tool call and the quoting mode answered: the quotes are the answer, without what the model
  // had written before the call (as a widget answer).
  if (quotes) text = text.slice(answerStart).trimStart();
  if (refused && !text.trim()) text = messages(language, addressOf(a)).refusal;
  // The widget shows the handoff confirmation on its own; here the answer is all there is.
  else if (handoff && !text.trim()) text = a.handoff.url ? `${confirmation}\n\n${a.handoff.url}` : confirmation;
  // As a widget answer: an act or article the run did not read, or a number its law passages do not state, goes. Quotes
  // are the sources' own words.
  if (lawProvider && !handoff && text.trim() && !quotes) text = lawChecked(text, { sources: cited ?? sources, provider: lawProvider, language }).text;
  // A refusal cites nothing, even when the model numbered sources in it.
  // As a widget answer is stored: loose numbers as markers, without markers that name no citation.
  const { text: answer, citations } = citedAnswer(text, cited ?? sources, !refused);
  // A PDF's pages named in the answer's language («Pagina 4»), as under a widget's answer.
  const shown = citations.map((c) => ({ ...c, title: withPageNames(c.title, language) }));
  // As a widget run counts them (runs/executor.ts): the lists' totals are no passages found.
  const passages = withoutListTotals(sources).length;
  const facts = { passages, earlier: Math.min(earlierOnly + (lawCarried?.passages.length ?? 0), passages), ...toolFacts([...called]), courtesy: onlyCourtesy(question) };
  return result({ answer: answer.trim(), citations: shown, cited: citedPassages(text, cited ?? sources, !refused), sources, handoff, refused, deploymentId, model, quotes, facts });
}
