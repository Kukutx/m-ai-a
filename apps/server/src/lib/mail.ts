/**
 * E-mail for console accounts (set-password links, notices, alerts), over SMTP: what every provider and on-premises
 * relay speaks. SMTP_URL and MAIL_FROM are both set or both unset; unset, nothing is sent and the console
 * gives admins the links to hand over. Plain text only: no images, no tracking.
 *
 * Nothing is lost in silence: an e-mail the mail server refuses goes to a queue in the database (`mail_outbox`) and is
 * tried again with growing waits, by whichever server instance is free, also after a restart. It is given up only
 * after its last attempt, or once it would arrive too late to mean anything (a 30-minute link); either way it is
 * logged as an error, counted (`ga_mail_dropped_total`) and raised as an alert. The queue keeps the subject and the
 * text encrypted with the server's key (they may hold a set-password link) and deletes an e-mail once it is sent.
 */
import { createTransport } from "nodemailer";
import type { Logger } from "pino";
import type { Config } from "../config.js";
import type { Sql } from "../db/pool.js";
import { decrypt, encrypt } from "./crypto.js";
import { newId } from "./ids.js";
import { metrics } from "./metrics.js";
import { maskSecrets } from "./secrets.js";

type Tx = Sql | import("postgres").TransactionSql<{}>;

export interface MailMessage {
  to: string;
  subject: string;
  text: string;
}

export interface Mailer {
  /** Mail is set up on this server (SMTP_URL and MAIL_FROM). */
  readonly configured: boolean;
  /** Rejects when the server refuses the message. */
  send(m: MailMessage): Promise<void>;
}

/** Without SMTP_URL: nothing is sent. */
const NO_MAIL: Mailer = {
  configured: false,
  send: () => Promise.reject(new Error("mail is not set up on this server (SMTP_URL, MAIL_FROM)")),
};

export function createMailer(cfg: Pick<Config, "SMTP_URL" | "MAIL_FROM">): Mailer {
  if (!cfg.SMTP_URL || !cfg.MAIL_FROM) return NO_MAIL;
  // The address holds the password: it is never logged (nodemailer's own logger stays off).
  const transport = createTransport(cfg.SMTP_URL, { from: cfg.MAIL_FROM });
  return {
    configured: true,
    send: async (m) => {
      await transport.sendMail({ to: m.to, subject: m.subject, text: m.text });
    },
  };
}

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

/** Whether a refused e-mail of a kind is tried again, and for how long after it was written it is still worth sending. */
export interface MailPolicy {
  retry: boolean;
  validMs: number;
}

/**
 * By kind. A link is not sent once too little of its life is left to use it (auth/limits.ts LINK_SECONDS: an
 * invitation 72 hours, a reset 30 minutes). The e-mail to the office (runs/handoffMail.ts) mails its round again
 * itself when every address refused it, and its test reports what happened at once: neither is queued.
 */
export const MAIL_POLICY: Record<string, MailPolicy> = {
  invite: { retry: true, validMs: 71 * HOUR },
  reset: { retry: true, validMs: 25 * MINUTE },
  handoff: { retry: false, validMs: 0 },
  "handoff-test": { retry: false, validMs: 0 },
};
/** Notices (a password changed, a new passkey, an alert): a day. */
export const DEFAULT_MAIL_POLICY: MailPolicy = { retry: true, validMs: 24 * HOUR };
export const mailPolicy = (kind: string): MailPolicy => MAIL_POLICY[kind] ?? DEFAULT_MAIL_POLICY;

/** What a refusal says, short and without anything secret-shaped (a server may echo what it was sent). */
const reasonOf = (err: unknown): string => maskSecrets(String((err as Error)?.message ?? err)).replace(/\s+/g, " ").slice(0, 300);

export interface MailQueueOptions {
  /** Attempts in all, the first one included. */
  maxAttempts?: number;
  /** The wait after the first refusal; it doubles after each, up to maxDelayMs. */
  firstDelayMs?: number;
  maxDelayMs?: number;
  /** An e-mail taken for sending this long ago by an instance that never said how it went (it stopped) is taken again. */
  staleMs?: number;
}

