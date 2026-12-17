/**
 * The knowledge check of a quality-test run (1.0.55; weekly with a suite's schedule): what in an assistant's sources
 * answers never use, which old pages they still cite, and which pages of the same title say different things in a
 * section of the same name (often an old copy beside the new one). Rules on what is stored; a model reads the pairs
 * only when the suite asks for it (`modelCheck`, off by default).
 */
import type { KnowledgeCheck } from "@m-ai-a/protocol";
import type { Logger } from "pino";
import type { Sql } from "../db/pool.js";
import type { AssistantRow } from "../db/store.js";
import type { ModelRegistry } from "../models/registry.js";
import { auxAlias, helperModels } from "../runs/assist.js";
import { factsOf } from "./consistency.js";

/** Answers of the last this many days count for «never cited». */
export const NEVER_CITED_DAYS = 30;
/** A page whose own date is older than this many days is old. */
export const OLD_AFTER_DAYS = 365;
/** Answers of the last this many days count for «old pages still cited». */
const RECENT_DAYS = 7;
/** Each list holds this many; `total` counts them all. */
const LIST = 20;
/** Sections of the same name read for disagreements, at most. */
const SECTION_ROWS = 400;
const PASSAGE_CHARS = 1500;

type Doc = { documentId: string; sourceId: string; title: string; url: string | null };

const COMPARE_SYSTEM =
  "You compare two passages from the same website. Both pages have the same title and both passages are a section of the same name. " +
  "Decide whether they state different facts about the same thing (one says the office opens at 9:00, the other at 8:30; two fees for one service), " +
  "not whether they cover different things (two offices, two years, two services). " +
  "Reply in English with exactly one line and nothing else: `DISAGREE: <one short sentence saying what differs>` or `AGREE`.";

