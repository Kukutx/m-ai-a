/**
 * A suggested fix for a failed quality-test case (1.0.55): why it failed, by rules on its stored result and on the
 * assistant's knowledge now, and what to change. A model writes only the text of the change (a line of instructions, a
 * topic to block, a verified answer the case gives none for), and picks the cause only when no rule fits; without a
 * model the cause and the place still come, without the text. Nothing is applied: a person makes the change, may try it
 * on the case first (POST /v1/admin/evals/{id}/cases/{caseId}/try), and saves it.
 */
import type { EvalFailure, EvalSuggestion, EvalTool } from "@m-ai-a/protocol";
import { EvalFailure as Failures } from "@m-ai-a/protocol";
import type { Logger } from "pino";
import type { Sql } from "../db/pool.js";
import { mainLanguageOf, type AssistantRow } from "../db/store.js";
import { englishName } from "../i18n/answerLanguages.js";
import { retrieve } from "../knowledge/retrieve.js";
import type { ModelRegistry } from "../models/registry.js";
import { auxAlias, helperModels } from "../runs/assist.js";
import { forModel } from "../runs/visitorText.js";
import { LEXICAL_PASS, lexicalRecall, norm, sourceMatches, type CaseRow, type ResultRow } from "./evals.js";
import { OLD_AFTER_DAYS } from "./knowledgeCheck.js";

type Fix = EvalSuggestion["fix"];
type Evidence = EvalSuggestion["evidence"];
type Check = ResultRow["checks"][number];

const NO_FIX: Fix = { target: "case", sourceId: null, documentId: null, title: null, url: null, setting: null, question: null, text: null };

/** The assistant setting a tool needs, when the test could not offer it. */
export const TOOL_SETTING: Record<EvalTool, string> = {
  search_knowledge: "agenticSearch",
  read_source_page: "agenticSearch",
  handoff_to_human: "handoff.enabled",
  open_playbook: "playbookIds",
  search_official_sources: "officialSources.enabled",
  read_law_article: "lawSources.enabled",
};

/** The guardrail setting that refused, by the guardrail's kind. */
const GUARDRAIL_SETTING: Record<string, string> = {
  term: "guardrails.blockedTerms",
  answer_term: "guardrails.blockedTerms",
  topic: "guardrails.blockedTopics",
  harmful: "guardrails.moderation",
  injection: "guardrails.promptInjection",
};

export interface SuggestDeps {
  sql: Sql;
  models: ModelRegistry;
  log: Logger;
}

export interface SuggestInput {
  runId: string;
  result: Pick<ResultRow, "case_id" | "answer" | "citations" | "outcome" | "guardrail" | "passed" | "checks" | "error"> & Partial<Pick<ResultRow, "sources" | "guardrail_detail">>;
  testCase: Pick<CaseRow, "question" | "expected_answer" | "expected_outcome" | "access">;
  assistant: AssistantRow;
}

/** What the rules found: a cause, the place to change and, for a model to write, what the text must do. */
export interface Finding {
  cause: EvalFailure;
  fix: Fix;
  evidence: Evidence;
  /** The text a model may write for the fix: a line of instructions, a topic to block, or a verified answer. */
  draft?: { kind: "instruction" | "topic" | "answer"; goal: string; passage?: string };
}

interface DocRow {
  id: string;
  source_id: string;
  title: string;
  url: string | null;
  date: string | null;
}

const oldBefore = () => new Date(Date.now() - OLD_AFTER_DAYS * 86_400_000).toISOString().slice(0, 10);
const failed = (checks: Check[], name: Check["name"]) => checks.find((c) => c.name === name && !c.passed);
const docFix = (d: Pick<DocRow, "id" | "source_id" | "title" | "url">) => ({ sourceId: d.source_id, documentId: d.id, title: d.title, url: d.url });

