/**
 * Stored secrets bound to their place (table, column, row) and to their key: a value copied to another row or column
 * does not open, nor one changed. Values written by earlier versions (format v1, the old salt included) stay readable
 * until they move once, after which that format is read no more; the way back for an earlier version; the start-up
 * report of values that still need the old salt.
 */
import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from "node:crypto";
import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { generateAdminKey } from "../src/auth/adminKey.js";
import { putSso } from "../src/auth/console.js";
import { loadConfig } from "../src/config.js";
import { APP_NAME, createSql, type Sql } from "../src/db/pool.js";
import { migrate } from "../src/db/migrate.js";
import { createTenant, insertAdminKey } from "../src/db/store.js";
import { createApp } from "../src/http/app.js";
import {
  deriveKey,
  isCurrent,
  isOldSalt,
  isUnbound,
  keyId,
  keyring,
  oldSaltKey,
  readUnbound,
  refuseUnbound,
  seal,
  SecretOpenError,
  unboundReadable,
  unseal,
  type SecretPlace,
} from "../src/lib/crypto.js";
import { createLogger } from "../src/lib/log.js";
import { ENCRYPTED_COLUMNS, isUnreadable, placeOf, readSecret, sealSecret, slotOf, type SecretKind } from "../src/lib/storedSecrets.js";
import { ModelRegistry } from "../src/models/registry.js";
import {
  bindStoredSecrets,
  checkStoredSecrets,
  olderServers,
  rotateSecrets,
  storedSecretsBound,
  storedSecretsStep,
  unbindStoredSecrets,
  unreadableSecrets,
} from "../src/ops/rotateSecrets.js";
import { createServices } from "../src/services.js";

const KEY = "bound-secret-key-0123456789abcdefghijklmnop";
const PREVIOUS = "prev-secret-key-0123456789abcdefghijklmnop";
const OTHER = "other-secret-key-0123456789abcdefghijklmnop";
const PURPOSE = "widget-secret-encryption";
/** The key of a server before 1.0.45 (the old salt), derived as it derived it. */
const beforeSalt = (secret: string) => Buffer.from(hkdfSync("sha256", secret, "embed-assistant", PURPOSE, 32));
/** The key of 1.0.45 to 1.0.54 (the salt "m-ai-a"). */
const today = (secret: string) => Buffer.from(hkdfSync("sha256", secret, "m-ai-a", PURPOSE, 32));

/** A stored secret as 1.0.54 wrote it: `v1.<iv>.<tag>.<ciphertext>`, AES-256-GCM, bound to nothing. */
function writtenToday(key: Buffer, plaintext: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const ct = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  return ["v1", iv.toString("base64url"), cipher.getAuthTag().toString("base64url"), ct.toString("base64url")].join(".");
}
/** How 1.0.54 read one: each of its keys in turn; throws when none reads it (or it is not v1). */
function readToday(keys: Buffer[], payload: string): string {
  const [v, iv, tag, ct] = payload.split(".");
  if (v !== "v1" || !iv || !tag || ct === undefined) throw new Error("unsupported ciphertext");
  for (const k of keys) {
    try {
      const d = createDecipheriv("aes-256-gcm", k, Buffer.from(iv, "base64url"));
      d.setAuthTag(Buffer.from(tag, "base64url"));
      return Buffer.concat([d.update(Buffer.from(ct, "base64url")), d.final()]).toString("utf8");
    } catch {
      /* next */
    }
  }
  throw new Error("no key reads it");
}
const problemOf = (fn: () => unknown): string => {
  try {
    fn();
  } catch (err) {
    if (err instanceof SecretOpenError) return err.problem;
    throw err;
  }
  return "opened";
};

const HERE: SecretPlace = { slot: "model_connections.api_key_enc", id: "mdl_a" };

