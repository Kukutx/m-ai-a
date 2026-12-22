/**
 * Migration files: each has a number of its own. Branches built in parallel reserve their numbers ahead; two
 * files with the same number would run in name order and could clash, so a repeat fails here.
 * From 058 on (after 057), the rules for an update while the previous version still runs: a migration that changes
 * a table already there (alters it, indexes it, puts a trigger on it or points a foreign key at it) first limits how
 * long it waits for that table's lock (`SET LOCAL lock_timeout`, to a time, never 0 or DEFAULT); it leaves messages and
 * runs as they are (no ALTER TABLE, no index: their row type stays, for the previous version's prepared statements,
 * and nothing is built on these big tables); and it has no DO block, whose statements run at once unchecked.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { MIGRATIONS_DIR } from "../src/db/migrate.js";

/** The statements of a migration, without comments, strings or $$ bodies, each on one line; its strings apart. */
function statements(text: string): { sql: string; strings: string[] }[] {
  const out: { sql: string; strings: string[] }[] = [];
  let cur = { sql: "", strings: [] as string[] };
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
      cur.strings.push(text.slice(i + 1, j).replace(/''/g, "'"));
      cur.sql += "''";
      i = j + 1;
    } else if (dollar) {
      const end = text.indexOf(dollar[0], i + dollar[0].length);
      cur.sql += "$$";
      i = end < 0 ? text.length : end + dollar[0].length;
    } else if (text[i] === ";") {
      out.push(cur);
      cur = { sql: "", strings: [] };
      i++;
    } else {
      cur.sql += text[i++];
    }
  }
  out.push(cur);
  return out.map((x) => ({ ...x, sql: x.sql.replace(/\s+/g, " ").trim() })).filter((x) => x.sql);
}

const NAME = String.raw`(?:"?public"?\.)?"?([a-z_][a-z0-9_]*)"?`;
const BIG = new Set(["messages", "runs"]);

/** A first statement that limits the wait for locks to a time: not 0 (no limit), not DEFAULT (the server's). */
function limitsLockWait(first: { sql: string; strings: string[] } | undefined): boolean {
  const m = /^SET LOCAL lock_timeout\s*(?:=|\bTO\b)\s*(\S+)$/i.exec(first?.sql ?? "");
  if (!m) return false;
  const value = (m[1] === "''" ? first!.strings[0] : m[1])!.trim();
  return !/^default$/i.test(value) && !/^0*(?:\.0*)?\s*(?:us|ms|s|min|h|d)?$/i.test(value);
}

/** What breaks the update rules in one migration's text (see the header). */
function updateProblems(text: string): string[] {
  const list = statements(text).map((x) => x.sql);
  const created = new Set(list.flatMap((x) => [...x.matchAll(new RegExp(String.raw`^CREATE TABLE (?:IF NOT EXISTS )?${NAME}`, "gi"))].map((m) => m[1]!.toLowerCase())));
  const problems: string[] = [];
  const existing = new Set<string>();
  for (const x of list) {
    // A DO block runs its statements at once, where none of these rules can read them.
    if (/^DO\b/i.test(x)) problems.push(`DO block, unchecked: ${x}`);
    const altered = new RegExp(String.raw`^ALTER TABLE (?:IF EXISTS )?(?:ONLY )?${NAME}`, "i").exec(x)?.[1]?.toLowerCase();
    const indexed = new RegExp(String.raw`^CREATE (?:UNIQUE )?INDEX (?:CONCURRENTLY )?(?:IF NOT EXISTS )?(?:\S+ )?ON (?:ONLY )?${NAME}`, "i").exec(x)?.[1]?.toLowerCase();
    const triggered = new RegExp(String.raw`^CREATE (?:OR REPLACE )?(?:CONSTRAINT )?TRIGGER .*? ON (?:ONLY )?${NAME}`, "i").exec(x)?.[1]?.toLowerCase();
    // A foreign key locks the table it points to, as a change of it does.
    const referenced = [...x.matchAll(new RegExp(String.raw`\bREFERENCES ${NAME}`, "gi"))].map((m) => m[1]!.toLowerCase());
    for (const t of [altered, indexed, triggered, ...referenced]) if (t && !created.has(t)) existing.add(t);
    // Any change of messages or runs (a column added, dropped, renamed or retyped, a default): left as they are.
    if (altered && BIG.has(altered)) problems.push(`${altered}: ${x}`);
    if (indexed && BIG.has(indexed)) problems.push(`${indexed}: ${x}`);
  }
  if (existing.size && !limitsLockWait(statements(text)[0])) problems.push(`no SET LOCAL lock_timeout first, for ${[...existing].sort().join(", ")}`);
  return problems;
}

