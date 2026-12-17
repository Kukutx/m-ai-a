/**
 * Migration files: each has a number of its own. Branches built in parallel reserve their numbers ahead; two
 * files with the same number would run in name order and could clash, so a repeat fails here.
 * From 058 on (after 057), the rules for an update while the previous version still runs: a migration that changes
 * a table already there (alters it, indexes it, puts a trigger on it or points a foreign key at it) first limits how
 * long it waits for that table's lock (`SET LOCAL lock_timeout`, to a time, never 0 or DEFAULT); it leaves messages and
 * runs as they are (no ALTER TABLE, no index: their row type stays, for the previous version's prepared statements,
 * and nothing is built on these big tables), with the exceptions of BIG_ALLOWED; and it has no DO block, whose
 * statements run at once unchecked. A function it creates and calls is read like a DO block, unless all the body does
 * besides reading is to run one of its arguments, and every call gives that argument as a string: then each of those
 * strings is read as one of the migration's statements.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { MIGRATIONS_DIR } from "../src/db/migrate.js";

type Statement = { sql: string; strings: string[]; bodies: string[] };

/** The statements of a migration, without comments, strings or $$ bodies, each on one line; its strings and bodies apart. */
function statements(text: string): Statement[] {
  const out: Statement[] = [];
  let cur: Statement = { sql: "", strings: [], bodies: [] };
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
      cur.bodies.push(text.slice(i + dollar[0].length, end < 0 ? text.length : end));
      cur.sql += "$$";
      i = end < 0 ? text.length : end + dollar[0].length;
    } else if (text[i] === ";") {
      out.push(cur);
      cur = { sql: "", strings: [], bodies: [] };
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
 * What a migration may still do to messages and runs, which keeps their row type and lets reads go on: add a key to
 * a row of the same organization NOT VALID (in the catalogue only; 073 adds its keys only when missing, through a
 * function, since dropping one first would lock the table against reads too), validate it (a read of the table), and
 * build the indexes listed here, each with its measurement (apps/server/scripts/migrationTiming.mjs). Writes to the
 * table wait meanwhile, until the whole update commits. 073_tenant_links, measured on PostgreSQL 18.7 with 1M
 * messages, 200k runs and 500k passages: 2 to 2.5 s in all, of which 0.8 to 1 s for messages (tenant_id, id) (for
 * attachments.message_id's key) and 0.3 to 0.5 s for validating messages' key; reads went on, writes waited up to
 * about 2.5 s (CHANGELOG.md, 1.0.55).
 */
const KEY = String.raw`[a-z_][a-z0-9_]*`;
const BIG_ALLOWED = [
  new RegExp(
    String.raw`^ALTER TABLE ${NAME} ADD CONSTRAINT ${KEY} FOREIGN KEY \(tenant_id, ${KEY}\) REFERENCES ${KEY} \(tenant_id, id\)(?: ON DELETE (?:CASCADE|SET NULL \(${KEY}\)))? NOT VALID$`,
    "i",
  ),
  new RegExp(String.raw`^ALTER TABLE ${NAME} VALIDATE CONSTRAINT ${KEY}$`, "i"),
  /^CREATE UNIQUE INDEX IF NOT EXISTS messages_tenant_key ON messages \(tenant_id, id\)$/,
];
const bigAllowed = (x: string) => BIG_ALLOWED.some((re) => re.test(x));

/** A first statement that limits the wait for locks to a time: not 0 (no limit), not DEFAULT (the server's). */
function limitsLockWait(first: Statement | undefined): boolean {
  const m = /^SET LOCAL lock_timeout\s*(?:=|\bTO\b)\s*(\S+)$/i.exec(first?.sql ?? "");
  if (!m) return false;
  const value = (m[1] === "''" ? first!.strings[0] : m[1])!.trim();
  return !/^default$/i.test(value) && !/^0*(?:\.0*)?\s*(?:us|ms|s|min|h|d)?$/i.test(value);
}

/** The functions a migration creates, by name: their parameters' names and their body. */
function functions(list: Statement[]): Map<string, { params: string[]; body: string }> {
  const out = new Map<string, { params: string[]; body: string }>();
  for (const x of list) {
    const m = new RegExp(String.raw`^CREATE (?:OR REPLACE )?FUNCTION ${NAME} ?\(([^)]*)\)`, "i").exec(x.sql);
    if (m) out.set(m[1]!.toLowerCase(), { params: m[2]!.split(",").map((p) => p.trim().split(" ")[0]!.toLowerCase()).filter(Boolean), body: x.bodies[0] ?? "" });
  }
  return out;
}

/**
 * The statements a function created in the migration runs when it is called there: the argument it runs (`EXECUTE
 * <parameter>`) of each call, given as a string. null when they cannot be read so: the body changes something itself
 * (ALTER, CREATE, DROP...), runs a statement it builds, or a call gives something else than strings.
 */
function calledStatements(fn: { params: string[]; body: string }, name: string, list: Statement[]): Statement[] | null {
  const body = statements(fn.body)
    .map((x) => x.sql)
    .join(" ; ");
  if (/\b(?:ALTER|CREATE|DROP|TRUNCATE|REINDEX|CLUSTER|LOCK|COMMENT|GRANT|REVOKE|DO)\b/i.test(body)) return null;
  const runs = [...body.matchAll(/\bEXECUTE\b\s*([^\s;]*)/gi)].map((m) => m[1]!.toLowerCase());
  if (runs.length !== 1 || !fn.params.includes(runs[0]!)) return null;
  const at = fn.params.indexOf(runs[0]!);
  const out: Statement[] = [];
  for (const x of list) {
    if (!new RegExp(String.raw`\b${name}\s*\(`, "i").test(x.sql) || /^(?:CREATE (?:OR REPLACE )?FUNCTION|DROP FUNCTION)\b/i.test(x.sql)) continue;
    if (!new RegExp(String.raw`^SELECT ${name} ?\(''(?:, '')*\)$`, "i").test(x.sql) || x.strings.length !== fn.params.length) return null;
    out.push(...statements(x.strings[at]!));
  }
  return out;
}

/** What breaks the update rules in one migration's text (see the header). */
function updateProblems(text: string): string[] {
  const all = statements(text);
  const fns = functions(all);
  const problems: string[] = [];
  // A function created and called here runs its statements at once, as a DO block does.
  const run: Statement[] = [];
  for (const [name, fn] of fns) {
    const called = all.some((x) => new RegExp(String.raw`\b${name}\s*\(`, "i").test(x.sql) && !/^(?:CREATE (?:OR REPLACE )?FUNCTION|DROP FUNCTION|CREATE (?:OR REPLACE )?(?:CONSTRAINT )?TRIGGER)\b/i.test(x.sql));
    if (!called) continue;
    const ran = calledStatements(fn, name, all);
    if (ran) run.push(...ran);
    else problems.push(`function ${name} called, unchecked`);
  }
  const list = [...all, ...run].map((x) => x.sql);
  const created = new Set(list.flatMap((x) => [...x.matchAll(new RegExp(String.raw`^CREATE TABLE (?:IF NOT EXISTS )?${NAME}`, "gi"))].map((m) => m[1]!.toLowerCase())));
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
    // A DO block runs at once: refused, as a function created and called here, unless it only runs strings it is given.
    expect(updateProblems(`${lock}DO $$ BEGIN ALTER TABLE messages ADD COLUMN x text; END $$;`)).toHaveLength(1);
    expect(updateProblems(`${lock}DO $body$ BEGIN PERFORM 1; END $body$;`)).toHaveLength(1);
    const alters = "CREATE OR REPLACE FUNCTION f() RETURNS void AS $$ BEGIN ALTER TABLE messages ADD COLUMN x text; END $$ LANGUAGE plpgsql;";
    expect(updateProblems(alters)).toEqual([]);
    expect(updateProblems(`${lock}${alters}\nSELECT f();`)).toEqual(["function f called, unchecked"]);
    const runs = (body: string) => `${lock}CREATE OR REPLACE FUNCTION add_key(child regclass, key name, statement text) RETURNS void LANGUAGE plpgsql AS $$\nBEGIN\n  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = child AND conname = key) THEN\n    ${body};\n  END IF;\nEND $$;\n`;
    const fkey = "ALTER TABLE messages ADD CONSTRAINT messages_c_fkey FOREIGN KEY (tenant_id, conversation_id) REFERENCES conversations (tenant_id, id) ON DELETE CASCADE NOT VALID";
    expect(updateProblems(`${runs("EXECUTE statement")}SELECT add_key('messages', 'messages_c_fkey',\n  '${fkey}');\nDROP FUNCTION add_key(regclass, name, text);`)).toEqual([]);
    expect(updateProblems(`${runs("EXECUTE statement")}SELECT add_key('messages', 'messages_x', 'ALTER TABLE messages ADD COLUMN x text');`)).toEqual(["messages: ALTER TABLE messages ADD COLUMN x text"]);
    expect(updateProblems(`SELECT 1;\n${runs("EXECUTE statement")}SELECT add_key('t', 'k', 'ALTER TABLE tenants ADD COLUMN x text');`.replace(lock, ""))).toEqual(["no SET LOCAL lock_timeout first, for tenants"]);
    expect(updateProblems(`${runs("EXECUTE statement")}SELECT add_key('messages', 'messages_c_fkey', 'ALTER TABLE messages ' || 'ADD COLUMN x text');`)).toEqual(["function add_key called, unchecked"]);
    expect(updateProblems(`${runs("EXECUTE format('ALTER TABLE %s ADD COLUMN x text', child)")}SELECT add_key('messages', 'k', 's');`)).toEqual(["function add_key called, unchecked"]);
    expect(updateProblems(`${runs("EXECUTE statement; ALTER TABLE messages ADD COLUMN x text")}SELECT add_key('messages', 'k', '${fkey}');`)).toEqual(["function add_key called, unchecked"]);
    expect(updateProblems(`${runs("EXECUTE key")}SELECT add_key('messages', 'ALTER TABLE messages ADD COLUMN x text', '${fkey}');`)).toEqual(["messages: ALTER TABLE messages ADD COLUMN x text"]);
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
      // A key to anything else than a row of the same organization.
      "ALTER TABLE messages ADD CONSTRAINT m_fkey FOREIGN KEY (content) REFERENCES conversations (id) NOT VALID;",
      "ALTER TABLE messages ADD CONSTRAINT m_fkey FOREIGN KEY (tenant_id, conversation_id) REFERENCES conversations (tenant_id, title) NOT VALID;",
      "ALTER TABLE runs ADD CONSTRAINT r_fkey FOREIGN KEY (tenant_id, conversation_id) REFERENCES conversations (tenant_id, id) ON DELETE SET DEFAULT NOT VALID;",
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
