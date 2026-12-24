/**
 * Names the actions and the approved MCP tools whose parameters this version cannot read, so does not call. It only
 * reads the database: run it from the new version's image before an upgrade.
 *
 *   node dist/cli/checkTools.js
 */
import { loadConfigOrExit } from "../config.js";
import { createSql } from "../db/pool.js";
import { unreadTools } from "../ops/unreadTools.js";

const sql = createSql(loadConfigOrExit().DATABASE_URL, 1);
try {
  const found = await unreadTools(sql);
  for (const t of found) console.log(`${t.kind === "action" ? "action" : "MCP tool"} ${t.tool} (${t.id}, organization ${t.tenantId}): ${t.unread === "time" ? "reading its parameters takes too long" : `cannot read ${t.unread} in its parameters`}`);
  console.log(found.length ? "These tools are not called until their parameters are corrected." : "Every tool's parameters can be read.");
} finally {
  await sql.end({ timeout: 5 });
}
