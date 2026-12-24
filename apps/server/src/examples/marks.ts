/**
 * What the installation made by itself, to try the product: the first setup's source, assistant and widget, and
 * the example sites (cli/seed.ts, templates/gallery.ts). They are nobody's work: the first steps, what is left to do and
 * the counts leave them out, the lists mark them, and they can be removed in one go (examples/setup.ts).
 *
 * Kept in instance_settings under `examples`: which items were made, each with its state as it was left. An item is an
 * example while its state is still that one, so whatever a person saves makes it theirs, also with an older version of
 * the server in between, which knows nothing of this; no column could tell. A copy has an id of its own and is never one.
 * Nor is one that strangers use (inUse), with what answers there, or an assistant that reads a source of theirs. That is
 * written down beside the items (noteUse), so it holds whatever is deleted afterwards.
 */
import type postgres from "postgres";
import type { Sql } from "../db/pool.js";

type Tx = Sql | postgres.TransactionSql<{}>;

export const EXAMPLE_KINDS = ["source", "assistant", "widget", "suite"] as const;
export type ExampleKind = (typeof EXAMPLE_KINDS)[number];

const KEY = "examples";

interface Mark {
  kind: ExampleKind;
  /** The item's state as the installation left it (stateSql). */
  at: string;
  /** A source's documents as the installation wrote them (how many, and a digest): they are not the organization's knowledge under any name. */
  docs?: string;
}

interface Stored {
  /** The organization they were made in: the installation's first. */
  tenantId?: unknown;
  items?: unknown;
  /** By item, what noteUse wrote: `true` once strangers used it, for good; until then a widget's first day of use. */
  used?: unknown;
  /** The organization keeps them: the console no longer offers to remove them. */
  keep?: unknown;
}

export interface ExampleItem {
  kind: ExampleKind;
  id: string;
  name: string;
}

export interface Examples {
  /** The items still as the installation left them. */
  items: ExampleItem[];
  /** Their ids. */
  ids: ReadonlySet<string>;
  /** Every item the installation ever made that strangers did not use, also changed or deleted since: what was asked there was a try. */
  made: ReadonlySet<string>;
  /** Sources whose documents are all the installation's, whatever else changed. */
  exampleDocuments: ReadonlySet<string>;
  keep: boolean;
}

export const NO_EXAMPLES: Examples = { items: [], ids: new Set(), made: new Set(), exampleDocuments: new Set(), keep: false };

/** The days (UTC, as the ledger counts them) something was asked on a widget (`w`), as far as they are still kept. */
export const daysOfUse = (sql: Tx) => sql`
  SELECT to_char(l.day, 'YYYY-MM-DD') AS day FROM usage_ledger l WHERE l.tenant_id = w.tenant_id AND l.widget_id = w.id AND l.runs > 0
  UNION ALL
  SELECT to_char(c.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD') FROM conversations c WHERE c.tenant_id = w.tenant_id AND c.widget_id = w.id`;

/**
 * Whether strangers use a widget (`w`), and not only whoever tried it when it was made: something was asked there on a
 * later day than the first, or a conversation went to a person; for an example, also once those were deleted (noteUse).
 */
export const inUse = (sql: Tx) => sql`
  CASE
    WHEN (${noted(sql)}) = 'true' THEN true
    WHEN (SELECT count(*) FROM usage_ledger l WHERE l.tenant_id = w.tenant_id AND l.widget_id = w.id AND l.runs > 0) > 1 THEN true
    WHEN EXISTS (SELECT 1 FROM conversations c WHERE c.tenant_id = w.tenant_id AND c.widget_id = w.id AND c.handoff_at IS NOT NULL) THEN true
    ELSE coalesce((SELECT max(x.day) > min(x.day) FROM (${daysOfUse(sql)} UNION ALL ${noted(sql)}) x), false)
  END`;
/** What noteUse wrote of a widget (`w`); the list itself is read once in a statement. */
const noted = (sql: Tx) => sql`SELECT (SELECT value->'used' FROM instance_settings WHERE key = ${KEY})->>w.id`;

