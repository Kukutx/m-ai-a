import postgres from "postgres";
import { withoutStatementLimit, type Sql } from "../db/pool.js";

/** The lock names of instances before 1.0.45, taken as well during a rolling update. */
const OLD_LOCK_PREFIX = "embed-assistant:"; // alias until 1.0.48

/**
 * Run a periodic task on one instance at a time. The instance that takes the task's advisory lock runs it; the others
 * skip this round. The lock is held on a connection of its own, outside the pool, opened for the task and closed after
 * it (which releases the lock, as the process dying does). `fn` gets that connection: statements run there commit one
 * by one, never wait for the pool (a pool of one connection keeps working), and have no statement limit, so a purge
 * after a long pause or a shorter retention period ends however many rows it has. Short work may use the pool instead.
 * Returns the task's result, or null when another instance is running it.
 */
export async function withMaintenanceLock<T>(sql: Sql, task: string, fn: (db: Sql) => Promise<T>): Promise<T | null> {
  const db = taskConnection(sql);
  try {
    // Session locks, held across the task's statements. Instances before 1.0.45 lock the old name: both are taken
    // during a rolling update (until 1.0.48). Transaction locks of other versions and these exclude each other.
    const [row] = await db<{ ok: boolean; old: boolean }[]>`
      SELECT pg_try_advisory_lock(hashtextextended(${`m-ai-a:${task}`}, 0)) AS ok,
        pg_try_advisory_lock(hashtextextended(${OLD_LOCK_PREFIX + task}, 0)) AS old`;
    if (!row?.ok || !row.old) return null;
    return await fn(db);
  } finally {
    // Released here, before the next round can ask (also one taken without the other); closing the connection would too.
    await db`SELECT pg_advisory_unlock_all()`.catch(() => {});
    await db.end({ timeout: 5 }).catch(() => {});
  }
}

/** One connection with the pool's settings but not its statement limit, closed after the task (the driver opens its LISTEN connection the same way). */
function taskConnection(sql: Sql): Sql {
  const options = {
    ...sql.options,
    max: 1,
    scheduler: false,
    idle_timeout: null,
    max_lifetime: null,
    fetch_types: false,
    no_subscribe: true,
    queue_timeout: 0,
    connection: withoutStatementLimit(sql),
  };
  return postgres(options as unknown as postgres.Options<{}>);
}
