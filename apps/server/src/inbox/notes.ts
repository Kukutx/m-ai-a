/**
 * Notes colleagues write to each other beside a conversation, in a table of their own (migration 109) and never
 * among the messages: whatever reads messages (the visitor's page and its events, the model, the webhooks, the exports)
 * cannot meet one. They go with the conversation, by retention, erasure or hand. An assistant that masks personal data
 * masks it here too.
 */
import type { ConversationNote } from "@m-ai-a/protocol";
import type { Sql } from "../db/pool.js";
import type { ConversationRow } from "../db/store.js";
import { newId } from "../lib/ids.js";
import { redactPii } from "../lib/pii.js";
import { iso } from "../lib/time.js";

type Tx = Sql | import("postgres").TransactionSql<{}>;

interface NoteRow {
  id: string;
  author_id: string;
  author_name: string;
  content: string;
  created_at: Date;
  mentions: { id: string; name: string }[];
}

/** Notes read at most, the newest ones. */
const MOST = 500;

const COLUMNS = `n.id, n.author_id, n.author_name, n.content, n.created_at,
  (SELECT coalesce(json_agg(json_build_object('id', u.id, 'name', coalesce(nullif(trim(u.name), ''), u.email)) ORDER BY lower(u.name), u.id), '[]')
    FROM note_mentions m JOIN console_users u ON u.tenant_id = m.tenant_id AND u.id = m.user_id WHERE m.tenant_id = n.tenant_id AND m.note_id = n.id) AS mentions`;

/** `mine`: the caller's id; `any`: they may delete everybody's. */
const toNote = (r: NoteRow, mine: string, any: boolean): ConversationNote => ({
  id: r.id, author: { id: r.author_id, name: r.author_name }, content: r.content, mentions: r.mentions, deletable: any || r.author_id === mine, createdAt: iso(r.created_at),
});

/** The conversation's notes, oldest first. */
export async function listNotes(sql: Tx, tenantId: string, conversationId: string, mine: string, any: boolean): Promise<ConversationNote[]> {
  const rows = await sql<NoteRow[]>`
    SELECT * FROM (
      SELECT ${sql.unsafe(COLUMNS)} FROM conversation_notes n WHERE n.tenant_id = ${tenantId} AND n.conversation_id = ${conversationId} ORDER BY n.created_at DESC, n.id DESC LIMIT ${MOST}
    ) r ORDER BY created_at, id`;
  return rows.map((r) => toNote(r, mine, any));
}

/** Adds a note that names `mentionIds` (console users who may answer the request, checked by the caller). Null: the conversation was deleted meanwhile. */
export async function addNote(
  sql: Sql,
  conv: Pick<ConversationRow, "tenant_id" | "id" | "assistant_id">,
  author: { id: string; name: string },
  note: { content: string; mentionIds: string[] },
  any: boolean,
): Promise<ConversationNote | null> {
  const id = newId("note");
  const added = sql.begin(async (tx) => {
    const [a] = await tx<{ redact_pii: boolean }[]>`SELECT redact_pii FROM assistants WHERE tenant_id = ${conv.tenant_id} AND id = ${conv.assistant_id}`;
    await tx`
      INSERT INTO conversation_notes (id, tenant_id, conversation_id, author_id, author_name, content)
      VALUES (${id}, ${conv.tenant_id}, ${conv.id}, ${author.id}, ${author.name}, ${a?.redact_pii ? redactPii(note.content) : note.content})`;
    // One removed at this moment is left out, not an error.
    if (note.mentionIds.length)
      await tx`INSERT INTO note_mentions (tenant_id, note_id, user_id) SELECT ${conv.tenant_id}, ${id}, u.id FROM console_users u WHERE u.tenant_id = ${conv.tenant_id} AND u.id = ANY(${note.mentionIds}) FOR KEY SHARE`;
    const [row] = await tx<NoteRow[]>`SELECT ${tx.unsafe(COLUMNS)} FROM conversation_notes n WHERE n.tenant_id = ${conv.tenant_id} AND n.id = ${id}`;
    return toNote(row!, author.id, any);
  });
  return added.catch((err: { code?: string }) => {
    if (err.code === "23503") return null;
    throw err;
  });
}

/** Deletes a note, the caller's own (`author`) or anybody's (null): returns who wrote it. Null: not there, or not theirs. */
export async function deleteNote(sql: Tx, tenantId: string, conversationId: string, id: string, author: string | null): Promise<string | null> {
  const [gone] = await sql<{ author_id: string }[]>`
    DELETE FROM conversation_notes WHERE tenant_id = ${tenantId} AND conversation_id = ${conversationId} AND id = ${id} ${author === null ? sql`` : sql`AND author_id = ${author}`}
    RETURNING author_id`;
  return gone?.author_id ?? null;
}

/** How many notes there are about a visitor (a data access request), on the sites `scope` allows (null: every site). `ofSubject`: the condition on `conversations` that finds them. */
export async function notesAbout(sql: Tx, tenantId: string, ofSubject: import("postgres").PendingQuery<import("postgres").Row[]>, scope: string[] | null): Promise<number> {
  const [r] = await sql<{ n: number }[]>`
    SELECT count(*)::int AS n FROM conversation_notes WHERE tenant_id = ${tenantId} AND conversation_id IN (
      SELECT id FROM conversations WHERE tenant_id = ${tenantId} AND ${ofSubject} ${scope ? sql`AND widget_id = ANY(${scope})` : sql``})`;
  return r!.n;
}