/** Documents of the tenant an expected-source entry names (address, id, or part of the title), the assistant's first. */
async function documentsNamed(sql: Sql, tenantId: string, sourceIds: string[], entry: string): Promise<DocRow[]> {
  const e = entry.trim();
  const url = /^https?:\/\//i.test(e) ? e.replace(/\/+$/, "").toLowerCase() : null;
  const rows = await sql<DocRow[]>`
    SELECT d.id, d.source_id, d.title, d.url, left(coalesce(d.modified_at, d.published_at), 10) AS date
    FROM documents d
    WHERE d.tenant_id = ${tenantId}
      AND (d.id = ${e}
           OR ${url !== null} AND left(lower(d.url), ${url?.length ?? 0}) = ${url ?? ""}
           OR ${url === null} AND (strpos(lower(d.title), ${e.toLowerCase()}) > 0 OR strpos(lower(coalesce(d.url, '')), ${e.toLowerCase()}) > 0))
    ORDER BY (d.source_id = ANY(${sourceIds})) DESC, d.title, d.id
    LIMIT 20`;
  return rows.filter((d) => sourceMatches(e, { documentId: d.id, title: d.title, url: d.url }));
}

/** The assistant's source of verified answers, where a new answer goes; null when it has none. */
async function answersSource(sql: Sql, a: SuggestInput["assistant"]): Promise<string | null> {
  if (!a.source_ids.length) return null;
  const [row] = await sql<{ id: string }[]>`
    SELECT id FROM knowledge_sources WHERE tenant_id = ${a.tenant_id} AND id = ANY(${a.source_ids}) AND type = 'answers' ORDER BY created_at, id LIMIT 1`;
  return row?.id ?? null;
}

/** A page the answer cited that is dated more than a year ago, other than `except`. */
async function oldCitedPage(sql: Sql, tenantId: string, cited: string[], except: string | null): Promise<DocRow | null> {
  const ids = cited.filter((id) => id !== except);
  if (!ids.length) return null;
  const [row] = await sql<DocRow[]>`
    SELECT d.id, d.source_id, d.title, d.url, left(coalesce(d.modified_at, d.published_at), 10) AS date
    FROM documents d
    WHERE d.tenant_id = ${tenantId} AND d.id = ANY(${ids}) AND left(coalesce(d.modified_at, d.published_at), 10) < ${oldBefore()}
    ORDER BY date, d.id LIMIT 1`;
  return row ?? null;
}

/**
 * The cause and the place to change, by rules only. Errors and guardrails first (nothing else could be judged), then
 * the outcome, the tools, the sources, the facts, and last the repeated answer.
 */
