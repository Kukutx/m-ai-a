/**
 * Migration files: each has a number of its own. Branches built in parallel reserve their numbers ahead; two
 * files with the same number would run in name order and could clash, so a repeat fails here.
 * From 058 on (after 057), the rules for an update while the previous version still runs: a migration that changes
 * a table already there (alters it, indexes it, puts a trigger on it or points a foreign key at it) first limits how
 * long it waits for that table's lock (`SET LOCAL lock_timeout`, to a time, never 0 or DEFAULT); it leaves messages and
 * runs as they are (no ALTER TABLE, no index: their row type stays, for the previous version's prepared statements,
 * and nothing is built on these big tables), with the exceptions of BIG_ALLOWED; and it has no DO block, whose
 * statements run at once unchecked.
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
/**
 * What a migration may still do to messages and runs, which keeps their row type and lets reads go on: add a foreign
 * key NOT VALID (in the catalogue only; 073 adds its keys in this form through a function, only when missing, since
 * dropping one first would lock the table against reads too), validate it (a read of the table), and build the
 * indexes listed here, each with its measurement (apps/server/scripts/migrationTiming.mjs). Writes to the table wait
 * meanwhile, until the whole update commits. 073_tenant_links: messages (tenant_id, id), for attachments.message_id's
 * key; its time with 1M messages and 200k runs is in CHANGELOG.md, 1.0.55.
 */
const KEY = String.raw`[a-z_][a-z0-9_]*`;
const COLUMNS = String.raw`\(${KEY}(?:, ${KEY})*\)`;
const BIG_ALLOWED = [
  new RegExp(
    String.raw`^ALTER TABLE ${NAME} ADD CONSTRAINT ${KEY} FOREIGN KEY ${COLUMNS} REFERENCES ${KEY} ${COLUMNS}(?: ON DELETE (?:CASCADE|SET NULL(?: ${COLUMNS})?))? NOT VALID$`,
    "i",
  ),
  new RegExp(String.raw`^ALTER TABLE ${NAME} VALIDATE CONSTRAINT ${KEY}$`, "i"),
  /^CREATE UNIQUE INDEX IF NOT EXISTS messages_tenant_key ON messages \(tenant_id, id\)$/,
];
const bigAllowed = (x: string) => BIG_ALLOWED.some((re) => re.test(x));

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
    if (altered && BIG.has(altered) && !bigAllowed(x)) problems.push(`${altered}: ${x}`);
    if (indexed && BIG.has(indexed) && !bigAllowed(x)) problems.push(`${indexed}: ${x}`);
  }
  if (existing.size && !limitsLockWait(statements(text)[0])) problems.push(`no SET LOCAL lock_timeout first, for ${[...existing].sort().join(", ")}`);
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
    // On messages and runs, a foreign key NOT VALID, its validation and the listed index only.
    const key = "ALTER TABLE messages\n  ADD CONSTRAINT messages_c_fkey FOREIGN KEY (tenant_id, conversation_id) REFERENCES conversations (tenant_id, id)";
    for (const ok of [
      `${key} ON DELETE CASCADE NOT VALID;`,
      `${key} ON DELETE SET NULL (conversation_id) NOT VALID;`,
      "ALTER TABLE runs ADD CONSTRAINT runs_c_fkey FOREIGN KEY (tenant_id, conversation_id) REFERENCES conversations (tenant_id, id) NOT VALID;",
      "ALTER TABLE runs VALIDATE CONSTRAINT runs_c_fkey;",
      "CREATE UNIQUE INDEX IF NOT EXISTS messages_tenant_key ON messages (tenant_id, id);",
    ])
      expect(updateProblems(`${lock}${ok}`), ok).toEqual([]);
    for (const no of [
      `${key} ON DELETE CASCADE;`,
      // Dropping a constraint locks the table against reads, even one about to be added again.
      "ALTER TABLE messages DROP CONSTRAINT IF EXISTS messages_c_fkey, ADD CONSTRAINT messages_c_fkey FOREIGN KEY (tenant_id, conversation_id) REFERENCES conversations (tenant_id, id) NOT VALID;",
      "ALTER TABLE messages ADD CONSTRAINT m_check CHECK (content <> '') NOT VALID;",
      "ALTER TABLE messages ADD COLUMN x text, ADD CONSTRAINT messages_c_fkey FOREIGN KEY (tenant_id, conversation_id) REFERENCES conversations (tenant_id, id) NOT VALID;",
      "ALTER TABLE runs VALIDATE CONSTRAINT runs_c_fkey, ADD COLUMN x text;",
      "CREATE UNIQUE INDEX IF NOT EXISTS runs_tenant_key ON runs (tenant_id, id);",
      "CREATE INDEX IF NOT EXISTS messages_tenant_key ON messages (tenant_id, id);",
    ])
      expect(updateProblems(`${lock}${no}`), no).toHaveLength(1);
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
