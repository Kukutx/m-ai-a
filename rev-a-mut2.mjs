// Breaks one rule at a time and says whether a test of the branch that ran fails.
import { execSync, spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
const S = "apps/server/src/";
const M = [
  // The eleven no test saw on fc0087ee8.
  ["account: somebody disabled counts", "examples/setup.ts", "AND NOT u.disabled AND u.role IN ('owner', 'admin')", "AND u.role IN ('owner', 'admin')"],
  ["website: every site (*) counts though nobody uses it", "examples/setup.ts", '(a === "*" ? w.used : ', '(a === "*" ? true : '],
  ["mark: another organization's list is added to", "examples/marks.ts", "CASE WHEN instance_settings.value->>'tenantId' = ${tenantId}\n", "CASE WHEN true OR instance_settings.value->>'tenantId' = ${tenantId}\n"],
  ["earlier: the provider's own organization", "examples/earlier.ts", "FROM tenants WHERE kind = 'customer' ORDER BY", "FROM tenants ORDER BY"],
  ["earlier: a source described is taken", "examples/earlier.ts", " AND s.description IS NULL", ""],
  ["team: a webhook switched off counts", "examples/setup.ts", " AND h.enabled AND", " AND"],
  ["team: an office address without a mail server", "examples/setup.ts", "${d.mail}::boolean", "(${d.mail}::boolean OR true)"],
  ["removal: the widgets stay in memory", "http/routes/setup.ts", 'for (const x of removed) if (x.kind === "widget") widgets.invalidate(x.id);', "void widgets;"],
  ["keep: another organization decides", "examples/marks.ts", "WHERE key = ${KEY} AND value->>'tenantId' = ${tenantId} RETURNING key", "WHERE key = ${KEY} AND ${tenantId} <> '' RETURNING key"],
  ["privacy: a limited person is sent to another's site", "examples/setup.ts", "unlinked.find((w) => !o.sites || o.sites.includes(w.id))", "unlinked[0]"],
  ["gallery: a site that failed half way is not recorded", "templates/gallery.ts", "if (created.length) await markExamples", "if (created.length > 3) await markExamples"],
  // New rules of the cures.
  ["use: a conversation handed over and closed is not use", "examples/marks.ts", "c.handoff_at IS NOT NULL", "c.handoff_at IS NOT NULL AND c.handoff_resolved_at IS NULL"],
  ["use: a day written later takes the place of what is there", "examples/marks.ts", "${sql.json(days as never)}::jsonb || CASE jsonb_typeof(value->'used') WHEN 'object' THEN value->'used' ELSE '{}'::jsonb END ||", "CASE jsonb_typeof(value->'used') WHEN 'object' THEN value->'used' ELSE '{}'::jsonb END || ${sql.json(days as never)}::jsonb ||"],
  ["use: not noted before the clean-up", "lib/retention.ts", "  await noteUse(sql);\n", ""],
  ["use: not noted when a person takes over", "http/routes/inbox.ts", "await noteUse(sql, row.widget_id)", "await Promise.resolve()"],
  ["use: not noted when a visitor asks", "runs/handoff.ts", "await noteUse(sql, d.widgetId)", "await Promise.resolve()"],
  ["use: the first day noted is not read", "examples/marks.ts", "(${daysOfUse(sql)} UNION ALL ${noted(sql)}) x), false)", "(${daysOfUse(sql)}) x), false)"],
  ["use: the assistant of a used widget stays an example", "examples/marks.ts", "EXISTS (SELECT 1 FROM widgets w WHERE w.tenant_id = a.tenant_id AND w.assistant_id = a.id AND ${inUse(sql)}), NULL", "false, NULL"],
  ["use: its source stays an example", "examples/marks.ts", "s.id = ANY(a.source_ids) AND ${inUse(sql)}) AS used", "s.id = ANY(a.source_ids) AND false) AS used"],
  ["earlier: a widget handed to a person is taken", "examples/earlier.ts", "AND (${inUse(tx)}\n      OR EXISTS", "AND (false\n      OR EXISTS"],
  ["earlier: only the widget used is left out, not its assistant", "examples/earlier.ts", "SELECT ARRAY[w.id, a.id] || a.source_ids AS ids", "SELECT ARRAY[w.id] || a.source_ids AS ids"],
  ["steps: ended for one organization, ended for all", "examples/setup.ts", "WHERE key = ${ENDED} AND value ? ${tenantId}) AS ended", "WHERE key = ${ENDED} AND ${tenantId}::text <> '') AS ended"],
  ["an assistant with one source of theirs among others", "examples/marks.ts", "x.reads.every((id) => sources.has(id))", "(!x.reads.length || x.reads.some((id) => sources.has(id)))"],
  ["pages: beyond the most read, not told apart", "examples/marks.ts", "CASE WHEN count(*) > ${MOST_PAGES} THEN 'more' ELSE", "CASE WHEN count(*) > ${MOST_PAGES} THEN '' ELSE"],
  ["removal: the conversations are not held", "examples/setup.ts", "      await tx`SELECT 1 FROM conversations WHERE tenant_id = ${tenantId} AND widget_id = ANY(${ids}) ORDER BY id FOR UPDATE`;\n", ""],
  ["removal: past test runs not in the revision", "examples/setup.ts", "testRuns: tests!.n,", "testRuns: 0 * tests!.n,"],
  ["earlier: a page newer than the installer's assistant", "examples/earlier.ts", " AND a.id IS NOT NULL AND d.created_at <= a.created_at", ""],
  ["earlier: a source saved is taken", "examples/earlier.ts", "AND (s.revision = 0 OR (s.revision = 1 AND EXISTS (${translated(tx)})))", ""],
  ["earlier: a source closed to visitors is taken", "examples/earlier.ts", " AND s.access = '{public}'", ""],
  ["earlier: a widget made later on the first assistant", "examples/earlier.ts", 'const MOMENT = "1 minute"', 'const MOMENT = "1 year"'],
  ["earlier: a question replaced", "examples/earlier.ts", " AND c.question = ANY(${site.evals.map((x) => x.question)}::text[])", ""],
  ["figures: a failed source of the examples", "insights/overview.ts", " AND id <> ALL(${[...examples]}::text[]) ORDER BY name", " ORDER BY name"],
  ["figures: a message of no site is left out", "lib/siteFilter.ts", "${col} IS NULL OR ", ""],
  ["steps: visitors on a channel only do not count as use", "examples/setup.ts", "[...sites, ...channels].some((w) => w.used)", "sites.some((w) => w.used)"],
  ["steps: a channel switched off counts", "examples/setup.ts", "w.channel && w.on", "w.channel"],
  ["first run: pages written into a source of theirs", "lib/installation.ts", "AND id = ANY(${examples}) AND name", "AND (true OR id = ANY(${examples})) AND name"],
];
const run = (files) => spawnSync("npx", ["vitest", "run", ...files, "--reporter=dot"], { cwd: "apps/server", encoding: "utf8", timeout: 900_000 });
const base = run(["test/examples.test.ts"]);
console.log("MUT base", base.status, (base.stdout.match(/Tests .*/) ?? [""])[0]);
const until = Date.now() + 60_000 * Number(process.env.MUT_MINUTES ?? 90);
for (const [i, [name, f, from, to]] of [...M.entries()].slice(Number(process.env.MUT_FROM ?? 0))) {
  if (Date.now() > until) { console.log("MUT stopped before", i); break; }
  const file = S + f, text = readFileSync(file, "utf8");
  if (text.split(from).length !== 2) { console.log(`MUT NOT APPLIED ${name} (${text.split(from).length - 1})`); continue; }
  writeFileSync(file, text.replace(from, () => to));
  let r = run(["test/examples.test.ts"]), where = "examples";
  if (r.status === 0) { where = "examples, cli, roles, gallery, platform, capacity"; r = run(["test/cli.test.ts", "test/roles.test.ts", "test/gallery.test.ts", "test/installation.test.ts", "test/retentionBacklog.test.ts", "test/site-scope-figures.test.ts"]); }
  const failed = [...new Set([...(r.stdout + r.stderr).matchAll(/ FAIL +(.*)/g)].map((m) => m[1].slice(0, 150)))];
  console.log(`MUT ${i} ${r.status === 0 ? "SURVIVED" : "SEEN"} ${name} | ${where} | ${(r.stdout.match(/Tests .*/) ?? [""])[0]} | ${failed.slice(0, 2).join(" / ")}`);
  writeFileSync(file, text);
}
console.log("MUT end"); execSync("git diff --stat", { stdio: "inherit" });
