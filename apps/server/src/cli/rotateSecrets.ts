/**
 * Re-encrypt stored secrets with the current SECRET_KEY, each bound to its place.
 *
 *   SECRET_KEY=<new> SECRET_KEY_PREVIOUS=<old> node dist/cli/rotateSecrets.js [--dry-run]
 *
 * Going back to an earlier version: once no server of this version runs, write the stored secrets in the format
 * earlier versions read (a server of this version started again moves them forward):
 *
 *   node dist/cli/rotateSecrets.js --unbind            (1.0.45 and later)
 *   node dist/cli/rotateSecrets.js --before-1.0.45     (earlier versions: also under the salt they read)
 */
import { parseArgs } from "node:util";
import { loadConfigOrExit } from "../config.js";
import { createSql } from "../db/pool.js";
import { deriveKey, keyring } from "../lib/crypto.js";
import { rotateSecrets, unbindStoredSecrets } from "../ops/rotateSecrets.js";
import { commandName } from "./command.js";

const cmd = commandName("rotate-secrets");
const usage = [
  `${cmd}                  re-encrypt the stored secrets with SECRET_KEY`,
  `${cmd} --dry-run        only count what would be re-encrypted`,
  `${cmd} --unbind         write them as versions before this one read them (no server of this version running)`,
  `${cmd} --before-1.0.45  the same for a version before 1.0.45`,
].join("\n");
// The options are read before anything else: a mistyped one, or a look at the usage, changes nothing.
let options: { "dry-run"?: boolean; unbind?: boolean; "before-1.0.45"?: boolean; help?: boolean };
try {
  ({ values: options } = parseArgs({
    args: process.argv.slice(2),
    options: { "dry-run": { type: "boolean" }, unbind: { type: "boolean" }, "before-1.0.45": { type: "boolean" }, help: { type: "boolean", short: "h" } },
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
const beforeSalt = options["before-1.0.45"] === true;
const back = beforeSalt || options.unbind === true;
if (dryRun && back) {
  console.error(`--${beforeSalt ? "before-1.0.45" : "unbind"} has no dry run`);
  process.exit(2);
}
const cfg = loadConfigOrExit();
const sql = createSql(cfg.DATABASE_URL, 1);
const key = keyring(
  deriveKey(cfg.SECRET_KEY, "widget-secret-encryption"),
  cfg.SECRET_KEY_PREVIOUS.map((k) => deriveKey(k, "widget-secret-encryption")),
);
try {
  if (back) {
    const moves = await unbindStoredSecrets(sql, key, { oldSalt: beforeSalt });
    for (const m of moves) console.log(`${m.table}.${m.column}: ${m.moved} moved back${m.unreadable ? `, ${m.unreadable} UNREADABLE with the configured keys` : ""}`);
    console.log(`Done. ${beforeSalt ? "Versions before 1.0.45" : "Earlier versions"} read the stored secrets again: start one now.`);
  } else {
    const report = await rotateSecrets(sql, key, { dryRun });
    for (const r of report) {
      console.log(`${r.table}.${r.column}: ${r.total} stored, ${r.rotated} ${dryRun ? "to re-encrypt" : "re-encrypted"}${r.unreadable ? `, ${r.unreadable} UNREADABLE with the configured keys` : ""}`);
    }
    const unreadable = report.reduce((n, r) => n + r.unreadable, 0);
    if (unreadable) {
      console.error("Some values could not be decrypted: add the key that wrote them to SECRET_KEY_PREVIOUS and run again.");
      process.exitCode = 2;
    } else if (!dryRun) {
      console.log("Done. Every stored secret now uses SECRET_KEY. Remove SECRET_KEY_PREVIOUS once sessions signed with it have expired.");
    }
  }
} finally {
  await sql.end({ timeout: 5 });
}
