import { ErrorCode } from "@m-ai-a/protocol";

const STATUS: Record<ErrorCode, number> = {
  bad_request: 400,
  unauthorized: 401,
  forbidden: 403,
  origin_not_allowed: 403,
  sign_in_required: 403,
  not_found: 404,
  conflict: 409,
  rate_limited: 429,
  busy: 429,
  budget_exceeded: 429,
  model_unavailable: 503,
  internal_error: 500,
  file_empty: 400,
  file_unreadable: 400,
  file_type: 400,
  file_too_large: 413,
  storage_full: 507,
  files_unavailable: 400,
  invalid_key: 401,
  file_binary: 400,
  file_spreadsheet: 400,
  file_too_many_rows: 400,
  import_incomplete: 500,
  privacy_ack_required: 428,
  widget_paused: 403,
};

export class ApiError extends Error {
  readonly status: number;
  constructor(
    readonly code: ErrorCode,
    message: string,
    readonly details?: unknown,
    readonly retryAfterSeconds?: number,
    /** Another status than the code's usual one (e.g. 503 for `busy` when the server itself is at capacity). */
    status?: number,
  ) {
    super(message);
    this.status = status ?? STATUS[code];
  }
}

export const notFound = (what: string) => new ApiError(ErrorCode.NotFound, `${what} not found`);
export const badRequest = (message: string, details?: unknown) =>
  new ApiError(ErrorCode.BadRequest, message, details);
export const unauthorized = (message = "missing or invalid credentials") =>
  new ApiError(ErrorCode.Unauthorized, message);
export const forbidden = (message = "not allowed", details?: unknown) => new ApiError(ErrorCode.Forbidden, message, details);
/** A 409 with a stable `details.reason` when a route has several kinds of conflict. */
export const conflictBecause = (message: string, reason: string, extra: Record<string, unknown> = {}) =>
  new ApiError(ErrorCode.Conflict, message, { reason, ...extra });
export const conflict = (message: string) => new ApiError(ErrorCode.Conflict, message);
/** Every route of a session whose anonymous id has ended (store.ts identityClosure). */
export const identityEnded = () => new ApiError(ErrorCode.Unauthorized, "this visitor id has ended: start with a new one", { reason: "identity_ended" });
/** A visitor's anonymous id does not end at once while a person is asked for in a conversation of it (store.ts personAsked, endLater). */
export const requestWaiting = () => conflictBecause("a person was asked for in a conversation of this visitor id: it ends later", "request_waiting");
/**
 * Refuses an edit made from an older read (409 `changed`, with the stored `revision`): `sent` is the revision the
 * client read, `stored` the one read under the row lock the write holds. Nothing to check when nothing was sent.
 */
export function refuseOlderRevision(what: string, sent: number | undefined, stored: number): void {
  if (sent !== undefined && sent !== stored)
    throw conflictBecause(`the ${what} was saved by someone else since it was read: read it again`, "changed", { revision: stored });
}
/** The widget is paused (1.0.45): what visitors could start is refused; a conversation with a person goes on. */
export const widgetPaused = () => new ApiError(ErrorCode.WidgetPaused, "this assistant is paused by its administrators: try again later");
/** The widget is for signed-in users only and the caller is anonymous. */
export const signInRequired = () =>
  new ApiError(ErrorCode.SignInRequired, "this assistant is only for signed-in users: sign in on the website first");