/** More documents than an example can have are not read: a source with 100,000 pages of theirs answers at once. */
const MOST_PAGES = 200;

interface State {
  kind: ExampleKind;
  id: string;
  name: string;
  at: string;
  docs: string | null;
  /** The sources there are that an assistant reads. */
  reads: string[];
  /** A widget strangers use, the assistant that answers there, a source it reads. */
  used: boolean;
  /** A widget's first day of use of those still kept, where asked for. */
  day: string | null;
}

/**
 * Each item with its state now. Pausing a widget and running a suite change nothing of theirs; a widget's new identity
 * secret does, which its revision does not count, hence the time of its last save; nor does a source's count its pages
 * left out of the answers, also when used again since (its folders are no matter: only sources of a website have them).
 * `day` reads every conversation of a widget: not for a list a person opens.
 */
const stateSql = (sql: Tx, tenantId: string, ids: string[], { day = false } = {}) => sql<State[]>`
  SELECT 'source' AS kind, s.id, s.name, s.revision::text
    || CASE WHEN EXISTS (SELECT 1 FROM left_out_pages p WHERE p.source_id = s.id) OR EXISTS (SELECT 1 FROM used_again_pages p WHERE p.source_id = s.id) THEN ' pages' ELSE '' END AS at,
    (SELECT count(*) || ' ' || CASE WHEN count(*) > ${MOST_PAGES} THEN 'more' ELSE md5(coalesce(string_agg(d.external_id || ' ' || d.content_hash, ',' ORDER BY d.external_id COLLATE "C"), '')) END
     FROM (SELECT external_id, content_hash FROM documents WHERE source_id = s.id LIMIT ${MOST_PAGES + 1}) d) AS docs,
    '{}'::text[] AS reads,
    EXISTS (SELECT 1 FROM assistants a JOIN widgets w ON w.assistant_id = a.id AND w.tenant_id = a.tenant_id WHERE a.tenant_id = s.tenant_id AND s.id = ANY(a.source_ids) AND ${inUse(sql)}) AS used,
    NULL AS day
  FROM knowledge_sources s WHERE s.tenant_id = ${tenantId} AND s.id = ANY(${ids})
  UNION ALL
  SELECT 'assistant', a.id, a.name, a.version::text, NULL, ARRAY(SELECT s.id FROM knowledge_sources s WHERE s.tenant_id = a.tenant_id AND s.id = ANY(a.source_ids)),
    EXISTS (SELECT 1 FROM widgets w WHERE w.tenant_id = a.tenant_id AND w.assistant_id = a.id AND ${inUse(sql)}), NULL
  FROM assistants a WHERE a.tenant_id = ${tenantId} AND a.id = ANY(${ids})
  UNION ALL
  SELECT 'widget', w.id, w.name, w.revision::text || ' ' || extract(epoch FROM w.updated_at)::text, NULL, '{}'::text[], ${inUse(sql)}, ${day ? sql`(SELECT min(x.day) FROM (${daysOfUse(sql)}) x)` : sql`NULL`}
  FROM widgets w WHERE w.tenant_id = ${tenantId} AND w.id = ANY(${ids})
  UNION ALL
  SELECT 'suite', e.id, e.name, extract(epoch FROM e.updated_at)::text || ' '
    || (SELECT md5(coalesce(string_agg(c.id || ' ' || extract(epoch FROM c.updated_at)::text, ',' ORDER BY c.id COLLATE "C"), '')) FROM eval_cases c WHERE c.suite_id = e.id), NULL, '{}'::text[], false, NULL
  FROM eval_suites e WHERE e.tenant_id = ${tenantId} AND e.id = ANY(${ids})`;

async function read(sql: Tx): Promise<{ tenantId: string | null; items: Record<string, Mark>; used: Record<string, unknown>; keep: boolean } | null> {
  const [row] = await sql<{ value: Stored }[]>`SELECT value FROM instance_settings WHERE key = ${KEY}`;
  if (!row) return null;
  const object = (x: unknown) => (x && typeof x === "object" && !Array.isArray(x) ? (x as Record<string, unknown>) : {});
  const items = Object.fromEntries(Object.entries(object(row.value.items)).filter((x): x is [string, Mark] => !!x[1] && typeof x[1] === "object"));
  return { tenantId: typeof row.value.tenantId === "string" ? row.value.tenantId : null, items, used: object(row.value.used), keep: row.value.keep === true };
}

