/**
 * E-mail for console accounts (set-password links, notices), over SMTP: what every provider and on-premises
 * relay speaks. SMTP_URL and MAIL_FROM are both set or both unset; unset, nothing is sent and the console
 * gives admins the links to hand over. Plain text only: no images, no tracking.
 */
import { createTransport, type Transporter } from "nodemailer";
import type { Logger } from "pino";
import type { Config } from "../config.js";
import { metrics } from "./metrics.js";

export interface MailMessage {
  to: string;
  subject: string;
  text: string;
  /** The sender's name in place of MAIL_FROM's, with MAIL_FROM's address (a reply to a visitor in the organization's name, 1.0.55). */
  fromName?: string;
  /** Where the recipient's answer goes (the office's public address), when not to MAIL_FROM. */
  replyTo?: string;
}

/** The address of a From value («Name <address>», or a bare address). */
export const fromAddress = (from: string): string => (/<([^<>]+)>\s*$/.exec(from)?.[1] ?? from).trim();

/** A sender's name on one line (nodemailer quotes it as needed). */
export const senderName = (name: string): string => name.replace(/[\p{Cc}\p{Zl}\p{Zp}]+/gu, " ").replace(/\s+/g, " ").trim().slice(0, 120);

export interface Mailer {
  /** Mail is set up on this server (SMTP_URL and MAIL_FROM). */
  readonly configured: boolean;
  /** Rejects when the server refuses the message, or does not confirm it within SEND_DEADLINE_MS (see mailOutcome). */
  send(m: MailMessage): Promise<void>;
}

/**
 * What a failed send means: `refused` when the mail server surely did not take the message (it answered with a refusal, or
 * it was never reached or signed in to), else `uncertain` (a timeout or a lost connection: it may have taken it).
 */
export function mailOutcome(err: unknown): "refused" | "uncertain" {
  const e = (err ?? {}) as { responseCode?: unknown; code?: unknown; syscall?: unknown; timeoutType?: unknown };
  if (typeof e.responseCode === "number" && e.responseCode >= 400) return "refused";
  if (typeof e.code === "string" && ["EDNS", "EAUTH", "ENOAUTH", "EENVELOPE", "ECONFIG", "EREQUIRETLS", "ETLS"].includes(e.code)) return "refused";
  if (e.syscall === "connect" || e.syscall === "getaddrinfo") return "refused";
  if (e.timeoutType === "CONNECT_TIMEOUT" || e.timeoutType === "GREETING_TIMEOUT") return "refused";
  return "uncertain";
}

/** Without SMTP_URL: nothing is sent. */
const NO_MAIL: Mailer = {
  configured: false,
  send: () => Promise.reject(new Error("mail is not set up on this server (SMTP_URL, MAIL_FROM)")),
};

/** How long a mail server may take for each step (nodemailer's defaults are minutes). */
export const SMTP_TIMEOUTS = { connectionTimeout: 15_000, greetingTimeout: 15_000, socketTimeout: 30_000 } as const;
/** How long one send may take in all: past it the send is given up on, its outcome uncertain (a reply by e-mail waits for it). */
export const SEND_DEADLINE_MS = 45_000;

/**
 * `transport`: for tests (nodemailer's stream transport); by default SMTP to SMTP_URL, made with `opts.createTransport`
 * (tests check the timeouts reach it). `opts.deadlineMs`: SEND_DEADLINE_MS by default.
 */
export function createMailer(
  cfg: Pick<Config, "SMTP_URL" | "MAIL_FROM">,
  transport?: Pick<Transporter, "sendMail">,
  opts: { createTransport?: (o: Record<string, unknown>) => Pick<Transporter, "sendMail">; deadlineMs?: number } = {},
): Mailer {
  if (!cfg.SMTP_URL || !cfg.MAIL_FROM) return NO_MAIL;
  const mailFrom = cfg.MAIL_FROM;
  // The address holds the password: it is never logged (nodemailer's own logger stays off).
  const smtp = transport ?? (opts.createTransport ?? createTransport)({ url: cfg.SMTP_URL, ...SMTP_TIMEOUTS });
  const address = fromAddress(mailFrom);
  const deadline = opts.deadlineMs ?? SEND_DEADLINE_MS;
  return {
    configured: true,
    send: async (m) => {
      const name = m.fromName ? senderName(m.fromName) : "";
      let timer: ReturnType<typeof setTimeout> | undefined;
      const late = new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(Object.assign(new Error("the mail server did not answer in time"), { code: "EDEADLINE" })), deadline);
      });
      try {
        await Promise.race([
          smtp.sendMail({
            to: m.to,
            subject: m.subject,
            text: m.text,
            from: name ? { name, address } : mailFrom,
            ...(m.replyTo ? { replyTo: m.replyTo } : {}),
          }),
          late,
        ]);
      } finally {
        clearTimeout(timer);
      }
    },
  };
}

/**
 * Sends and reports whether it worked; a failure is logged (without the message) and counted
 * (`ga_mail_failed_total`), never thrown.
 */
export async function trySend(mailer: Mailer, log: Pick<Logger, "warn">, kind: string, m: MailMessage): Promise<boolean> {
  if (!mailer.configured) return false;
  try {
    await mailer.send(m);
    return true;
  } catch (err) {
    metrics.mailFailed.inc({ kind });
    log.warn({ kind, err: (err as Error).message?.slice(0, 300) }, "an e-mail could not be sent");
    return false;
  }
}
