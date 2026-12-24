/**
 * What the conversation event streams send as ids (1.0.55). Conversation events are numbered for the whole installation
 * (conversation_events.id); those numbers stay on the server, and the streams send instead, for one organization:
 * - the event's own id (`id` in its data): the same each time the event is sent while SECRET_KEY is unchanged, so a
 *   client keeps each event once by it;
 * - a position (the SSE `id:`, sent back as Last-Event-ID): where the stream goes on from. It is written anew each time,
 *   so two positions never tell whether anything happened between them, and it reads back only for the organization it
 *   was written for: one of another organization, changed or made up reads as none.
 * - a mark of what the caller sees (1.0.58, the X-Stream-Rights header): another one than the last stream's says that
 *   their role or sites changed, whichever way that one ended.
 * All come from SECRET_KEY. Positions are written with it and read with it or a key of SECRET_KEY_PREVIOUS, so a
 * rotation keeps the streams that resume across it.
 */
import { createCipheriv, createDecipheriv, createHmac, randomBytes } from "node:crypto";
import { deriveKey } from "./crypto.js";

const IV = 12;
const TAG = 16;
/**
 * Every position starts with it (format 1). Never a digit: a server before 1.0.55, which reads Last-Event-ID as a number,
 * reads a position as none (new events only) during a rolling update or after a rollback, not as an event number.
 */
const PREFIX = "p1";
const POSITION = /^p1([A-Za-z0-9_-]{48})$/;

export interface StreamIds {
  /** The id of an event in the data the streams send. */
  event(tenantId: string, id: number): string;
  /** A position to send as the SSE `id:`: the stream has sent everything up to the event numbered `at`. */
  position(tenantId: string, at: number): string;
  /** The mark of a role and its sites (null: every site). */
  rights(tenantId: string, role: string, sites: readonly string[] | null): string;
  /** The event number a position written for this organization stands for; null for anything else. */
  read(tenantId: string, position: string | null | undefined): number | null;
}

export function streamIds(secret: string, previous: readonly string[] = []): StreamIds {
  const sealing = deriveKey(secret, "stream-positions");
  const readable = [sealing, ...previous.map((k) => deriveKey(k, "stream-positions"))];
  const naming = deriveKey(secret, "stream-event-ids");
  const open = (key: Buffer, raw: Buffer, tenantId: string): bigint | null => {
    try {
      const decipher = createDecipheriv("aes-256-gcm", key, raw.subarray(0, IV), { authTagLength: TAG });
      decipher.setAAD(Buffer.from(tenantId, "utf8"));
      decipher.setAuthTag(raw.subarray(IV + 8));
      return Buffer.concat([decipher.update(raw.subarray(IV, IV + 8)), decipher.final()]).readBigUInt64BE();
    } catch {
      return null;
    }
  };
  return {
    event: (tenantId, id) => createHmac("sha256", naming).update(`${tenantId}\n${id}`).digest().subarray(0, 16).toString("base64url"),
    rights: (tenantId, role, sites) => createHmac("sha256", naming).update(`rights\n${tenantId}\n${role}\n${sites ? [...sites].sort().join(",") : "*"}`).digest().subarray(0, 16).toString("base64url"),
    position(tenantId, at) {
      const iv = randomBytes(IV);
      const cipher = createCipheriv("aes-256-gcm", sealing, iv, { authTagLength: TAG });
      cipher.setAAD(Buffer.from(tenantId, "utf8"));
      const n = Buffer.alloc(8);
      n.writeBigUInt64BE(BigInt(Math.max(0, Math.trunc(at))));
      return PREFIX + Buffer.concat([iv, cipher.update(n), cipher.final(), cipher.getAuthTag()]).toString("base64url");
    },
    read(tenantId, position) {
      const body = position ? POSITION.exec(position)?.[1] : undefined;
      if (!body) return null;
      const raw = Buffer.from(body, "base64url");
      for (const key of readable) {
        const n = open(key, raw, tenantId);
        if (n !== null) return n <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(n) : null;
      }
      return null;
    },
  };
}
