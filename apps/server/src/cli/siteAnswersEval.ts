/**
 * Answers "the site has the answer" cases (from `site-facts`) through an assistant's preview and scores them: the
 * fact stated, the expected page cited, an answer that says the fact is missing (false "not found"), talk about the
 * sources, length. Stores nothing on the server; every question is one model answer, so it stops at a spending cap.
 *
 *   node dist/cli/siteAnswersEval.js --cases cases.json --base https://… [--key-file file] [--max-usd 2]
 *        [--price-in 5 --price-out 25] [--limit 40] [--out result.json] [--before earlier-result.json]
 *   node dist/cli/siteAnswersEval.js --engine local --cases cases.json [same options, no --base or key]
 *
 * `--engine local` answers with this build's own code against the server's database (DATABASE_URL and the server's
 * settings), each answer in a read-only transaction: a change measured on the site's real data before it is deployed.
 *
 * The admin key comes from GA_ADMIN_KEY or --key-file (a line GA_ADMIN_KEY=… or the key alone); it is never printed.
 * With --before, the summary compares with an earlier result of the same cases. With --rescore result.json, the
 * answers of that result are scored again (after a change of the scorer), without calling the model.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { loadConfigOrExit } from "../config.js";
import { localAnswerer } from "../evals/localAnswers.js";
import { answerFlags, factStated, type SiteCase } from "../evals/siteFacts.js";
import { createLogger } from "../lib/log.js";

interface Scored {
  question: string;
  kind: string;
  stated: boolean | null;
  cited: boolean | null;
  saysMissing: boolean;
  metaTalk: boolean;
  length: number;
  answer: string;
  citedUrls?: string[];
  error?: string;
}
interface Summary {
  facts: number;
  stated: number;
  cited: number;
  falseMissing: number;
  factsMeta: number;
  visitors: number;
  visitorsMissing: number;
  visitorsMeta: number;
  avgLength: number;
  errors: number;
}

const { values: args } = parseArgs({
  options: {
    cases: { type: "string" },
    base: { type: "string" },
    "key-file": { type: "string" },
    "max-usd": { type: "string", default: "2" },
    "price-in": { type: "string", default: "5" },
    "price-out": { type: "string", default: "25" },
    limit: { type: "string" },
    out: { type: "string" },
    before: { type: "string" },
    rescore: { type: "string" },
    engine: { type: "string", default: "preview" },
  },
});
const local = args.engine === "local";
if (!args.cases || (!args.base && !local && !args.rescore)) {
  console.error("Usage: siteAnswersEval --cases cases.json --base https://… [--key-file file] [--max-usd 2] [--limit n] [--out result.json] [--before result.json]");
  process.exit(2);
}
const fromFile = args["key-file"] ? readFileSync(args["key-file"], "utf8") : "";
const key = (/^GA_ADMIN_KEY=(.+)$/m.exec(fromFile)?.[1] ?? fromFile).trim() || process.env.GA_ADMIN_KEY?.trim();
if (!key && !args.rescore && !local) {
  console.error("No admin key: set GA_ADMIN_KEY or give --key-file.");
  process.exit(2);
}
const file = JSON.parse(readFileSync(args.cases, "utf8")) as { assistantId: string; language: string; cases: SiteCase[] };
const cases = file.cases.slice(0, args.limit ? Number(args.limit) : undefined);
const maxUsd = Number(args["max-usd"]);
const price = { in: Number(args["price-in"]), out: Number(args["price-out"]) };

const engine = local && !args.rescore ? await localAnswerer(loadConfigOrExit(), createLogger("warn")) : null;
async function preview(question: string, history: SiteCase["input"]["history"]) {
  if (engine) return engine.answer(file.assistantId, question, history);
  const r = await fetch(new URL("/v1/admin/assistants/preview", args.base), {
    method: "POST",
    headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
    body: JSON.stringify({ assistantId: file.assistantId, draft: {}, question, ...(history.length ? { history } : {}) }),
    signal: AbortSignal.timeout(150_000),
  });
  const text = await r.text();
  if (r.status === 429) return "throttled" as const;
  if (!r.ok) throw new Error(`preview ${r.status}: ${text.slice(0, 160)}`);
  return JSON.parse(text) as { answer: string; citations: { url: string | null }[]; usage: { inputTokens: number; outputTokens: number } };
}

const sameAddress = (a: string, b: string) => a.replace(/[?#].*$/, "").replace(/\/$/, "") === b.replace(/[?#].*$/, "").replace(/\/$/, "");
function score(c: SiteCase, answer: string, urls: string[]): Omit<Scored, "question" | "kind" | "length" | "answer"> {
  return {
    stated: c.fact ? factStated(answer, c.fact, urls) : null,
    cited: c.fact ? urls.some((u) => c.input.expectedSources.some((e) => sameAddress(u, e))) : null,
    ...answerFlags(answer, file.language),
    citedUrls: urls,
  };
}

let usd = 0;
const results: Scored[] = [];
if (args.rescore) {
  const earlier = JSON.parse(readFileSync(args.rescore, "utf8")) as { usd?: number; results: Scored[] };
  usd = earlier.usd ?? 0;
  const byQuestion = new Map(file.cases.map((c) => [c.input.question, c]));
  for (const r of earlier.results) {
    const c = byQuestion.get(r.question);
    if (!c || r.error) results.push(r);
    // A result without its citations (written before they were kept) keeps whether the page was cited.
    else results.push({ ...r, ...score(c, r.answer, r.citedUrls ?? []), ...(r.citedUrls ? {} : { cited: r.cited, citedUrls: undefined }) });
    const s = results.at(-1)!;
    if (c?.fact?.kind === "page" && !r.citedUrls) s.stated = r.stated;
  }
}
for (const c of args.rescore ? [] : cases) {
  if (usd >= maxUsd) {
    console.error(`Stopped at the cap: about ${usd.toFixed(2)} USD, ${results.length} of ${cases.length} answered.`);
    break;
  }
  const kind = c.fact?.kind ?? "visitor";
  try {
    let r = await preview(c.input.question, c.input.history);
    // The preview allows 60 a minute: wait once and try again.
    if (r === "throttled") {
      await new Promise((ok) => setTimeout(ok, 61_000));
      r = await preview(c.input.question, c.input.history);
      if (r === "throttled") throw new Error("preview throttled twice");
    }
    usd += (r.usage.inputTokens * price.in + r.usage.outputTokens * price.out) / 1e6;
    const urls = r.citations.map((x) => x.url ?? "").filter(Boolean);
    results.push({ question: c.input.question, kind, ...score(c, r.answer, urls), length: r.answer.length, answer: r.answer });
  } catch (err) {
    results.push({ question: c.input.question, kind, stated: null, cited: null, saysMissing: false, metaTalk: false, length: 0, answer: "", error: (err as Error).message });
  }
  const last = results.at(-1)!;
  console.log(`${String(results.length).padStart(3)} ${kind.padEnd(7)} ${last.error ? "ERROR" : `stated=${last.stated ?? "-"} cited=${last.cited ?? "-"} missing=${last.saysMissing} meta=${last.metaTalk} len=${last.length}`} | ${c.input.question.slice(0, 80)}`);
}

function summary(rs: Scored[]): Summary {
  const ok = rs.filter((r) => !r.error);
  const facts = ok.filter((r) => r.kind !== "visitor");
  const visitors = ok.filter((r) => r.kind === "visitor");
  return {
    facts: facts.length,
    stated: facts.filter((r) => r.stated).length,
    cited: facts.filter((r) => r.cited).length,
    // Says it is missing and does not give it: "non risulta in programma" beside the date asked for is not one.
    falseMissing: facts.filter((r) => r.saysMissing && !r.stated).length,
    factsMeta: facts.filter((r) => r.metaTalk).length,
    visitors: visitors.length,
    visitorsMissing: visitors.filter((r) => r.saysMissing).length,
    visitorsMeta: visitors.filter((r) => r.metaTalk).length,
    avgLength: Math.round(ok.reduce((n, r) => n + r.length, 0) / Math.max(1, ok.length)),
    errors: rs.length - ok.length,
  };
}
const line = (s: Summary) =>
  `facts ${s.facts}: stated ${s.stated}, page cited ${s.cited}, false "not found" ${s.falseMissing}, about the sources ${s.factsMeta} | ` +
  `visitor questions ${s.visitors}: "not found" ${s.visitorsMissing}, about the sources ${s.visitorsMeta} | average length ${s.avgLength} | errors ${s.errors}`;
const now = summary(results);
console.log(`\nNOW    ${line(now)}\nCost about ${usd.toFixed(2)} USD (at ${price.in}/${price.out} USD per million tokens).`);
if (args.before) {
  const earlier = JSON.parse(readFileSync(args.before, "utf8")) as { results: Scored[] };
  // Only the questions answered both times.
  const asked = new Set(results.filter((r) => !r.error).map((r) => r.question));
  const both = earlier.results.filter((r) => !r.error && asked.has(r.question));
  const keep = new Set(both.map((r) => r.question));
  console.log(`BEFORE ${line(summary(both))}\nAFTER  ${line(summary(results.filter((r) => keep.has(r.question))))}`);
}
if (args.out) writeFileSync(args.out, JSON.stringify({ assistantId: file.assistantId, at: new Date().toISOString(), usd, summary: now, results }, null, 1));
await engine?.close();
