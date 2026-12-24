// Breaks one rule at a time and says whether a test of the branch that ran fails.
import { execSync, spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
const S = "apps/server/src/";
const M = [
  ["account: somebody disabled counts", "examples/setup.ts", "AND NOT u.disabled AND u.role IN ('owner', 'admin')", "AND u.role IN ('owner', 'admin')"],
  ["website: every site (*) counts as a site", "examples/setup.ts", ' || o === "*";', ";"],
  ["removal: the source of an example that stays goes", "examples/setup.ts", "a.source_ids.includes(x.id) && stays(a.id)", "a.source_ids.includes(x.id) && !examples.ids.has(a.id)"],
  ["mark: another organization's list is added to, not replaced", "examples/marks.ts", "CASE WHEN instance_settings.value->>'tenantId' = ${tenantId}\n", "CASE WHEN true OR instance_settings.value->>'tenantId' = ${tenantId}\n"],
  ["earlier: the provider's own organization is looked at", "examples/earlier.ts", "FROM tenants WHERE kind = 'customer' ORDER BY", "FROM tenants ORDER BY"],
  ["earlier: a first widget saved since is taken", "examples/earlier.ts", "AND (w.updated_at = w.created_at OR EXISTS", "AND (true OR EXISTS"],
  ["earlier: a source described is taken", "examples/earlier.ts", " AND s.description IS NULL", ""],
  ["earlier: a gallery widget saved since is taken", "examples/earlier.ts", "AND w.name = ${widgetName(site)} AND w.updated_at = w.created_at", "AND w.name = ${widgetName(site)}"],
  ["seed: an assistant whose texts were given is an example", "cli/seed.ts", "...(opts.textsGiven ? [] : [assistant.id])", "assistant.id"],
  ["team: a webhook switched off counts", "examples/setup.ts", " AND h.enabled AND", " AND"],
  ["team: an office address without a mail server counts", "examples/setup.ts", "${d.mail}::boolean", "(${d.mail}::boolean OR true)"],
  ["model: the quotes-only mode counts", "http/routes/setup.ts", ' && d.model !== "extractive"', ""],
  ["removal: the widgets stay in the server's memory", "http/routes/setup.ts", 'for (const x of removed) if (x.kind === "widget") widgets.invalidate(x.id);', "void widgets;"],
  ["keep: another organization decides", "examples/marks.ts", "WHERE key = ${KEY} AND value->>'tenantId' = ${tenantId} RETURNING key", "WHERE key = ${KEY} AND ${tenantId} <> '' RETURNING key"],
  ["privacy: a limited person is sent to another's site", "examples/setup.ts", "unlinked.find((w) => !o.sites || o.sites.includes(w.id))", "unlinked[0]"],
  ["gallery: a site that failed half way is not recorded", "templates/gallery.ts", "if (created.length) await markExamples", "if (created.length > 3) await markExamples"],
];
const run = (files) => spawnSync("npx", ["vitest", "run", ...files, "--reporter=dot"], { cwd: "apps/server", encoding: "utf8", timeout: 900_000 });
const base = run(["test/examples.test.ts"]);
console.log("MUT base", base.status, (base.stdout.match(/Tests .*/) ?? [""])[0]);
for (const [name, f, from, to] of M) {
  const file = S + f, text = readFileSync(file, "utf8");
  if (text.split(from).length !== 2) { console.log(`MUT NOT APPLIED ${name} (${text.split(from).length - 1})`); continue; }
  writeFileSync(file, text.replace(from, () => to));
  let r = run(["test/examples.test.ts"]), where = "examples";
  if (r.status === 0) { where = "examples, cli, roles, gallery, platform, capacity"; r = run(["test/cli.test.ts", "test/roles.test.ts", "test/gallery.test.ts", "test/capacity.test.ts", "test/platform"]); }
  const failed = [...new Set([...(r.stdout + r.stderr).matchAll(/ FAIL +(.*)/g)].map((m) => m[1].slice(0, 150)))];
  console.log(`MUT ${r.status === 0 ? "SURVIVED" : "SEEN"} ${name} | ${where} | ${(r.stdout.match(/Tests .*/) ?? [""])[0]} | ${failed.slice(0, 2).join(" / ")}`);
  writeFileSync(file, text);
}
execSync("git diff --stat", { stdio: "inherit" });
