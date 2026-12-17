/**
 * Same question, same answer (1.0.55): two answers to one question are compared by what they state and the sources they
 * cite, not by their wording. The facts are what a visitor acts on: numbers and amounts, times, phone numbers, e-mail
 * addresses and links. Citation markers are left out: their numbers belong to each answer's own search.
 */
import type { EvalOutcome, EvalResult } from "@m-ai-a/protocol";
import type { AnswerResult } from "../runs/answer.js";

type Check = EvalResult["checks"][number];
type Answer = Pick<AnswerResult, "answer" | "citations" | "guardrail" | "refused" | "handoff"> & Partial<Pick<AnswerResult, "cited">>;

const MARKER = /\[\d+(?:\s*[,–-]\s*\d+)*\]/g;
const LINK = /\bhttps?:\/\/[^\s<>()[\]"'`]+/gi;
const EMAIL = /[\p{L}\p{N}._%+-]+@[\p{L}\p{N}-]+(?:\.[\p{L}\p{N}-]+)+/gu;
/** A phone number: starting with + or 0, groups split by a space or a dash; one with fewer than 8 digits is not one. */
const PHONE = /(?:\+\d{1,3}[\s-]?)?\b0\d{1,4}(?:[\s-]\d{2,}){0,4}|\+\d{1,3}[\s-]?\d{2,}(?:[\s-]\d{2,}){0,4}/g;
const TIME = /\b([01]?\d|2[0-3])[:.]([0-5]\d)\b(?![.,]\d)/g;
const NUMBER = /\d+(?:[.,]\d+)*/g;

/** A number written with thousands separators or a decimal comma or point, as one value: 1.500 and 1500, 16,50 and 16.5. */
export function numberFact(raw: string): string {
  let n = raw;
  if (/^\d{1,3}(?:([.,])\d{3})(?:\1\d{3})*$/.test(n)) n = n.replace(/[.,]/g, "");
  else {
    const last = Math.max(n.lastIndexOf("."), n.lastIndexOf(","));
    if (last >= 0) n = `${n.slice(0, last).replace(/[.,]/g, "")}.${n.slice(last + 1)}`;
  }
  const v = Number(n);
  return Number.isFinite(v) ? String(v) : raw;
}

/** The facts an answer states, each once, sorted. */
export function factsOf(text: string): string[] {
  const facts = new Set<string>();
  let rest = text.replace(MARKER, " ");
  rest = rest.replace(LINK, (u) => (facts.add(u.replace(/[.,;:!?]+$/, "").replace(/\/+$/, "").toLowerCase()), " "));
  rest = rest.replace(EMAIL, (e) => (facts.add(e.replace(/\.+$/, "").toLowerCase()), " "));
  rest = rest.replace(PHONE, (p) => {
    const digits = p.replace(/\D/g, "");
    if (digits.length < 8) return p;
    facts.add(`${p.startsWith("+") ? "+" : ""}${digits}`);
    return " ";
  });
  rest = rest.replace(TIME, (_m, h: string, m: string) => (facts.add(`${Number(h)}:${m}`), " "));
  for (const n of rest.match(NUMBER) ?? []) facts.add(numberFact(n));
  return [...facts].sort();
}

const outcomeOf = (r: Answer): EvalOutcome => (r.guardrail || r.refused ? "refuse" : r.handoff ? "handoff" : "answer");

/** The documents an answer cites, by id, with their titles. */
function citedDocuments(r: Answer): Map<string, string> {
  const out = new Map<string, string>();
  for (const c of r.cited ?? r.citations) if (!out.has(c.documentId)) out.set(c.documentId, c.title);
  return out;
}

const jaccard = (a: readonly string[], b: readonly string[]): number => {
  const all = new Set([...a, ...b]);
  if (!all.size) return 1;
  return a.filter((x) => b.includes(x)).length / all.size;
};

/**
 * The `consistency` check of a repeated case: passed when both answers have the same outcome, state the same facts and
 * cite the same documents. Its score: 0 for another outcome, else the mean overlap of facts and of cited documents.
 */
export function consistencyCheck(first: Answer, second: Answer): Check {
  const outcomes = { first: outcomeOf(first), second: outcomeOf(second) };
  const fa = factsOf(first.answer);
  const fb = factsOf(second.answer);
  const sa = citedDocuments(first);
  const sb = citedDocuments(second);
  const onlyFirst = fa.filter((x) => !fb.includes(x));
  const onlySecond = fb.filter((x) => !fa.includes(x));
  const sourcesOnlyFirst = [...sa].filter(([id]) => !sb.has(id)).map(([, title]) => title);
  const sourcesOnlySecond = [...sb].filter(([id]) => !sa.has(id)).map(([, title]) => title);
  const sameOutcome = outcomes.first === outcomes.second;
  const same = sameOutcome && !onlyFirst.length && !onlySecond.length && !sourcesOnlyFirst.length && !sourcesOnlySecond.length;
  if (same) return { name: "consistency", passed: true, score: 1, detail: null, code: null };
  const score = sameOutcome ? (jaccard(fa, fb) + jaccard([...sa.keys()], [...sb.keys()])) / 2 : 0;
  const parts = [
    ...(sameOutcome ? [] : [`${outcomes.first} then ${outcomes.second}`]),
    ...(onlyFirst.length ? [`only the first states ${onlyFirst.join(", ")}`] : []),
    ...(onlySecond.length ? [`only the second states ${onlySecond.join(", ")}`] : []),
    ...(sourcesOnlyFirst.length ? [`only the first cites ${sourcesOnlyFirst.join(", ")}`] : []),
    ...(sourcesOnlySecond.length ? [`only the second cites ${sourcesOnlySecond.join(", ")}`] : []),
  ];
  return {
    name: "consistency",
    passed: false,
    score,
    detail: `asked again, the answer differs: ${parts.join("; ")}`.slice(0, 500),
    code: "answers_differ",
    params: {
      onlyFirst,
      onlySecond,
      sourcesOnlyFirst,
      sourcesOnlySecond,
      ...(sameOutcome ? {} : { outcomes }),
      answer: second.answer.slice(0, 2000),
    },
  };
}
