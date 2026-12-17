/**
 * `api` sources: a JSON REST API read on a schedule, each item a document (jsonApi.ts reads it). Its list is
 * measured against the last complete sync, and its request headers are kept sealed.
 */
import { ApiSourceConfig, type ApiSourceSettings } from "@m-ai-a/protocol";
import type { SourceRow } from "../../db/store.js";
import { sha256Hex } from "../../lib/crypto.js";
import { CHUNKER_VERSION } from "../chunk.js";
import { documentsDigest, organizationTimeZone, PAGE_READER_VERSION } from "../ingest.js";
import { SyncFailure } from "../syncErrors.js";
import type { SourceConnector, SourceRead } from "./connector.js";
import { API_READER_VERSION, bodyFieldsLabel, openHeaders, sealHeaders, storedSettings, syncApi, type ApiPageRecord } from "./jsonApi.js";

/** Validators stay valid while the url, settings, item limit, headers, readers, chunker and time zone of event days are the same. */
function apiStateKey(source: SourceRow, timeZone: string | null): string {
  const key = [API_READER_VERSION, PAGE_READER_VERSION, CHUNKER_VERSION, source.url, source.config, source.max_pages, source.secret_headers_enc ?? ""];
  // Added only when set, so the validators of a source without one stay valid across the upgrade.
  return sha256Hex(JSON.stringify(timeZone ? [...key, timeZone] : key));
}

interface ApiPlan {
  /** The organization's time zone for event days that carry none. */
  timeZone: string | null;
  /** What the validators of this read belong to (apiStateKey). */
  key: string;
  /** The last complete read's validators, while the stored documents are still the ones it produced. */
  known: ApiPageRecord[] | undefined;
}

export const apiConnector: SourceConnector<ApiPlan> = {
  type: "api",
  title: "API (JSON)",
  description: "The address of a JSON API (GET). Each item of the list it returns becomes a document; items removed from the API are removed here at the next sync.",
  intake: "read",
  unit: "items",
  address: true,
  credentials: true,
  list: true,
  config: {
    schema: ApiSourceConfig,
    required: true,
    store: (cfg: ApiSourceConfig, { secretsKey, before }) => {
      // Without headers in new settings, the stored ones (and their names) stay.
      const names = cfg.headers !== undefined ? Object.keys(cfg.headers) : ((before?.config as ApiSourceSettings | null)?.headerNames ?? []);
      const sealed = cfg.headers !== undefined || !before ? { secretHeadersEnc: sealHeaders(secretsKey, cfg.headers ?? {}) } : {};
      return { config: storedSettings(cfg, names) as unknown as Record<string, unknown>, ...sealed };
    },
  },
  schedule: { defaultHours: null, maxHours: null },

  async plan(source, ctx) {
    if (!source.config) throw new SyncFailure("the api source has no settings", { code: "settings_missing", params: {} });
    const timeZone = await organizationTimeZone(ctx.sql, ctx.tenantId, source.id);
    const key = apiStateKey(source, timeZone);
    // Validators are used only while the stored documents are still the ones that read produced.
    const s = ctx.state;
    const known = s?.key === key && s.pages && s.documents === (await documentsDigest(ctx.sql, source.id)) ? s.pages : undefined;
    return { timeZone, key, known };
  },

  async fetch(source, plan, ctx): Promise<SourceRead> {
    const sourceId = source.id;
    const kept: string[] = [];
    const notes: string[] = [];
    let storeFailures = 0;
    const result = await syncApi(source.url!, { ...source.config!, timeZone: plan.timeZone }, {
      allowPrivate: ctx.allowPrivate,
      headers: openHeaders(ctx.secretsKey, source.secret_headers_enc, { kind: "source", id: sourceId, tenantId: ctx.tenantId }, ctx.log),
      maxItems: source.max_pages,
      known: plan.known,
      pageDelayMs: ctx.pageDelayMs ?? 250,
      check: ctx.check,
      warn: (msg, err) => ctx.log.warn({ sourceId, err: (err as Error).message }, `ingest: ${msg}`),
      store: async (doc) => {
        ctx.check();
        try {
          await ctx.store(doc);
        } catch (err) {
          if (ctx.endsRead(err)) throw err;
          storeFailures++;
          kept.push(doc.externalId);
          ctx.log.warn({ sourceId, item: doc.externalId, err: (err as Error).message }, "ingest: api item failed");
        }
      },
    });
    if (result.unchanged) return { unchanged: { requests: result.pages?.length ?? 0 }, attempted: 0, failures: 0, kept: [], partial: null, notes: [], partialNotes: [] };
    let failures = storeFailures + result.failed.length + result.noBody.length;
    kept.push(...result.failed, ...result.noBody);
    if (result.failed.length + storeFailures) notes.push(`${result.failed.length + storeFailures} item(s) failed`);
    if (result.noBody.length) {
      // Items without text keep their stored copy rather than becoming a bare title.
      const note = `${result.noBody.length} item(s) have no text in ${bodyFieldsLabel(source.config!)} and kept their stored copy`;
      notes.push(note);
      ctx.log.warn({ sourceId, items: result.noBody.length, sample: result.noBody.slice(0, 5) }, `ingest: ${note}`);
    }
    const partialNotes: SourceRead["partialNotes"] = [];
    if (result.pageError) {
      // Items on the pages not read are unknown: prune nothing this time.
      failures++;
      notes.push(`could not read ${result.pageError}, so nothing was removed`);
      ctx.log.warn({ sourceId, err: result.pageError }, "ingest: api page failed");
      // More items than the limit: the console says it in its language.
      if (result.itemLimit) partialNotes.push({ code: "page_limit", params: { limit: source.max_pages } });
    }
    return {
      attempted: result.items,
      failures,
      kept,
      partial: result.pageError,
      notes,
      partialNotes,
      // Different items: one the API lists twice (pages that shifted while reading) counts once. A failed item or
      // one without text leaves the read incomplete for an acceptance.
      list: { items: result.distinct, failed: failures > 0 },
      validators: result.pages ? { key: plan.key, pages: result.pages } : null,
    };
  },
};