/** 10 attempts over about 5 hours: 1, 2, 4, 8, 16, 32 minutes, then every hour. */
const DEFAULTS: Required<MailQueueOptions> = { maxAttempts: 10, firstDelayMs: MINUTE, maxDelayMs: HOUR, staleMs: 5 * MINUTE };

/** The wait before the next attempt, after `attempts` attempts were refused. */
export const retryDelay = (attempts: number, o: Pick<Required<MailQueueOptions>, "firstDelayMs" | "maxDelayMs"> = DEFAULTS): number =>
  Math.min(o.maxDelayMs, o.firstDelayMs * 2 ** Math.max(0, attempts - 1));

interface OutboxRow {
  id: string;
  tenant_id: string | null;
  kind: string;
  recipient: string;
  message: string | null;
  attempts: number;
  deliver_by: Date;
}

/** How a round ended for one e-mail. */
export type MailOutcome = "sent" | "retry" | "failed" | "expired";

export interface QueueOptions {
  /** The organization it is for: removed with it. Unset: the installation's own, or an older caller's. */
  tenantId?: string | null;
  /** Past this it is not sent. Default: written now plus its kind's validMs. */
  deliverBy?: Date;
}

/**
 * The queue of e-mails to send or try again. Every instance may run rounds: an e-mail is taken under a row lock
 * (SKIP LOCKED), so two never send the same one; one taken by an instance that stopped is taken again after staleMs.
 */
export class MailQueue {
  private readonly o: Required<MailQueueOptions>;
  private timer: NodeJS.Timeout | null = null;
  private running: Promise<unknown> | null = null;
  private again = false;

  constructor(
    readonly mailer: Mailer,
    readonly deps: { sql: Sql; key: Buffer; log: Pick<Logger, "warn" | "error" | "info"> },
    options: MailQueueOptions = {},
  ) {
    this.o = { ...DEFAULTS, ...options };
  }

  /**
   * Writes an e-mail into the queue, in the caller's transaction when given one: it is sent by the next round (this
   * instance's starts at once after the caller's commit when it calls kick()). Nothing is written without mail.
   */
  async enqueue(db: Tx, kind: string, m: MailMessage, opts: QueueOptions & { attempts?: number; nextAt?: Date; lastError?: string } = {}): Promise<string | null> {
    if (!this.mailer.configured) return null;
    const id = newId("eml");
    const deliverBy = opts.deliverBy ?? new Date(Date.now() + mailPolicy(kind).validMs);
    const message = encrypt(this.deps.key, JSON.stringify({ subject: m.subject, text: m.text }));
    await db`
      INSERT INTO mail_outbox (id, tenant_id, kind, recipient, message, attempts, next_at, deliver_by, last_error)
      VALUES (${id}, ${opts.tenantId ?? null}, ${kind}, ${m.to}, ${message}, ${opts.attempts ?? 0}, ${opts.nextAt ?? new Date()},
        ${deliverBy}, ${opts.lastError ?? null})`;
    return id;
  }

  /** Starts a round now (after a commit that queued e-mails), unless one runs: that one then goes on. */
  kick(): void {
    if (this.running) {
      this.again = true;
      return;
    }
    this.running = this.drain()
      .catch((err: unknown) => this.deps.log.warn({ err }, "e-mail queue round failed"))
      .finally(() => {
        this.running = null;
        if (this.again) {
          this.again = false;
          this.kick();
        }
      });
  }

  /** Rounds every `ms` until stop(). */
  start(ms: number): void {
    if (this.timer || !this.mailer.configured) return;
    this.timer = setInterval(() => this.kick(), ms);
    this.timer.unref();
    this.kick();
  }

  async stop(): Promise<void> {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    await this.running;
  }