/** The model's reading of a pair: what differs, null when they agree; undefined when it gave no answer. */
export function comparedReply(text: string | null): string | null | undefined {
  if (!text) return undefined;
  const line = text.trim().split("\n").find((l) => l.trim()) ?? "";
  const m = /^\W*(disagree|agree)\b\W*(.*)$/i.exec(line.trim());
  if (!m) return undefined;
  return m[1]!.toLowerCase() === "agree" ? null : m[2]!.replace(/[*_`]+$/, "").trim().slice(0, 300) || "the two sections state different facts";
}

export async function knowledgeCheck(
  deps: { sql: Sql; models: ModelRegistry; log: Pick<Logger, "warn"> },
  p: { tenantId: string; assistant: Pick<AssistantRow, "id" | "source_ids" | "model_alias">; modelCheck: boolean; signal?: AbortSignal },
): Promise<KnowledgeCheck> {
  const { sql } = deps;
  const { tenantId, assistant: a } = p;
  const sources = a.source_ids;
  const empty: KnowledgeCheck = {
    checkedAt: new Date().toISOString(),
    documents: 0,
    neverCited: { days: NEVER_CITED_DAYS, total: 0, items: [] },
    oldCited: { olderThanDays: OLD_AFTER_DAYS, total: 0, items: [] },
    disagreeing: { modelChecked: false, total: 0, items: [] },
  };
  if (!sources.length) return empty;

  const [{ n: documents } = { n: 0 }] = await sql<{ n: number }[]>`
    SELECT count(*)::int AS n FROM documents WHERE tenant_id = ${tenantId} AND source_id = ANY(${sources})`;

  // The documents answers cited: the widget's answers of the assistant and its quality tests.
  const citedSince = (days: number) => sql`
    SELECT cited.x->>'documentId' AS id
    FROM messages m
    JOIN conversations c ON c.id = m.conversation_id AND c.tenant_id = m.tenant_id
    CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(m.citations) = 'array' THEN m.citations ELSE '[]'::jsonb END) AS cited(x)
    WHERE m.tenant_id = ${tenantId} AND c.assistant_id = ${a.id} AND m.role = 'assistant' AND m.created_at > now() - make_interval(days => ${days})
    UNION ALL
    SELECT cited.x->>'documentId'
    FROM eval_results x
    JOIN eval_runs r ON r.id = x.run_id
    CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(x.citations) = 'array' THEN x.citations ELSE '[]'::jsonb END) AS cited(x)
    WHERE r.tenant_id = ${tenantId} AND r.assistant_id = ${a.id} AND x.created_at > now() - make_interval(days => ${days})`;

  const never = await sql<(Doc & { total: number })[]>`
    SELECT d.id AS "documentId", d.source_id AS "sourceId", d.title, d.url, count(*) OVER ()::int AS total
    FROM documents d
    WHERE d.tenant_id = ${tenantId} AND d.source_id = ANY(${sources})
      AND NOT EXISTS (SELECT 1 FROM (${citedSince(NEVER_CITED_DAYS)}) k WHERE k.id = d.id)
    ORDER BY d.title, d.id LIMIT ${LIST}`;

  const cutoff = new Date(Date.now() - OLD_AFTER_DAYS * 86_400_000).toISOString().slice(0, 10);
  const old = await sql<(Doc & { date: string; citations: number; total: number })[]>`
    SELECT d.id AS "documentId", d.source_id AS "sourceId", d.title, d.url,
           left(coalesce(d.modified_at, d.published_at), 10) AS date, k.n AS citations, count(*) OVER ()::int AS total
    FROM (SELECT id, count(*)::int AS n FROM (${citedSince(RECENT_DAYS)}) c WHERE id IS NOT NULL GROUP BY id) k
    JOIN documents d ON d.id = k.id
    WHERE d.tenant_id = ${tenantId} AND d.source_id = ANY(${sources})
      AND left(coalesce(d.modified_at, d.published_at), 10) < ${cutoff}
    ORDER BY k.n DESC, d.title, d.id LIMIT ${LIST}`;

  // Sections of the same name in two documents of the same title (copies of one page in two sources have the same text).
  const sections = await sql<{ heading: string; a: Doc; b: Doc; a_text: string; b_text: string }[]>`
    SELECT ca.heading,
           json_build_object('documentId', da.id, 'sourceId', da.source_id, 'title', da.title, 'url', da.url) AS a,
           json_build_object('documentId', db.id, 'sourceId', db.source_id, 'title', db.title, 'url', db.url) AS b,
           left(ca.content, ${PASSAGE_CHARS}) AS a_text, left(cb.content, ${PASSAGE_CHARS}) AS b_text
    FROM documents da
    JOIN documents db ON db.tenant_id = da.tenant_id AND db.source_id = ANY(${sources}) AND db.id > da.id
                     AND lower(btrim(db.title)) = lower(btrim(da.title))
    JOIN chunks ca ON ca.document_id = da.id AND coalesce(btrim(ca.heading), '') <> ''
    JOIN chunks cb ON cb.document_id = db.id AND lower(btrim(cb.heading)) = lower(btrim(ca.heading))
    WHERE da.tenant_id = ${tenantId} AND da.source_id = ANY(${sources}) AND btrim(da.title) <> ''
      AND ca.content <> cb.content
    ORDER BY da.title, ca.heading, da.id, db.id
    LIMIT ${SECTION_ROWS}`;
  const pairs: KnowledgeCheck["disagreeing"]["items"] = [];
  const seen = new Set<string>();
  for (const s of sections) {
    const key = `${s.a.documentId}\u0000${s.b.documentId}\u0000${s.heading.toLowerCase()}`;
    if (seen.has(key)) continue;
    const fa = factsOf(s.a_text);
    const fb = factsOf(s.b_text);
    // Facts on both sides that are not the same: a section that states none says nothing to disagree with.
    if (!fa.length || !fb.length || (fa.length === fb.length && fa.every((x, i) => x === fb[i]))) continue;
    seen.add(key);
    pairs.push({ heading: s.heading, first: { ...s.a, facts: fa.slice(0, 20) }, second: { ...s.b, facts: fb.slice(0, 20) }, reason: null });
  }

  let disagreeing: KnowledgeCheck["disagreeing"] = { modelChecked: false, total: pairs.length, items: pairs.slice(0, LIST) };
  const models = deps.models.forTenant(tenantId);
  if (p.modelCheck && pairs.length && models.hasLanguageModel(a.model_alias)) {
    // The model reads the first pairs only, within the assistant's data limit; a pair it gives no answer for stays.
    const alias = auxAlias(models, a.model_alias);
    const helpers = helperModels(models, a.model_alias, alias);
    const text = (x: (typeof sections)[number] | undefined, which: "a_text" | "b_text") => x?.[which] ?? "";
    const kept: KnowledgeCheck["disagreeing"]["items"] = [];
    for (const pair of pairs.slice(0, LIST)) {
      const row = sections.find((s) => s.a.documentId === pair.first.documentId && s.b.documentId === pair.second.documentId && s.heading === pair.heading);
      const out = await helpers.completeWithReason(alias, {
        system: COMPARE_SYSTEM,
        prompt: `Title: ${pair.first.title}\nSection: ${pair.heading}\n\n<first>\n${text(row, "a_text")}\n</first>\n\n<second>\n${text(row, "b_text")}\n</second>`,
        maxOutputTokens: 120,
        timeoutMs: 20_000,
        ...(p.signal ? { signal: p.signal } : {}),
      });
      const reading = comparedReply(out.text);
      if (reading === undefined) {
        deps.log.warn({ assistant: a.id, reason: out.text === null ? out.reason : "no_verdict" }, "knowledge check: the model gave no reading of a pair, kept as it was");
        kept.push(pair);
      } else if (reading !== null) kept.push({ ...pair, reason: reading });
    }
    disagreeing = { modelChecked: true, total: kept.length, items: kept };
  }

  return {
    checkedAt: new Date().toISOString(),
    documents,
    neverCited: { days: NEVER_CITED_DAYS, total: never[0]?.total ?? 0, items: never.map(({ total: _t, ...d }) => d) },
    oldCited: { olderThanDays: OLD_AFTER_DAYS, total: old[0]?.total ?? 0, items: old.map(({ total: _t, ...d }) => d) },
    disagreeing,
  };
}
