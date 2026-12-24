/**
 * What a verified answer was written for (1.0.55, migration 090): the assistant reply it corrects and the question it
 * answers, so Insights can move a knowledge gap to «answered» and a conversation can mark a corrected reply. A verified
 * answer is used from the moment it is saved (saveAnswer commits the row and its indexed text together), so "written"
 * is also "in use".
 *
 * Answers saved before the links existed, or written on the Knowledge page, are found by their question: a question
 * line equal to the whole question asked (masked as a saved visitor question is, any case and spacing), and only when
 * exactly one such answer is read by the assistants the question was asked in; two of them leave it unmarked rather than guess. A
 * link also holds when the team rewrote the question, which the text cannot show. An answer counts for a question only
 * where every assistant it was asked in reads the answer's source.
 *
 * Only a hash of a question is kept in a link, never its text: a visitor's words stay only where the team saved them.
 */
import { createHash } from "node:crypto";
import type { AnswerWritten } from "@m-ai-a/protocol";
import { redactPii } from "../lib/pii.js";
import { onlyAsksForPerson } from "../runs/personRequest.js";
import { iso } from "../lib/time.js";
import type { Sql } from "../db/pool.js";
import { answerKey } from "./answers.js";
import { questionLines } from "./answerText.js";

/**
 * A visitor's question as the comparison reads it: masked like a saved visitor question, all its lines (a message
 * of two lines is one question, not its first line), any case and spacing.
 */
export const askedKey = (question: string) => questionLines(redactPii(question)).join(" ").toLowerCase().replace(/\s+/g, " ");

/** Knowledge gaps checked for a verified answer saved since, the most asked first (Insights, the overview); a gap past them counts as open. */
export const GAPS_CHECKED = 500;

/** The hash a link keeps of a question (and the `key` of a gap in Insights); null for a question with no words. */
export function questionHash(question: string): string | null {
  const k = askedKey(question);
  return k ? createHash("sha256").update(k).digest("hex").slice(0, 32) : null;
}

/** A person's messages looked through, before a colleague's reply, for what it answers. */
const ASKED_WITHIN = 20;

/** What a colleague's reply answers: the person's latest message before it that does more than ask for a person; null: none. */
export async function askedBefore(sql: Sql, tenantId: string, messageId: string): Promise<string | null> {
  const rows = await sql<{ content: string }[]>`
    SELECT q.content FROM messages m JOIN messages q ON q.tenant_id = m.tenant_id AND q.conversation_id = m.conversation_id AND q.role = 'user'
      AND (q.created_at, q.id) < (m.created_at, m.id)
    WHERE m.tenant_id = ${tenantId} AND m.id = ${messageId} ORDER BY q.created_at DESC, q.id DESC LIMIT ${ASKED_WITHIN}`;
  return rows.find((r) => r.content.trim() && !onlyAsksForPerson(r.content))?.content ?? null;
}

/**
 * Links a saved answer to what it was written for: the reply `messageId` (an assistant message of this organisation; the
 * question before it is linked too), and a gap's key. Unknown ids link nothing. Saving again links nothing twice; the
 * links of one save are written together or not at all.
 */
export async function linkAnswer(sql: Sql, tenantId: string, answerId: string, origin: { messageId?: string | undefined; gapKey?: string | undefined }): Promise<void> {
  const keys = new Set<string>();
  let messageId: string | null = null;
  if (origin.messageId) {
    const [m] = await sql<{ id: string; author_name: string | null; question: string | null }[]>`
      SELECT m.id, m.author_name,
        (SELECT q.content FROM messages q WHERE q.tenant_id = m.tenant_id AND q.conversation_id = m.conversation_id AND q.role = 'user'
           AND (q.created_at, q.id) < (m.created_at, m.id) ORDER BY q.created_at DESC, q.id DESC LIMIT 1) AS question
      FROM messages m WHERE m.tenant_id = ${tenantId} AND m.id = ${origin.messageId} AND m.role = 'assistant'`;
    if (m) {
      messageId = m.id;
      // Nearest before a colleague's reply is often only «I would like to talk to someone»: that is not what it answers.
      const question = m.author_name ? await askedBefore(sql, tenantId, m.id) : m.question;
      const k = question ? questionHash(question) : null;
      if (k) keys.add(k);
    }
  }
  if (origin.gapKey) keys.add(origin.gapKey);
  const rows: { message_id: string | null; question_key: string | null }[] = keys.size
    ? [...keys].map((k, i) => ({ message_id: i === 0 ? messageId : null, question_key: k }))
    : messageId
      ? [{ message_id: messageId, question_key: null }]
      : [];
  if (!rows.length) return;
  await sql.begin(async (tx) => {
    for (const r of rows) {
      await tx`
        INSERT INTO verified_answer_links (tenant_id, answer_id, message_id, question_key)
        SELECT ${tenantId}, ${answerId}, ${r.message_id}, ${r.question_key}
        WHERE EXISTS (SELECT 1 FROM verified_answers WHERE tenant_id = ${tenantId} AND id = ${answerId})
          AND NOT EXISTS (SELECT 1 FROM verified_answer_links WHERE tenant_id = ${tenantId} AND answer_id = ${answerId}
            AND message_id IS NOT DISTINCT FROM ${r.message_id} AND question_key IS NOT DISTINCT FROM ${r.question_key})`;
    }
  });
}