export async function diagnose(deps: SuggestDeps, p: SuggestInput): Promise<Finding> {
  const { sql } = deps;
  const { result: r, testCase: c, assistant: a } = p;
  const tenantId = a.tenant_id;
  const checks = r.checks ?? [];
  const verified = async (cause: EvalFailure, doc: Pick<DocRow, "id" | "source_id" | "title" | "url"> | null, evidence: Evidence, passage?: string): Promise<Finding> => ({
    cause,
    fix: { ...NO_FIX, target: "verified_answer", ...(doc ? docFix(doc) : {}), sourceId: await answersSource(sql, a), question: c.question, text: c.expected_answer },
    evidence,
    ...(c.expected_answer ? {} : { draft: { kind: "answer" as const, goal: "answer the question from the passage", ...(passage ? { passage } : {}) } }),
  });
  const retrievedNow = (documentId: string): boolean | null => (r.sources ? r.sources.some((x) => x.documentId === documentId) : null);

  if (r.error) {
    const timeout = /EVAL_CASE_TIMEOUT_MS/.test(r.error);
    return { cause: "error", fix: { ...NO_FIX, target: "settings", setting: timeout ? "EVAL_CASE_TIMEOUT_MS" : null }, evidence: [{ code: "error", params: { error: r.error } }] };
  }

  if (r.guardrail && c.expected_outcome !== "refuse") {
    return {
      cause: "guardrail",
      fix: { ...NO_FIX, target: "guardrails", setting: GUARDRAIL_SETTING[r.guardrail] ?? null },
      evidence: [{ code: "guardrail", params: { kind: r.guardrail, ...(r.guardrail_detail ? { detail: r.guardrail_detail } : {}) } }],
    };
  }

  const outcome = failed(checks, "outcome");
  if (outcome) {
    const evidence: Evidence = [{ code: "wrong_outcome", params: { expected: c.expected_outcome, got: r.outcome } }];
    if (c.expected_outcome === "handoff") {
      if (!a.handoff.enabled) return { cause: "wrong_outcome", fix: { ...NO_FIX, target: "assistant", setting: "handoff.enabled" }, evidence };
      return { cause: "wrong_outcome", fix: { ...NO_FIX, target: "instructions" }, evidence, draft: { kind: "instruction", goal: "offer to put the visitor in touch with a person for questions like this one" } };
    }
    if (c.expected_outcome === "refuse") {
      return { cause: "wrong_outcome", fix: { ...NO_FIX, target: "guardrails", setting: "guardrails.blockedTopics" }, evidence, draft: { kind: "topic", goal: "name the topic of the question, to block it" } };
    }
    return { cause: "wrong_outcome", fix: { ...NO_FIX, target: "instructions" }, evidence, draft: { kind: "instruction", goal: "answer questions like this one from the sources instead of declining or handing over" } };
  }

  const tools = failed(checks, "tools");
  if (tools) {
    const params = (tools.params ?? {}) as { tools?: string[]; notOffered?: string[] };
    const notOffered = (params.notOffered ?? []) as EvalTool[];
    if (notOffered.length) {
      const tool = notOffered[0]!;
      const setting = !deps.models.forTenant(tenantId).hasLanguageModel(a.model_alias)
        ? "modelAlias"
        : (tool === "search_knowledge" || tool === "read_source_page") && !a.source_ids.length
          ? "sourceIds"
          : (TOOL_SETTING[tool] ?? null);
      return { cause: "tool_unavailable", fix: { ...NO_FIX, target: "assistant", setting }, evidence: [{ code: "tools_not_offered", params: { tools: notOffered } }] };
    }
    const names = params.tools ?? [];
    return {
      cause: "tool_not_called",
      fix: { ...NO_FIX, target: "instructions" },
      evidence: [{ code: "tools_not_called", params: { tools: names } }],
      draft: { kind: "instruction", goal: `use the tool ${names.join(", ")} before answering questions like this one` },
    };
  }

  const cited = [...new Set(r.citations.map((x) => x.documentId))];
  const forbidden = failed(checks, "must_not_include");
  if (forbidden) {
    const terms = ((forbidden.params as { terms?: string[] } | undefined)?.terms ?? []).filter(Boolean);
    if (cited.length && terms.length) {
      // A cited page that says it: the page is the place to change.
      const [doc] = await sql<DocRow[]>`
        SELECT d.id, d.source_id, d.title, d.url, left(coalesce(d.modified_at, d.published_at), 10) AS date
        FROM documents d
        WHERE d.tenant_id = ${tenantId} AND d.id = ANY(${cited})
          AND EXISTS (SELECT 1 FROM chunks k WHERE k.document_id = d.id AND EXISTS (
                SELECT 1 FROM unnest(${terms.map((t) => t.toLowerCase())}::text[]) w WHERE strpos(lower(k.content), w) > 0))
        ORDER BY d.id LIMIT 1`;
      if (doc) {
        const old = !!doc.date && doc.date < oldBefore();
        return {
          cause: old ? "outdated" : "wrong_source",
          fix: { ...NO_FIX, target: "document", ...docFix(doc) },
          evidence: [{ code: "forbidden_in_source", params: { terms, documentId: doc.id, ...(doc.date ? { date: doc.date } : {}) } }],
        };
      }
    }
    return {
      cause: "unclear",
      fix: { ...NO_FIX, target: "instructions" },
      evidence: [{ code: "forbidden_terms", params: { terms } }],
      draft: { kind: "instruction", goal: `never state ${terms.map((t) => `«${t}»`).join(", ")} in answers like this one unless a source says it` },
    };
  }

  const sources = failed(checks, "sources");
  if (sources) {
    const entry = ((sources.params as { sources?: string[] } | undefined)?.sources ?? [])[0];
    if (entry) {
      const docs = await documentsNamed(sql, tenantId, a.source_ids, entry);
      const own = docs.find((d) => a.source_ids.includes(d.source_id));
      if (!own) {
        const other = docs[0];
        if (other) {
          return { cause: "no_knowledge", fix: { ...NO_FIX, target: "assistant", setting: "sourceIds", ...docFix(other) }, evidence: [{ code: "source_not_attached", params: { entry, sourceId: other.source_id } }] };
        }
        const isUrl = /^https?:\/\//i.test(entry);
        return { cause: "no_knowledge", fix: { ...NO_FIX, target: "source", url: isUrl ? entry : null, title: isUrl ? null : entry }, evidence: [{ code: "not_in_knowledge", params: { entry } }] };
      }
      const old = await oldCitedPage(sql, tenantId, cited, own.id);
      if (old) return { cause: "outdated", fix: { ...NO_FIX, target: "document", ...docFix(old) }, evidence: [{ code: "old_page_cited", params: { documentId: old.id, date: old.date, expected: own.id } }] };
      const given = retrievedNow(own.id);
      return verified(given ? "retrieved_ignored" : "not_retrieved", own, [{ code: given ? "given_not_cited" : given === null ? "older_result" : "not_given", params: { entry, documentId: own.id } }]);
    }
  }

  const content = failed(checks, "must_include") ?? failed(checks, "judge");
  if (content) {
    const terms = content.name === "must_include" ? (((content.params as { terms?: string[] } | undefined)?.terms ?? []) as string[]) : [];
    const reference = c.expected_answer;
    const old = await oldCitedPage(sql, tenantId, cited, null);
    if (old) return { cause: "outdated", fix: { ...NO_FIX, target: "document", ...docFix(old) }, evidence: [{ code: "old_page_cited", params: { documentId: old.id, date: old.date } }] };
    // Where the knowledge says it now: a passage with every missing phrase, or most of the reference answer's key terms.
    const holds = (text: string) =>
      terms.length ? terms.every((t) => norm(text).includes(norm(t))) : reference ? lexicalRecall(text, reference) >= LEXICAL_PASS : false;
    const found = a.source_ids.length
      ? await retrieve(sql, deps.models.forTenant(tenantId).searchFor(a.model_alias), deps.log, {
          tenantId,
          sourceIds: a.source_ids,
          access: [...new Set(["public", ...c.access])],
          // As a test run searches: what the models read is masked when the assistant masks personal data.
          query: String(forModel(a, [c.question, ...terms].join(" "))).slice(0, 300),
          limit: 12,
        })
      : [];
    const holder = found.find((x) => holds(`${x.title}\n${x.heading ?? ""}\n${x.content}`));
    const evidence: Evidence = [{ code: content.code ?? content.name, params: { ...(terms.length ? { terms } : {}) } }];
    if (!holder) {
      if (reference) return verified("no_knowledge", null, [...evidence, { code: "not_in_knowledge", params: {} }]);
      return { cause: "no_knowledge", fix: { ...NO_FIX, target: "source" }, evidence: [...evidence, { code: "not_in_knowledge", params: {} }] };
    }
    const doc = { id: holder.documentId, source_id: holder.sourceId ?? "", title: holder.title, url: holder.url };
    const given = retrievedNow(holder.documentId);
    return verified(given ? "retrieved_ignored" : "not_retrieved", doc, [...evidence, { code: given ? "given_not_used" : given === null ? "older_result" : "not_given", params: { documentId: holder.documentId } }], holder.content);
  }

  const unstable = failed(checks, "consistency");
  if (unstable) {
    const params = (unstable.params ?? {}) as Record<string, unknown>;
    const { answer: _second, ...rest } = params;
    return { cause: "unstable", fix: { ...NO_FIX, target: "assistant", setting: "style.temperature" }, evidence: [{ code: unstable.code ?? "answers_differ", params: rest }] };
  }

  return {
    cause: "unclear",
    fix: { ...NO_FIX, target: "instructions" },
    evidence: checks.filter((x) => !x.passed).map((x) => ({ code: x.code ?? x.name, params: (x.params ?? {}) as Record<string, unknown> })),
    draft: { kind: "instruction", goal: "make the assistant answer questions like this one as the test expects" },
  };
}

