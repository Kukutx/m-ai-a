// Breaks one rule at a time and says whether a test of the branch that ran fails.
import { execSync, spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
const S = "apps/server/src/";
const M = [
  ["use: a conversation handed over and closed is not use", "examples/marks.ts", "c.handoff_at IS NOT NULL", "c.handoff_at IS NOT NULL AND c.handoff_resolved_at IS NULL"],
  ["earlier: the first widget too is taken whatever its age", "examples/earlier.ts", "OR (NOT w.id = ANY(${sites}::text[]) AND", "OR (false AND"],
  ["earlier: the example sites are doubted for their age", "examples/earlier.ts", "NOT w.id = ANY(${sites}::text[]) AND", ""],
  ["earlier: the questions of an earlier version are not known", "lib/installation.ts", "[seed.suggestions, ...earlierSeedSuggestions]", "[seed.suggestions]"],
  ["use: the first day is not asked for", "examples/marks.ts", "open, { day: true })", "open)"],
  ["first run: the pages wait for the model as long as it takes", "lib/installation.ts", "model.embed(texts, late)", "model.embed(texts)"],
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
