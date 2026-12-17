/**
 * Every kind of knowledge source, by type. Their syncs still run ingest.ts's own branches (an api source's too, until
 * ingest.ts reads the kinds that have `fetch` through them); the entries say what the rest of the server asks about them.
 */
import { z } from "zod";
import type { SourceKindInfo, SourceType } from "@m-ai-a/protocol";
import { FEED_MAX_SYNC_HOURS, FEED_SYNC_HOURS } from "../../suggestions/feed.js";
import { apiConnector } from "./api.js";
import type { SourceConnector } from "./connector.js";
import { manualConnector } from "./manual.js";

/** A kind ingest.ts still reads with its own branch: what the rest of the server asks about it. */
const crawled = (type: SourceType, title: string, description: string, list = false): SourceConnector => ({
  type,
  title,
  description,
  intake: "read",
  unit: "pages",
  address: true,
  credentials: false,
  list,
  schedule: { defaultHours: null, maxHours: null },
});

let registry: Record<SourceType, SourceConnector> | null = null;

/** Built on first use: the kinds' modules import much of the server, which imports this. */
function connectors(): Record<SourceType, SourceConnector> {
  return (registry ??= {
    website: crawled("website", "Website (follow links)", "A start page and the pages it links to, on the same site and under the same folder, respecting robots.txt."),
    sitemap: crawled("sitemap", "Sitemap or llms.txt", "Every page a sitemap.xml or an llms.txt index lists.", true),
    url: crawled("url", "Single page", "One page."),
    api: apiConnector as SourceConnector,
    // Its settings come in `feed`, not `config` (see sources.ts), until it is moved onto the interface.
    suggestions: {
      type: "suggestions",
      title: "Suggested questions (feed)",
      description: "The address of a JSON list of suggested questions, such as a portal's most searched pages. Its items are never searched: an assistant shows them under Suggested questions.",
      intake: "read",
      unit: "items",
      address: true,
      credentials: true,
      list: false,
      schedule: { defaultHours: FEED_SYNC_HOURS, maxHours: FEED_MAX_SYNC_HOURS },
    },
    manual: manualConnector,
    answers: {
      type: "answers",
      title: "Verified answers",
      description: "Questions with the answer your team checked. Assistants follow them over other sources.",
      intake: "answers",
      unit: "pages",
      address: false,
      credentials: false,
      list: false,
      schedule: { defaultHours: null, maxHours: null },
    },
  });
}

/** The connector of a source type. */
export function connectorOf(type: string): SourceConnector {
  const c = connectors()[type as SourceType];
  if (!c) throw new Error(`unknown source type: ${type}`);
  return c;
}

/** What GET /v1/admin/source-kinds says of each kind, in the order a console offers them, with its settings' JSON Schema for the consoles' forms. */
export function sourceKinds(): SourceKindInfo[] {
  return Object.values(connectors()).map((c) => ({
    type: c.type,
    title: c.title,
    description: c.description,
    intake: c.intake,
    unit: c.unit,
    address: c.address,
    credentials: c.credentials,
    list: c.list,
    schedule: c.schedule,
    config: c.config ? { required: c.config.required, schema: z.toJSONSchema(c.config.schema, { io: "input", unrepresentable: "any" }) as Record<string, unknown> } : null,
  }));
}
