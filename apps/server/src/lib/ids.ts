import { randomBytes } from "node:crypto";

const ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ"; // Crockford base32

/** The newest id of the sequence: its millisecond and its 16 random digits (0–31 each, 80 bits). */
let lastTime = -1;
let lastRandom: number[] = [];

function freshRandom(): number[] {
  const bytes = randomBytes(16);
  const digits: number[] = [];
  for (let i = 0; i < 16; i++) digits.push(bytes[i]! % 32);
  return digits;
}

/** Adds one to the random part in place; false when every digit was already the highest. */
function increment(digits: number[]): boolean {
  for (let i = digits.length - 1; i >= 0; i--) {
    if (digits[i]! < 31) {
      digits[i] = digits[i]! + 1;
      return true;
    }
    digits[i] = 0;
  }
  return false;
}

function encode(time: number, digits: number[]): string {
  let out = "";
  let t = time;
  for (let i = 0; i < 10; i++) {
    out = ALPHABET[t % 32] + out;
    t = Math.floor(t / 32);
  }
  for (const d of digits) out += ALPHABET[d];
  return out;
}

/**
 * Time-sortable 26-char ULID (48-bit ms timestamp + 80 random bits), monotonic within this process as the ULID spec
 * defines it: an id made in the same millisecond as the last one (or an earlier one, when the clock stepped back)
 * keeps the last time and adds one to the last random part instead of drawing new bits. So ids made one after another
 * in one process always sort in the order they were made, and `ORDER BY id` lists rows written in the same
 * millisecond in insertion order. Across processes or servers the order still comes only from the clock: two servers
 * writing in the same millisecond can sort either way. An id gives no access by itself (every read checks the owner);
 * tokens use `randomToken`.
 *
 * An explicit `now` (a backfill, a historical timestamp, a test) keeps its time: it joins the sequence only when it is
 * not older than the last id and not ahead of the clock, and otherwise gets fresh random bits and leaves the sequence
 * alone, so an old timestamp is never pulled to the last time and a future one never pulls later ids forward.
 */
export function ulid(now?: number): string {
  if (now !== undefined && (now < lastTime || now > Date.now())) return encode(now, freshRandom());
  const time = now ?? Date.now();
  if (time > lastTime) {
    lastTime = time;
    lastRandom = freshRandom();
  } else if (!increment(lastRandom)) {
    // The random part cannot reach its top within one millisecond in practice; should it, the sequence borrows the next
    // millisecond instead of wrapping.
    lastTime += 1;
    lastRandom = freshRandom();
  }
  return encode(lastTime, lastRandom);
}

/**
 * A time-sortable ULID with fresh random bits, outside the sequence of `ulid()`: for ids shown on every answer that
 * name no row (the request id), so they sort by time in logs and take nothing from the ids of rows.
 */
export function randomUlid(now: number = Date.now()): string {
  return encode(now, freshRandom());
}

export type IdPrefix =
  | "ten" | "key" | "ast" | "wgt" | "conv" | "msg" | "run" | "src" | "doc" | "chk" | "job" | "anon" | "act" | "whk" | "evt" | "call" | "mcp" | "aud" | "usr" | "evs" | "evc" | "evr" | "mem" | "pbk" | "att" | "tpr" | "ans" | "mdl" | "sgi" | "psk" | "thr" | "cin" | "cout" | "rep" | "team" | "tev" | "note" | "plk" | "opd";

export function newId(prefix: IdPrefix): string {
  return `${prefix}_${ulid()}`;
}

/** URL-safe random token. */
export function randomToken(bytes = 32): string {
  return randomBytes(bytes).toString("base64url");
}