/** Whether this installation's examples were ever recorded (also «none»). */
export const examplesRecorded = async (sql: Tx): Promise<boolean> => (await read(sql)) !== null;

export async function examplesOf(sql: Tx, tenantId: string): Promise<Examples> {
  const stored = await read(sql);
  const made = Object.keys(stored?.items ?? {});
  if (!stored || stored.tenantId !== tenantId || !made.length) return NO_EXAMPLES;
  const now = await stateSql(sql, tenantId, made);
  const asLeft = (x: State) => stored.items[x.id]!.at === x.at && (stored.items[x.id]!.docs ?? null) === x.docs;
  const used = new Set([...made.filter((id) => stored.used[id] === true), ...now.filter((x) => x.used).map((x) => x.id)]);
  const untouched = now.filter((x) => asLeft(x) && !used.has(x.id));
  // An assistant that reads a source of theirs is theirs.
  const sources = new Set(untouched.filter((x) => x.kind === "source").map((x) => x.id));
  const items = untouched.filter((x) => x.reads.every((id) => sources.has(id)));
  return {
    items: items.map(({ kind, id, name }) => ({ kind, id, name })),
    ids: new Set(items.map((x) => x.id)),
    made: new Set(made.filter((id) => !used.has(id))),
    exampleDocuments: new Set(now.filter((x) => x.kind === "source" && stored.items[x.id]!.docs === x.docs).map((x) => x.id)),
    keep: stored.keep,
  };
}

/** The ids of the examples among these organizations' items: only one of them, the installation's first, can have any. */
export async function exampleIdsOf(sql: Tx, tenantIds: readonly string[]): Promise<ReadonlySet<string>> {
  const tenantId = (await read(sql))?.tenantId;
  return tenantId && tenantIds.includes(tenantId) ? (await examplesOf(sql, tenantId)).ids : NO_EXAMPLES.ids;
}

/** `row` with `example: true` when `id` is one: what the admin API answers. */
export const withMark = <T extends object>(ids: ReadonlySet<string>, id: string, row: T): T & { example?: true } => (ids.has(id) ? { ...row, example: true } : row);

/**
 * Records these items, as they are now, as made by the installation in this organization, beside those already recorded
 * there. An empty list records that there is none (examplesRecorded).
 */
export async function markExamples(sql: Tx, tenantId: string, ids: Iterable<string>): Promise<void> {
  const now = await stateSql(sql, tenantId, [...new Set(ids)]);
  const items = Object.fromEntries(now.map((x) => [x.id, { kind: x.kind, at: x.at, ...(x.docs === null ? {} : { docs: x.docs }) } satisfies Mark]));
  // Another organization's list (the first one was deleted since) is replaced, never added to.
  await sql`
    INSERT INTO instance_settings (key, value, updated_at, updated_by, updated_by_tenant)
    VALUES (${KEY}, ${sql.json({ tenantId, items } as never)}, now(), 'setup', NULL)
    ON CONFLICT (key) DO UPDATE SET updated_at = now(), value = CASE WHEN instance_settings.value->>'tenantId' = ${tenantId}
      THEN instance_settings.value || jsonb_build_object('items', coalesce(instance_settings.value->'items', '{}'::jsonb) || (EXCLUDED.value->'items'))
      ELSE EXCLUDED.value END`;
}

/**
 * Runs a change the installation makes by itself to what it made (the first run's language), in the caller's transaction:
 * what was an example before (`examples`, given to it) is still one after it. The items are held from the first look, so a person's save is either
 * before it, and makes the item theirs, or waits for the commit.
 */
