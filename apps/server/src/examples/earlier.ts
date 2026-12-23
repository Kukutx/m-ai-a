/**
 * The examples of an installation made by an earlier version, which nothing recorded: found once, at the first start of a server
 * that knows them, in the installation's first organization (where the seed works). Only what still is, word for word and
 * time for time, what the first setup or the example sites wrote; in doubt an item stays the organization's.
 */
import type postgres from "postgres";
import { DEMO_DOCS } from "../cli/demoDocs.js";
import type { Sql } from "../db/pool.js";
import { LANGUAGE_FILES, LANGUAGES } from "../i18n/languages/index.js";
import { documentHash } from "../knowledge/ingest.js";
import { GALLERY_ACTOR, GALLERY_SITES, sourceName, suiteName, widgetName } from "../templates/gallery.js";
import { examplesRecorded, markExamples } from "./marks.js";

type Tx = postgres.TransactionSql<{}>;

/** The first setup writes its parts one after another, documents and their vectors included: minutes at most. */
const SETUP = "10 minutes";

export async function markEarlierExamples(sql: Sql): Promise<void> {
  if (await examplesRecorded(sql)) return;
  // One snapshot: an item saved while this runs has another state than the one recorded, and is nobody's example.
  await sql.begin("isolation level repeatable read", async (tx) => {
    const [tenant] = await tx<{ id: string }[]>`SELECT id FROM tenants WHERE kind = 'customer' ORDER BY created_at, id LIMIT 1`;
    if (!tenant || (await examplesRecorded(tx))) return;
    await markExamples(tx, tenant.id, [...(await firstSetup(tx, tenant.id)), ...(await exampleSites(tx, tenant.id))]);
  });
}

interface Site {
  source: string;
  docs: readonly { slug: string; title: string; content: string }[];
}

/**
 * Manual sources with this name, never described or closed to visitors, whose documents all are the site's: as this
 * version writes them, or never written again since the source was made (an earlier version's text).
 */
const untouchedSources = (tx: Tx, tenantId: string, site: Site) => tx<{ id: string }[]>`
  SELECT s.id FROM knowledge_sources s
  WHERE s.tenant_id = ${tenantId} AND s.name = ${site.source} AND s.type = 'manual' AND s.description IS NULL AND s.access = '{public}'
    AND EXISTS (SELECT 1 FROM documents d WHERE d.source_id = s.id)
    AND NOT EXISTS (
      SELECT 1 FROM documents d WHERE d.source_id = s.id AND NOT (d.external_id = ANY(${site.docs.map((d) => d.slug)}::text[])
        AND (d.updated_at <= s.created_at + ${SETUP}::interval OR d.content_hash = ANY(${site.docs.map((d) => documentHash({ title: d.title, url: null, content: d.content }))}::text[]))))`;

/**
 * The first setup's source, assistant and widget: in the texts of one of the languages, and never changed but by the
 * console's first run, which writes all three again in one transaction (lib/installation.ts), the assistant's version 2.
 */
async function firstSetup(tx: Tx, tenantId: string): Promise<string[]> {
  const out: string[] = [];
  for (const lang of LANGUAGES) {
    const { seed, seedNames } = LANGUAGE_FILES[lang];
    out.push(...(await untouchedSources(tx, tenantId, { source: seedNames.source, docs: DEMO_DOCS })).map((s) => s.id));
    const assistants = await tx<{ id: string }[]>`
      SELECT a.id FROM assistants a JOIN tenants t ON t.id = a.tenant_id
      WHERE a.tenant_id = ${tenantId} AND a.name = ${seed.assistantName} AND a.greeting = ${seed.greeting} AND a.suggestions = ${tx.json(seed.suggestions)}
        AND a.disclaimer IS NOT DISTINCT FROM ${seed.disclaimer} AND a.created_at <= t.created_at + ${SETUP}::interval
        AND (a.version = 1 OR (a.version = 2 AND EXISTS (${translated(tx)})))`;
    const widgets = await tx<{ id: string }[]>`
      SELECT w.id FROM widgets w JOIN tenants t ON t.id = w.tenant_id JOIN assistants a ON a.id = w.assistant_id
      WHERE w.tenant_id = ${tenantId} AND w.name = ${seedNames.widget} AND w.created_at <= t.created_at + ${SETUP}::interval
        AND (w.updated_at = w.created_at OR EXISTS (${translated(tx)} AND v.created_at = w.updated_at))`;
    out.push(...assistants.map((a) => a.id), ...widgets.map((w) => w.id));
  }
  return [...new Set(out)];
}

/** An assistant's second version that differs from the seed's own only in the texts the first run translates. */
const translated = (tx: Tx) => tx`
  SELECT 1 FROM assistant_versions v JOIN assistant_versions v1 ON v1.assistant_id = v.assistant_id AND v1.version = 1 AND v1.created_by IS NULL
  WHERE v.assistant_id = a.id AND v.version = 2 AND v.config - ${TRANSLATED}::text[] = v1.config - ${TRANSLATED}::text[]`;
const TRANSLATED = ["name", "greeting", "suggestions", "disclaimer", "mainLanguage"];

async function exampleSites(tx: Tx, tenantId: string): Promise<string[]> {
  const out: string[] = [];
  for (const site of GALLERY_SITES) {
    out.push(...(await untouchedSources(tx, tenantId, { source: sourceName(site), docs: site.docs })).map((s) => s.id));
    const made = tx`
      EXISTS (SELECT 1 FROM assistant_versions v WHERE v.assistant_id = a.id AND v.version = 1 AND v.created_by = ${GALLERY_ACTOR}) AND a.tenant_id = ${tenantId}`;
    const rows = await tx<{ id: string }[]>`
      SELECT a.id FROM assistants a WHERE ${made} AND a.name = ${site.brand} AND a.version = 1
      UNION ALL
      SELECT w.id FROM widgets w JOIN assistants a ON a.id = w.assistant_id WHERE ${made} AND w.name = ${widgetName(site)} AND w.updated_at = w.created_at
      UNION ALL
      SELECT e.id FROM eval_suites e JOIN assistants a ON a.id = e.assistant_id
      WHERE ${made} AND e.name = ${suiteName(site)} AND e.updated_at <= e.created_at + ${SETUP}::interval
        AND NOT EXISTS (SELECT 1 FROM eval_cases c WHERE c.suite_id = e.id AND (c.updated_at > c.created_at OR c.created_at > e.created_at + ${SETUP}::interval))`;
    out.push(...rows.map((r) => r.id));
  }
  return out;
}
