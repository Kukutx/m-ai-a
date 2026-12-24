/**
 * The first steps of an organization and the installation's examples (marks.ts): one rule for both consoles. A step is
 * done when what is there says so, never because of an example; the examples can go in one go, less those in use.
 */
import { createHash } from "node:crypto";
import type postgres from "postgres";
import { SETUP_STEPS, type HandoffConfig, type SetupExamples, type SetupState, type SetupStepId } from "@m-ai-a/protocol";
import { liftStatementLimit, type Sql } from "../db/pool.js";
import { deleteAssistant, deleteSource, deleteWidget, retryDeletion } from "../db/store.js";
import { deleteSuite } from "../evals/evals.js";
import { eligible } from "../inbox/eligible.js";
import { conflictBecause } from "../lib/errors.js";
import { widgetReadiness, type ReadinessDeps } from "../readiness/readiness.js";
import { examplesOf, inUse, type ExampleItem, type Examples } from "./marks.js";

type Tx = Sql | postgres.TransactionSql<{}>;

/** The organizations whose first steps have ended (in instance_settings, `{ <tenant id>: true }`): for good, also once what showed it is deleted. */
const ENDED = "first-steps";
/** A deleted organization's part of it. */
export const forgetSteps = (tx: Tx, tenantId: string) => tx`UPDATE instance_settings SET value = value - ${tenantId}::text WHERE key = ${ENDED} AND value ? ${tenantId}`;

/** An address that only the person's own computer opens: a widget allowed only there is on no site yet. */
const localOrigin = (o: string) => /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(o);

/**
 * The server's own address, where its demo page runs: no site of the organization. Behind a path it shares the address
 * with one, and then it counts.
 */
function serverOrigin(publicBaseUrl: string): string | null {
  const url = new URL(publicBaseUrl);
  return url.pathname === "/" ? url.origin : null;
}

export interface SetupDeps {
  sql: Sql;
  publicBaseUrl: string;
  /** Whether a language model answers this alias, beside the quotes-only mode: the readiness check's rule. */
  languageModel: (alias: string) => boolean;
  /** Whether a mail server is set. */
  mail: boolean;
  readiness: ReadinessDeps;
}