  /**
   * One round: e-mails past their time are given up, then due ones are sent one by one, up to `limit`. Returns how
   * each ended.
   */
  async drain(limit = 50): Promise<MailOutcome[]> {
    const { sql } = this.deps;
    if (!this.mailer.configured) return [];
    // Taken by an instance that stopped before it said how the attempt went: due again (it may have gone; better
    // twice than never).
    await sql`
      UPDATE mail_outbox SET status = 'queued', locked_at = NULL
      WHERE status = 'sending' AND locked_at < now() - make_interval(secs => ${this.o.staleMs / 1000})`;
    const outcomes: MailOutcome[] = [];
    const late = await sql<{ id: string; kind: string; recipient: string; attempts: number; tenant_id: string | null }[]>`
      UPDATE mail_outbox SET status = 'expired', message = NULL, ended_at = now(), locked_at = NULL,
        last_error = coalesce(last_error, 'not sent in time')
      WHERE status = 'queued' AND deliver_by <= now()
      RETURNING id, kind, recipient, attempts, tenant_id`;
    for (const r of late) {
      this.dropped(r, "expired");
      outcomes.push("expired");
    }
    while (outcomes.length < limit + late.length) {
      const [row] = await sql<OutboxRow[]>`
        UPDATE mail_outbox SET status = 'sending', locked_at = now(), attempts = attempts + 1
        WHERE id = (SELECT id FROM mail_outbox WHERE status = 'queued' AND next_at <= now() ORDER BY next_at, id FOR UPDATE SKIP LOCKED LIMIT 1)
        RETURNING id, tenant_id, kind, recipient, message, attempts, deliver_by`;
      if (!row) break;
      outcomes.push(await this.attempt(row));
    }
    await this.measure().catch(() => {});
    return outcomes;
  }

  private async attempt(row: OutboxRow): Promise<MailOutcome> {
    const { sql } = this.deps;
    let m: { subject: string; text: string };
    try {
      m = JSON.parse(decrypt(this.deps.key, row.message ?? "")) as { subject: string; text: string };
    } catch {
      // Written under a SECRET_KEY this server no longer has: it cannot be read, so it cannot be sent.
      await sql`UPDATE mail_outbox SET status = 'failed', message = NULL, ended_at = now(), locked_at = NULL,
        last_error = 'its text cannot be read: it was queued under another SECRET_KEY' WHERE id = ${row.id} AND status = 'sending'`;
      this.dropped(row, "failed");
      return "failed";
    }
    try {
      await this.mailer.send({ to: row.recipient, subject: m.subject, text: m.text });
    } catch (err) {
      const reason = reasonOf(err);
      metrics.mailFailed.inc({ kind: row.kind });
      const next = new Date(Date.now() + retryDelay(row.attempts, this.o));
      const last = row.attempts >= this.o.maxAttempts;
      const tooLate = next >= row.deliver_by;
      if (last || tooLate) {
        const status = last ? "failed" : "expired";
        await sql`UPDATE mail_outbox SET status = ${status}, message = NULL, ended_at = now(), locked_at = NULL, last_error = ${reason}
          WHERE id = ${row.id} AND status = 'sending'`;
        this.dropped({ ...row, reason }, status);
        return status;
      }
      await sql`UPDATE mail_outbox SET status = 'queued', locked_at = NULL, next_at = ${next}, last_error = ${reason}
        WHERE id = ${row.id} AND status = 'sending'`;
      this.deps.log.warn({ kind: row.kind, attempt: row.attempts, next: next.toISOString(), err: reason }, "an e-mail could not be sent: it is tried again");
      return "retry";
    }
    // Sent: nothing of it is kept.
    await sql`DELETE FROM mail_outbox WHERE id = ${row.id}`;
    metrics.mailSent.inc({ kind: row.kind });
    return "sent";
  }

