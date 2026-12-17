import { createCipheriv, createDecipheriv, createHash, hkdfSync, randomBytes, timingSafeEqual } from "node:crypto";

/** HKDF salt of every key derived from SECRET_KEY. */
const SALT = "m-ai-a";
/** Salt of servers before 1.0.45: read only, until every stored secret is moved (removed in 1.0.48 at the earliest). */
const OLD_SALT = "embed-assistant";  // alias until 1.0.48

const hkdf = (secret: string, salt: string, purpose: string) => Buffer.from(hkdfSync("sha256", secret, salt, purpose, 32));

type Ring = Buffer & { previous?: readonly Buffer[]; oldSalt?: Buffer };

/**
 * Derive independent 32-byte keys from the root SECRET_KEY. The key of the old salt rides along: it
 * still decrypts and verifies what servers before 1.0.45 wrote, and new values use the new salt.
 */
export function deriveKey(secret: string, purpose: string): Buffer {
  const old = hkdf(secret, OLD_SALT, purpose);
  return Object.defineProperties(hkdf(secret, SALT, purpose), { previous: { value: [old] }, oldSalt: { value: old } });
}

/** The key of the same SECRET_KEY under the old salt, when `key` came from deriveKey. */
export const oldSaltKey = (key: Buffer): Buffer | undefined => (key as Ring).oldSalt;

/**
 * A key that also carries older keys still accepted for decryption, for
 * SECRET_KEY rotation: new values are always encrypted with the current key,
 * existing values decrypt with whichever key wrote them until
 * `rotate-secrets` re-encrypts them. It is a plain Buffer everywhere else.
 */
export function keyring(current: Buffer, previous: readonly Buffer[]): Buffer {
  const all = [...previousKeys(current), ...previous.flatMap((k) => [k, ...previousKeys(k)])];
  return Object.defineProperties(Buffer.from(current), { previous: { value: all }, oldSalt: { value: oldSaltKey(current) } });
}
/** The older keys a key still accepts (other SECRET_KEY values, the old salt), for verifiers. */
export const previousKeys = (key: Buffer): readonly Buffer[] => (key as Ring).previous ?? [];

// ---------------------------------------------------------------------------
// Stored secrets
// ---------------------------------------------------------------------------

/**
 * Where a stored secret is kept. Its value is bound to this place: it opens only here.
 * `slot` names the column, as "table.column"; columns that hand a value to each other share one slot.
 * A slot is never renamed, because the stored values name it.
 */
export interface SecretPlace {
  slot: string;
  /** The row's key. */
  id: string;
}

/** Why a stored secret did not open. */
export type SecretProblem =
  /** No configured key wrote it: it was saved under another SECRET_KEY. */
  | "other_key"
  /** A configured key wrote it, but not for this place, or it was changed since. */
  | "not_here"
  /** It is in the format from before secrets were bound to their place, and that format is no longer read here. */
  | "unbound"
  /** It is not a stored secret at all. */
  | "malformed";

export class SecretOpenError extends Error {
  constructor(readonly problem: SecretProblem) {
    super(`the stored secret does not open (${problem})`);
  }
}

/** Fixed label of the key id. */
const KEY_ID_LABEL = "m-ai-a stored secret key id\0";
const keyIds = new WeakMap<Buffer, string>();

/** The id a value names its key by: 8 characters of a hash of the key (it does not reveal the key). */
export function keyId(key: Buffer): string {
  let id = keyIds.get(key);
  if (!id) {
    id = createHash("sha256").update(KEY_ID_LABEL).update(key).digest().subarray(0, 6).toString("base64url");
    keyIds.set(key, id);
  }
  return id;
}

/** The associated data of a bound value: its format, its key id and its place, in one unambiguous encoding. */
function boundTo(kid: string, place: SecretPlace): Buffer {
  if (typeof place?.slot !== "string" || !place.slot || typeof place.id !== "string" || !place.id) throw new Error("a stored secret needs its place (slot and row id)");
  return Buffer.from(JSON.stringify(["m-ai-a stored secret", "v2", kid, place.slot, place.id]), "utf8");
}

/**
 * AES-256-GCM bound to its place: `v2.<key id>.<iv>.<tag>.<ciphertext>`, base64url parts. The key id, the slot
 * and the row's key are authenticated with it, so the value opens only at the place it was written for.
 */
export function seal(key: Buffer, place: SecretPlace, plaintext: string): string {
  const kid = keyId(key);
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv, { authTagLength: 16 });
  cipher.setAAD(boundTo(kid, place));
  const ct = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  return ["v2", kid, iv.toString("base64url"), cipher.getAuthTag().toString("base64url"), ct.toString("base64url")].join(".");
}

type Parsed = { v: "v1"; iv: string; tag: string; ct: string } | { v: "v2"; kid: string; iv: string; tag: string; ct: string };

function parse(payload: string): Parsed | null {
  if (typeof payload !== "string") return null;
  const p = payload.split(".");
  if (p[0] === "v2" && p.length === 5 && p[1] && p[2] && p[3]) return { v: "v2", kid: p[1], iv: p[2], tag: p[3], ct: p[4]! };
  if (p[0] === "v1" && p.length === 4 && p[1] && p[2]) return { v: "v1", iv: p[1], tag: p[2], ct: p[3]! };
  return null;
}

