/**
 * One case answered and scored on unsaved changes of the suite's assistant (1.0.55): how a suggested fix is tried before
 * a person saves it. The draft is applied as the assistant preview applies it; the case is scored as a run scores it.
 */
import type { AssistantPreviewInput, EvalResult } from "@m-ai-a/protocol";
import type { z } from "zod";
import { assistantConfig, updatedStyle, type AssistantRow } from "../db/store.js";
import { rowAtVersion } from "../assistants/versions.js";
import { helperModels } from "../runs/assist.js";
import { answerOnce, testLocale, type AnswerResult } from "../runs/answer.js";
import { forModel } from "../runs/visitorText.js";
import { answered, deterministicChecks, judgeAlias, judgeAnswer, lexicalCheck, outcomeOf, resultSources, summarize, type CaseRow, type EvalDeps } from "./evals.js";

type Draft = z.infer<typeof AssistantPreviewInput>["draft"];

/** The assistant with the draft's fields over its saved configuration, as POST /v1/admin/assistants/preview builds it. */
export function draftAssistant(base: AssistantRow, draft: Partial<Draft>): AssistantRow {
  const saved = assistantConfig(base);
  const style = draft.style ? updatedStyle(draft.style, saved.style) : saved.style;
  return rowAtVersion(base, { ...saved, ...draft, style } as typeof saved, base.version);
}

export async function tryCase(
  deps: EvalDeps & { officialReader?: import("../knowledge/officialSources.js").OfficialPageReader },
  p: { tenantId: string; assistant: AssistantRow; testCase: CaseRow; judge: boolean; signal: AbortSignal },
): Promise<Omit<EvalResult, "previous">> {
  const { assistant, testCase: c } = p;
  const started = Date.now();
  let r: AnswerResult | null = null;
  let error: string | null = null;
  try {
    r = await answerOnce(deps, {
      tenantId: p.tenantId,
      assistant,
      question: c.question,
      access: c.access,
      history: c.history ?? [],
      signal: p.signal,
      testRun: true,
      locale: await testLocale(deps.sql, p.tenantId, assistant),
    });
  } catch (err) {
    error = p.signal.aborted ? "timed out before the answer was complete" : ((err as Error).message ?? String(err)).slice(0, 500);
  }
  const checks = r ? deterministicChecks(c, r) : [];
  if (r && c.expected_answer) {
    const models = deps.models.forTenant(p.tenantId);
    const judge = judgeAlias(models, assistant.model_alias);
    checks.push(
      p.judge
        ? await judgeAnswer(helperModels(models, assistant.model_alias, judge), {
            alias: judge,
            question: forModel(assistant, c.question),
            reference: c.expected_answer,
            answer: r.answer,
            log: deps.log,
          })
        : lexicalCheck(r.answer, c.expected_answer),
    );
  }
  const { passed, score } = summarize(checks, error, r ? answered(r, assistant.source_ids.length > 0) : false);
  return {
    caseId: c.id,
    question: c.question,
    answer: r?.answer ?? "",
    citations: (r?.citations ?? []).map((x) => ({ index: x.index, title: x.title, url: x.url, documentId: x.documentId })),
    outcome: r ? outcomeOf(r) : "answer",
    guardrail: r?.guardrail?.kind ?? null,
    passed,
    score: Math.round(score * 1000) / 1000,
    checks,
    latencyMs: Date.now() - started,
    inputTokens: r?.usage.inputTokens ?? 0,
    outputTokens: r?.usage.outputTokens ?? 0,
    error,
    tools: r?.tools ?? null,
    sources: r ? resultSources(r.sources) : null,
    guardrailDetail: r?.guardrail?.detail ?? null,
  };
}