  private dropped(r: { id: string; kind: string; attempts: number; tenant_id: string | null; reason?: string }, reason: "failed" | "expired"): void {
    metrics.mailDropped.inc({ kind: r.kind, reason });
    // The address stays out of the log: the row keeps it, for whoever looks into it.
    this.deps.log.error({ mail: r.id, kind: r.kind, attempts: r.attempts, tenantId: r.tenant_id, err: r.reason }, reason === "expired" ? "an e-mail was not sent in time and was given up" : "an e-mail was refused at every attempt and was given up");
  }

  /** Sets the queue's gauges (e-mails waiting, the oldest one's wait). */
  async measure(): Promise<{ waiting: number; oldestSeconds: number }> {
    const [q] = await this.deps.sql<{ waiting: number; oldest: number }[]>`
      SELECT count(*)::int AS waiting, coalesce(extract(epoch FROM now() - min(created_at)), 0)::float8 AS oldest
      FROM mail_outbox WHERE status IN ('queued', 'sending')`;
    metrics.mailWaiting.set({}, q!.waiting);
    metrics.mailOldestWait.set({}, Math.round(q!.oldest));
    return { waiting: q!.waiting, oldestSeconds: q!.oldest };
  }

  /** E-mails given up more than `days` ago are deleted (what is left of them: kind, address, reason). */
  async purge(days = 30): Promise<number> {
    const r = await this.deps.sql`DELETE FROM mail_outbox WHERE status IN ('failed', 'expired') AND ended_at < now() - make_interval(days => ${days})`;
    return r.count;
  }
}

/** The queue of each mailer, once attached (main.ts); a mailer without one sends once, as before 1.0.55. */
const queues = new WeakMap<Mailer, MailQueue>();

export function attachMailQueue(queue: MailQueue): MailQueue {
  queues.set(queue.mailer, queue);
  return queue;
}

export const mailQueueOf = (mailer: Mailer): MailQueue | undefined => queues.get(mailer);

/** An error where the logger has the level, else a warning. */
const loud = (log: Pick<Logger, "warn"> & Partial<Pick<Logger, "error">>, obj: object, msg: string): void =>
  log.error ? log.error(obj, msg) : log.warn(obj, msg);

/**
 * Sends now and reports whether it worked; never throws. A refusal is logged without the message and counted
 * (`ga_mail_failed_total`); then, when the mailer has a queue and the kind is tried again (MAIL_POLICY), the e-mail
 * is queued and sent later, and this still answers false: not sent yet. A kind that is not tried again is left to
 * its caller (it says so, or tries again itself).
 */
export async function trySend(mailer: Mailer, log: Pick<Logger, "warn"> & Partial<Pick<Logger, "error">>, kind: string, m: MailMessage, opts: QueueOptions = {}): Promise<boolean> {
  if (!mailer.configured) return false;
  try {
    await mailer.send(m);
    metrics.mailSent.inc({ kind });
    return true;
  } catch (err) {
    const reason = reasonOf(err);
    metrics.mailFailed.inc({ kind });
    const policy = mailPolicy(kind);
    if (!policy.retry) {
      log.warn({ kind, err: reason }, "an e-mail could not be sent");
      return false;
    }
    const queue = queues.get(mailer);
    const nextAt = new Date(Date.now() + retryDelay(1));
    const deliverBy = opts.deliverBy ?? new Date(Date.now() + policy.validMs);
    if (queue && nextAt < deliverBy) {
      try {
        await queue.enqueue(queue.deps.sql, kind, m, { ...opts, deliverBy, attempts: 1, nextAt, lastError: reason });
        log.warn({ kind, err: reason }, "an e-mail could not be sent: it is queued and tried again");
        return false;
      } catch (qerr) {
        metrics.mailDropped.inc({ kind, reason: "failed" });
        loud(log, { kind, err: reason, queueErr: reasonOf(qerr) }, "an e-mail could not be sent, nor queued to be tried again");
        return false;
      }
    }
    metrics.mailDropped.inc({ kind, reason: queue ? "expired" : "failed" });
    loud(log, { kind, err: reason }, "an e-mail could not be sent and is not tried again");
    return false;
  }
}
