/**
 * The list of encrypted columns (ENCRYPTED_COLUMNS) against the schema the migrations make: every listed column
 * exists with the columns it names, and every column whose name looks like a secret is either listed (encrypted,
 * rotated, moved) or named below with the reason it holds none. A new secret column left off the list fails here.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createSql, type Sql } from "../src/db/pool.js";
import { migrate } from "../src/db/migrate.js";
import { ENCRYPTED_COLUMNS } from "../src/lib/storedSecrets.js";

/** Names that look like a secret: credentials, keys, tokens, passwords, encrypted values, request headers. */
const LOOKS_SECRET = /secret|_enc$|passw|token|api_?key|private_?key|credential|cookie|header|totp|otp_|signing|bearer|auth_?code/i;

/** Columns whose name looks like a secret but that hold none, with the reason. */
const NOT_SECRETS: Record<string, string> = {
  "actions.header_names": "the header names only; their values are in actions.headers",
  "mcp_servers.header_names": "the header names only; their values are in mcp_servers.headers",
  "console_users.password_hash": "a one-way password hash",
  "console_users.totp_confirmed_at": "a time",
  "console_users.totp_last_step": "a counter against code reuse",
  "model_connections.api_key_hint": "the key's last characters, shown to tell keys apart",
};

const DB = process.env.TEST_DATABASE_URL;

describe.skipIf(!DB)("the list of encrypted columns matches the schema (postgres)", () => {
  let sql: Sql;
  let columns: { table_name: string; column_name: string; data_type: string }[];

  beforeAll(async () => {
    sql = createSql(DB!, 1);
    await sql.unsafe("DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;");
    await migrate(sql);
    columns = await sql`
      SELECT table_name::text, column_name::text, data_type::text FROM information_schema.columns
      WHERE table_schema = 'public' ORDER BY table_name, column_name`;
  });
  afterAll(async () => {
    await sql?.end({ timeout: 5 });
  });

  it("names columns that exist: the secret as text, its row's key, the name column, the tenant", () => {
    const has = (table: string, column: string) => columns.find((c) => c.table_name === table && c.column_name === column);
    for (const c of ENCRYPTED_COLUMNS) {
      expect(has(c.table, c.column)?.data_type, `${c.table}.${c.column}`).toBe("text");
      for (const other of [c.id, c.name, "tenant_id", ...("host" in c ? [c.host] : [])]) expect(has(c.table, other), `${c.table}.${other}`).toBeDefined();
    }
  });

  it("lists every column that looks like a secret, unless it is named with a reason it holds none", () => {
    const listed = new Set(ENCRYPTED_COLUMNS.map((c) => `${c.table}.${c.column}`));
    // Values: text, binary and JSON. Numbers and times cannot hold a secret worth encrypting (token counts, say).
    const suspects = columns
      .filter((c) => ["text", "character varying", "bytea", "json", "jsonb", "ARRAY"].includes(c.data_type))
      .map((c) => `${c.table_name}.${c.column_name}`)
      .filter((name) => LOOKS_SECRET.test(name.split(".")[1]!));
    const unexplained = suspects.filter((name) => !listed.has(name) && !(name in NOT_SECRETS));
    expect(unexplained, "encrypt these (add them to ENCRYPTED_COLUMNS) or say in NOT_SECRETS why they hold no secret").toEqual([]);
    // Every reason given still names a column that exists.
    for (const name of Object.keys(NOT_SECRETS)) expect(suspects.concat(columns.map((c) => `${c.table_name}.${c.column_name}`)), name).toContain(name);
  });
});
