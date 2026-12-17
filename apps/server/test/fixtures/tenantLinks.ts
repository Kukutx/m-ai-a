/** The links between two tables of one organization, deploy/check-tenant-links.sql, and rows planted across them. */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { Sql } from "../../src/db/pool.js";

export const CHECK_FILE = fileURLToPath(new URL("../../../../deploy/check-tenant-links.sql", import.meta.url));

type Line = { link: string; row: string | null; organization: string | null; points_to: string | null; its_organization: string | null; what_to_do: string };

/** The links the check names, as `child.column -> parent`, in its order: those 073 keys, or (`kind`) the ids with no key. */
export function checkedLinks(kind: "key" | "id" | "ids" = "key", text = readFileSync(CHECK_FILE, "utf8")): string[] {
  const values = /WITH links \(child, col, parent, kind\) AS \(VALUES\n([\s\S]*?)\n\), present/.exec(text)?.[1] ?? "";
  return [...values.matchAll(/\('([a-z_]+)', '([a-z_]+)', '([a-z_]+)', '([a-z]+)'\)/g)].filter((m) => m[4] === kind).map((m) => `${m[1]}.${m[2]} -> ${m[3]}`);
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
