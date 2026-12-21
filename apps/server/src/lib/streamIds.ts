/**
 * What the conversation event streams send as ids (1.0.55). Conversation events are numbered for the whole installation
 * (conversation_events.id); those numbers stay on the server, and the streams send instead, for one organization:
 * - the event's own id (`id` in its data): the same each time the event is sent, so a client keeps each event once by it;
 * - a position (the SSE `id:`, sent back as Last-Event-ID): where the stream goes on from. It is written anew each time,
 *   so two positions never tell whether anything happened between them, and it reads back only for the organization it
 *   was written for: one of another organization, changed or made up reads as none.
 * Both come from SECRET_KEY: a new key makes the positions written before read as none (a stream then starts with new
 * events only, as without Last-Event-ID).
 */
import { createCipheriv, createDecipheriv, createHmac, randomBytes } from "node:crypto";
import { deriveKey } from "./crypto.js";

const IV = 12;
const TAG = 16;
const POSITION = /^[A-Za-z0-9_-]{48}$/;

export interface StreamIds {
  /** The id of an event in the data the streams send. */
  event(tenantId: string, id: number): string;
  /** A position to send as the SSE `id:`: the stream has sent everything up to the event numbered `at`. */
  position(tenantId: string, at: number): string;
  /** The event number a position written for this organization stands for; null for anything else. */
  read(tenantId: string, position: string | null | undefined): number | null;
}

export function streamIds(secret: string): StreamIds {
  const sealing = deriveKey(secret, "stream-positions");
  const naming = deriveKey(secret, "stream-event-ids");
  return {
    event: (tenantId, id) => createHmac("sha256", naming).update(`${tenantId}\n${id}`).digest().subarray(0, 16).toString("base64url"),
    position(tenantId, at) {
      const iv = randomBytes(IV);
      const cipher = createCipheriv("aes-256-gcm", sealing, iv, { authTagLength: TAG });
      cipher.setAAD(Buffer.from(tenantId, "utf8"));
      const n = Buffer.alloc(8);
      n.writeBigUInt64BE(BigInt(Math.max(0, Math.trunc(at))));
      return Buffer.concat([iv, cipher.update(n), cipher.final(), cipher.getAuthTag()]).toString("base64url");
    },
    read(tenantId, position) {
      if (!position || !POSITION.test(position)) return null;
      const raw = Buffer.from(position, "base64url");
      try {
        const decipher = createDecipheriv("aes-256-gcm", sealing, raw.subarray(0, IV), { authTagLength: TAG });
        decipher.setAAD(Buffer.from(tenantId, "utf8"));
        decipher.setAuthTag(raw.subarray(IV + 8));
        const n = Buffer.concat([decipher.update(raw.subarray(IV, IV + 8)), decipher.final()]).readBigUInt64BE();
        return n <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(n) : null;
      } catch {
        return null;
      }
    },
  };
}