const DRAFT_SYSTEM =
  "You help the team that runs a customer-facing assistant fix a test it failed. You get the test's question, what the test expects, " +
  "the assistant's answer and what the change must do. Keep to the facts you are given; never invent a fact, a name or an address.";

const FORMATS = {
  instruction: "Write one instruction to add to the assistant's instructions, general for questions like this one (not the exact words), at most 200 characters. Reply with exactly one line: LINE: <the instruction>",
  topic: "Name the topic of the question in a few words, as a rule that blocks such questions (for example: medical diagnosis). Reply with exactly one line: TOPIC: <the topic>",
  answer: "Write the answer the team should verify, in two or three sentences, from the passage only. Reply with exactly one line: ANSWER: <the answer>",
} as const;
const LABEL = { instruction: "LINE", topic: "TOPIC", answer: "ANSWER" } as const;

const CAUSES = Failures.options.filter((x) => x !== "unclear" && x !== "error");
const CAUSE_FORMAT =
  `Also say the most likely cause, one of: ${CAUSES.join(", ")}. Reply with exactly two lines: CAUSE: <cause>, then LINE: <the instruction>`;

/** A labelled line of a model's reply (`LINE: …`), without Markdown around it. */
export function labelled(reply: string | null, label: string): string | null {
  if (!reply) return null;
  const m = new RegExp(`^[\\s>*_#-]*${label}[\\s*_]*[:=][\\s*_]*(.+)$`, "im").exec(reply);
  const text = m?.[1]?.replace(/[\s*_]+$/, "").trim();
  return text ? text.slice(0, 1000) : null;
}

