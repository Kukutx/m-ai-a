import type { Sql } from "../../src/db/pool.js";

/**
 * Puts a finished job back to `status`, which no query of the server does and the database refuses (migration 107: a
 * final state never turns back). For a test that needs the row so: its triggers are off, in this transaction only.
 */
export async function putJobBack(sql: Sql, id: string, status: "queued" | "running"): Promise<void> {
  await sql.begin(async (tx) => {
    await tx`SET LOCAL session_replication_role = replica`;
    await tx`UPDATE jobs SET status = ${status} WHERE id = ${id}`;
  });
}
