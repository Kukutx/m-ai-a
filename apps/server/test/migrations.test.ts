/**
 * Migration files: each has a number of its own. Branches built in parallel reserve their numbers ahead; two
 * files with the same number would run in name order and could clash, so a repeat fails here.
 * From 058 on (after 057), the rules for an update while the previous version still runs: a migration that changes
 * a table already there first limits how long it waits for that table's lock (`SET LOCAL lock_timeout`), and none
 * gives messages or runs a column, a default or an index (their row type stays, for the previous version's prepared
 * statements, and nothing is built on these big tables).
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { MIGRATIONS_DIR } from "../src/db/migrate.js";

/** The statements of a migration, without comments, strings or $$ bodies, each on one line. */
function statements(text: string): string[] {
  const out: string[] = [];
  let cur = "";
  for (let i = 0; i < text.length; ) {
    const rest = text.slice(i);
    const dollar = /^\$([A-Za-z_]*)\$/.exec(rest);
    if (rest.startsWith("--")) {
      const end = text.indexOf("\n", i);
      i = end < 0 ? text.length : end;
    } else if (rest.startsWith("/*")) {
      const end = text.indexOf("*/", i + 2);
      i = end < 0 ? text.length : end + 2;
    } else if (text[i] === "'") {
      let j = i + 1;
      while (j < text.length && !(text[j] === "'" && text[j + 1] !== "'")) j += text[j] === "'" ? 2 : 1;
      cur += "''";
      i = j + 1;
    } else if (dollar) {
      const end = text.indexOf(dollar[0], i + dollar[0].length);
      cur += "$$";
      i = end < 0 ? text.length : end + dollar[0].length;
    } else if (text[i] === ";") {
      out.push(cur);
      cur = "";
      i++;
    } else {
      cur += text[i++];
    }
  }
  out.push(cur);
  return out.map((x) => x.replace(/\s+/g, " ").trim()).filter(Boolean);
}

const NAME = String.raw`(?:"?public"?\.)?"?([a-z_][a-z0-9_]*)"?`;
const BIG = new Set(["messages", "runs"]);

/** What breaks the update rules in one migration's text (see the header). */
function updateProblems(text: string): string[] {
  const list = statements(text);
  const created = new Set(list.flatMap((x) => [...x.matchAll(new RegExp(String.raw`^CREATE TABLE (?:IF NOT EXISTS )?${NAME}`, "gi"))].map((m) => m[1]!.toLowerCase())));
  const problems: string[] = [];
  const existing = new Set<string>();
  for (const x of list) {
    const altered = new RegExp(String.raw`^ALTER TABLE (?:IF EXISTS )?(?:ONLY )?${NAME}`, "i").exec(x)?.[1]?.toLowerCase();
    const indexed = new RegExp(String.raw`^CREATE (?:UNIQUE )?INDEX (?:CONCURRENTLY )?(?:IF NOT EXISTS )?(?:\S+ )?ON (?:ONLY )?${NAME}`, "i").exec(x)?.[1]?.toLowerCase();
    // A foreign key locks the table it points to, as a change of it does.
    const referenced = [...x.matchAll(new RegExp(String.raw`\bREFERENCES ${NAME}`, "gi"))].map((m) => m[1]!.toLowerCase());
    for (const t of [altered, indexed, ...referenced]) if (t && !created.has(t)) existing.add(t);
    if (altered && BIG.has(altered) && /\b(?:ADD|SET DEFAULT)\b/i.test(x)) problems.push(`${altered}: ${x}`);
    if (indexed && BIG.has(indexed)) problems.push(`${indexed}: ${x}`);
  }
  if (existing.size && !/^SET LOCAL lock_timeout = (?!DEFAULT\b)\S/i.test(list[0] ?? "")) problems.push(`no SET LOCAL lock_timeout first, for ${[...existing].sort().join(", ")}`);
  return problems;
}

describe("migrations", () => {
  const files = readdirSync(MIGRATIONS_DIR).filter((f) => f.endsWith(".sql"));

  it("are named NNN_name.sql", () => {
    expect(files.length).toBeGreaterThan(0);
    for (const f of files) expect(f, f).toMatch(/^\d{3}_[a-z0-9_]+\.sql$/);
  });

  it("from 058 on, limit the wait for a table's lock first, and leave messages and runs as they are", () => {
    const later = files.filter((f) => f > "058").sort();
    expect(later.length).toBeGreaterThan(0);
    expect(Object.fromEntries(later.map((f) => [f, updateProblems(readFileSync(join(MIGRATIONS_DIR, f), "utf8"))]))).toEqual(Object.fromEntries(later.map((f) => [f, []])));
  });

  it("reads the rules in what a migration says, not in its comments or strings", () => {
    const lock = "SET LOCAL lock_timeout = '5s';\n";
    expect(updateProblems(`${lock}ALTER TABLE tenants ADD COLUMN IF NOT EXISTS x text;`)).toEqual([]);
    expect(updateProblems("-- ALTER TABLE messages ADD COLUMN x text;\nCREATE TABLE IF NOT EXISTS t (id text PRIMARY KEY);\nCREATE INDEX IF NOT EXISTS t_id ON t (id);")).toEqual([]);
    expect(updateProblems("ALTER TABLE tenants ADD COLUMN x text;")).toEqual(["no SET LOCAL lock_timeout first, for tenants"]);
    expect(updateProblems("SET LOCAL lock_timeout = DEFAULT;\nCREATE INDEX IF NOT EXISTS d ON documents (x);")).toEqual(["no SET LOCAL lock_timeout first, for documents"]);
    expect(updateProblems("CREATE TABLE IF NOT EXISTS t (c text REFERENCES conversations(id));")).toEqual(["no SET LOCAL lock_timeout first, for conversations"]);
    expect(updateProblems(`${lock}ALTER TABLE messages ADD COLUMN IF NOT EXISTS x text;`)).toHaveLength(1);
    expect(updateProblems(`${lock}ALTER TABLE public.runs ALTER COLUMN status SET DEFAULT 'queued';`)).toHaveLength(1);
    expect(updateProblems(`${lock}CREATE INDEX IF NOT EXISTS m_x ON messages (author_name);`)).toHaveLength(1);
    expect(updateProblems(`${lock}CREATE UNIQUE INDEX CONCURRENTLY r_x ON ONLY "runs" (id);`)).toHaveLength(1);
    expect(updateProblems(`${lock}UPDATE tenants SET name = 'a; ALTER TABLE messages ADD x' WHERE id = '1';`)).toEqual([]);
  });

  it("never share a number", () => {
    const byNumber = new Map<string, string[]>();
    for (const f of files) byNumber.set(f.slice(0, 3), [...(byNumber.get(f.slice(0, 3)) ?? []), f]);
    expect([...byNumber.values()].filter((same) => same.length > 1)).toEqual([]);
  });
});
