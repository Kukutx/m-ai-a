/**
 * The HKDF salt of 1.0.45 ("m-ai-a"; before: "embed-assistant"). What servers before 1.0.45 stored and signed is
 * still read. Their stored secrets move once to the bound format (test/boundSecrets.test.ts).
 */
import { createCipheriv, hkdfSync, randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import { SessionSigner } from "../src/auth/session.js";
import { loadConfig } from "../src/config.js";
import { createSql } from "../src/db/pool.js";
import { deriveKey, isCurrent, isOldSalt, keyring, oldSaltKey, seal, unseal } from "../src/lib/crypto.js";
import { createLogger } from "../src/lib/log.js";
import { ModelRegistry } from "../src/models/registry.js";
import { createServices } from "../src/services.js";

const KEY = "salt-secret-key-0123456789abcdefghijklmnop";
const PREVIOUS = "prev-secret-key-0123456789abcdefghijklmnop";
const OTHER = "other-secret-key-0123456789abcdefghijklmnop";
/** A key of a server before 1.0.45, derived as it derived it. */
const before = (secret: string, purpose: string) => Buffer.from(hkdfSync("sha256", secret, "embed-assistant", purpose, 32)); // the salt before 1.0.45
const PURPOSE = "widget-secret-encryption";
const AT = { slot: "model_connections.api_key_enc", id: "mdl_1" };
/** A stored secret as servers before this version wrote it (format v1, bound to nothing). */
function written(key: Buffer, plaintext: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const ct = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  return ["v1", iv.toString("base64url"), cipher.getAuthTag().toString("base64url"), ct.toString("base64url")].join(".");
}

describe("the salt of 1.0.45", () => {
  it("derives every key with the salt m-ai-a and keeps the old salt's key for reading", () => {
    const key = deriveKey(KEY, PURPOSE);
    expect(key.equals(Buffer.from(hkdfSync("sha256", KEY, "m-ai-a", PURPOSE, 32)))).toBe(true);
    expect(oldSaltKey(key)!.equals(before(KEY, PURPOSE))).toBe(true);
    expect(key.equals(before(KEY, PURPOSE))).toBe(false);
  });

  it("reads a value stored before 1.0.45, and tells it from current values and from values it cannot read", () => {
    const key = deriveKey(KEY, PURPOSE);
    const stored = written(before(KEY, PURPOSE), "sk-before-0123");
    expect(unseal(key, AT, stored)).toBe("sk-before-0123");
    expect([isCurrent(key, stored), isOldSalt(key, stored)]).toEqual([false, true]);
    const fresh = seal(key, AT, "sk-now-0123");
    expect([isCurrent(key, fresh), isOldSalt(key, fresh)]).toEqual([true, false]);
    // A server before 1.0.45 cannot read what this version writes.
    expect(() => unseal(before(KEY, PURPOSE), AT, fresh)).toThrow();
    const foreign = written(before(OTHER, PURPOSE), "x");
    expect(() => unseal(key, AT, foreign)).toThrow();
    expect(isOldSalt(key, foreign)).toBe(false);
  });

  it("keeps both salts of every SECRET_KEY in a key ring; only the current key's old salt counts as to move", () => {
    const ring = keyring(deriveKey(KEY, PURPOSE), [deriveKey(PREVIOUS, PURPOSE)]);
    const own = written(before(KEY, PURPOSE), "a");
    const previousOld = written(before(PREVIOUS, PURPOSE), "b");
    const previousNew = written(deriveKey(PREVIOUS, PURPOSE), "c");
    expect([unseal(ring, AT, own), unseal(ring, AT, previousOld), unseal(ring, AT, previousNew)]).toEqual(["a", "b", "c"]);
    expect([isOldSalt(ring, own), isOldSalt(ring, previousOld), isOldSalt(ring, previousNew)]).toEqual([true, false, false]);
    expect(oldSaltKey(ring)!.equals(before(KEY, PURPOSE))).toBe(true);
  });

  it("accepts a chat session token signed before 1.0.45, and only with the server's own SECRET_KEY", async () => {
    const services = (env: Record<string, string>) =>
      createServices(loadConfig({ SECRET_KEY: KEY, DATABASE_URL: "postgres://nobody@127.0.0.1:1/none", LOG_LEVEL: "silent", ...env }), {
        sql: createSql("postgres://nobody@127.0.0.1:1/none", 1),
        log: createLogger("silent"),
        models: new ModelRegistry({ deployments: [], aliases: { standard: [] } }),
      });
    const claims = { tenantId: "ten_1", widgetId: "wid_1", assistantId: "ast_1", subjectId: "sub_1", subjectKind: "anonymous" as const, subjectName: null, access: [] };
    const signed = (secret: string) => new SessionSigner(before(secret, "session-token"), 600).sign(claims);
    const s = services({});
    expect((await s.sessions.verify((await signed(KEY)).token)).subjectId).toBe("sub_1");
    await expect(s.sessions.verify((await signed(OTHER)).token)).rejects.toThrow();
    // A former SECRET_KEY's token of before 1.0.45 too, while it is listed.
    const rotating = services({ SECRET_KEY: OTHER, SECRET_KEY_PREVIOUS: KEY });
    expect((await rotating.sessions.verify((await signed(KEY)).token)).subjectId).toBe("sub_1");
    await Promise.all([s.sql.end(), rotating.sql.end()]);
  });
});
