/**
 * The examples of an installation made by an earlier version, which nothing recorded: found once, at the first start of a server
 * that knows them, in the installation's first organization (where the seed works). An item is one only where its words
 * are this version's, or where the times show that nobody wrote it after the installer did; in doubt it stays the
 * organization's: an example not marked costs a line in a list, a person's words marked as one could be deleted. So
 * does what strangers may have used, with what answers there (perhapsUsed).
 *
 * What the times rest on, in every version that had them: the installer writes a site in one go and in one order
 * (source, pages, assistant, widget, test set, its questions), and version 1 of its assistant says who made it (nobody
 * for the first setup, GALLERY_ACTOR for the sites; whatever is made in the console or through the API has a name).
 */
import type postgres from "postgres";
import { DEMO_DOCS } from "../cli/demoDocs.js";
import type { Sql } from "../db/pool.js";
import { LANGUAGE_FILES, LANGUAGES } from "../i18n/languages/index.js";
import { seedQuestions } from "../lib/installation.js";
import { documentHash } from "../knowledge/ingest.js";
import { GALLERY_ACTOR, GALLERY_SITES, sourceName, suiteName, widgetName } from "../templates/gallery.js";
import { daysOfUse, examplesRecorded, inUse, markExamples } from "./marks.js";

type Tx = postgres.TransactionSql<{}>;

/** The installer writes a site's pages, with their vectors, before its assistant: minutes at most. */
const SETUP = "10 minutes";
/** What follows the assistant (widget, test set) needs no model: a moment. */
const MOMENT = "1 minute";

/** `defaultDays`: how many days conversations are kept where the organization sets nothing (DEFAULT_RETENTION_DAYS; 0 = for ever). */
export async function markEarlierExamples(sql: Sql, defaultDays = 0): Promise<void> {
  if (await examplesRecorded(sql)) return;
  // One snapshot: an item saved while this runs has another state than the one recorded, and is nobody's example.
  await sql.begin("isolation level repeatable read", async (tx) => {
    const [tenant] = await tx<{ id: string }[]>`SELECT id FROM tenants WHERE kind = 'customer' ORDER BY created_at, id LIMIT 1`;
    if (!tenant || (await examplesRecorded(tx))) return;
    const sites = await exampleSites(tx, tenant.id);
    const used = await perhapsUsed(tx, tenant.id, defaultDays, sites);
    await markExamples(tx, tenant.id, [...(await firstSetup(tx, tenant.id)), ...sites].filter((id) => !used.has(id)));
  });
}

/**
 * The widgets strangers may have used, with the assistant that answers there and the sources it reads: something was asked
 * on a later day than the one the widget was made on, or a conversation went to a person; and those older than the days
 * conversations are kept, as what showed it may be gone. Not the example sites (`sites`) for their age alone: as the
 * installer left them they speak for organizations that do not exist, so what was asked there and is gone were tries.
 */
async function perhapsUsed(tx: Tx, tenantId: string, defaultDays: number, sites: string[]): Promise<ReadonlySet<string>> {
  const rows = await tx<{ ids: string[] }[]>`
    SELECT ARRAY[w.id, a.id] || a.source_ids AS ids
    FROM widgets w JOIN tenants t ON t.id = w.tenant_id JOIN assistants a ON a.id = w.assistant_id
    WHERE w.tenant_id = ${tenantId} AND (${inUse(tx)}
      OR EXISTS (SELECT 1 FROM (${daysOfUse(tx)}) x WHERE x.day > to_char(w.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD'))
      OR (NOT w.id = ANY(${sites}::text[]) AND coalesce(t.retention_days, ${defaultDays}) > 0 AND w.created_at < now() - make_interval(days => coalesce(t.retention_days, ${defaultDays}))))`;
  return new Set(rows.flatMap((r) => r.ids));
}

interface Site {
  source: string;
  docs: readonly { slug: string; title: string; content: string }[];
  /** The author of version 1 of the site's assistant. */
  by: string | null;
}

/**
 * Manual sources with this name, whose settings nobody saved, and whose pages all are the site's: in this version's
 * words, or (an earlier version's) never written again and older than the assistant the installer made on them.
 */
const untouchedSources = (tx: Tx, tenantId: string, site: Site) => tx<{ id: string }[]>`
  SELECT s.id FROM knowledge_sources s JOIN tenants t ON t.id = s.tenant_id
  LEFT JOIN LATERAL (
    SELECT a.id, v.created_at FROM assistants a JOIN assistant_versions v ON v.assistant_id = a.id AND v.version = 1
    WHERE a.tenant_id = s.tenant_id AND v.created_by IS NOT DISTINCT FROM ${site.by}::text AND v.config->'sourceIds' = jsonb_build_array(s.id)
      AND v.created_at BETWEEN s.created_at AND s.created_at + ${SETUP}::interval
    ORDER BY v.created_at LIMIT 1) a ON true
  WHERE s.tenant_id = ${tenantId} AND s.name = ${site.source} AND s.type = 'manual' AND s.description IS NULL AND s.access = '{public}'
    -- The console's first run names the first setup's source in its language: one save, the installation's own.
    AND (s.revision = 0 OR (s.revision = 1 AND EXISTS (${translated(tx)})))
    AND (${site.by !== null}::boolean OR s.created_at <= t.created_at + ${SETUP}::interval)
    AND EXISTS (SELECT 1 FROM documents d WHERE d.source_id = s.id)
    AND NOT EXISTS (
      SELECT 1 FROM documents d WHERE d.source_id = s.id
        AND NOT (d.external_id || ' ' || d.content_hash = ANY(${site.docs.map((d) => `${d.slug} ${documentHash({ title: d.title, url: null, content: d.content })}`)}::text[])
          OR (d.external_id = ANY(${site.docs.map((d) => d.slug)}::text[]) AND d.updated_at = d.created_at AND a.id IS NOT NULL AND d.created_at <= a.created_at)))`;

