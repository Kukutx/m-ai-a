/**
 * What became of a tool call that acts elsewhere (an action, an MCP tool, a page tool): done, not done, or unknown.
 * Unknown: the request went out (SafeFetchOptions.onSent), but no clear answer came back (a time-out, a dropped
 * connection, a server error). It may have been done, so it is never repeated by itself.
 */
export type ToolOutcome = "done" | "not_done" | "unknown";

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

/** For the model: a call the answer before made, when the same question is sent again (callsBefore, executor.ts). */
export const HELD = {
  unknown:
    "Not sent again: the same request, with the same details, was sent in an answer before this one and its outcome is unknown. " +
    "Tell the user that it is not known whether it was done and that they can check it; if they still want it, they can tell you to do it again.",
  done:
    "Not sent again: the same request, with the same details, was already done in an answer before this one, which ended before it could say so or is still on its way to the user. Its result is not available here. " +
    "Tell the user that it was done; if they want it done once more, they can tell you to do it again.",
  other:
    "Not performed: the answer before this one, to the same question, already used this tool, and this request has other details. This chat cannot ask the user whether they want it as well. " +
    "Tell the user what was done or may have been done, and that they can tell you to do this one too.",
} as const;

/** An answer's calls as others get them (the export, webhooks): without what the server keeps for itself (the arguments' digest, its line for the visitor). */
export const callsForOthers = (calls: readonly { name: string; isError: boolean; declined?: true; outcome?: string }[]) =>
  calls.map(({ name, isError, declined, outcome }) => ({ name, isError, ...(declined ? { declined } : {}), ...(outcome ? { outcome } : {}) }));
