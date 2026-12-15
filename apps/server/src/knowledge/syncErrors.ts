/**
 * Why a sync of a knowledge source failed, as a code with its figures (SourceSyncError, 1.0.52, C08), so the console
 * says it in the person's language with what to do; the source's lastError keeps the server's own words. Read from
 * the kind of error and its causes, never from message text (a host name may say anything). An error that cannot be
 * told apart stores no code: the console then says only that the sync failed, with the words folded.
 */
import type { SourceSyncError as SyncError } from "@m-ai-a/protocol";
import { UnreadableSecretError } from "../lib/storedSecrets.js";
import { originOnly } from "../lib/addresses.js";
import { ApiHeadersNeedHttps, ApiNoText, ApiPageError, ApiThrottled } from "./connectors/jsonApi.js";
import { noAnswerReason, RobotsUnreachable, SiteUnreachable } from "./crawl.js";
import { blockedBy, type FetchBlockedError } from "./safeFetch.js";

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
  // The guard refused the address (the error itself or one of its causes).
  const blocked = blockedBy(err);
  if (blocked) {
    const refused = refusal(blocked, url);
    if (refused) return refused;
  }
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
  // A request with no answer that no step above named (a sitemap's or llms.txt's own address, a feed): fetch keeps the
  // network error in a cause.
  if (!blocked && networkError(err)) return { code: "site_unreachable", params: { url: originOnly(url), reason: noAnswerReason(err) } };
  return null;
}

/**
 * The guard's refusal as a code: an address it never calls (credentials in it, not http or https, or reserved such as a
 * cloud metadata service) or one on a private network. Its own messages, which carry no host name before these words.
 */
function refusal(blocked: FetchBlockedError, url: string): SyncError | null {
  if (blocked.message.startsWith("credentials in URL")) return { code: "address_not_allowed", params: { reason: "credentials" } };
  if (blocked.message.startsWith("unsupported protocol")) return { code: "address_not_allowed", params: { reason: "protocol" } };
  if (!blocked.message.startsWith("blocked address")) return null;
  return blocked.always ? { code: "reserved_address", params: { url } } : { code: "private_network", params: { url } };
}

/** A page of a crawl that failed, as the code it would give a sync that read no page; null when it cannot be told. */
export function pageErrorOf(err: unknown, url: string, status: number | null): SyncError | null {
  if (status !== null) return { code: "http_status", params: { status, url } };
  const blocked = blockedBy(err);
  if (blocked) return refusal(blocked, url);
  // A network error (fetch keeps it in a cause): the page gave no answer.
  return networkError(err) ? { code: "site_unreachable", params: { url: originOnly(url), reason: noAnswerReason(err) } } : null;
}

/**
 * Codes of a request that got no answer: the network's (connection, name lookup, route), undici's connection and
 * timeouts, and the TLS and certificate checks. Not every E* or ERR_* code: those are also Node's own errors (a string
 * too long, a bad argument), which are not the site's.
 */
const NO_ANSWER_CODE =
  /^(?:E(?:TIMEDOUT|CONNREFUSED|CONNRESET|CONNABORTED|NOTFOUND|AI_AGAIN|AI_FAIL|AI_NONAME|AI_NODATA|HOSTUNREACH|HOSTDOWN|NETUNREACH|NETDOWN|NETRESET|PIPE|PROTO|ADDRNOTAVAIL)|UND_ERR_(?:CONNECT_TIMEOUT|HEADERS_TIMEOUT|BODY_TIMEOUT|SOCKET|CLOSED)|ERR_TLS_[A-Z_]+|ERR_SSL_[A-Z_]+|CERT_[A-Z_]+|UNABLE_TO_[A-Z_]+|DEPTH_ZERO_SELF_SIGNED_CERT|SELF_SIGNED_CERT_IN_CHAIN|HOSTNAME_MISMATCH)$/;

/** Whether an error is a request that got no answer (a code of the network or a timeout in it or its causes). */
function networkError(err: unknown): boolean {
  for (let e = err, depth = 0; e && depth < 5; e = (e as { cause?: unknown }).cause, depth++) {
    const x = e as { code?: unknown; name?: unknown };
    if (typeof x.code === "string" && NO_ANSWER_CODE.test(x.code)) return true;
    if (x.name === "TimeoutError") return true;
  }
  return false;
}

function hasCause(err: unknown, type: new (...args: never[]) => Error): boolean {
  for (let e = (err as { cause?: unknown })?.cause, depth = 0; e && depth < 5; e = (e as { cause?: unknown }).cause, depth++) if (e instanceof type) return true;
  return false;
}