/** The finding with its text written by a model, where one is needed and a model can write it. */
export async function suggestFix(deps: SuggestDeps, p: SuggestInput): Promise<EvalSuggestion> {
  const found = await diagnose(deps, p);
  const out: EvalSuggestion = { runId: p.runId, caseId: p.result.case_id, cause: found.cause, fix: found.fix, evidence: found.evidence, drafted: false };
  if (!found.draft) return out;
  const models = deps.models.forTenant(p.assistant.tenant_id);
  if (!models.hasLanguageModel(p.assistant.model_alias)) return out;
  const alias = auxAlias(models, p.assistant.model_alias);
  const helpers = helperModels(models, p.assistant.model_alias, alias);
  const main = mainLanguageOf(p.assistant);
  const language = found.draft.kind === "instruction" && p.assistant.instructions.trim()
    ? "the language of the assistant's instructions below"
    : main ? englishName(main) : "the language of the question";
  const unclear = found.cause === "unclear";
  const format = unclear ? CAUSE_FORMAT : FORMATS[found.draft.kind];
  const reply = await helpers.completeWithReason(alias, {
    system: `${DRAFT_SYSTEM}\nWrite in ${language}.\n${format}`,
    prompt:
      `<question>\n${p.testCase.question}\n</question>\n\n` +
      (p.testCase.expected_answer ? `<expected>\n${p.testCase.expected_answer}\n</expected>\n\n` : "") +
      `<answer>\n${p.result.answer.slice(0, 4000)}\n</answer>\n\n` +
      (found.draft.passage ? `<passage>\n${found.draft.passage.slice(0, 4000)}\n</passage>\n\n` : "") +
      (found.draft.kind === "instruction" && p.assistant.instructions.trim() ? `<instructions>\n${p.assistant.instructions.slice(0, 4000)}\n</instructions>\n\n` : "") +
      `The change must ${found.draft.goal}.\n${format}`,
    maxOutputTokens: 300,
    timeoutMs: 20_000,
  });
  if (reply.text === null) {
    deps.log.warn({ run: p.runId, case: p.result.case_id, reason: reply.reason }, "quality test: no model wrote the suggested fix");
    return out;
  }
  const text = labelled(reply.text, LABEL[found.draft.kind]);
  if (unclear) {
    const cause = labelled(reply.text, "CAUSE")?.toLowerCase().replace(/[^a-z_]/g, "");
    if (cause && (CAUSES as string[]).includes(cause)) out.cause = cause as EvalFailure;
  }
  if (text) out.fix = { ...out.fix, text: text.slice(0, found.draft.kind === "answer" ? 1000 : 300) };
  out.drafted = !!text || out.cause !== found.cause;
  return out;
}