export async function keepingExamples<T>(tx: Tx, tenantId: string, change: (examples: Examples) => Promise<T>): Promise<T> {
  const made = Object.keys((await read(tx))?.items ?? {});
  await tx`SELECT 1 FROM assistants WHERE tenant_id = ${tenantId} AND id = ANY(${made}) ORDER BY id FOR NO KEY UPDATE`;
  await tx`SELECT 1 FROM widgets WHERE tenant_id = ${tenantId} AND id = ANY(${made}) ORDER BY id FOR NO KEY UPDATE`;
  await tx`SELECT 1 FROM knowledge_sources WHERE tenant_id = ${tenantId} AND id = ANY(${made}) ORDER BY id FOR NO KEY UPDATE`;
  const before = await examplesOf(tx, tenantId);
  const out = await change(before);
  if (before.ids.size) await markExamples(tx, tenantId, before.ids);
  return out;
}

/**
 * Writes down what strangers used, for good, and of an example only tried its first day, so that no deletion of what
 * showed it (a visitor's, a person's, an erasure, the days conversations are kept) makes an example of it again. When a
 * conversation goes to a person, which only that conversation says: of its widget; and before each clean-up of old
 * conversations and counts (lib/retention.ts): of all, which also takes in the use an older version left. The rest of
 * the time the ledger keeps the days.
 */
export async function noteUse(sql: Sql, widgetId?: string): Promise<void> {
  const stored = await read(sql);
  const open = Object.keys(stored?.items ?? {}).filter((id) => stored!.used[id] !== true);
  if (!stored?.tenantId || !open.length || (widgetId && !open.includes(widgetId))) return;
  const now = await stateSql(sql, stored.tenantId, open, { day: true });
  const theirs = Object.fromEntries(now.filter((x) => x.used).map((x) => [x.id, true]));
  const days = Object.fromEntries(now.filter((x) => !x.used && x.day && !stored.used[x.id]).map((x) => [x.id, x.day]));
  if (!Object.keys({ ...theirs, ...days }).length) return;
  // On the list as it is once this holds it: a day never takes the place of what another server wrote meanwhile.
  await sql`
    UPDATE instance_settings SET value = jsonb_set(value, '{used}',
      ${sql.json(days as never)}::jsonb || CASE jsonb_typeof(value->'used') WHEN 'object' THEN value->'used' ELSE '{}'::jsonb END || ${sql.json(theirs)}::jsonb)
    WHERE key = ${KEY} AND value->>'tenantId' = ${stored.tenantId}`;
}

/** The documents of a source the installation made, written again by it (a refresh of the example sites). */
export async function documentsRewritten(sql: Sql, tenantId: string, sourceId: string): Promise<void> {
  const [now] = await stateSql(sql, tenantId, [sourceId]);
  if (now?.docs == null) return;
  await sql`
    UPDATE instance_settings SET value = jsonb_set(value, ARRAY['items', ${sourceId}::text, 'docs'], to_jsonb(${now.docs}::text))
    WHERE key = ${KEY} AND value->>'tenantId' = ${tenantId} AND value->'items' ? ${sourceId}`;
}

/**
 * An assistant's version raised by the deletion of a source it listed, in that transaction: nobody changed the assistant,
 * so one that was an example until then (its version before this one) still is.
 */
export async function versionFollowed(tx: Tx, tenantId: string, assistants: readonly { id: string; version: number }[]): Promise<void> {
  for (const a of assistants)
    await tx`
      UPDATE instance_settings SET value = jsonb_set(value, ARRAY['items', ${a.id}::text, 'at'], to_jsonb(${String(a.version)}::text))
      WHERE key = ${KEY} AND value->>'tenantId' = ${tenantId} AND value->'items'->${a.id}::text->>'at' = ${String(a.version - 1)}`;
}

/** The organization keeps its examples: no longer offered for removal. Whether there was anything to keep. */
export async function keepExamples(sql: Tx, tenantId: string): Promise<boolean> {
  const rows = await sql`UPDATE instance_settings SET value = value || '{"keep": true}'::jsonb, updated_at = now() WHERE key = ${KEY} AND value->>'tenantId' = ${tenantId} RETURNING key`;
  return rows.length > 0;
}