/**
 * Whether the assistant reply `messageId` counts as corrected now (correctedReplies): what the console shows on the reply
 * right after a correction is saved, when it cannot tell which assistants read the answer. False for an unknown reply.
 */
export async function replyCorrected(sql: Sql, tenantId: string, messageId: string): Promise<boolean> {
  const [m] = await sql<{ id: string; created_at: Date; assistant_id: string; author_name: string | null; question: string | null }[]>`
    SELECT m.id, m.created_at, m.author_name, cv.assistant_id,
      (SELECT q.content FROM messages q WHERE q.tenant_id = m.tenant_id AND q.conversation_id = m.conversation_id AND q.role = 'user'
         AND (q.created_at, q.id) < (m.created_at, m.id) ORDER BY q.created_at DESC, q.id DESC LIMIT 1) AS question
    FROM messages m JOIN conversations cv ON cv.id = m.conversation_id AND cv.tenant_id = m.tenant_id
    WHERE m.tenant_id = ${tenantId} AND m.id = ${messageId} AND m.role = 'assistant'`;
  if (!m) return false;
  // A colleague's reply only by an answer taken from it, not by one to the same question.
  return (await correctedReplies(sql, tenantId, [{ id: m.id, question: m.author_name ? null : m.question, createdAt: m.created_at, assistantId: m.assistant_id }])).length > 0;
}

interface Found {
  id: string;
  source_id: string;
  at: Date;
}

const written = (f: Found): AnswerWritten => ({ sourceId: f.source_id, answerId: f.id, at: iso(f.at) });
const latest = (found: Found[]) => found.reduce<Found | undefined>((a, b) => (!a || b.at > a.at ? b : a), undefined);
/** The one answer found, or none when there is none or more than one: a question two answers match is not guessed. */
const onlyOne = (found: Found[]) => (new Set(found.map((f) => f.id)).size === 1 ? latest(found) : undefined);

/** Answers whose question lines include one of `keys` (askedKey), each with the keys it matched. */
async function byQuestion(sql: Sql, tenantId: string, keys: string[]): Promise<{ found: Found; keys: Set<string> }[]> {
  const wanted = [...new Set(keys.filter(Boolean))];
  if (!wanted.length) return [];
  // The database narrows the rows with the same normalisation; each line is compared again here, so a difference
  // between the two never marks a wrong question.
  const rows = await sql<(Found & { question: string })[]>`
    SELECT va.id, va.source_id, va.question, va.updated_at AS at FROM verified_answers va
    WHERE va.tenant_id = ${tenantId} AND EXISTS (
      SELECT 1 FROM regexp_split_to_table(va.question, '\\n') l
      WHERE lower(regexp_replace(regexp_replace(regexp_replace(l, '^\\s+|\\s+$', '', 'g'), '^#+\\s*', ''), '\\s+', ' ', 'g')) = ANY(${wanted}))`;
  const set = new Set(wanted);
  return rows.flatMap((r) => {
    const hit = new Set(r.question.split(/\r?\n/).map((l) => answerKey(l)).filter((k) => set.has(k)));
    return hit.size ? [{ found: { id: r.id, source_id: r.source_id, at: r.at }, keys: hit }] : [];
  });
}

/** Answers linked to these question hashes, each with its hash; `at`: the later of the link and the answer's last change. */
async function byLink(sql: Sql, tenantId: string, hashes: string[]): Promise<{ found: Found; hash: string }[]> {
  const wanted = [...new Set(hashes.filter(Boolean))];
  if (!wanted.length) return [];
  const rows = await sql<(Found & { question_key: string })[]>`
    SELECT l.question_key, va.id, va.source_id, greatest(l.created_at, va.updated_at) AS at
    FROM verified_answer_links l JOIN verified_answers va ON va.id = l.answer_id AND va.tenant_id = l.tenant_id
    WHERE l.tenant_id = ${tenantId} AND l.question_key = ANY(${wanted})`;
  return rows.map((r) => ({ found: { id: r.id, source_id: r.source_id, at: r.at }, hash: r.question_key }));
}