/** `mayRemove`: whether this caller may delete the examples (owners); `sites`: the widgets a limited person works on. */
export async function setupState(d: SetupDeps, tenantId: string, o: { mayRemove: boolean; sites: string[] | null }): Promise<SetupState> {
  const { sql } = d;
  const examples = await examplesOf(sql, tenantId);
  const example = [...examples.ids];
  const [[facts], assistants, widgets] = await Promise.all([
    sql<{ account: boolean; knowledge: boolean; asked: boolean; people: number; heard: boolean; ended: boolean }[]>`
      SELECT
        EXISTS (SELECT 1 FROM instance_settings WHERE key = ${ENDED} AND value ? ${tenantId}) AS ended,
        EXISTS (SELECT 1 FROM console_users u WHERE u.tenant_id = ${tenantId} AND NOT u.disabled AND u.role IN ('owner', 'admin') AND u.last_login_at IS NOT NULL) AS account,
        EXISTS (SELECT 1 FROM documents d JOIN knowledge_sources s ON s.id = d.source_id WHERE s.tenant_id = ${tenantId} AND s.id <> ALL(${[...examples.exampleDocuments]}::text[])) AS knowledge,
        -- A question to an example was a try, also once it is deleted; one that somebody made theirs counts.
        EXISTS (SELECT 1 FROM usage_ledger l WHERE l.tenant_id = ${tenantId} AND l.runs > 0 AND l.widget_id <> ALL(${example}::text[])
          AND (l.widget_id <> ALL(${[...examples.made]}::text[]) OR EXISTS (SELECT 1 FROM widgets w WHERE w.id = l.widget_id))) AS asked,
        (SELECT count(*)::int FROM console_users u WHERE u.tenant_id = ${tenantId} AND ${eligible(sql, "u", null)}) AS people,
        -- Whoever answers is told without the console open: on a computer, by e-mail, or in a helpdesk of their own.
        (EXISTS (SELECT 1 FROM operator_push_devices p JOIN console_users u ON u.id = p.user_id WHERE p.tenant_id = ${tenantId} AND ${eligible(sql, "u", null)})
          OR (${d.mail}::boolean AND EXISTS (SELECT 1 FROM handoff_mail_settings m WHERE m.tenant_id = ${tenantId} AND cardinality(m.addresses) > 0))
          OR EXISTS (SELECT 1 FROM webhooks h WHERE h.tenant_id = ${tenantId} AND h.enabled AND 'handoff.requested' = ANY(h.events))) AS heard`,
    sql<{ id: string; model_alias: string; handoff: HandoffConfig }[]>`SELECT id, model_alias, handoff FROM assistants WHERE tenant_id = ${tenantId}`,
    sql<{ id: string; channel: boolean; on: boolean; allowed_origins: string[]; used: boolean; privacy: boolean }[]>`
      SELECT w.id, w.kind = 'channel' AS channel, w.allowed_origins, coalesce(w.theme->>'privacyUrl', '') <> '' AS privacy, ${inUse(sql)} AS used,
        w.paused_at IS NULL AND EXISTS (SELECT 1 FROM channel_connections c WHERE c.widget_id = w.id) AS on
      FROM widgets w WHERE w.tenant_id = ${tenantId} AND w.id <> ALL(${example}::text[]) ORDER BY w.created_at, w.id`,
  ]);
  const own = serverOrigin(d.publicBaseUrl);
  const theirs = assistants.filter((x) => !examples.ids.has(x.id));
  const aliases = (theirs.length ? theirs : assistants).map((x) => x.model_alias);
  // A widget for every site is on one once strangers use it.
  const sites = widgets.filter((w) => !w.channel && w.allowed_origins.some((a) => (a === "*" ? w.used : !localOrigin(a) && a !== own)));
  const channels = widgets.filter((w) => w.channel && w.on);
  // An organization that answers only on channels has no site to allow.
  const channel = !sites.length && channels.length > 0;
  const live = channel ? channels : sites;
  const unlinked = live.filter((w) => !w.privacy);
  const answers = facts!.people > 1 || facts!.heard;
  // The organization's assistants never offer a person: nobody has to answer.
  const nobodyAsked = theirs.length > 0 && theirs.every((a) => !a.handoff.enabled);
  const done: Record<SetupStepId, boolean> = {
    account: facts!.account,
    model: (aliases.length ? aliases : ["standard"]).some(d.languageModel),
    knowledge: facts!.knowledge,
    assistant: theirs.length > 0,
    website: live.length > 0,
    privacy: live.length > 0 && !unlinked.length,
    team: answers || nobodyAsked,
    questions: facts!.asked,
  };
  const about = unlinked.find((w) => !o.sites || o.sites.includes(w.id));
  // A site allowed is not one to publish yet: what its check has open, read only while there are steps to show.
  const checks = sites.length && SETUP_STEPS.some((id) => !done[id]) ? await widgetReadiness(d.readiness, tenantId, { sites: o.sites }) : [];
  const unready = sites.map((w) => checks.find((r) => r.widgetId === w.id)).find((r) => r && !r.ready);
  const used = [...sites, ...channels].some((w) => w.used);
  if (used && !facts!.ended)
    await sql`INSERT INTO instance_settings AS i (key, value) VALUES (${ENDED}, ${sql.json({ [tenantId]: true })}) ON CONFLICT (key) DO UPDATE SET value = i.value || EXCLUDED.value`;
  const step = (id: SetupStepId) => ({
    id,
    done: done[id],
    ...(channel && (id === "website" || id === "privacy") ? { channel: true as const } : {}),
    ...(id === "privacy" && about ? { widgetId: about.id } : {}),
    ...(id === "team" && nobodyAsked && !answers ? { notNeeded: true as const } : {}),
    ...(id === "website" && unready ? { widgetId: unready.widgetId, left: unready.open.blocking } : {}),
  });
  const plan = o.mayRemove && examples.items.length ? await removal(sql, tenantId, examples) : null;
  return {
    steps: SETUP_STEPS.map(step),
    inUse: used || facts!.ended,
    quickSetup: !(done.assistant && done.website),
    examples: plan?.remove.length ? { ...plan, offered: !examples.keep } : null,
  };
}

type Removal = Omit<SetupExamples, "offered">;
type Stays = Pick<SetupExamples["stay"][number], "reason" | "by">;

/**
 * What of the examples goes, and what stays because it is in use: a widget with a person limited to it, a confirmed
 * readiness item or an assistant that is not an example; then whatever something that stays needs.
 */