/** Decrypts with one key; throws when the tag does not match (another key, other data, a changed value). */
function openWith(key: Buffer, p: Parsed, aad?: Buffer): string {
  const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(p.iv, "base64url"), { authTagLength: 16 });
  if (aad) decipher.setAAD(aad);
  decipher.setAuthTag(Buffer.from(p.tag, "base64url"));
  return Buffer.concat([decipher.update(Buffer.from(p.ct, "base64url")), decipher.final()]).toString("utf8");
}

/** The configured keys: the current one first, then the older ones it carries. */
const ringOf = (key: Buffer): Buffer[] => [key, ...previousKeys(key)];

/**
 * Key rings that no longer read the format from before binding (v1). A ring reads it until the database's
 * stored secrets have all been moved to the bound format (see ops/rotateSecrets.ts, storedSecretsStep).
 */
const unboundRefused = new WeakSet<Buffer>();

/** From now on, `key` opens no value in the format from before binding (every one of them has been moved). */
export const refuseUnbound = (key: Buffer): void => void unboundRefused.add(key);
/** `key` opens values in the format from before binding again (they were moved back for an older version). */
export const readUnbound = (key: Buffer): void => void unboundRefused.delete(key);
/** Whether `key` still opens values in the format from before binding. */
export const unboundReadable = (key: Buffer): boolean => !unboundRefused.has(key);

/** Opens a value of the format before binding with any configured key; throws SecretOpenError("other_key") when none reads it. */
function openUnbound(key: Buffer, p: Parsed): string {
  for (const k of ringOf(key)) {
    try {
      return openWith(k, p);
    } catch {
      /* the next key */
    }
  }
  throw new SecretOpenError("other_key");
}

export interface UnsealOptions {
  /**
   * Open a value of the format before binding even when the ring no longer does: only for moving stored
   * secrets between formats (ops/rotateSecrets.ts), never to use one.
   */
  unbound?: "allow";
}

/**
 * The stored secret's text, when it was written for `place` by a configured key. Values of the format before
 * binding (v1) open while the ring still reads them. Throws SecretOpenError otherwise.
 */
export function unseal(key: Buffer, place: SecretPlace, payload: string, opts: UnsealOptions = {}): string {
  const p = parse(payload);
  if (!p) throw new SecretOpenError("malformed");
  if (p.v === "v1") {
    const text = openUnbound(key, p);
    if (opts.unbound !== "allow" && !unboundReadable(key)) throw new SecretOpenError("unbound");
    return text;
  }
  const aad = boundTo(p.kid, place);
  const keys = ringOf(key).filter((k) => keyId(k) === p.kid);
  for (const k of keys) {
    try {
      return openWith(k, p, aad);
    } catch {
      /* another key with the same id */
    }
  }
  throw new SecretOpenError(keys.length ? "not_here" : "other_key");
}

/**
 * What can be told of a stored value without its place: "other_key" when no configured key wrote it, "unbound"
 * when it is in the format before binding and the ring no longer reads it, "malformed", or null when a
 * configured key should open it (a bound value is checked against its place only when opened).
 */
export function sealProblem(key: Buffer, payload: string): SecretProblem | null {
  const p = parse(payload);
  if (!p) return "malformed";
  if (p.v === "v2") return ringOf(key).some((k) => keyId(k) === p.kid) ? null : "other_key";
  try {
    openUnbound(key, p);
  } catch {
    return "other_key";
  }
  return unboundReadable(key) ? null : "unbound";
}

/** True when the value is in the format from before binding (v1). */
export const isUnbound = (payload: string): boolean => parse(payload)?.v === "v1";

/** True when the value is bound and names the current key: nothing to re-encrypt (whether it opens is checked when used). */
export function isCurrent(key: Buffer, payload: string): boolean {
  const p = parse(payload);
  return p?.v === "v2" && p.kid === keyId(key);
}

/** True when the value is in the format before binding and was written with the current SECRET_KEY under the old salt (a server before 1.0.45 wrote it). */
export function isOldSalt(key: Buffer, payload: string): boolean {
  const old = oldSaltKey(key);
  const p = parse(payload);
  if (!old || p?.v !== "v1") return false;
  try {
    openWith(old, p);
    return true;
  } catch {
    return false;
  }
}

/**
 * A value in the format before binding (v1: AES-256-GCM, `v1.<iv>.<tag>.<ciphertext>`), which versions before
 * this one read. Only for moving stored secrets back for such a version (ops/rotateSecrets.ts, unbindStoredSecrets).
 */
export function sealUnbound(key: Buffer, plaintext: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv, { authTagLength: 16 });
  const ct = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  return ["v1", iv.toString("base64url"), cipher.getAuthTag().toString("base64url"), ct.toString("base64url")].join(".");
}

export function sha256(input: string): Buffer {
  return createHash("sha256").update(input).digest();
}

export function sha256Hex(input: string): string {
  return createHash("sha256").update(input).digest("hex");
}

export function safeEqual(a: Buffer, b: Buffer): boolean {
  return a.length === b.length && timingSafeEqual(a, b);
}
