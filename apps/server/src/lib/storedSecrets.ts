/**
 * Stored secrets that no configured key can read: saved under another SECRET_KEY, for example in a
 * backup restored on a server with a key of its own. Where one is needed it counts as missing: the
 * log says so once per stored value, the admin API marks it, and the console asks for it again.
 */
import { seal, SecretOpenError, sealProblem, unseal, type SecretPlace, type SecretProblem } from "./crypto.js";
import { badRequest, type ApiError } from "./errors.js";

/**
 * Every column that holds a stored secret: its table, the row's key, the column, what holds it (`kind`), the
 * column that names it and, when that is empty, an address column whose host names it instead (a webhook's
 * full address may hold a token). `slot` is the place each value is bound to (lib/crypto.ts, SecretPlace):
 * never renamed. `listed: false`: left out of the list of secrets no key reads (an authenticator being set
 * up: the person starts the setup again). test/storedSecretColumns.test.ts compares this list with the schema.
 */
export const ENCRYPTED_COLUMNS = [
  { table: "widgets", id: "id", column: "identity_secret", slot: "widgets.identity_secret", kind: "widget", name: "name" },
  { table: "actions", id: "id", column: "headers", slot: "actions.headers", kind: "action", name: "title" },
  { table: "webhooks", id: "id", column: "secret", slot: "webhooks.secret", kind: "webhook", name: "description", host: "url" },
  { table: "mcp_servers", id: "id", column: "headers", slot: "mcp_servers.headers", kind: "mcp_server", name: "title" },
  { table: "sso_configs", id: "tenant_id", column: "client_secret_enc", slot: "sso_configs.client_secret_enc", kind: "sso", name: "issuer" },
  { table: "model_connections", id: "id", column: "api_key_enc", slot: "model_connections.api_key_enc", kind: "model_connection", name: "name" },
  { table: "knowledge_sources", id: "id", column: "secret_headers_enc", slot: "knowledge_sources.secret_headers_enc", kind: "source", name: "name" },
  { table: "channel_connections", id: "widget_id", column: "secrets_enc", slot: "channel_connections.secrets_enc", kind: "channel_connection", name: "provider" },
  // Named by id: the Overview is open to roles that do not see the team. The authenticator being set up moves to
  // totp_secret_enc when a code confirms it (one statement), so both columns share one slot.
  { table: "console_users", id: "id", column: "totp_secret_enc", slot: "console_users.totp", kind: "console_user", name: "id" },
  { table: "console_users", id: "id", column: "totp_pending_enc", slot: "console_users.totp", kind: "console_user", name: "id", listed: false },
] as const;

export type SecretKind = (typeof ENCRYPTED_COLUMNS)[number]["kind"];

/** The slot of a kind of stored secret (every column of a kind shares it). */
export function slotOf(kind: SecretKind): string {
  const column = ENCRYPTED_COLUMNS.find((c) => c.kind === kind);
  if (!column) throw new Error(`no stored secret of kind ${String(kind)}`);
  return column.slot;
}

/** The place a stored secret of `kind` in row `id` is bound to. */
export const placeOf = (kind: SecretKind, id: string): SecretPlace => ({ slot: slotOf(kind), id });

/** A secret to store, bound to its row: `id` is the row's key (see ENCRYPTED_COLUMNS: a widget's id, an SSO setting's tenant…). */
export function sealSecret(key: Buffer, at: { kind: SecretKind; id: string }, plaintext: string): string {
  return seal(key, placeOf(at.kind, at.id), plaintext);
}

/** Stable `code` / `details.reason` of a stored secret that cannot be read. */
export const SECRET_UNREADABLE = "secret_unreadable";

/** Stable `details[].reason` of a change that would send a saved secret to another origin (or another kind of model server). */
export const SECRET_ORIGIN_CHANGED = "secret_origin_changed";

/** scheme://host:port of an address, or null when it is not one. */
export const originOf = (url: string | null | undefined): string | null => {
  if (!url) return null;
  try {
    const o = new URL(url).origin;
    return o === "null" ? null : o;
  } catch {
    return null;
  }
};

/**
 * Whether a saved secret would go somewhere else at `next` than at `saved`, the address it was saved for: another
 * origin (scheme, host, port), or an address whose origin cannot be told. A new path on the same origin is not.
 */
export function secretMoves(saved: string | null, next: string | null): boolean {
  if (saved === next) return false;
  const from = originOf(saved);
  return from === null || from !== originOf(next);
}

