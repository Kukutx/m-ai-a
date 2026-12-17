/**
 * What a kind of knowledge source is, declared in one place: how its sources get their documents, the settings they
 * keep (a zod schema the consoles draw their form from), the rules of saving them, when they are read, and how a
 * sync reads them. The sync itself (one at a time per source, the lease, the measure of a list, what is removed, the
 * status and the webhook) is shared: ingest.ts runs it for every kind.
 *
 * A new kind is a file here and a line in registry.ts, plus its type and settings in the protocol and a migration that
 * adds the type to the table's check (see docs/knowledge.md, Adding a kind of source).
 */
import type { SourceSyncNote, SourceType } from "@m-ai-a/protocol";
import type { Logger } from "pino";
import type { z } from "zod";
import type { Sql } from "../../db/pool.js";
import type { SourceRow } from "../../db/store.js";
import type { ApiSyncState } from "../apiSyncState.js";
import type { DocumentPayload } from "../ingest.js";
import type { ApiPageRecord, OutboundFetch } from "./jsonApi.js";

/** A kind's settings: what the admin API takes in `config`, and how it is stored. */
export interface ConnectorConfig<In = unknown> {
  /** The settings as the admin API takes them; their JSON Schema is GET /v1/admin/source-kinds. */
  readonly schema: z.ZodType<In>;
  /** A source of this kind cannot be created without them. */
  readonly required: boolean;
  /**
   * What is stored (knowledge_sources.config, secret_headers_enc) from valid settings: credentials sealed apart and
   * never in `config`. `before`: the source as it is, when it is changed (its stored credentials stay when the new
   * settings send none). `secretHeadersEnc` undefined keeps the stored ones.
   */
  store(input: In, ctx: { secretsKey: Buffer; before: SourceRow | null }): { config: Record<string, unknown>; secretHeadersEnc?: string | null };
}

/** What a sync's read uses: the services, and the source's lease. */
export interface SyncContext {
  sql: Sql;
  log: Logger;
  tenantId: string;
  /**
   * The only way a connector reads the network: safeFetch bound to the sync's outbound checks (private networks only
   * as INGEST_ALLOW_PRIVATE_NETWORKS allows, every redirect checked, sizes and time limited). A connector never calls
   * fetch, http or safeFetch itself (sourceKinds.test.ts checks the files).
   */
  fetch: OutboundFetch;
  /** Whether `fetch` reads private network addresses (INGEST_ALLOW_PRIVATE_NETWORKS), for the words of its errors only. */
  allowPrivate: boolean;
  /** Opens the credentials sealed with the source. */
  secretsKey?: Buffer;
  /** Pause between the requests of a read that asks page after page (ms). */
  pageDelayMs?: number;
  /** What the last syncs left (knowledge_sources.sync_state) for list kinds; null for others. */
  state: ApiSyncState | null;
  /** Throws once the sync's lease is lost: the read stops. */
  check(): void;
  /** Stores one document behind the lease; it counts as read. Throws when it could not (a lost lease too). */
  store(doc: DocumentPayload): Promise<void>;
  /** A store that failed for one item: the read goes on. True for a lost lease, which ends it. */
  endsRead(err: unknown): boolean;
}

/** How a read went: what the shared sync measures, removes and says. */
export interface SourceRead {
  /** Every request answered that nothing changed since the last complete read: the sync ends there. */
  unchanged?: { requests: number };
  /** Items or pages the read tried, and those that failed. */
  attempted: number;
  failures: number;
  /** Documents not read this time that stay as they are (items that failed, or have no text now). */
  kept: string[];
  /** Read only in part (a page of the list failed, a limit stopped it): nothing is removed. */
  partial: string | null;
  /** What the operator should know, in the server's words (the source's lastError), in order. */
  notes: string[];
  /** Why the read was partial, as codes the consoles word. */
  partialNotes: SourceSyncNote[];
  /** List kinds: different items listed, and whether items failed (an accepted shorter list is then not applied). */
  list?: { items: number; failed: boolean };
  /** Validators of its requests for the next read (what they belong to, and each request's), saved after a complete, clean read whose documents are all stored. */
  validators?: { key: string; pages: ApiPageRecord[] } | null;
}

export interface SourceConnector<Plan = unknown> {
  readonly type: SourceType;
  /** Its name and one line on what it reads, in English: a console shows them, in its language where it has them. */
  readonly title: string;
  readonly description: string;
  /**
   * How its sources get their documents: `read` by a sync; pushed, never read: `documents` uploaded as files or put
   * through PUT .../documents, `answers` written as verified answers (PUT .../answers).
   */
  readonly intake: "read" | "documents" | "answers";
  /** What its sources hold one by one, and what `maxPages` limits: pages, or items of a list. */
  readonly unit: "pages" | "items";
  /** Its sources need an address (url); others keep none. */
  readonly address: boolean;
  /** Its sources keep request headers (credentials): saving one needs config:write, and its address is shown whole only to who may see it. */
  readonly credentials: boolean;
  /** Its sync reads a list (an API's items, a sitemap's pages): a much shorter list than the last complete one is refused. */
  readonly list: boolean;
  /** Its settings, when it has some. Credentials among them are sealed by `store` and never kept in `config`. */
  readonly config?: ConnectorConfig<any>;
  /** Read on its own every N hours: new sources' default (null: only by hand), and the longest allowed (null: the API's limit). */
  readonly schedule: { defaultHours: number | null; maxHours: number | null };
  /** What a sync of the source reads, worked out before reading: the settings checked, the validators of the last read. */
  plan?(source: SourceRow, ctx: SyncContext): Promise<Plan>;
  /** Reads the source with its plan: stores each document through `ctx.store`, and says how the read went. */
  fetch?(source: SourceRow, plan: Plan, ctx: SyncContext): Promise<SourceRead>;
}
