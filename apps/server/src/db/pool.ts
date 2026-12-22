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

/** A busy pool counts as working for twice as long as its last answer took, and this much longer (ms). */
const MARGIN_MS = 100;
/** An answer within this part of what a request may wait is no slow one: a request makes a few queries one after another. */
const PART = 1 / 4;
/** How long an answer is waited for before another question goes to another of the pool's connections. */
const ASK_AGAIN_MS = 250;

/**
 * Lets requests into a pool while it works, and has them wait, first come first served, when it does not answer. The
 * pool's counts do not say so: the driver sends plain queries one behind another on busy connections, so a pool full of
 * slow queries has none waiting (postgres 4.2). So a busy pool is asked: one short query, which goes the way a request's
 * own would and takes as long. While the answers come in good time for the request's limit, also from a database far away
 * or behind ordinary queries, every request starts at once; a slow answer lets in as many of those who wait as the pool
 * has connections. (A connection reserved instead would hold back every query behind it.)
 */
class Door {
  private readonly waiting = new Set<() => void>();
  private asked = 0;
  private wellUntil = -Infinity;
  private askAt = -Infinity;
  private again: ReturnType<typeof setInterval> | undefined;

  constructor(private readonly sql: Sql) {}

  /** A connection has nothing to do, another can be opened, or the busy ones answer in good time for a wait of `ms`. */
  open(ms: number): boolean {
    const { connections, opening, idle } = this.sql.stats;
    if (idle > 0 || connections + opening < this.sql.options.max) return true;
    const now = performance.now();
    // Asked again before the answer is too old, so that nobody waits for the next one while all is well.
    if (now > this.askAt && this.asked === 0) this.ask(ms);
    return now < this.wellUntil;
  }

  /** Whether the pool took one more within `ms`. */
  wait(ms: number): Promise<boolean> {
    return new Promise((resolve) => {
      const done = (room: boolean) => {
        clearTimeout(late);
        this.waiting.delete(enter);
        if (this.waiting.size === 0) {
          clearInterval(this.again);
          this.again = undefined;
        }
        resolve(room);
      };
      const enter = () => done(true);
      const late = setTimeout(() => done(false), ms);
      this.waiting.add(enter);
      this.again ??= setInterval(() => (this.open(ms) ? this.letIn(Infinity) : this.ask(ms)), ASK_AGAIN_MS);
    });
  }

  private letIn(count: number): void {
    for (const enter of [...this.waiting].slice(0, count)) enter();
  }

  /** At most one unanswered question a connection: more would say nothing new. */
  private ask(ms: number): void {
    if (this.asked >= this.sql.options.max) return;
    this.asked++;
    const from = performance.now();
    const answered = () => {
      const now = performance.now();
      const took = now - from;
      const well = took < ms * PART;
      if (well) [this.askAt, this.wellUntil] = [now + MARGIN_MS / 2, now + 2 * took + MARGIN_MS];
      this.asked--;
      this.letIn(well ? Infinity : this.sql.options.max);
      if (this.waiting.size > 0 && this.asked === 0) this.ask(ms);
    };
    this.sql`SELECT 1`.then(answered, () => {
      // A database that cannot be reached: each request's own query says so.
      this.asked--;
      this.letIn(Infinity);
    });
  }
}

const doors = new WeakMap<Sql, Door>();

/**
 * Whether the pool takes one more request within `ms` (0: as long as it takes): at once while a connection has nothing
 * to do, another can be opened or the busy ones answer in good time, otherwise once they do again. Only this wait, before a
 * request does anything, has a limit. Work under way (a request past this point, a job, an alert, an e-mail and what is
 * written once it left) waits for its connection as long as it takes: refused halfway, it would be lost or done twice.
 */
export async function connectionFree(sql: Sql, ms: number): Promise<boolean> {
  if (ms <= 0) return true;
  let door = doors.get(sql);
  if (!door) doors.set(sql, (door = new Door(sql)));
  return door.open(ms) || door.wait(ms);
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
