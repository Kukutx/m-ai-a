// Reads every script of dist/ as the oldest supported browsers do (compat.mjs: Chrome 90, Firefox 90, Safari 15) and
// fails on anything newer: syntax they cannot parse (a regular expression with lookbehind, say) stops the whole file
// there, and a built-in they lack throws where it is used. The build checks the same before it ends; CI runs this on
// the files as they are shipped. Another folder can be given: node check-bundles.mjs <folder>.
import { join } from "node:path";
import { TARGETS, shippedProblems, shippedScripts } from "./compat.mjs";

const dir = process.argv[2] ?? join(import.meta.dirname, "dist");
const names = shippedScripts(dir).map(([name]) => name);
const problems = shippedProblems(dir);
for (const p of problems) console.error(`widget: ${p}`);
if (problems.length) process.exit(1);
console.log(`widget: ${names.length} scripts parsed for ${TARGETS.join(", ")}, nothing newer in them: ${names.join(", ")}`);