/**
 * Whether an answer reaches every assistant a question was asked in: its source is in each one's knowledge now. An
 * answer only some of them read leaves the question open where the others answer.
 */
async function readers(sql: Sql, tenantId: string, assistantIds: string[]): Promise<(f: Found, ids: string[]) => boolean> {
  const wanted = [...new Set(assistantIds)];
  const rows = wanted.length
    ? await sql<{ id: string; source_ids: string[] }[]>`SELECT id, source_ids FROM assistants WHERE tenant_id = ${tenantId} AND id = ANY(${wanted})`
    : [];
  const sources = new Map(rows.map((r) => [r.id, new Set(r.source_ids)]));
  return (f, ids) => ids.length > 0 && ids.every((id) => sources.get(id)?.has(f.source_id) === true);
}

/**
 * For each knowledge gap, the verified answer saved for it after it was last asked, or undefined while it is open. The
 * answer must be read by every assistant the question was asked in (`assistantIds`). One written for the gap (a link,
 * kept by the question's hash) counts first, the latest; otherwise an answer with the question as one of its lines,
 * only when exactly one such answer is found. A gap asked again without an answer after the answer was saved is open.
 */
export async function answeredGaps(
  sql: Sql,
  tenantId: string,
  gaps: { question: string; lastAskedAt: Date; assistantIds: string[] }[],
): Promise<(AnswerWritten | undefined)[]> {
  if (!gaps.length) return [];
  const keys = gaps.map((g) => askedKey(g.question));
  const hashes = gaps.map((g) => questionHash(g.question) ?? "");
  const [text, links, reads] = await Promise.all([
    byQuestion(sql, tenantId, keys),
    byLink(sql, tenantId, hashes),
    readers(sql, tenantId, gaps.flatMap((g) => g.assistantIds)),
  ]);
  return gaps.map((g, i) => {
    const linked = links.filter((l) => hashes[i] && l.hash === hashes[i] && reads(l.found, g.assistantIds)).map((l) => l.found);
    const matched = keys[i] ? text.filter((t) => t.keys.has(keys[i]!) && reads(t.found, g.assistantIds)).map((t) => t.found) : [];
    const best = linked.length ? latest(linked) : onlyOne(matched);
    return best && best.at >= g.lastAskedAt ? written(best) : undefined;
  });
}

/**
 * Assistant replies a verified answer was saved for after they were written, read now by the reply's assistant (an
 * answer that assistant does not read corrects nothing it says). One saved from the reply («Correct this answer») counts
 * first, the latest. Otherwise the answer must be saved after the reply (one saved before was there to be used): one
 * written for the question asked before it (a link), the latest, or else an answer with that question as one of its
 * lines, only when exactly one is found. `question` is null when not known.
 */
export async function correctedReplies(
  sql: Sql,
  tenantId: string,
  replies: { id: string; question: string | null; createdAt: Date; assistantId: string }[],
): Promise<(AnswerWritten & { messageId: string })[]> {
  if (!replies.length) return [];
  const keys = replies.map((r) => (r.question ? askedKey(r.question) : ""));
  const hashes = replies.map((r) => (r.question ? (questionHash(r.question) ?? "") : ""));
  const [text, links, byMessage, reads] = await Promise.all([
    byQuestion(sql, tenantId, keys),
    byLink(sql, tenantId, hashes),
    sql<(Found & { message_id: string })[]>`
      SELECT l.message_id, va.id, va.source_id, greatest(l.created_at, va.updated_at) AS at
      FROM verified_answer_links l JOIN verified_answers va ON va.id = l.answer_id AND va.tenant_id = l.tenant_id
      WHERE l.tenant_id = ${tenantId} AND l.message_id = ANY(${replies.map((r) => r.id)})`,
    readers(sql, tenantId, replies.map((r) => r.assistantId)),
  ]);
  return replies.flatMap((r, i) => {
    const read = (f: Found) => reads(f, [r.assistantId]);
    const own = byMessage.filter((l) => l.message_id === r.id).map((l): Found => ({ id: l.id, source_id: l.source_id, at: l.at })).filter(read);
    const linked = hashes[i] ? links.filter((l) => l.hash === hashes[i] && read(l.found)).map((l) => l.found) : [];
    const matched = keys[i] ? text.filter((t) => t.keys.has(keys[i]!) && read(t.found)).map((t) => t.found) : [];
    const other = linked.length ? latest(linked) : onlyOne(matched);
    const best = own.length ? latest(own) : other && other.at > r.createdAt ? other : undefined;
    return best ? [{ messageId: r.id, ...written(best) }] : [];
  });
}
