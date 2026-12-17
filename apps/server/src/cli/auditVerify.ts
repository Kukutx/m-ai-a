/**
 * Checks that the audit log was not changed: each organization's chain of entries, from where it starts (or where
 * retention last removed entries) to its newest entry. Reads only.
 *
 *   node dist/cli/auditVerify.js [--tenant <id>] [--json]
 *
 * Exit code 0 when every chain holds, 1 when one does not (the first entry where it breaks is named), 2 for a usage error.
 */
import { parseArgs } from "node:util";
import { loadConfigOrExit } from "../config.js";
import { createSql } from "../db/pool.js";
import { chainTenants, describeReport, verifyChain } from "../lib/auditChain.js";
import { commandName } from "./command.js";

const cmd = commandName("audit-verify");
const usage = [
  `${cmd}                  check every organization's audit log`,
  `${cmd} --tenant <id>    check one organization's`,
  `${cmd} --json           one JSON object per organization, for a script`,
].join("\n");
let options: { tenant?: string; json?: boolean; help?: boolean };
try {
  ({ values: options } = parseArgs({
    args: process.argv.slice(2).filter((a) => a !== "--"),
    options: { tenant: { type: "string" }, json: { type: "boolean" }, help: { type: "boolean", short: "h" } },
  }));
} catch (err) {
  console.error(`${(err as Error).message}.\n${usage}`);
  process.exit(2);
}
if (options.help) {
  console.log(usage);
  process.exit(0);
}

const cfg = loadConfigOrExit();
const sql = createSql(cfg.DATABASE_URL, 1);
try {
  const all = await chainTenants(sql);
  const tenants = options.tenant ? all.filter((t) => t.id === options.tenant) : all;
  if (options.tenant && !tenants.length) {
    console.error(`No audit log for organization ${options.tenant}.`);
    process.exitCode = 2;
  }
  let broken = 0;
  for (const t of tenants) {
    const r = await verifyChain(sql, t.id);
    if (r.problem) broken++;
    console.log(options.json ? JSON.stringify({ ...r, name: t.name }) : describeReport(r, t.name));
  }
  if (!options.json && tenants.length) {
    console.log(broken ? `${broken} of ${tenants.length} audit logs do not hold.` : `Every audit log holds (${tenants.length}). Keep the newest hashes elsewhere to tell a rewritten log later.`);
  }
  if (broken) process.exitCode = 1;
} finally {
  await sql.end({ timeout: 5 });
}
