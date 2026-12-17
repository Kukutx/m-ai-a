/**
 * Questions written from the assistant's sources (1.0.55): a model reads passages of pages the suite does not test yet
 * and writes, for each, a question a visitor would ask with the answer the passage gives; the page is the expected
 * source. Proposals only: a person keeps the ones to add. Needs a language model (none: 409 `no_model`).
 */
import type { Logger } from "pino";
import type { Sql } from "../db/pool.js";
import type { AssistantRow } from "../db/store.js";
import { conflictBecause } from "../lib/errors.js";
import type { ModelRegistry } from "../models/registry.js";
import { auxAlias, helperModels } from "../runs/assist.js";
import { norm, sourceMatches } from "./evals.js";

/** Passages one model call reads. */
const BATCH = 5;
/** Shortest passage worth a question. */
const MIN_PASSAGE = 120;
const PASSAGE_CHARS = 1500;

export interface Generated {
  question: string;
  expectedAnswer: string | null;
  expectedSources: string[];
  tags: string[];
}

interface Passage {
  document_id: string;
  title: string;
  url: string | null;
  heading: string | null;
  content: string;
}

const SYSTEM =
  "You write test questions for a customer-facing assistant that answers from an organisation's website. For each numbered passage, " +
  "write one question a visitor of that website would really ask that the passage answers, in the passage's own language, as a visitor " +
  "writes it (short, no reference to «the passage» or «the text»), and the answer the passage gives, in one or two sentences with its facts. " +
  "Never invent a fact. For a passage with nothing a visitor would ask (a menu, a list of links, a cookie notice), write SKIP.\n" +
  "Reply with one block per passage, in order, and nothing else:\n[n] QUESTION: <question>\n[n] ANSWER: <answer>\nor\n[n] SKIP";

/** The questions and answers in a reply, by passage number (1-based). */
export function parseGenerated(reply: string): Map<number, { question: string; answer: string | null }> {
  const out = new Map<number, { question: string; answer: string | null }>();
  for (const line of reply.split("\n")) {
    const m = /^[\s*_>-]*\[?(\d{1,2})\]?[.):]?\s*[*_]*(QUESTION|ANSWER)[*_]*\s*[:=]\s*(.+)$/i.exec(line.trim());
    if (!m) continue;
    const n = Number(m[1]);
    const text = m[3]!.replace(/[\s*_]+$/, "").trim();
    if (!text) continue;
    const cur = out.get(n) ?? { question: "", answer: null };
    if (m[2]!.toUpperCase() === "QUESTION") cur.question = text.slice(0, 300);
    else cur.answer = text.slice(0, 1000);
    out.set(n, cur);
  }
  for (const [n, v] of out) if (!v.question) out.delete(n);
  return out;
}

export async function generateQuestions(
  deps: { sql: Sql; models: ModelRegistry; log: Pick<Logger, "warn"> },
  p: { tenantId: string; assistant: Pick<AssistantRow, "id" | "source_ids" | "model_alias">; suiteId: string; sourceIds: string[]; count: number; signal?: AbortSignal },
): Promise<Generated[]> {
  const { sql } = deps;
  const models = deps.models.forTenant(p.tenantId);
  if (!models.hasLanguageModel(p.assistant.model_alias)) throw conflictBecause("writing questions needs a language model for this assistant", "no_model");
  if (!p.sourceIds.length) return [];
  const cases = await sql<{ question: string; expected_sources: string[] }[]>`SELECT question, expected_sources FROM eval_cases WHERE suite_id = ${p.suiteId}`;
  const tested = cases.flatMap((c) => c.expected_sources ?? []);
  const asked = new Set(cases.map((c) => norm(c.question)));
  // The first passage with some text of each page anyone may read, pages in a new order each time; pages the suite
  // already expects are left for last.
  const rows = await sql<Passage[]>`
    SELECT * FROM (
      SELECT DISTINCT ON (d.id) d.id AS document_id, d.title, d.url, k.heading, left(k.content, ${PASSAGE_CHARS}) AS content
      FROM documents d
      JOIN chunks k ON k.document_id = d.id AND 'public' = ANY(k.access) AND length(k.content) >= ${MIN_PASSAGE}
      WHERE d.tenant_id = ${p.tenantId} AND d.source_id = ANY(${p.sourceIds})
      ORDER BY d.id, k.ord
    ) x
    ORDER BY random() LIMIT ${p.count * 5 + tested.length}`;
  const isTested = (r: Passage) => tested.some((e) => sourceMatches(e, { documentId: r.document_id, title: r.title, url: r.url }));
  const picked = [...rows.filter((r) => !isTested(r)), ...rows.filter(isTested)].slice(0, p.count);
  if (!picked.length) return [];

  const alias = auxAlias(models, p.assistant.model_alias);
  const helpers = helperModels(models, p.assistant.model_alias, alias);
  const batches: Passage[][] = [];
  for (let i = 0; i < picked.length; i += BATCH) batches.push(picked.slice(i, i + BATCH));
  const replies = await Promise.all(
    batches.map((batch) =>
      helpers.completeWithReason(alias, {
        system: SYSTEM,
        prompt: batch.map((x, i) => `[${i + 1}] ${x.title}${x.heading ? ` > ${x.heading}` : ""}\n${x.content}`).join("\n\n"),
        maxOutputTokens: 200 * batch.length,
        timeoutMs: 60_000,
        ...(p.signal ? { signal: p.signal } : {}),
      }),
    ),
  );
  const out: Generated[] = [];
  replies.forEach((reply, b) => {
    if (reply.text === null) {
      deps.log.warn({ assistant: p.assistant.id, reason: reply.reason }, "quality test: no model wrote questions for a batch of passages");
      return;
    }
    const found = parseGenerated(reply.text);
    batches[b]!.forEach((x, i) => {
      const g = found.get(i + 1);
      if (!g || asked.has(norm(g.question))) return;
      asked.add(norm(g.question));
      out.push({ question: g.question, expectedAnswer: g.answer, expectedSources: [x.url ?? x.document_id], tags: ["generated"] });
    });
  });
  return out;
}