describe("a stored secret is bound to its place and its key", () => {
  it("opens only at the place it was written for; a copy elsewhere or a changed value does not", () => {
    const key = keyring(deriveKey(KEY, PURPOSE), []);
    const value = seal(key, HERE, "sk-live-0123");
    expect(value.split(".")).toHaveLength(5);
    expect(value.startsWith(`v2.${keyId(key)}.`)).toBe(true);
    expect(unseal(key, HERE, value)).toBe("sk-live-0123");
    expect(unseal(key, HERE, seal(key, HERE, ""))).toBe("");
    // Another row, another column.
    expect(problemOf(() => unseal(key, { ...HERE, id: "mdl_b" }, value))).toBe("not_here");
    expect(problemOf(() => unseal(key, { ...HERE, slot: "actions.headers" }, value))).toBe("not_here");
    // A changed ciphertext, a tag cut short (GCM accepts 4-byte tags unless told otherwise), another key id.
    const [v, kid, iv, tag, ct] = value.split(".");
    const flipped = Buffer.from(ct!, "base64url");
    flipped[0] = flipped[0]! ^ 1;
    expect(problemOf(() => unseal(key, HERE, [v, kid, iv, tag, flipped.toString("base64url")].join(".")))).toBe("not_here");
    const short = Buffer.from(tag!, "base64url").subarray(0, 4).toString("base64url");
    expect(problemOf(() => unseal(key, HERE, [v, kid, iv, short, ct].join(".")))).toBe("not_here");
    expect(problemOf(() => unseal(key, HERE, [v, "AAAAAAAA", iv, tag, ct].join(".")))).toBe("other_key");
    for (const bad of ["", "v2.x", "v3.a.b.c.d", "plain text"]) expect(problemOf(() => unseal(key, HERE, bad)), bad).toBe("malformed");
    // A place is required.
    expect(() => seal(key, { slot: "model_connections.api_key_enc", id: "" }, "x")).toThrow(/place/);
  });

  it("names its key: a former SECRET_KEY in the ring opens its values, another key's do not", () => {
    const ring = keyring(deriveKey(KEY, PURPOSE), [deriveKey(PREVIOUS, PURPOSE)]);
    expect(keyId(ring)).toMatch(/^[A-Za-z0-9_-]{8}$/);
    expect(keyId(deriveKey(PREVIOUS, PURPOSE))).not.toBe(keyId(ring));
    const byPrevious = seal(deriveKey(PREVIOUS, PURPOSE), HERE, "from-previous");
    expect(unseal(ring, HERE, byPrevious)).toBe("from-previous");
    expect([isCurrent(ring, byPrevious), isCurrent(ring, seal(ring, HERE, "x"))]).toEqual([false, true]);
    const byOther = seal(deriveKey(OTHER, PURPOSE), HERE, "x");
    expect(problemOf(() => unseal(ring, HERE, byOther))).toBe("other_key");
  });

  it("reads what 1.0.54 and earlier wrote until the ring refuses that format, the old salt included", () => {
    const ring = keyring(deriveKey(KEY, PURPOSE), [deriveKey(PREVIOUS, PURPOSE)]);
    const own = writtenToday(today(KEY), "a");
    const oldSalt = writtenToday(beforeSalt(KEY), "b");
    const previous = writtenToday(today(PREVIOUS), "c");
    const foreign = writtenToday(today(OTHER), "d");
    // Not bound: any place opens it, as before.
    expect([own, oldSalt, previous].map((v) => unseal(ring, HERE, v))).toEqual(["a", "b", "c"]);
    expect([isUnbound(own), isOldSalt(ring, own), isOldSalt(ring, oldSalt), isOldSalt(ring, previous)]).toEqual([true, false, true, false]);
    expect(problemOf(() => unseal(ring, HERE, foreign))).toBe("other_key");

    refuseUnbound(ring);
    expect(unboundReadable(ring)).toBe(false);
    for (const v of [own, oldSalt, previous]) {
      expect(problemOf(() => unseal(ring, HERE, v))).toBe("unbound");
    }
    // One no key reads stays "another key".
    expect(problemOf(() => unseal(ring, HERE, foreign))).toBe("other_key");
    // Moving them between formats still reads them.
    expect(unseal(ring, HERE, oldSalt, { unbound: "allow" })).toBe("b");
    // A ring of its own (another server, another test) is not affected.
    expect(unboundReadable(keyring(deriveKey(KEY, PURPOSE), []))).toBe(true);
    readUnbound(ring);
    expect(unseal(ring, HERE, own)).toBe("a");
  });

  it("keeps the old salt's key with the stored-secrets key while values of servers before 1.0.45 can be left", () => {
    // The start-up guard needs it to find them, and the move to read them: removing the old salt must keep this key.
    const key = deriveKey(KEY, PURPOSE);
    expect(oldSaltKey(key)?.equals(beforeSalt(KEY))).toBe(true);
    expect(unseal(keyring(key, []), HERE, writtenToday(beforeSalt(KEY), "kept"))).toBe("kept");
  });
});