async function removal(sql: Tx, tenantId: string, examples: Examples): Promise<Removal> {
  const of = (kind: ExampleItem["kind"]) => examples.items.filter((x) => x.kind === kind);
  const widgetIds = of("widget").map((x) => x.id);
  const [people, confirmed, widgets, suites, assistants] = await Promise.all([
    sql<{ id: string }[]>`SELECT DISTINCT unnest(widget_scope) AS id FROM console_users WHERE tenant_id = ${tenantId} AND widget_scope IS NOT NULL`,
    sql<{ id: string }[]>`SELECT DISTINCT widget_id AS id FROM readiness_confirmations WHERE tenant_id = ${tenantId} AND NOT withdrawn`,
    sql<{ id: string; name: string; assistant_id: string }[]>`SELECT id, name, assistant_id FROM widgets WHERE tenant_id = ${tenantId} ORDER BY created_at, id`,
    sql<{ id: string; name: string; assistant_id: string }[]>`SELECT id, name, assistant_id FROM eval_suites WHERE tenant_id = ${tenantId} ORDER BY created_at, id`,
    sql<{ id: string; name: string; source_ids: string[] }[]>`SELECT id, name, source_ids FROM assistants WHERE tenant_id = ${tenantId} ORDER BY created_at, id`,
  ]);
  const stay = new Map<string, Stays>();
  const limited = new Set(people.map((x) => x.id));
  const signed = new Set(confirmed.map((x) => x.id));
  const used = (id: string, by: { name: string } | undefined) => by && stay.set(id, { reason: "used", by: by.name });
  for (const x of [...of("widget"), ...of("suite")]) {
    const uses = [...widgets, ...suites].find((u) => u.id === x.id)?.assistant_id ?? "";
    if (limited.has(x.id)) stay.set(x.id, { reason: "person" });
    else if (signed.has(x.id)) stay.set(x.id, { reason: "confirmed" });
    else if (!examples.ids.has(uses)) used(x.id, assistants.find((a) => a.id === uses));
  }
  const stays = (u: { id: string }) => !examples.ids.has(u.id) || stay.has(u.id);
  for (const x of of("assistant")) used(x.id, [...widgets, ...suites].find((u) => u.assistant_id === x.id && stays(u)));
  for (const x of of("source")) used(x.id, assistants.find((a) => a.source_ids.includes(x.id) && stays(a)));
  const remove = examples.items.filter((x) => !stay.has(x.id));
  const [[held], [tests]] = await Promise.all([
    sql<{ n: number; since: Date | null; ids: string | null }[]>`
      SELECT count(*)::int AS n, min(created_at) AS since, md5(string_agg(id, ',' ORDER BY id COLLATE "C")) AS ids
      FROM conversations WHERE tenant_id = ${tenantId} AND widget_id = ANY(${widgetIds.filter((id) => !stay.has(id))}::text[])`,
    sql<{ n: number }[]>`SELECT count(*)::int AS n FROM eval_runs WHERE tenant_id = ${tenantId} AND suite_id = ANY(${of("suite").map((x) => x.id).filter((id) => !stay.has(id))}::text[])`,
  ]);
  const plan = {
    remove: remove.sort(byKind),
    conversations: held!.n,
    since: held!.since?.toISOString() ?? null,
    testRuns: tests!.n,
    stay: examples.items.filter((x) => stay.has(x.id)).map((x) => ({ ...x, ...stay.get(x.id)! })).sort(byKind),
  };
  return { revision: createHash("sha256").update(JSON.stringify([plan, held!.ids])).digest("hex").slice(0, 32), ...plan };
}

const ORDER: ExampleItem["kind"][] = ["widget", "assistant", "source", "suite"];
const byKind = (a: ExampleItem, b: ExampleItem) => ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind) || (a.name < b.name ? -1 : a.name > b.name ? 1 : a.id < b.id ? -1 : 1);

/**
 * Removes the examples a person was shown (`revision`, SetupExamples), in one transaction: all of them or none. The
 * items are held first, with their conversations, and the list read again, so whatever changed since the person read it,
 * an item, a conversation more, one handed to a person or something in use, refuses the whole (409 `changed`).
 */
export async function removeExamples(sql: Sql, tenantId: string, revision: string, by: string | null): Promise<ExampleItem[]> {
  return retryDeletion(sql, () =>
    sql.begin(async (tx) => {
      await liftStatementLimit(tx);
      const ids = (await examplesOf(tx, tenantId)).items.map((x) => x.id);
      // In the order a deletion takes them (assistants, then what hangs from them). FOR UPDATE: no conversation starts
      // on a widget held, no widget or suite is added to an assistant held.
      await tx`SELECT 1 FROM assistants WHERE tenant_id = ${tenantId} AND id = ANY(${ids}) ORDER BY id FOR UPDATE`;
      await tx`SELECT 1 FROM widgets WHERE tenant_id = ${tenantId} AND id = ANY(${ids}) ORDER BY id FOR UPDATE`;
      await tx`SELECT 1 FROM conversations WHERE tenant_id = ${tenantId} AND widget_id = ANY(${ids}) ORDER BY id FOR UPDATE`;
      await tx`SELECT 1 FROM eval_suites WHERE tenant_id = ${tenantId} AND id = ANY(${ids}) ORDER BY id FOR UPDATE`;
      await tx`SELECT 1 FROM eval_cases WHERE suite_id = ANY(${ids}) ORDER BY id FOR UPDATE`;
      await tx`SELECT 1 FROM knowledge_sources WHERE tenant_id = ${tenantId} AND id = ANY(${ids}) ORDER BY id FOR UPDATE`;
      await tx`SELECT 1 FROM documents WHERE source_id = ANY(${ids}) ORDER BY id FOR UPDATE`;
      const now = await removal(tx, tenantId, await examplesOf(tx, tenantId));
      if (now.revision !== revision) throw conflictBecause("the examples changed since they were shown: read them again", "changed", { revision: now.revision });
      const of = (kind: ExampleItem["kind"]) => now.remove.filter((x) => x.kind === kind);
      for (const x of of("widget")) await deleteWidget(tx, tenantId, x.id);
      for (const x of of("suite")) await deleteSuite(tx, tenantId, x.id);
      for (const x of of("assistant")) await deleteAssistant(tx, tenantId, x.id);
      for (const x of of("source")) await deleteSource(tx, tenantId, x.id, by);
      return now.remove;
    }),
  );
}
