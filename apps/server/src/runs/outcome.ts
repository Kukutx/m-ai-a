import { FetchBlockedError } from "../knowledge/safeFetch.js";

/**
 * What became of a tool call that acts elsewhere (an action, an MCP tool, a page tool): done, not done, or unknown.
 * Unknown: the request may have reached the other side, but no clear answer came back (a time-out, a dropped
 * connection, a server error). It may have been done, so it is never repeated by itself.
 */
export type ToolOutcome = "done" | "not_done" | "unknown";

/** Failures from before a request reaches the other side: the name did not resolve, nobody listened, the certificate was refused. */
const NOT_SENT = new Set([
  "ENOTFOUND",
  "EAI_AGAIN",
  "EAI_NONAME",
  "EAI_FAIL",
  "ECONNREFUSED",
  "EHOSTUNREACH",
  "ENETUNREACH",
  "EADDRNOTAVAIL",
  "UND_ERR_CONNECT_TIMEOUT",
  "UND_ERR_INVALID_ARG",
  "ERR_INVALID_URL",
  "CERT_HAS_EXPIRED",
  "CERT_NOT_YET_VALID",
  "ERR_TLS_CERT_ALTNAME_INVALID",
  "DEPTH_ZERO_SELF_SIGNED_CERT",
  "SELF_SIGNED_CERT_IN_CHAIN",
  "UNABLE_TO_VERIFY_LEAF_SIGNATURE",
  "UNABLE_TO_GET_ISSUER_CERT_LOCALLY",
  "ERR_SSL_WRONG_VERSION_NUMBER",
]);

/**
 * Whether a request that failed with `err` may have reached the other side. Only failures known to come before
 * the request was sent say no; anything else (a time-out, a reset, an answer too large to read) may have arrived.
 */
export function mayHaveArrived(err: unknown): boolean {
  let e: unknown = err;
  for (let depth = 0; e && depth < 5; depth++) {
    if (e instanceof FetchBlockedError) return e.afterResponse;
    const code = (e as { code?: unknown }).code;
    if (typeof code === "string" && NOT_SENT.has(code)) return false;
    e = (e as { cause?: unknown }).cause;
  }
  return true;
}

/**
 * What the widget answers for a page tool whose end it does not know (packages/widget/src/chat/controller.ts): the page
 * was closed or reloaded while the tool ran, or the tool was still running at the widget's own limit. Read by their
 * text, so that a widget already on a site counts too.
 */
const PAGE_DOES_NOT_KNOW = new Set(["The page that asked for this tool was closed or reloaded: whether the tool ran is unknown.", "timed out"]);

/** Whether a page tool's answer says that nobody knows whether it was done, rather than that it failed. */
export const pageDoesNotKnow = (output: unknown): boolean => typeof output === "string" && PAGE_DOES_NOT_KNOW.has(output);

/** For the model: a call whose outcome is unknown (decision rule: never repeated by itself; the user is told and where to check). */
export function unknownOutcome(detail: string): string {
  return (
    `Outcome unknown: the request was sent, but no clear answer came back (${detail.slice(0, 300)}). It may or may not have been done. ` +
    "Do not call it again by yourself. Tell the user that it is not known whether this was done, and that they can check it " +
    "(for example, whether a confirmation arrived, or in their account with the service it concerns) before asking for it again."
  );
}

/** For the model: the same call as one whose outcome is unknown, earlier in this answer, is not sent again. */
export const NOT_REPEATED =
  "Not sent again: the same request, with the same details, was sent earlier in this answer and its outcome is unknown. " +
  "Tell the user that it is not known whether it was done, and that they can check it before asking for it again.";
