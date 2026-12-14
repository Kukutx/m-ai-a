/**
 * Writes "the site has the answer" evaluation cases for one assistant, as JSON, from its own indexed pages and its
 * visitors' recent questions (personal data masked). Reads only: nothing is stored and no model is called.
 *
 *   pnpm --filter @m-ai-a/server site-facts -- --assistant ast_… [--per-kind 10] [--days 7] [--questions 40] [--out cases.json]
 *
 * The file's `cases` can be imported into an evaluation suite (POST /v1/admin/evals/{id}/cases), and
 * scripts/site-answers-eval.mjs answers them through the preview and scores them, before and after a change.
 */
import { writeFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { loadConfigOrExit } from "../config.js";
import { createSql } from "../db/pool.js";
import { realQuestion, siteCases, type FactPage } from "../evals/siteFacts.js";
import { detectLanguage, languageOf } from "../i18n/messages.js";
import { redactPii } from "../lib/pii.js";

const { values: args } = parseArgs({
  options: {
    assistant: { type: "string" },
    "per-kind": { type: "string", default: "10" },
    days: { type: "string", default: "7" },
    questions: { type: "string", default: "40" },
    out: { type: "string" },
    language: { type: "string" },
  },
});
if (!args.assistant) {
  console.error("Usage: site-facts --assistant <id> [--per-kind 10] [--days 7] [--questions 40] [--out cases.json]");
  process.exit(2);
}
const cfg = loadConfigOrExit();
const sql = createSql(cfg.DATABASE_URL, 1);
try {
  const [a] = await sql<{ id: string; tenant_id: string; source_ids: string[]; main_language: string | null }[]>`
    SELECT id, tenant_id, source_ids, main_language FROM assistants WHERE id = ${args.assistant}`;
  if (!a) throw new Error(`No assistant ${args.assistant}`);
  // Public passages only: what any visitor's answer can use.
  const pages = await sql<(FactPage & { eventStart: string | null })[]>`
    SELECT d.url, d.title, d.event_start::text AS "eventStart",
           string_agg(c.content, E'\n\n' ORDER BY c.ord) AS text
    FROM documents d JOIN chunks c ON c.document_id = d.id
    WHERE d.tenant_id = ${a.tenant_id} AND d.source_id = ANY(${a.source_ids}) AND d.url IS NOT NULL AND c.access && ${["public"]}
    GROUP BY d.id`;
  const days = Math.max(0, Math.min(90, Number(args.days) || 0));
  // The first question of each conversation (a follow-up needs the turns before it), latest first, once each.
  const asked = await sql<{ content: string }[]>`
    SELECT content FROM (
      SELECT DISTINCT ON (lower(m.content)) m.content, r.created_at FROM runs r
      JOIN widgets w ON w.id = r.widget_id
      JOIN messages m ON m.id = r.user_message_id
      WHERE w.assistant_id = ${a.id} AND r.created_at > now() - make_interval(days => ${days}) AND length(m.content) BETWEEN 3 AND 400
        AND NOT EXISTS (SELECT 1 FROM messages p WHERE p.conversation_id = m.conversation_id AND p.role = 'user' AND p.created_at < m.created_at)
      ORDER BY lower(m.content), r.created_at DESC
    ) q ORDER BY created_at DESC`;
  const questions = asked
    .map((q) => redactPii(q.content.replace(/\s+/g, " ").trim()))
    .filter(realQuestion)
    .slice(0, Math.max(0, Number(args.questions) || 0));
  // The site's language: as given, else the assistant's, else its widgets', else the one its pages are written in.
  const [w] = await sql<{ default_locale: string | null }[]>`
    SELECT default_locale FROM widgets WHERE assistant_id = ${a.id} AND default_locale IS NOT NULL ORDER BY created_at LIMIT 1`;
  const language =
    languageOf(args.language) ?? languageOf(a.main_language) ?? languageOf(w?.default_locale) ?? detectLanguage(pages.slice(0, 50).map((p) => p.text.slice(0, 400)).join("\n")) ?? "en";
  const cases = siteCases(pages, { language, perKind: Number(args["per-kind"]) || 10, questions });
  const out = { assistantId: a.id, language, generatedAt: new Date().toISOString(), pages: pages.length, cases };
  const json = JSON.stringify(out, null, 1);
  if (args.out) writeFileSync(args.out, json);
  else console.log(json);
  const kinds = cases.reduce<Record<string, number>>((n, c) => ({ ...n, [c.fact?.kind ?? "visitor"]: (n[c.fact?.kind ?? "visitor"] ?? 0) + 1 }), {});
  console.error(`${cases.length} cases from ${pages.length} pages: ${JSON.stringify(kinds)}`);
} finally {
  await sql.end({ timeout: 5 });
}
