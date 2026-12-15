/**
 * Why a sync of a knowledge source failed, as a code with its figures (SourceSyncError, 1.0.51, C08), so the console
 * says it in the person's language with what to do; the source's lastError keeps the server's own words. Read from
 * the kind of error and its causes, never from message text (a host name may say anything). An error that cannot be
 * told apart stores no code: the console then says only that the sync failed, with the words folded.
 */
import type { SourceSyncError as SyncError } from "@m-ai-a/protocol";
import { UnreadableSecretError } from "../lib/storedSecrets.js";
import { originOnly } from "../lib/addresses.js";
import { ApiHeadersNeedHttps, ApiNoText, ApiPageError, ApiThrottled } from "./connectors/jsonApi.js";
import { noAnswerReason, RobotsUnreachable, SiteUnreachable } from "./crawl.js";
import { blockedBy } from "./safeFetch.js";

export type { SyncError };

/** A sync failed for a reason known where it was thrown: its code travels with the error. */
export class SyncFailure extends Error {
  constructor(
    message: string,
    readonly syncError: SyncError,
  ) {
    super(message);
  }
}

/** The source as far as the classification needs it: its address and, for api and feed sources, where the items are. */
export interface FailedSource {
  url: string | null;
  config?: { itemsPath?: string } | null;
}

/**
 * The code of a sync's failure, or null when it cannot be told. `source.url` names the address in the codes that
 * carry one when the error does not (an API or a feed answers at its own address).
 */
export function syncErrorOf(err: unknown, source: FailedSource): SyncError | null {
  if (err instanceof SyncFailure) return err.syncError;
  const url = source.url ?? "";
  // The guard refused the address (the error itself or one of its causes): private, or reserved whatever the setting.
  const blocked = blockedBy(err);
  if (blocked && blocked.always) return { code: "reserved_address", params: { url } };
  if (blocked && /blocked address/.test(blocked.message)) return { code: "private_network", params: { url } };
  if (err instanceof UnreadableSecretError || hasCause(err, UnreadableSecretError)) return { code: "headers_unreadable", params: {} };
  if (err instanceof SiteUnreachable) return { code: "site_unreachable", params: { url: err.origin ?? originOnly(url), reason: err.reason ?? "other" } };
  if (err instanceof RobotsUnreachable && err.status) return { code: "robots_unreachable", params: { status: err.status, url: `${originOnly(url)}/robots.txt` } };
  if (err instanceof ApiThrottled && err.status) return { code: "throttled", params: { status: err.status } };
  if (err instanceof ApiNoText && err.noBody !== undefined && err.total !== undefined) return { code: "no_text", params: { items: err.noBody, total: err.total } };
  if (err instanceof ApiHeadersNeedHttps) return { code: "headers_need_https", params: {} };
  if (err instanceof ApiPageError) {
    switch (err.reason) {
      case "http_error":
        return err.status ? { code: "http_status", params: { status: err.status, url } } : null;
      case "not_json":
        return { code: "not_json", params: {} };
      case "items_not_found":
        return { code: "items_not_found", params: { path: source.config?.itemsPath ?? "" } };
      case "timeout":
        return { code: "site_unreachable", params: { url, reason: "timeout" } };
      case "unreachable":
        return { code: "site_unreachable", params: { url, reason: err.cause ? noAnswerReason(err.cause) : "other" } };
      case "blocked_address":
        return { code: "private_network", params: { url } };
      default:
        return null;
    }
  }
  return null;
}

/** A page of a crawl that failed, as the code it would give a sync that read no page; null when it cannot be told. */
export function pageErrorOf(err: unknown, url: string, status: number | null): SyncError | null {
  if (status !== null) return { code: "http_status", params: { status, url } };
  const blocked = blockedBy(err);
  if (blocked && blocked.always) return { code: "reserved_address", params: { url } };
  if (blocked && /blocked address/.test(blocked.message)) return { code: "private_network", params: { url } };
  if (blocked) return null;
  // A network error (fetch keeps it in a cause): the page gave no answer.
  return networkError(err) ? { code: "site_unreachable", params: { url: originOnly(url), reason: noAnswerReason(err) } } : null;
}

/** Whether an error is a request that got no answer (a code of the network or a timeout in it or its causes). */
function networkError(err: unknown): boolean {
  for (let e = err, depth = 0; e && depth < 5; e = (e as { cause?: unknown }).cause, depth++) {
    const x = e as { code?: unknown; name?: unknown };
    if (typeof x.code === "string" && /^(?:E[A-Z_]+|UND_ERR_[A-Z_]+|ERR_TLS_[A-Z_]+|ERR_SSL_[A-Z_]+|CERT_[A-Z_]+|UNABLE_TO_[A-Z_]+|DEPTH_ZERO_SELF_SIGNED_CERT|SELF_SIGNED_CERT_IN_CHAIN|HOSTNAME_MISMATCH)$/.test(x.code)) return true;
    if (x.name === "TimeoutError") return true;
  }
  return false;
}

function hasCause(err: unknown, type: new (...args: never[]) => Error): boolean {
  for (let e = (err as { cause?: unknown })?.cause, depth = 0; e && depth < 5; e = (e as { cause?: unknown }).cause, depth++) if (e instanceof type) return true;
  return false;
}
