/**
 * deploy/check-tenant-links.sql, the read-only check run on a customer's database before the update that brings
 * migration 073: it lists every row that points to a row of another organization through a link 073 keys, which stops
 * the update, then the ids with no key that name another organization's row, to look at. Run on the schema before 073,
 * as on a customer's database. Its list of keyed links is every one-column foreign key between two tables that both
 * have tenant_id, read here from the schema itself. Needs TEST_DATABASE_URL (the schema is dropped and recreated);
 * skipped otherwise.
 */
import { copyFileSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { MIGRATIONS_DIR, migrate } from "../src/db/migrate.js";
import { createSql, type Sql } from "../src/db/pool.js";
import { CHECK_FILE, checkedLinks, plant, runCheck, tenantLinks } from "./fixtures/tenantLinks.js";
import { seedTenant } from "./fixtures/tenantRows.js";

const DB = process.env.TEST_DATABASE_URL;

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
    // The ids with no key it looks at are columns of this schema, naming a table with tenant_id; none has a key.
    const unkeyed = [...checkedLinks("id"), ...checkedLinks("ids")];
    expect(unkeyed.length).toBe(31);
    for (const link of unkeyed) {
      const [, child, col, parent] = /^([a-z_]+)\.([a-z_]+) -> ([a-z_]+)$/.exec(link)!;
      const [found] = await sql<{ type: string; parent: boolean }[]>`
        SELECT format_type(a.atttypid, a.atttypmod) AS type,
          EXISTS (SELECT 1 FROM pg_attribute p WHERE p.attrelid = to_regclass(${parent}) AND p.attname = 'tenant_id') AS parent
        FROM pg_attribute a WHERE a.attrelid = to_regclass(${child}) AND a.attname = ${col} AND NOT a.attisdropped`;
      expect(found, link).toEqual({ type: checkedLinks("ids").includes(link) ? "text[]" : "text", parent: true });
      expect(links, link).not.toContain(link);
    }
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
      { link: "result", row: null, organization: null, points_to: null, its_organization: null, what_to_do: "ready: no row to fix in the 35 links 073 keys" },
    ]);
  });

  it("says a database without m-ai-a's tables is not one, instead of ready", async () => {
    await sql.unsafe("DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;");
    expect((await runCheck(sql)).map((l) => [l.link, l.what_to_do])).toEqual([["result", "not an m-ai-a database: none of its tables is here (run this in the server's database)"]]);
  });

  it("lists an id with no key that names another organization's row, to look at, without stopping the update", async () => {
    await fresh();
    await sql`UPDATE runs SET widget_id = 'ten_b_wid' WHERE id = 'ten_a_run'`;
    await sql`UPDATE assistants SET source_ids = '{ten_a_src,ten_b_src}' WHERE id = 'ten_a_asst'`;
    await sql`UPDATE console_users SET widget_scope = '{ten_b_wid}' WHERE id = 'ten_a_user'`;
    const lines = await runCheck(sql);
    expect(lines.map((l) => [l.link, l.row, l.organization, l.points_to, l.its_organization])).toEqual([
      ["assistants.source_ids -> knowledge_sources", "ten_a_asst", "ten_a", "ten_b_src", "ten_b"],
      ["console_users.widget_scope -> widgets", "ten_a_user", "ten_a", "ten_b_wid", "ten_b"],
      ["runs.widget_id -> widgets", "ten_a_run", "ten_a", "ten_b_wid", "ten_b"],
      ["result", null, null, null, null],
    ]);
    expect(lines[0]?.what_to_do).toBe("To look at: no key checks this column, and the update does not stop for it.");
    expect(lines.at(-1)?.what_to_do).toBe("ready: no row to fix in the 35 links 073 keys, and 3 other ids to look at, listed above");
  });

  it("lists a row planted in each link, either way, with both organizations and what to do, and says not ready", async () => {
    await fresh();
    for (const link of checkedLinks()) expect(await plant(sql, link, "ten_a", "ten_b"), link).toBeGreaterThan(0);
    // And the other way, where organization B has a row with the link.
    const back: string[] = [];
    for (const link of checkedLinks()) if (await plant(sql, link, "ten_b", "ten_a")) back.push(link);
    expect(back.length).toBeGreaterThan(5);
    const lines = await runCheck(sql);
    const rows = lines.filter((l) => l.link !== "result" && l.organization === "ten_a");
    // One line per row: every link, the conversation's two messages each.
    expect([...new Set(rows.map((l) => l.link))].sort()).toEqual([...checkedLinks()].sort());
    expect(rows).toHaveLength(36);
    for (const l of rows) {
      expect(l, l.link).toMatchObject({ organization: "ten_a", its_organization: "ten_b" });
      expect(l.points_to, l.link).toMatch(/^ten_b_/);
      expect(l.row, l.link).toBeTruthy();
    }
    const others = lines.filter((l) => l.link !== "result" && l.organization !== "ten_a");
    expect(others.map((l) => l.link).sort()).toEqual([...back].sort());
    for (const l of others) expect(l, l.link).toMatchObject({ organization: "ten_b", its_organization: "ten_a", points_to: expect.stringMatching(/^ten_a_/) });
    expect(rows.find((l) => l.link === "messages.conversation_id -> conversations")).toEqual({
      link: "messages.conversation_id -> conversations",
      row: "ten_a_answer",
      organization: "ten_a",
      points_to: "ten_b_conv",
      its_organization: "ten_b",
      what_to_do:
        "If the row belongs to ten_b, set its tenant_id to ten_b, and that of the rows of attachments that point to it. Else point messages.conversation_id to a conversations row of ten_a. Delete the row only as a last resort (it deletes the rows of attachments that point to it).",
    });
    // Both messages of the conversation are listed, in order.
    expect(rows.filter((l) => l.link === "messages.conversation_id -> conversations").map((l) => l.row)).toEqual(["ten_a_answer", "ten_a_msg"]);
    // A link whose column may be emptied says so, not one a CHECK needs; a table whose key has several columns names each.
    expect(rows.find((l) => l.link === "conversations.assignee_id -> console_users")?.what_to_do).toMatch(
      /^If the row belongs to ten_b, set its tenant_id to ten_b, and that of the rows of attachments, .*\. Else point conversations\.assignee_id to a console_users row of ten_a, or empty it\. Delete the row only as a last resort \(it deletes the rows of attachments, .*\)\.$/,
    );
    for (const col of ["assistant_id", "source_id"]) expect(rows.find((l) => l.link.startsWith(`suggestion_items.${col} `))?.what_to_do, col).not.toContain("empty it");
    expect(rows.find((l) => l.link === "chunks.document_id -> documents")?.what_to_do).toBe(
      "If the row belongs to ten_b, set its tenant_id to ten_b. Else point chunks.document_id to a documents row of ten_a. Delete the row only as a last resort.",
    );
    // (its key as it is now: the planted column is part of it)
    expect(rows.find((l) => l.link === "assistant_versions.assistant_id -> assistants")?.row).toBe('{"version": 1, "assistant_id": "ten_b_asst"}');
    expect(lines.at(-1)).toEqual({
      link: "result",
      row: null,
      organization: null,
      points_to: null,
      its_organization: null,
      what_to_do: `not ready: ${rows.length + others.length} rows to fix in 35 of the 35 links 073 keys, listed above`,
    });
  });

  it("runs on an older version, skipping the links whose tables it does not have yet", async () => {
    await fresh();
    await plant(sql, "chunks.document_id -> documents", "ten_a", "ten_b");
    // As a version before the channels and the assignees: two tables missing, with five links between them, and a column.
    await sql.unsafe("DROP TABLE channel_inbound, channel_outbound; ALTER TABLE conversations DROP COLUMN assignee_id");
    const lines = await runCheck(sql);
    expect(lines.map((l) => [l.link, l.row])).toEqual([
      ["chunks.document_id -> documents", "ten_a_chunk"],
      ["result", null],
    ]);
    expect(lines.at(-1)?.what_to_do).toBe("not ready: 1 row to fix in 1 of the 29 links 073 keys, listed above (6 links are not in this version yet)");
  });
});