/**
 * The refusal of a change that would use a saved secret at another address (models: or with another provider)
 * without the secret being sent again: 400 with `details[].reason` SECRET_ORIGIN_CHANGED at `path`.
 * `what` names the secret ("API key", "headers"), `saved` the address it stays with, `provider` the model server's kind.
 */
export function secretOriginChanged(path: string, what: string, saved: string | null, provider?: string): ApiError {
  const many = what.endsWith("s");
  const where = `${originOf(saved) ?? "the address it was saved for"}${provider ? ` (${provider})` : ""}`;
  const message = `the saved ${what} ${many ? "are" : "is"} only sent to ${where}; send ${many ? "them" : "it"} again to use another address${provider ? " or kind of server" : ""}`;
  return badRequest(message, [{ path, message, code: "custom", reason: SECRET_ORIGIN_CHANGED }]);
}

/** What holds the secret: its kind (`model_connection`, `widget`…) and the row's key, which bind it; for the log line its tenant and, when known, name. */
export interface SecretOwner {
  kind: SecretKind;
  id: string;
  tenantId?: string;
  name?: string;
}

type WarnLog = { warn: (obj: object, msg: string) => void };

/** A stored secret was needed and cannot be read; `message` says which one and what to do. */
export class UnreadableSecretError extends Error {
  readonly code = SECRET_UNREADABLE;
  constructor(message: string) {
    super(message);
  }
}

/** Stored values already logged (each stored value is one secret: a new one gets a new value). */
const warned = new Set<string>();
const MAX_WARNED = 5000;

/** The log line of each reason a stored secret cannot be read. */
const UNREADABLE_MESSAGES: Record<SecretProblem, string> = {
  other_key: "a saved secret cannot be read: it was saved under another SECRET_KEY; enter it again in the console (or add the old key to SECRET_KEY_PREVIOUS)",
  not_here: "a saved secret cannot be read: it was not saved for the row that holds it; enter it again in the console",
  unbound: "a saved secret cannot be read: it is in the format of an earlier version, which this server no longer reads; enter it again in the console",
  malformed: "a saved secret cannot be read: the stored value is damaged; enter it again in the console",
};

/** Logs once per stored value that it cannot be read (again only when a new value is saved), without a stack trace. */
export function warnUnreadable(payload: string, owner: SecretOwner, log: WarnLog | undefined, problem: SecretProblem = "other_key"): void {
  if (!log || warned.has(payload)) return;
  // The oldest first (a Set keeps insertion order).
  if (warned.size >= MAX_WARNED) warned.delete(warned.values().next().value!);
  warned.add(payload);
  log.warn(
    { secret: owner.kind, id: owner.id, ...(owner.name ? { name: owner.name } : {}), ...(owner.tenantId ? { tenantId: owner.tenantId } : {}), ...(problem === "other_key" ? {} : { problem }) },
    UNREADABLE_MESSAGES[problem],
  );
}

/** The stored secret's text; null when it does not open at its place with a configured key (then logged once). */
export function readSecret(key: Buffer, payload: string, owner: SecretOwner, log: WarnLog | undefined): string | null {
  const place = placeOf(owner.kind, owner.id);
  try {
    return unseal(key, place, payload);
  } catch (err) {
    if (!(err instanceof SecretOpenError)) throw err;
    warnUnreadable(payload, owner, log, err.problem);
    return null;
  }
}

/** Like readSecret, but a secret that cannot be read throws UnreadableSecretError with `message`. */
export function openSecret(key: Buffer, payload: string, owner: SecretOwner, log: WarnLog | undefined, message: string): string {
  const value = readSecret(key, payload, owner, log);
  if (value === null) throw new UnreadableSecretError(message);
  return value;
}

/**
 * True when a value is stored and cannot be read here: no configured key wrote it, or it is in a format this server
 * no longer reads (for the admin API; nothing is logged). With `at`, also when it was not saved for that row.
 */
export function isUnreadable(key: Buffer, payload: string | null | undefined, at?: { kind: SecretKind; id: string }): boolean {
  if (!payload) return false;
  if (!at) return sealProblem(key, payload) !== null;
  try {
    unseal(key, placeOf(at.kind, at.id), payload);
    return false;
  } catch (err) {
    if (!(err instanceof SecretOpenError)) throw err;
    return true;
  }
}