/** Tables that grow with use: an index on one is a full scan that blocks its writes until the update commits. */
const GROWING = new Set(["audit_log", "chunks", "conversations", "documents", "messages", "runs", "usage_ledger"]);
/** The repository's note for such an index (022, 026, 029): an operator can build it by hand first, without a lock. */
const BY_HAND = /create (?:it|the index) by hand first with CREATE INDEX CONCURRENTLY under this name/i;

/**
 * From 069 on: an index on a growing table already there carries the by-hand note and comes before any change of
 * tenants, so the organizations are not locked while it builds (pending migrations share one transaction).
 */
function growingIndexProblems(text: string): string[] {
  const list = statements(text).map((x) => x.sql);
  const created = new Set(list.flatMap((x) => [...x.matchAll(new RegExp(String.raw`^CREATE TABLE (?:IF NOT EXISTS )?${NAME}`, "gi"))].map((m) => m[1]!.toLowerCase())));
  const comments = text.replace(/\r?\n\s*--\s*/g, " ");
  const problems: string[] = [];
  let tenantsLocked = false;
  for (const x of list) {
    if (new RegExp(String.raw`^(?:ALTER TABLE (?:IF EXISTS )?(?:ONLY )?|CREATE (?:UNIQUE )?INDEX .*? ON (?:ONLY )?|CREATE (?:OR REPLACE )?TRIGGER .*? ON (?:ONLY )?)(?:"?public"?\.)?"?tenants"?\b`, "i").test(x)) tenantsLocked = true;
    const table = new RegExp(String.raw`^CREATE (?:UNIQUE )?INDEX (?:CONCURRENTLY )?(?:IF NOT EXISTS )?(?:\S+ )?ON (?:ONLY )?${NAME}`, "i").exec(x)?.[1]?.toLowerCase();
    if (!table || !GROWING.has(table) || created.has(table)) continue;
    if (!BY_HAND.test(comments)) problems.push(`${table}: no by-hand note`);
    if (tenantsLocked) problems.push(`${table}: built while tenants is locked`);
  }
  return problems;
}

