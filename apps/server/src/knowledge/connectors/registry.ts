/**
 * Every kind of knowledge source, by type. The kinds not moved onto the connector interface yet (no `fetch`) are read
 * by ingest.ts's own branches; their entries say what the rest of the server asks about them.
 */
import { z } from "zod";
import type { SourceKindInfo, SourceType } from "@m-ai-a/protocol";
import { FEED_MAX_SYNC_HOURS, FEED_SYNC_HOURS } from "../../suggestions/feed.js";
import { apiConnector } from "./api.js";
import type { SourceConnector } from "./connector.js";
import { csvConnector } from "./csv.js";
import { manualConnector } from "./manual.js";

const crawled = (type: SourceType, list = false): SourceConnector => ({ type, intake: "read", unit: "pages", address: true, credentials: false, list, schedule: { defaultHours: null, maxHours: null } });

let registry: Record<SourceType, SourceConnector> | null = null;

/** Built on first use: the kinds' modules import much of the server, which imports this. */
function connectors(): Record<SourceType, SourceConnector> {
  return (registry ??= {
    url: crawled("url"),
    sitemap: crawled("sitemap", true),
    website: crawled("website"),
    manual: manualConnector,
    answers: { type: "answers", intake: "answers", unit: "pages", address: false, credentials: false, list: false, schedule: { defaultHours: null, maxHours: null } },
    api: apiConnector as SourceConnector,
    // Its settings come in `feed`, not `config` (see sources.ts), until it is moved onto the interface.
    csv: csvConnector,
    suggestions: { type: "suggestions", intake: "read", unit: "items", address: true, credentials: true, list: false, schedule: { defaultHours: FEED_SYNC_HOURS, maxHours: FEED_MAX_SYNC_HOURS } },
  });
}

/** The connector of a source type. */
export function connectorOf(type: string): SourceConnector {
  const c = connectors()[type as SourceType];
  if (!c) throw new Error(`unknown source type: ${type}`);
  return c;
}

/** What GET /v1/admin/source-kinds says of each kind, with its settings' JSON Schema for the consoles' forms. */
export function sourceKinds(): SourceKindInfo[] {
  return Object.values(connectors()).map((c) => ({
    type: c.type,
    intake: c.intake,
    unit: c.unit,
    address: c.address,
    credentials: c.credentials,
    list: c.list,
    schedule: c.schedule,
    config: c.config ? { required: c.config.required, schema: z.toJSONSchema(c.config.schema, { io: "input", unrepresentable: "any" }) as Record<string, unknown> } : null,
  }));
}
