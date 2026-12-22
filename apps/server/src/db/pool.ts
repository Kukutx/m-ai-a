import postgres from "postgres";

export type Sql = postgres.Sql<{}>;

/** Time limits of a pool; 0 or unset: none. */
export interface PoolLimits {
  /** How long one statement may run on the server (PostgreSQL's statement_timeout), in ms. */
  statementTimeoutMs?: number;
}

export function createSql(url: string, max: number, limits: PoolLimits = {}): Sql {
  // The driver reads a missing or other address as the local PostgreSQL (127.0.0.1:5432): never connect there by mistake.
  if (typeof url !== "string" || !/^postgres(ql)?:\/\//i.test(url.trim())) throw new Error("createSql needs a postgres:// or postgresql:// address");
  const statementMs = limits.statementTimeoutMs ?? 0;
  return postgres(url, {
    max,
    idle_timeout: 30,
    connect_timeout: 10,
    // No queue_timeout: a query refused in the middle of a piece of work would leave it half done (see connectionFree).
    onnotice: () => {},
    // Keep timestamps as Date objects; JSON columns parsed automatically.
    transform: { undefined: null },
    // Type parameters on the client as v3 did (Date as timestamptz, arrays by element).
    infer: true,
    connection: {
      // Servers before 1.0.45 kept the driver's default name, "postgres.js": see ops/rotateSecrets.ts, olderServers.
      application_name: process.env.PGAPPNAME || "m-ai-a",
      // Sent when the connection opens, so it holds on every connection, also one opened again. None when 0.
      ...(statementMs > 0 ? { statement_timeout: statementMs } : {}),
    },
  });
}

/** The connection parameters of a pool without its statement limit: the server's own default applies. */
export function withoutStatementLimit(sql: Sql): Sql["options"]["connection"] {
  const { statement_timeout: _limit, ...rest } = sql.options.connection;
  return rest;
}

/** Lifts the pool's statement limit until this transaction ends, for work that takes longer the more there is (a large deletion). */
export async function liftStatementLimit(tx: Sql | postgres.TransactionSql<{}>): Promise<void> {
  await tx`SET LOCAL statement_timeout = 0`;
}

/** Whether PostgreSQL stopped a statement at its time limit. */
export function statementStopped(err: unknown): boolean {
  // 57014 is also a cancel asked for by hand; this server asks for none on its pool.
  return (err as { code?: unknown } | null | undefined)?.code === "57014";
}

/**
 * Whether the pool has room for one more request, waited for at most `ms` (0: as long as it takes): at once while it can
 * take a query or open a connection, otherwise when a connection is free. Only this wait, before a request does
 * anything, has a limit. Work under way (a request past this point, a job, an alert, an e-mail and what is written once
 * it left) waits for its connection as long as it takes: refused halfway, it would be lost or done twice.
 */
export async function connectionFree(sql: Sql, ms: number): Promise<boolean> {
  const { leased, waiting } = sql.stats;
  if (ms <= 0 || (waiting === 0 && leased < sql.options.max)) return true;
  const limit = AbortSignal.timeout(ms);
  try {
    (await sql.reserve().signal(limit)).release();
    return true;
  } catch {
    // A database that cannot be reached: the request's own query says so.
    return !limit.aborted;
  }
}

/** A connection of its own that tells whether the database answers in time, for /readyz. */
export interface DatabaseProbe {
  /** True when the database answered `SELECT 1` within the probe's time limit. */
  ready(): Promise<boolean>;
  close(): Promise<void>;
}

/**
 * One connection apart from the pool, opened at the first check, with the pool's address: a check never waits behind
 * the pool's queries. It answers within `ms` in any case: a database slower than that, or unreachable, is not ready.
 */
export function databaseProbe(sql: Sql, ms: number): DatabaseProbe {
  let probe: Sql | null = null;
  const seconds = ms / 1000;
  const open = () =>
    (probe ??= postgres({
      ...sql.options,
      max: 1,
      scheduler: false,
      idle_timeout: 60,
      max_lifetime: null,
      fetch_types: false,
      no_subscribe: true,
      // A check never keeps the process alive.
      unref_sockets: true,
      // A check waits for the one before, a query that hangs is cancelled (its connection closed when that gets no
      // answer), and the server stops one itself, all within the limit.
      queue_timeout: seconds,
      query_timeout: seconds,
      // The server's own limit only where the pool sends one: the server, or a pooler in front, takes it.
      connection: "statement_timeout" in sql.options.connection ? { ...sql.options.connection, statement_timeout: Math.max(1, Math.round(ms)) } : sql.options.connection,
    } as unknown as postgres.Options<{}>));
  return {
    async ready() {
      let timer: ReturnType<typeof setTimeout> | undefined;
      const late = new Promise<false>((r) => (timer = setTimeout(() => r(false), ms)));
      try {
        const check = open()`SELECT 1`.then(
          () => true,
          () => false,
        );
        return await Promise.race([check, late]);
      } finally {
        clearTimeout(timer);
      }
    },
    async close() {
      const p = probe;
      probe = null;
      await p?.end({ timeout: 1 }).catch(() => {});
    },
  };
}
