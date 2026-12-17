/**
 * Every kind of knowledge source, by type. Their syncs still run ingest.ts's own branches (an api source's too, until
 * ingest.ts reads the kinds that have `fetch` through them); the entries say what the rest of the server asks about them.
 */
import type { SourceKindInfo, SourceType } from "@m-ai-a/protocol";
import { FEED_MAX_SYNC_HOURS, FEED_SYNC_HOURS } from "../../suggestions/feed.js";
import { apiConnector } from "./api.js";
import { conflict } from "../../lib/errors.js";
import type { SourceConnector } from "./connector.js";
import { manualConnector } from "./manual.js";
import { settingsJsonSchema } from "./settings.js";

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

/**
 * A type this server does not know: a row a newer version wrote, read by an older one during a rolling update. Read
 * as cautiously as can be: its address shown whole only to who may see credentials, no settings given back, nothing
 * to read it with (its sync fails, saying so), and never changed (`knownConnectorOf`).
 */
const unknownKind = (type: string): SourceConnector => ({
  type: type as SourceType,
  title: type,
  description: "",
  intake: "read",
  unit: "pages",
  address: true,
  credentials: true,
  list: false,
  schedule: { defaultHours: null, maxHours: null },
});

/** A type this server has a connector for. */
export const isKnownSourceType = (type: string): type is SourceType => Object.hasOwn(connectors(), type);

/** The connector of a source type, for reading: a type this server does not know reads as `unknownKind`. */
export function connectorOf(type: string): SourceConnector {
  return isKnownSourceType(type) ? connectors()[type] : unknownKind(type);
}

/** The connector of a source type, for a change: one this server does not know is refused (409). */
export function knownConnectorOf(type: string): SourceConnector {
  if (!isKnownSourceType(type)) throw conflict(`this server does not know ${type} sources (a newer version added them): change it on a server of that version`);
  return connectors()[type];
}

/** The types a sync reads (the others are pushed), for the schedule. */
export const readTypes = (): SourceType[] => Object.values(connectors()).filter((c) => c.intake === "read").map((c) => c.type);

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
    config: c.config ? { required: c.config.required, schema: settingsJsonSchema(c)! } : null,
  }));
}