/**
 * The first setup's source, assistant and widget: in the texts of one of the languages, without instructions, and never
 * changed but by the console's first run, which writes all three again in one transaction (lib/installation.ts), the
 * assistant's version 2.
 */
async function firstSetup(tx: Tx, tenantId: string): Promise<string[]> {
  const out: string[] = [];
  for (const lang of LANGUAGES) {
    const { seed, seedNames } = LANGUAGE_FILES[lang];
    out.push(...(await untouchedSources(tx, tenantId, { source: seedNames.source, docs: Object.values(DEMO_DOCS).flat(), by: null })).map((s) => s.id));
    const assistants = await tx<{ id: string }[]>`
      SELECT a.id FROM assistants a JOIN tenants t ON t.id = a.tenant_id
      WHERE a.tenant_id = ${tenantId} AND a.name = ${seed.assistantName} AND a.greeting = ${seed.greeting} AND a.suggestions IN (${seedQuestions(tx, lang)})
        AND a.disclaimer IS NOT DISTINCT FROM ${seed.disclaimer} AND a.instructions = '' AND a.created_at <= t.created_at + ${SETUP}::interval
        AND EXISTS (SELECT 1 FROM assistant_versions v WHERE v.assistant_id = a.id AND v.version = 1 AND v.created_by IS NULL)
        AND (a.version = 1 OR (a.version = 2 AND EXISTS (${translated(tx)})))`;
    const widgets = await tx<{ id: string }[]>`
      SELECT w.id FROM widgets w JOIN tenants t ON t.id = w.tenant_id JOIN assistants a ON a.id = w.assistant_id
      WHERE w.tenant_id = ${tenantId} AND w.name = ${seedNames.widget} AND a.created_at <= t.created_at + ${SETUP}::interval AND ${withAssistant(tx, tx`w.created_at`, null)}
        AND (w.updated_at = w.created_at OR EXISTS (${translated(tx)} AND v.created_at = w.updated_at))`;
    out.push(...assistants.map((a) => a.id), ...widgets.map((w) => w.id));
  }
  return [...new Set(out)];
}

/** Made right after version 1 of the assistant (`a`), which the installer wrote. */
const withAssistant = (tx: Tx, made: postgres.PendingQuery<postgres.Row[]>, by: string | null) => tx`
  EXISTS (SELECT 1 FROM assistant_versions v WHERE v.assistant_id = a.id AND v.version = 1 AND v.created_by IS NOT DISTINCT FROM ${by}::text
    AND ${made} BETWEEN v.created_at AND v.created_at + ${MOMENT}::interval)`;

/** An assistant's second version that differs from the seed's own only in the texts the first run translates. */
const translated = (tx: Tx) => tx`
  SELECT 1 FROM assistant_versions v JOIN assistant_versions v1 ON v1.assistant_id = v.assistant_id AND v1.version = 1 AND v1.created_by IS NULL
  WHERE v.assistant_id = a.id AND v.version = 2 AND v.config - ${TRANSLATED}::text[] = v1.config - ${TRANSLATED}::text[]`;
const TRANSLATED = ["name", "greeting", "suggestions", "disclaimer", "mainLanguage"];

async function exampleSites(tx: Tx, tenantId: string): Promise<string[]> {
  const out: string[] = [];
  for (const site of GALLERY_SITES) {
    out.push(...(await untouchedSources(tx, tenantId, { source: sourceName(site), docs: site.docs, by: GALLERY_ACTOR })).map((s) => s.id));
    // A question's time is the test set's: both are written in one transaction, and a save of either moves its own only.
    const rows = await tx<{ id: string }[]>`
      SELECT a.id FROM assistants a WHERE a.tenant_id = ${tenantId} AND a.name = ${site.brand} AND a.version = 1
        AND EXISTS (SELECT 1 FROM assistant_versions v WHERE v.assistant_id = a.id AND v.version = 1 AND v.created_by = ${GALLERY_ACTOR})
      UNION ALL
      SELECT w.id FROM widgets w JOIN assistants a ON a.id = w.assistant_id
      WHERE w.tenant_id = ${tenantId} AND w.name = ${widgetName(site)} AND w.updated_at = w.created_at AND ${withAssistant(tx, tx`w.created_at`, GALLERY_ACTOR)}
      UNION ALL
      SELECT e.id FROM eval_suites e JOIN assistants a ON a.id = e.assistant_id
      WHERE e.tenant_id = ${tenantId} AND e.name = ${suiteName(site)} AND ${withAssistant(tx, tx`e.created_at`, GALLERY_ACTOR)}
        AND (SELECT count(*) = ${site.evals.length} AND bool_and(c.updated_at = e.updated_at AND c.question = ANY(${site.evals.map((x) => x.question)}::text[])) FROM eval_cases c WHERE c.suite_id = e.id)`;
    out.push(...rows.map((r) => r.id));
  }
  return out;
}