describe("stored secrets name their place by kind and row", () => {
  it("binds by the owner's kind and row id, and tells a misplaced value apart", () => {
    const ring = keyring(deriveKey(KEY, PURPOSE), []);
    const lines: { msg: string; problem?: string }[] = [];
    const log = { warn: (o: object, msg: string) => void lines.push({ msg, ...(o as { problem?: string }) }) };
    const value = sealSecret(ring, { kind: "webhook", id: "whk_1" }, "whsec_1");
    expect(readSecret(ring, value, { kind: "webhook", id: "whk_1" }, log)).toBe("whsec_1");
    expect(readSecret(ring, value, { kind: "webhook", id: "whk_2" }, log)).toBeNull();
    expect(readSecret(ring, value, { kind: "action", id: "whk_1" }, log)).toBeNull();
    expect(lines.map((l) => l.problem)).toEqual(["not_here"]);
    expect(lines[0]!.msg).toMatch(/not saved for the row that holds it/);
    expect(isUnreadable(ring, value, { kind: "webhook", id: "whk_1" })).toBe(false);
    expect(isUnreadable(ring, value, { kind: "webhook", id: "whk_2" })).toBe(true);
    expect(isUnreadable(ring, value, { kind: "action", id: "whk_1" })).toBe(true);
    expect(isUnreadable(keyring(deriveKey(OTHER, PURPOSE), []), value, { kind: "webhook", id: "whk_1" })).toBe(true);
    // The pending authenticator moves to the confirmed column in one statement: one slot for both.
    expect(placeOf("console_user", "usr_1")).toEqual({ slot: "console_users.totp", id: "usr_1" });
  });

  it("gives every column one slot that never changes", () => {
    // Stored values name their slot: renaming one makes every value stored there unreadable.
    expect(Object.fromEntries(ENCRYPTED_COLUMNS.map((c) => [`${c.table}.${c.column}`, c.slot]))).toEqual({
      "widgets.identity_secret": "widgets.identity_secret",
      "actions.headers": "actions.headers",
      "webhooks.secret": "webhooks.secret",
      "mcp_servers.headers": "mcp_servers.headers",
      "sso_configs.client_secret_enc": "sso_configs.client_secret_enc",
      "model_connections.api_key_enc": "model_connections.api_key_enc",
      "knowledge_sources.secret_headers_enc": "knowledge_sources.secret_headers_enc",
      "channel_connections.secrets_enc": "channel_connections.secrets_enc",
      "console_users.totp_secret_enc": "console_users.totp",
      "console_users.totp_pending_enc": "console_users.totp",
    });
    // Each kind has one slot, and a slot belongs to one table.
    for (const c of ENCRYPTED_COLUMNS) expect(slotOf(c.kind), c.column).toBe(c.slot);
    const tables = new Map<string, string>();
    for (const c of ENCRYPTED_COLUMNS) expect(tables.set(c.slot, tables.get(c.slot) ?? c.table).get(c.slot), c.slot).toBe(c.table);
  });
});

const DB = process.env.TEST_DATABASE_URL;

