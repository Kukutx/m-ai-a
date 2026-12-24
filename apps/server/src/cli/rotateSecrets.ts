/**
 * Re-encrypt stored secrets with the current SECRET_KEY.
 *
 *   SECRET_KEY=<new> SECRET_KEY_PREVIOUS=<old> node dist/cli/rotateSecrets.js [--dry-run]
 */
import { parseArgs } from "node:util";
import { loadConfigOrExit } from "../config.js";
import { createSql } from "../db/pool.js";
import { debugLevel, exitOnDatabaseProblem, refuseBefore1045 } from "../db/startup.js";
import { deriveKey, keyring } from "../lib/crypto.js";
import { erasuresKept } from "../channels/erasure.js";
import { previousKeyAdvice, rotateSecrets } from "../ops/rotateSecrets.js";
import { commandName } from "./command.js";

const cmd = commandName("rotate-secrets");
const usage = [
  `${cmd}            re-encrypt the stored secrets with SECRET_KEY`,
  `${cmd} --dry-run  only count what would be re-encrypted`,
].join("\n");
// The options are read before anything else: a mistyped one, or a look at the usage, changes nothing.
let options: { "dry-run"?: boolean; help?: boolean };
try {
  ({ values: options } = parseArgs({
    args: process.argv.slice(2),
    options: { "dry-run": { type: "boolean" }, help: { type: "boolean", short: "h" } },
  }));
} catch (err) {
  console.error(`${(err as Error).message}. Nothing was changed.\n${usage}`);
  process.exit(2);
}
if (options.help) {
  console.log(usage);
  process.exit(0);
}
const dryRun = options["dry-run"] === true;
const cfg = loadConfigOrExit();
const sql = createSql(cfg.DATABASE_URL, 1);
const key = keyring(
  deriveKey(cfg.SECRET_KEY, "widget-secret-encryption"),
  cfg.SECRET_KEY_PREVIOUS.map((k) => deriveKey(k, "widget-secret-encryption")),
);
try {
  // A database of before 1.0.45 is refused as the server does, before anything is read or changed.
  await refuseBefore1045(sql).catch((err: unknown) => exitOnDatabaseProblem(err, debugLevel(cfg.LOG_LEVEL)));
  const report = await rotateSecrets(sql, key, { dryRun });
  for (const r of report) {
    // Operator alerts (1.0.55): a value no key reads is not an error (the computer registers again on its own).
    const lost = r.remade ? "not readable (made again when needed)" : "UNREADABLE with the configured keys";
    console.log(`${r.table}.${r.column}: ${r.total} stored, ${r.rotated} ${dryRun ? "to re-encrypt" : "re-encrypted"}${r.unreadable ? `, ${r.unreadable} ${lost}` : ""}`);
  }
  const unreadable = report.reduce((n, r) => n + (r.remade ? 0 : r.unreadable), 0);
  if (unreadable) {
    console.error("Some values could not be decrypted: add the key that wrote them to SECRET_KEY_PREVIOUS and run again. Those last saved before 1.0.45 are read by 1.0.58 and earlier only: go back to 1.0.58 and run this there.");
    process.exitCode = 2;
  } else if (!dryRun) {
    console.log(`Done. Every stored secret now uses SECRET_KEY. ${previousKeyAdvice(await erasuresKept(sql))}`);
  }
} finally {
  await sql.end({ timeout: 5 });
}
