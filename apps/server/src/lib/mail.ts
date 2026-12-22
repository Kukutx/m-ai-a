/**
 * E-mail for console accounts (set-password links, notices), over SMTP: what every provider and on-premises
 * relay speaks. SMTP_URL and MAIL_FROM are both set or both unset; unset, nothing is sent and the console
 * gives admins the links to hand over. Plain text only: no images, no tracking.
 */
import { createTransport } from "nodemailer";
import type { Logger } from "pino";
import type { Config } from "../config.js";
import { metrics } from "./metrics.js";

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

/**
 * Sends and reports whether it worked; a failure is logged (without the message) and counted
 * (`ga_mail_failed_total`), never thrown.
 */
export async function trySend(mailer: Mailer, log: Pick<Logger, "warn">, kind: string, m: MailMessage): Promise<boolean> {
  return (await sendOrError(mailer, log, kind, m)) === null;
}

/** As trySend, with the reason when it did not work: null when sent, else the error (see recipientRefused). */
export async function sendOrError(mailer: Mailer, log: Pick<Logger, "warn">, kind: string, m: MailMessage): Promise<unknown> {
  if (!mailer.configured) return new Error("mail is not set up on this server");
  try {
    await mailer.send(m);
    return null;
  } catch (err) {
    metrics.mailFailed.inc({ kind });
    log.warn({ kind, err: (err as Error)?.message?.slice(0, 300) }, "an e-mail could not be sent");
    return err ?? new Error("the e-mail could not be sent");
  }
}

/**
 * Whether a send failed because the mail server refused this address (its RCPT TO, other than "421 closing", an
 * address it cannot take, or a 5xx naming the address after the message), not because the server failed (cannot be
 * reached, times out, refuses the sign-in or the sender, is busy). Error shapes as nodemailer gives them.
 */
export function recipientRefused(err: unknown, to: string): boolean {
  const e = (err ?? {}) as { code?: unknown; command?: unknown; responseCode?: unknown; response?: unknown; message?: unknown };
  const code = typeof e.responseCode === "number" ? e.responseCode : 0;
  if (e.code === "EENVELOPE" && e.command === "RCPT TO") return code !== 421;
  if (e.code === "EENVELOPE" && e.command === "API") return typeof e.message === "string" && e.message.startsWith("Invalid recipient");
  return code >= 500 && typeof e.response === "string" && e.response.toLowerCase().includes(to.toLowerCase());
}
