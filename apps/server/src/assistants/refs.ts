/**
 * Checks of what an assistant and a widget refer to, read with the handle they are given: in a transaction, they see
 * the rows it wrote before them (the import of a configuration creates the sources an assistant lists, then the
 * assistant, in one transaction).
 */
import { parse } from "tldts";
import type { Sql } from "../db/pool.js";
import { getAssistant } from "../db/store.js";
import { GOVERNMENT_SUFFIXES, platformOf } from "../knowledge/officialSources.js";
import { badRequest } from "../lib/errors.js";
import type { ModelRegistry } from "../models/registry.js";
import { templateById } from "../templates/assistants.js";

type Tx = Sql | import("postgres").TransactionSql<{}>;

/** What an assistant's input refers to. */
export interface AssistantRefs {
  modelAlias?: string;
  sourceIds?: string[];
  actionIds?: string[];
  mcpServerIds?: string[];
  playbookIds?: string[];
  templateId?: string | null;
  suggestionSources?: { feedSourceId: string | null };
  officialSources?: { domains: string[] };
  handoff?: { teamIds?: string[] | null | undefined };
}

/** A listed website refused (refusedDomains): its index in the list, and why. */
export type RefusedDomain = { index: number; reason: "official_domain_platform" | "official_domain_public_suffix" | "official_domain_not_public" };

/**
 * Official websites refused, by their index in `domains`: a platform where anyone can have a site, or a site on one
 * (github.io, blogspot.com, sites.google.com, medium.com: `platform`), a name that is not on a public suffix the
 * public suffix list knows (intranet.local, metadata.google.internal: `not_public`), or an ending names are registered
 * under (co.uk, com.br, roma.it, go.it: `public_suffix`), but for one only public bodies can register under by its
 * registry's rules (GOVERNMENT_SUFFIXES: gov.it).
 */
export function refusedDomains(domains: readonly string[]): RefusedDomain[] {
  return domains.flatMap((d, index): RefusedDomain[] => {
    const p = parse(d, { allowPrivateDomains: true });
    if ((p.isPrivate && p.publicSuffix === d) || platformOf(d)) return [{ index, reason: "official_domain_platform" }];
    if (p.isIp || (!p.isIcann && !p.isPrivate)) return [{ index, reason: "official_domain_not_public" }];
    if (p.publicSuffix === d && !GOVERNMENT_SUFFIXES.has(d)) return [{ index, reason: "official_domain_public_suffix" }];
    return [];
  });
}

/** The lists of an assistant that name other items, in the order their errors are listed. */
const LINKED = [
  { field: "sourceIds", table: "knowledge_sources", what: "knowledge sources", one: "knowledge source", reason: "unknown_source" },
  { field: "actionIds", table: "actions", what: "actions", one: "action", reason: "unknown_action" },
  { field: "mcpServerIds", table: "mcp_servers", what: "MCP servers", one: "MCP server", reason: "unknown_mcp_server" },
  { field: "playbookIds", table: "playbooks", what: "playbooks", one: "playbook", reason: "unknown_playbook" },
  { field: "handoff.teamIds", table: "teams", what: "groups", one: "group", reason: "unknown_team" },
] as const;

/** The ids of `ids` the tenant has no row of in `table`. */
async function missingIds(sql: Tx, tenantId: string, table: (typeof LINKED)[number]["table"], ids: string[] | undefined): Promise<string[]> {
  if (!ids?.length) return [];
  const rows = await sql<{ id: string }[]>`SELECT id FROM ${sql(table)} WHERE tenant_id = ${tenantId} AND id = ANY(${ids})`;
  const found = new Set(rows.map((r) => r.id));
  return ids.filter((id) => !found.has(id));
}

/**
 * Refuses (400) a template, feed, playbook, MCP server, action, model alias, knowledge source or group the tenant does not
 * have. `assistantId`: the assistant the input changes; a group its saved list still names that is gone (deleted while a save
 * added it, or by a server before 1.0.56) is not refused, since nobody can see it to take it off: the save leaves it out.
 */
export async function validateAssistantRefs(sql: Tx, models: ModelRegistry, tenantId: string, input: AssistantRefs, assistantId?: string): Promise<void> {
  const refused = refusedDomains(input.officialSources?.domains ?? []);
  if (refused.length)
    throw badRequest(
      "an official website must be a public site, not an ending where anyone can have a site or register a name, such as github.io or co.uk",
      refused.map(({ index, reason }) => ({ path: `officialSources.domains.${index}`, message: "anyone can publish under it", code: "custom", reason })),
    );
  if (input.templateId && !templateById(input.templateId)) throw badRequest(`unknown template "${input.templateId}"`, { templateId: input.templateId });
  const feedId = input.suggestionSources?.feedSourceId;
  if (feedId) {
    const [feed] = await sql<{ type: string }[]>`SELECT type FROM knowledge_sources WHERE tenant_id = ${tenantId} AND id = ${feedId}`;
    // On the field, so the console marks it (a feed deleted while the form was open): pick another or None.
    if (!feed) throw badRequest("unknown suggestions source", [{ path: "suggestionSources.feedSourceId", message: "no such suggestions source", code: "custom", reason: "unknown_feed", missing: [feedId] }]);
    if (feed.type !== "suggestions") throw badRequest("suggestionSources.feedSourceId must be a source of type suggestions", { reason: "not_a_feed" });
  }
  // Every listed item that does not exist, on its list's field, so the console marks the field (an item deleted while
  // the form was open: untick it, or read the assistant again).
  const missing: ((typeof LINKED)[number] & { missing: string[] })[] = [];
  for (const l of LINKED) {
    const groups = l.field === "handoff.teamIds";
    let ids = await missingIds(sql, tenantId, l.table, groups ? (input.handoff?.teamIds ?? undefined) : input[l.field]);
    if (groups && ids.length && assistantId) {
      const saved = (await getAssistant(sql, tenantId, assistantId))?.handoff.teamIds ?? [];
      ids = ids.filter((id) => !saved.includes(id));
    }
    if (ids.length) missing.push({ ...l, missing: ids });
  }
  if (missing.length)
    throw badRequest(
      `unknown ${missing.map((l) => l.what).join(", ")}`,
      missing.map((l) => ({ path: l.field, message: `no such ${l.one}`, code: "custom", reason: l.reason, missing: l.missing })),
    );
  const tenantModels = models.forTenant(tenantId);
  if (input.modelAlias !== undefined && !tenantModels.hasAlias(input.modelAlias)) {
    throw badRequest(`unknown model alias "${input.modelAlias}"`, { aliases: tenantModels.describe().map((m) => m.alias) });
  }
  if (input.sourceIds?.length) await refuseFeedsAsKnowledge(sql, tenantId, input.sourceIds);
}

/** A suggestions source holds no knowledge: an assistant shows it through suggestionSources.feedSourceId. */
export async function refuseFeedsAsKnowledge(sql: Tx, tenantId: string, ids: string[]): Promise<void> {
  const feeds = await sql<{ id: string }[]>`SELECT id FROM knowledge_sources WHERE tenant_id = ${tenantId} AND id = ANY(${ids}) AND type = 'suggestions'`;
  if (feeds.length) throw badRequest("suggestions sources are not searched: link one through suggestionSources.feedSourceId", { reason: "feed_as_knowledge", feeds: feeds.map((f) => f.id) });
}

/** Refuses (400) a widget's assistant the tenant does not have. */
export async function assertWidgetAssistant(sql: Tx, tenantId: string, assistantId: string): Promise<void> {
  if (!(await getAssistant(sql, tenantId, assistantId))) throw badRequest("unknown assistantId");
}