describe("migrations", () => {
  const files = readdirSync(MIGRATIONS_DIR).filter((f) => f.endsWith(".sql"));

  it("are named NNN_name.sql", () => {
    expect(files.length).toBeGreaterThan(0);
    for (const f of files) expect(f, f).toMatch(/^\d{3}_[a-z0-9_]+\.sql$/);
  });

  it("from 058 on, limit the wait for a table's lock first, leave messages and runs as they are, and run no DO block", () => {
    const later = files.filter((f) => f > "058").sort();
    expect(later.length).toBeGreaterThan(0);
    expect(Object.fromEntries(later.map((f) => [f, updateProblems(readFileSync(join(MIGRATIONS_DIR, f), "utf8"))]))).toEqual(Object.fromEntries(later.map((f) => [f, []])));
  });

  it("from 069 on, build an index on a growing table with the by-hand note and before any change of tenants", () => {
    const later = files.filter((f) => f >= "069").sort();
    expect(later.length).toBeGreaterThan(0);
    expect(Object.fromEntries(later.map((f) => [f, growingIndexProblems(readFileSync(join(MIGRATIONS_DIR, f), "utf8"))]))).toEqual(Object.fromEntries(later.map((f) => [f, []])));
    const lock = "SET LOCAL lock_timeout = '5s';\n";
    const note = "-- On a large table, create the index by\n-- hand first with CREATE INDEX CONCURRENTLY under this name.\n";
    expect(growingIndexProblems(`${lock}ALTER TABLE tenants ADD COLUMN x text;\nCREATE INDEX a ON audit_log (x);`)).toEqual(["audit_log: no by-hand note", "audit_log: built while tenants is locked"]);
    expect(growingIndexProblems(`${lock}${note}CREATE INDEX IF NOT EXISTS a ON audit_log (x);\nALTER TABLE tenants ADD COLUMN x text;`)).toEqual([]);
    expect(growingIndexProblems(`${lock}CREATE TABLE IF NOT EXISTS audit_log (x text);\nCREATE INDEX a ON audit_log (x);`)).toEqual([]);
    expect(growingIndexProblems(`${lock}ALTER TABLE tenants ADD COLUMN x text;\nCREATE INDEX a ON platform_keys (x);`)).toEqual([]);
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
    // A DO block runs at once: refused, unlike a function's body, which runs only when called.
    expect(updateProblems(`${lock}DO $$ BEGIN ALTER TABLE messages ADD COLUMN x text; END $$;`)).toHaveLength(1);
    expect(updateProblems(`${lock}DO $body$ BEGIN PERFORM 1; END $body$;`)).toHaveLength(1);
    expect(updateProblems("CREATE OR REPLACE FUNCTION f() RETURNS void AS $$ BEGIN ALTER TABLE messages ADD COLUMN x text; END $$ LANGUAGE plpgsql;")).toEqual([]);
    // Any change of messages or runs, not only a column or a default.
    for (const change of ["DROP COLUMN author_name", "RENAME COLUMN status TO state", "ALTER COLUMN content TYPE varchar(10)", "ALTER COLUMN content SET DATA TYPE text", "RENAME TO old_messages", "SET UNLOGGED"])
      expect(updateProblems(`${lock}ALTER TABLE IF EXISTS messages ${change};`), change).toHaveLength(1);
    // A limit of 0 is no limit; TO is as good as =.
    for (const first of ["SET LOCAL lock_timeout = 0", "SET LOCAL lock_timeout = '0'", "SET LOCAL lock_timeout TO '0s'", "SET LOCAL lock_timeout TO DEFAULT", "SET lock_timeout = '5s'"])
      expect(updateProblems(`${first};\nALTER TABLE tenants ADD COLUMN x text;`), first).toEqual(["no SET LOCAL lock_timeout first, for tenants"]);
    for (const first of ["SET LOCAL lock_timeout TO '5s'", "SET LOCAL lock_timeout = 5000", "SET LOCAL lock_timeout TO '1min'"])
      expect(updateProblems(`${first};\nALTER TABLE tenants ADD COLUMN x text;`), first).toEqual([]);
    // A trigger on a table already there waits for its lock as a change does.
    expect(updateProblems("CREATE TRIGGER t AFTER INSERT OR UPDATE OF status ON public.conversations FOR EACH ROW EXECUTE FUNCTION f();")).toEqual(["no SET LOCAL lock_timeout first, for conversations"]);
    expect(updateProblems(`${lock}CREATE TRIGGER t AFTER INSERT ON conversations FOR EACH ROW EXECUTE FUNCTION f();`)).toEqual([]);
  });

  it("never share a number", () => {
    const byNumber = new Map<string, string[]>();
    for (const f of files) byNumber.set(f.slice(0, 3), [...(byNumber.get(f.slice(0, 3)) ?? []), f]);
    expect([...byNumber.values()].filter((same) => same.length > 1)).toEqual([]);
  });
});
