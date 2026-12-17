/**
 * deploy/check-tenant-links.sql, the read-only check run on a customer's database before the update that brings
 * migration 073: it lists every row that points to a row of another organization, which 073's keys refuse. Run on the
 * schema before 073, as on a customer's database. Its list of links is every one-column foreign key between two tables
 * that both have tenant_id, read here from the schema itself. Needs TEST_DATABASE_URL (the schema is dropped and
 * recreated); skipped otherwise.
 */
import { copyFileSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { MIGRATIONS_DIR, migrate } from "../src/db/migrate.js";
import { createSql, type Sql } from "../src/db/pool.js";
import { seedTenant } from "./fixtures/tenantRows.js";

const DB = process.env.TEST_DATABASE_URL;
export const CHECK_FILE = fileURLToPath(new URL("../../../deploy/check-tenant-links.sql", import.meta.url));

type Line = { link: string; row: string | null; organization: string | null; points_to: string | null; its_organization: string | null; what_to_do: string };

/** The links the check names, as `child.column -> parent`, in its order. */
export function checkedLinks(text = readFileSync(CHECK_FILE, "utf8")): string[] {
  const values = /WITH links \(child, col, parent\) AS \(VALUES\n([\s\S]*?)\n\)/.exec(text)?.[1] ?? "";
  return [...values.matchAll(/\('([a-z_]+)', '([a-z_]+)', '([a-z_]+)'\)/g)].map((m) => `${m[1]}.${m[2]} -> ${m[3]}`);
}

/** Every one-column foreign key between two tables that both have tenant_id, other than tenant_id itself. */
export async function tenantLinks(sql: Sql): Promise<string[]> {
  const rows = await sql<{ link: string }[]>`
    SELECT c.conrelid::regclass::text || '.' || a.attname || ' -> ' || c.confrelid::regclass::text AS link
    FROM pg_constraint c JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = c.conkey[1]
    WHERE c.contype = 'f' AND c.connamespace = 'public'::regnamespace AND cardinality(c.conkey) = 1 AND a.attname <> 'tenant_id'
      AND EXISTS (SELECT 1 FROM pg_attribute x WHERE x.attrelid = c.conrelid AND x.attname = 'tenant_id' AND NOT x.attisdropped)
      AND EXISTS (SELECT 1 FROM pg_attribute x WHERE x.attrelid = c.confrelid AND x.attname = 'tenant_id' AND NOT x.attisdropped)
    ORDER BY 1`;
  return rows.map((r) => r.link);
}

/** Runs the file as a client would, all of it at once; its last statement's rows are the lines. */
export async function runCheck(sql: Sql): Promise<Line[]> {
  const results = (await sql.unsafe(readFileSync(CHECK_FILE, "utf8"))) as unknown as unknown[];
  const lines = results.find((r) => Array.isArray(r) && r.length > 0 && "what_to_do" in (r[0] as object));
  if (!lines) throw new Error("the check returned no lines");
  return lines as Line[];
}

/** Each row of organization `from` that has the link points to the only row of the parent of organization `to`. */
export async function plant(sql: Sql, link: string, from: string, to: string): Promise<number> {
  const [, child, col, parent] = /^([a-z_]+)\.([a-z_]+) -> ([a-z_]+)$/.exec(link)!;
  const rows = await sql.unsafe(
    `UPDATE ${child} SET ${col} = (SELECT id FROM ${parent} WHERE tenant_id = $2) WHERE tenant_id = $1 AND ${col} IS NOT NULL`,
    [from, to],
  );
  return rows.count;
}

describe.skipIf(!DB)("the check of rows linked across organizations (postgres)", () => {
  let sql: Sql;
  let dir: string;

  beforeAll(async () => {
    sql = createSql(DB!, 1);
    dir = mkdtempSync(join(tmpdir(), "m-ai-a-check-"));
    for (const f of readdirSync(MIGRATIONS_DIR).filter((f) => f.endsWith(".sql") && f < "073")) copyFileSync(join(MIGRATIONS_DIR, f), join(dir, f));
  });

  afterAll(async () => {
    await sql?.end({ timeout: 5 });
    if (dir) rmSync(dir, { recursive: true, force: true });
  });

  const fresh = async () => {
    await sql.unsafe("DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;");
    await migrate(sql, dir);
    await seedTenant(sql, "ten_a", true);
    await seedTenant(sql, "ten_b", false);
  };

  it("checks every link between two tables of one organization, and only those", async () => {
    await fresh();
    const links = checkedLinks();
    expect(links).toHaveLength(35);
    expect(new Set(links).size).toBe(links.length);
    expect([...links].sort()).toEqual(await tenantLinks(sql));
  });

  it("is read-only: one query inside a read-only transaction, rolled back", () => {
    const statements = readFileSync(CHECK_FILE, "utf8")
      .replace(/--[^\n]*/g, "")
      .split(";")
      .map((s) => s.trim().split(/\s+/).slice(0, 4).join(" "))
      .filter(Boolean);
    expect(statements).toEqual(["BEGIN TRANSACTION READ ONLY", "WITH links (child, col,", "ROLLBACK"]);
  });

  it("says ready, and nothing else, when no row points to another organization's row", async () => {
    await fresh();
    expect(await runCheck(sql)).toEqual([
      { link: "result", row: null, organization: null, points_to: null, its_organization: null, what_to_do: "ready: no row to fix in 35 links" },
    ]);
  });

  it("lists a row planted in each link, with both organizations and what to do, and says not ready", async () => {
    await fresh();
    for (const link of checkedLinks()) expect(await plant(sql, link, "ten_a", "ten_b"), link).toBeGreaterThan(0);
    const lines = await runCheck(sql);
    const rows = lines.filter((l) => l.link !== "result");
    // One line per row: every link, the conversation's two messages each.
    expect([...new Set(rows.map((l) => l.link))].sort()).toEqual([...checkedLinks()].sort());
    expect(rows).toHaveLength(36);
    for (const l of rows) {
      expect(l, l.link).toMatchObject({ organization: "ten_a", its_organization: "ten_b" });
      expect(l.points_to, l.link).toMatch(/^ten_b_/);
      expect(l.row, l.link).toBeTruthy();
    }
    expect(rows.find((l) => l.link === "messages.conversation_id -> conversations")).toEqual({
      link: "messages.conversation_id -> conversations",
      row: "ten_a_answer",
      organization: "ten_a",
      points_to: "ten_b_conv",
      its_organization: "ten_b",
      what_to_do: "point messages.conversation_id to a conversations row of ten_a, or delete the row",
    });
    // Both messages of the conversation are listed, in order.
    expect(rows.filter((l) => l.link === "messages.conversation_id -> conversations").map((l) => l.row)).toEqual(["ten_a_answer", "ten_a_msg"]);
    // A link whose column may be empty says so; a table whose key has several columns names each.
    expect(rows.find((l) => l.link === "conversations.assignee_id -> console_users")?.what_to_do).toBe(
      "point conversations.assignee_id to a console_users row of ten_a, empty it, or delete the row",
    );
    // (its key as it is now: the planted column is part of it)
    expect(rows.find((l) => l.link === "assistant_versions.assistant_id -> assistants")?.row).toBe('{"version": 1, "assistant_id": "ten_b_asst"}');
    expect(lines.at(-1)).toEqual({
      link: "result",
      row: null,
      organization: null,
      points_to: null,
      its_organization: null,
      what_to_do: `not ready: ${rows.length} rows to fix in 35 of 35 links, listed above`,
    });
  });

  it("runs on an older version, skipping the links whose tables it does not have yet", async () => {
    await fresh();
    await plant(sql, "chunks.document_id -> documents", "ten_a", "ten_b");
    // As a version before the channels: two tables missing, with five links between them.
    await sql.unsafe("DROP TABLE channel_inbound, channel_outbound");
    const lines = await runCheck(sql);
    expect(lines.map((l) => [l.link, l.row])).toEqual([
      ["chunks.document_id -> documents", "ten_a_chunk"],
      ["result", null],
    ]);
    expect(lines.at(-1)?.what_to_do).toBe("not ready: 1 row to fix in 1 of 30 links, listed above (5 links are not in this version yet)");
  });
});