describe.skipIf(!DB)("stored secrets of earlier versions move once to the bound format (postgres)", () => {
  let sql: Sql;
  let tenantId: string;
  /** The ring each test reads with: a fresh one reads the earlier format until told otherwise. */
  let ring = keyring(deriveKey(KEY, PURPOSE), [deriveKey(PREVIOUS, PURPOSE)]);
  const fresh = () => (ring = keyring(deriveKey(KEY, PURPOSE), [deriveKey(PREVIOUS, PURPOSE)]));
  type Row = { kind: SecretKind; table: string; column: string; id: string; value: string };
  /** Every stored secret: `table.column:id` → its row. */
  const stored = async () => {
    const out: Record<string, Row> = {};
    for (const c of ENCRYPTED_COLUMNS) {
      const rows = await sql<{ id: string; value: string }[]>`SELECT ${sql(c.id)}::text AS id, ${sql(c.column)} AS value FROM ${sql(c.table)} WHERE ${sql(c.column)} IS NOT NULL`;
      for (const r of rows) out[`${c.table}.${c.column}:${r.id}`] = { kind: c.kind, table: c.table, column: c.column, id: r.id, value: r.value };
    }
    return out;
  };
  /** What each stored secret holds, read at its place. */
  let plain: Record<string, string>;
  let foreign: string;
  let oldSalted: string;
  let previousKeyed: string;

  /**
   * Writes every stored secret again as 1.0.54 did (format v1 under SECRET_KEY): `oldSalted` as a server before 1.0.45
   * did, `previousKeyed` under the former SECRET_KEY, `foreign` under a key the server does not have.
   */
  const asToday = async () => {
    for (const [at, r] of Object.entries(await stored())) {
      const key = at === foreign ? today(OTHER) : at === oldSalted ? beforeSalt(KEY) : at === previousKeyed ? today(PREVIOUS) : today(KEY);
      await sql`UPDATE ${sql(r.table)} SET ${sql(r.column)} = ${writtenToday(key, plain[at] ?? "foreign")} WHERE ${sql(ENCRYPTED_COLUMNS.find((c) => c.table === r.table)!.id)} = ${r.id}`;
    }
  };
  const quiet = { info: () => {}, warn: () => {} };
  /** GET on the admin API, as the console reads it. */
  let read: (path: string) => Promise<unknown>;

  beforeAll(async () => {
    sql = createSql(DB!, 3);
    await sql.unsafe("DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;");
    await migrate(sql);
    tenantId = await createTenant(sql, "Bound");
    const k = generateAdminKey();
    await insertAdminKey(sql, tenantId, "test", k.hash, k.prefix);
    const s = createServices(loadConfig({ SECRET_KEY: KEY, SECRET_KEY_PREVIOUS: PREVIOUS, DATABASE_URL: DB, LOG_LEVEL: "silent", SERVE_WIDGET: "false", SERVE_CONSOLE: "false" }), {
      sql,
      log: createLogger("silent"),
      models: new ModelRegistry({ deployments: [], aliases: { standard: [] } }),
    });
    const app = createApp(s);
    const admin = async (path: string, body: unknown, method = "POST") => {
      const res = await app.request(`/v1/admin${path}`, { method, headers: { authorization: `Bearer ${k.key}`, "content-type": "application/json" }, body: JSON.stringify(body) });
      expect(res.status, await res.clone().text()).toBeLessThan(300);
      return res.json();
    };
    read = async (path) => (await app.request(`/v1/admin${path}`, { headers: { authorization: `Bearer ${k.key}` } })).json();
    // One of every kind, saved through the product as a person saves it.
    const a = await admin("/assistants", { name: "Help" });
    const w = await admin("/widgets", { assistantId: a.id, name: "Site", allowedOrigins: ["https://shop.example"] });
    await admin("/webhooks", { url: "https://hooks.example/a", events: ["message.completed"] });
    await admin("/webhooks", { url: "https://hooks.example/b", events: ["message.completed"] });
    await admin("/actions", {
      name: "lookup", title: "Lookup", description: "Look something up", method: "GET", url: "https://api.example/x",
      headers: { authorization: "Bearer upstream-secret" }, parameters: { type: "object", properties: {} },
    });
    await admin("/model-connections", { name: "Cloud A", provider: "anthropic", model: "claude-haiku-5-5", apiKey: "sk-ant-bound-a-0123456789" });
    await admin("/model-connections", { name: "Cloud B", provider: "anthropic", model: "claude-haiku-5-5", apiKey: "sk-ant-bound-b-0123456789" });
    await admin("/mcp-servers", { name: "kb", title: "Docs", url: "https://mcp.example/mcp", headers: { Authorization: "Bearer mcp-secret" } });
    await admin("/sources", { name: "Catalog", type: "api", url: "https://api.example/catalog", config: { itemsPath: "data", fields: { id: "id", title: "name", body: "text" }, headers: { "X-Api-Key": "s3cret" } } });
    await putSso(sql, s.secretsKey, tenantId, { enabled: true, issuer: "https://idp.example", clientId: "console", clientSecret: "client-s3cret", allowedDomains: [], autoProvisionRole: null });
    // A channel and a person's authenticator, confirmed and being set up, as the product seals them.
    await sql`INSERT INTO channel_connections (widget_id, tenant_id, provider, secrets_enc) VALUES (${w.widget.id}, ${tenantId}, 'telegram', ${sealSecret(s.secretsKey, { kind: "channel_connection", id: w.widget.id }, JSON.stringify({ botToken: "123:abc" }))})`;
    await sql`INSERT INTO console_users (id, tenant_id, email, role, totp_secret_enc, totp_pending_enc)
      VALUES ('usr_bound', ${tenantId}, 'person@example.org', 'admin', ${sealSecret(s.secretsKey, { kind: "console_user", id: "usr_bound" }, "TOTPSECRET")}, ${sealSecret(s.secretsKey, { kind: "console_user", id: "usr_bound" }, "TOTPPENDING")})`;

    const now = await stored();
    // Every column holds a value.
    expect(new Set(Object.values(now).map((r) => `${r.table}.${r.column}`))).toEqual(new Set(ENCRYPTED_COLUMNS.map((c) => `${c.table}.${c.column}`)));
    plain = Object.fromEntries(Object.entries(now).map(([at, r]) => [at, unseal(s.secretsKey, placeOf(r.kind, r.id), r.value)]));
    const hooks = Object.keys(now).filter((at) => at.startsWith("webhooks."));
    foreign = hooks[1]!;
    delete plain[foreign];
    oldSalted = Object.keys(now).find((at) => at.startsWith("model_connections."))!;
    previousKeyed = Object.keys(now).find((at) => at.startsWith("actions."))!;
    await asToday();
  });
  afterAll(async () => {
    await sql?.end({ timeout: 5 });
  });

  it("reads every value 1.0.54 wrote, in place, and moves none before the move is due", async () => {
    fresh();
    for (const [at, r] of Object.entries(await stored())) {
      expect(isUnbound(r.value), at).toBe(true);
      if (at === foreign) continue;
      expect(readSecret(ring, r.value, { kind: r.kind, id: r.id }, quiet), at).toBe(plain[at]);
    }
    const before = await stored();
    await storedSecretsStep(sql, ring, quiet, { moveAfterMs: 60_000 })();
    expect(await stored()).toEqual(before);
    expect(await storedSecretsBound(sql)).toBe(false);
  });

  it("reports at start the values still in the earlier format, those of the old salt apart, and keeps reading them", async () => {
    fresh();
    const lines: { msg: string; stored?: number; oldSalt?: number }[] = [];
    const log = { info: (o: object, msg: string) => void lines.push({ msg, ...o }), warn: (o: object, msg: string) => void lines.push({ msg, ...o }) };
    await checkStoredSecrets(sql, ring, log);
    const total = Object.keys(plain).length;
    expect(lines[0]).toMatchObject({ stored: total, oldSalt: 1 });
    expect(lines[0]!.msg).toMatch(/servers before 1\.0\.45: both stay readable/);
    expect(unboundReadable(ring)).toBe(true);
    const r = (await stored())[oldSalted]!;
    expect(readSecret(ring, r.value, { kind: r.kind, id: r.id }, quiet)).toBe(plain[oldSalted]);
  });

  it("waits while a server of an earlier version uses the database, and says so once", async () => {
    fresh();
    // This version's connections carry its own name; 1.0.45 to 1.0.54 named theirs "m-ai-a", earlier ones "postgres.js".
    expect((await sql<{ n: string }[]>`SELECT current_setting('application_name') AS n`)[0]!.n).toBe(APP_NAME);
    const lines: string[] = [];
    const log = { info: (_: object, msg: string) => void lines.push(msg), warn: (_: object, msg: string) => void lines.push(msg) };
    const step = storedSecretsStep(sql, ring, log, { moveAfterMs: 0 });
    const before = await stored();
    for (const name of ["m-ai-a", "postgres.js"]) {
      const older = postgres(DB!, { max: 1, onnotice: () => {}, connection: { application_name: name } });
      await older`SELECT 1`;
      expect(await olderServers(sql), name).toBe(1);
      await step();
      await step();
      await older.end();
    }
    expect(lines).toEqual(["stored secrets keep the format of earlier versions while a server of an earlier version uses the database"]);
    expect(await stored()).toEqual(before);
    expect(await olderServers(sql)).toBe(0);
  });

  it("a stop part way keeps what moved, and a run again goes on", async () => {
    fresh();
    // The database refuses one row's change: the move stops there, after the columns before it.
    await sql.unsafe(`
      CREATE FUNCTION s2c_refuse() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'stopped part way'; END $$;
      CREATE TRIGGER s2c_refuse BEFORE UPDATE ON mcp_servers FOR EACH ROW EXECUTE FUNCTION s2c_refuse();`);
    await expect(bindStoredSecrets(sql, ring)).rejects.toThrow(/stopped part way/);
    const half = await stored();
    const moved = Object.entries(half).filter(([, r]) => !isUnbound(r.value)).map(([at]) => at.split(":")[0]);
    expect(moved).toContain("widgets.identity_secret");
    expect(moved).not.toContain("mcp_servers.headers");
    expect(await storedSecretsBound(sql)).toBe(false);
    // Both formats are read meanwhile.
    for (const [at, r] of Object.entries(half)) if (at !== foreign) expect(readSecret(ring, r.value, { kind: r.kind, id: r.id }, quiet), at).toBe(plain[at]);
    await sql.unsafe("DROP TRIGGER s2c_refuse ON mcp_servers; DROP FUNCTION s2c_refuse();");
    const again = await bindStoredSecrets(sql, ring);
    expect(again.bound).toBe(true);
    // What had moved did not move twice.
    const second = Object.fromEntries(again.moves.map((m) => [`${m.table}.${m.column}`, m.moved]));
    expect(second["widgets.identity_secret"]).toBe(0);
    expect(second["mcp_servers.headers"]).toBe(1);
    // Put back as 1.0.54 wrote them, for the tests after this one.
    await sql`DELETE FROM instance_settings WHERE key = 'stored-secrets'`;
    await asToday();
  });

  it("moves every value once, bound to its row under the current key; then reads the earlier format no more", async () => {
    fresh();
    const lines: string[] = [];
    const log = { info: (_: object, msg: string) => void lines.push(msg), warn: (_: object, msg: string) => void lines.push(msg) };
    const step = storedSecretsStep(sql, ring, log, { moveAfterMs: 0 });
    await step();
    expect(lines).toEqual([
      "stored secrets moved to the current format, which earlier versions cannot read: to go back to one, stop this server, then run node dist/cli/rotateSecrets.js --unbind with this version (upgrade.sh does both)",
    ]);
    expect(await storedSecretsBound(sql)).toBe(true);
    expect(unboundReadable(ring)).toBe(false);
    const after = await stored();
    for (const [at, r] of Object.entries(after)) {
      if (at === foreign) {
        // No configured key reads it: left exactly as it was, and listed.
        expect(isUnbound(r.value)).toBe(true);
        continue;
      }
      expect(isCurrent(ring, r.value), at).toBe(true);
      expect(readSecret(ring, r.value, { kind: r.kind, id: r.id }, quiet), at).toBe(plain[at]);
      // 1.0.54 cannot read it any more.
      expect(() => readToday([today(KEY), beforeSalt(KEY), today(PREVIOUS)], r.value), at).toThrow();
    }
    expect((await unreadableSecrets(sql, ring, tenantId)).map((u) => u.kind)).toEqual(["webhook"]);

    // A value in the earlier format that turns up afterwards (copied from a backup, say) is not read.
    const [k] = Object.entries(after).filter(([at]) => at.startsWith("model_connections."));
    const [, row] = k!;
    await sql`UPDATE model_connections SET api_key_enc = ${writtenToday(today(KEY), "sk-ant-planted")} WHERE id = ${row.id}`;
    const planted = (await stored())[k![0]]!;
    expect(readSecret(ring, planted.value, { kind: planted.kind, id: planted.id }, quiet)).toBeNull();
    expect(isUnreadable(ring, planted.value, { kind: planted.kind, id: planted.id })).toBe(true);
    // A server started later learns it at start, and the step does nothing more.
    const later = fresh();
    await checkStoredSecrets(sql, later, quiet);
    expect(unboundReadable(later)).toBe(false);
    await step();
    expect(lines).toHaveLength(1);
    // Rotation (a person runs it) binds it, as it binds a value of a former SECRET_KEY.
    const report = await rotateSecrets(sql, later);
    expect(report.find((r) => r.table === "model_connections")).toMatchObject({ rotated: 1, unreadable: 0 });
    expect(report.find((r) => r.table === "webhooks")).toMatchObject({ unreadable: 1 });
    const bound = (await stored())[k![0]]!;
    expect(readSecret(later, bound.value, { kind: bound.kind, id: bound.id }, quiet)).toBe("sk-ant-planted");
    await sql`UPDATE model_connections SET api_key_enc = ${sealSecret(later, { kind: "model_connection", id: row.id }, plain[k![0]]!)} WHERE id = ${row.id}`;
  });

  it("does not open a value copied to another row or another column", async () => {
    fresh();
    refuseUnbound(ring);
    const now = await stored();
    const [a, b] = Object.entries(now).filter(([at]) => at.startsWith("model_connections."));
    // Connection B with connection A's key.
    await sql`UPDATE model_connections SET api_key_enc = ${a![1].value} WHERE id = ${b![1].id}`;
    const lines: { msg: string; problem?: string; id?: string }[] = [];
    const log = { warn: (o: object, msg: string) => void lines.push({ msg, ...(o as object) }) };
    expect(readSecret(ring, a![1].value, { kind: "model_connection", id: b![1].id }, log)).toBeNull();
    expect(lines).toMatchObject([{ problem: "not_here", id: b![1].id }]);
    const listed = await unreadableSecrets(sql, ring, tenantId);
    expect(listed.map((u) => u.id)).toContain(b![1].id);
    // The console shows it as a key to enter again, and A's as set.
    const shown = (await read("/model-connections")) as { id: string; apiKeyUnreadable: boolean }[];
    expect(Object.fromEntries(shown.map((c) => [c.id, c.apiKeyUnreadable]))).toMatchObject({ [a![1].id]: false, [b![1].id]: true });
    // An action's headers with a webhook's secret.
    const hook = Object.entries(now).find(([at]) => at.startsWith("webhooks.") && at !== foreign)![1];
    const action = Object.entries(now).find(([at]) => at.startsWith("actions."))![1];
    expect(readSecret(ring, hook.value, { kind: "action", id: action.id }, log)).toBeNull();
    // Put back.
    await sql`UPDATE model_connections SET api_key_enc = ${b![1].value} WHERE id = ${b![1].id}`;
  });

  it("goes back for an earlier version (--unbind): 1.0.54 reads every value again; this version moves them again", async () => {
    fresh();
    refuseUnbound(ring);
    const moves = await unbindStoredSecrets(sql, ring);
    expect(moves.reduce((n, m) => n + m.moved, 0)).toBe(Object.keys(plain).length);
    expect(moves.find((m) => m.table === "webhooks")).toMatchObject({ unreadable: 0 });
    expect(await storedSecretsBound(sql)).toBe(false);
    expect(unboundReadable(ring)).toBe(true);
    const back = await stored();
    for (const [at, r] of Object.entries(back)) {
      if (at === foreign) continue;
      expect(readToday([today(KEY)], r.value), at).toBe(plain[at]);
    }
    // A run again changes nothing.
    expect((await unbindStoredSecrets(sql, ring)).every((m) => m.moved === 0)).toBe(true);
    // Back below 1.0.45: under the old salt.
    await unbindStoredSecrets(sql, ring, { oldSalt: true });
    for (const [at, r] of Object.entries(await stored())) if (at !== foreign) expect(readToday([beforeSalt(KEY)], r.value), at).toBe(plain[at]);
    // Upgraded again: the move happens again.
    const again = await bindStoredSecrets(sql, fresh());
    expect(again.bound).toBe(true);
    for (const [at, r] of Object.entries(await stored())) if (at !== foreign) expect(readSecret(ring, r.value, { kind: r.kind, id: r.id }, quiet), at).toBe(plain[at]);
  });
});
