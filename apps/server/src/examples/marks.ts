/**
 * What the installation made by itself, to try the product: the first setup's source, assistant and widget, and
 * the example sites (cli/seed.ts, templates/gallery.ts). They are nobody's work: the first steps, what is left to do and
 * the counts leave them out, the lists mark them, and they can be removed in one go (examples/setup.ts).
 *
 * Kept in instance_settings under `examples`: which items were made, each with its state as it was left. An item is an
 * example while its state is still that one, so whatever a person saves makes it theirs, also with an older version of
 * the server in between, which knows nothing of this; no column could tell. A copy has an id of its own and is never one.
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
  /** A source's documents as the installation wrote them: they are not the organization's knowledge under any name. */
  docs?: string;
}

interface Stored {
  /** The organization they were made in: the installation's first. */
  tenantId?: unknown;
  items?: unknown;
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
  /** Every item the installation ever made, also changed or deleted since: what was asked there was a try. */
  made: ReadonlySet<string>;
  /** Sources whose documents are all the installation's, whatever else changed. */
  exampleDocuments: ReadonlySet<string>;
  keep: boolean;
}

export const NO_EXAMPLES: Examples = { items: [], ids: new Set(), made: new Set(), exampleDocuments: new Set(), keep: false };

/**
 * Each item with its state now. Pausing a widget and running a suite change nothing of theirs; a widget's new identity
 * secret does, which its revision does not count, hence the time of its last save.
 */
const stateSql = (sql: Tx, tenantId: string, ids: string[]) => sql<{ kind: ExampleKind; id: string; name: string; at: string; docs: string | null }[]>`
  SELECT 'source' AS kind, s.id, s.name, s.revision::text AS at,
    (SELECT md5(coalesce(string_agg(d.external_id || ' ' || d.content_hash, ',' ORDER BY d.external_id COLLATE "C"), '')) FROM documents d WHERE d.source_id = s.id) AS docs
  FROM knowledge_sources s WHERE s.tenant_id = ${tenantId} AND s.id = ANY(${ids})
  UNION ALL
  SELECT 'assistant', a.id, a.name, a.version::text, NULL FROM assistants a WHERE a.tenant_id = ${tenantId} AND a.id = ANY(${ids})
  UNION ALL
  SELECT 'widget', w.id, w.name, w.revision::text || ' ' || extract(epoch FROM w.updated_at)::text, NULL FROM widgets w WHERE w.tenant_id = ${tenantId} AND w.id = ANY(${ids})
  UNION ALL
  SELECT 'suite', e.id, e.name, extract(epoch FROM e.updated_at)::text || ' '
    || (SELECT md5(coalesce(string_agg(c.id || ' ' || extract(epoch FROM c.updated_at)::text, ',' ORDER BY c.id COLLATE "C"), '')) FROM eval_cases c WHERE c.suite_id = e.id), NULL
  FROM eval_suites e WHERE e.tenant_id = ${tenantId} AND e.id = ANY(${ids})`;

async function read(sql: Tx): Promise<{ tenantId: string | null; items: Record<string, Mark>; keep: boolean } | null> {
  const [row] = await sql<{ value: Stored }[]>`SELECT value FROM instance_settings WHERE key = ${KEY}`;
  if (!row) return null;
  const items = row.value.items && typeof row.value.items === "object" ? (row.value.items as Record<string, Mark>) : {};
  return { tenantId: typeof row.value.tenantId === "string" ? row.value.tenantId : null, items, keep: row.value.keep === true };
}

/** Whether this installation's examples were ever recorded (also «none»). */
export const examplesRecorded = async (sql: Tx): Promise<boolean> => (await read(sql)) !== null;

export async function examplesOf(sql: Tx, tenantId: string): Promise<Examples> {
  const stored = await read(sql);
  const made = Object.keys(stored?.items ?? {});
  if (!stored || stored.tenantId !== tenantId || !made.length) return NO_EXAMPLES;
  const now = await stateSql(sql, tenantId, made);
  const items = now.filter((x) => {
    const mark = stored.items[x.id]!;
    return mark.at === x.at && (mark.docs ?? null) === x.docs;
  });
  return {
    items: items.map(({ kind, id, name }) => ({ kind, id, name })),
    ids: new Set(items.map((x) => x.id)),
    made: new Set(made),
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
 * what was an example before is still one after it. The items are held from the first look, so a person's save is either
 * before it, and makes the item theirs, or waits for the commit.
 */
export async function keepingExamples<T>(tx: Tx, tenantId: string, change: () => Promise<T>): Promise<T> {
  const made = Object.keys((await read(tx))?.items ?? {});
  await tx`SELECT 1 FROM assistants WHERE tenant_id = ${tenantId} AND id = ANY(${made}) ORDER BY id FOR NO KEY UPDATE`;
  await tx`SELECT 1 FROM widgets WHERE tenant_id = ${tenantId} AND id = ANY(${made}) ORDER BY id FOR NO KEY UPDATE`;
  await tx`SELECT 1 FROM knowledge_sources WHERE tenant_id = ${tenantId} AND id = ANY(${made}) ORDER BY id FOR NO KEY UPDATE`;
  const before = await examplesOf(tx, tenantId);
  const out = await change();
  if (before.ids.size) await markExamples(tx, tenantId, before.ids);
  return out;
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
