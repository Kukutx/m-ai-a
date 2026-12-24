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

/** The name of a From value («Name <address>»), without its quotes; "" for a bare address. */
const fromName = (from: string): string => {
  const name = (/^(.*)<[^<>]+>\s*$/s.exec(from)?.[1] ?? "").trim();
  return /^".*"$/s.test(name) ? name.slice(1, -1).replace(/\\(.)/gs, "$1") : name;
};

/** A sender's name on one line (nodemailer quotes it as needed). */
export const senderName = (name: string): string => name.replace(/[\p{Cc}\p{Zl}\p{Zp}]+/gu, " ").replace(/\s+/g, " ").trim().slice(0, 120);

export interface Mailer {
  /** Mail is set up on this server (SMTP_URL and MAIL_FROM). */
  readonly configured: boolean;
  /** Rejects when the server refuses the message, or does not confirm it within SEND_DEADLINE_MS (see mailOutcome). */
  send(m: MailMessage): Promise<void>;
  /** Whether the mail server answers and takes the sign-in, as last seen (1.0.56); see mailWorks. Without it: as `configured`. */
  works?(): boolean;
}

/**
 * Whether an e-mail sent now would leave this server, as far as is known (1.0.56): mail is set up, and the last e-mail
 * did not fail for the mail server's fault, nor did the last look at it. Nobody waits for the mail server: a look goes
 * on in the background, sends nothing, and is for whoever asks next; until one ends, the mail server works.
 */
export const mailWorks = (mailer: Mailer): boolean => mailer.configured && (mailer.works?.() ?? true);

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
/** How long what was seen of the mail server holds (`works`) before it is looked at again. */
export const WORKS_HOLDS_MS = 5 * 60_000;

/** What the mailer needs of nodemailer's transport; `verify` connects and signs in, without sending anything. */
type Transport = Pick<Transporter, "sendMail"> & { verify?: () => Promise<unknown> };

/**
 * `transport`: for tests (nodemailer's stream transport); by default SMTP to SMTP_URL, made with `opts.createTransport`
 * (tests check the timeouts reach it). `opts.deadlineMs`: SEND_DEADLINE_MS by default.
 */
export function createMailer(
  cfg: Pick<Config, "SMTP_URL" | "MAIL_FROM">,
  transport?: Transport,
  opts: { createTransport?: (o: Record<string, unknown>) => Transport; deadlineMs?: number } = {},
): Mailer {
  if (!cfg.SMTP_URL || !cfg.MAIL_FROM) return NO_MAIL;
  // The address holds the password: it is never logged (nodemailer's own logger stays off).
  const smtp = transport ?? (opts.createTransport ?? createTransport)({ url: cfg.SMTP_URL, ...SMTP_TIMEOUTS });
  // Name and address apart: read together, a bracket or a colon in the name can make nodemailer refuse every e-mail.
  const address = fromAddress(cfg.MAIL_FROM);
  const ownName = senderName(fromName(cfg.MAIL_FROM));
  const deadline = opts.deadlineMs ?? SEND_DEADLINE_MS;
  // Whether the mail server works, as last seen: by an e-mail or by a look.
  const seen = { works: true, at: -Infinity };
  const note = (works: boolean) => void Object.assign(seen, { works, at: Date.now() });
  let looking = false;
  return {
    configured: true,
    send: async (m) => {
      const name = (m.fromName && senderName(m.fromName)) || ownName;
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
            from: { name, address },
            ...(m.replyTo ? { replyTo: m.replyTo } : {}),
          }),
          late,
        ]);
        note(true);
      } catch (err) {
        // The address or the message refused says nothing against the server.
        if (sendFailure(err, m.to) === "server") note(false);
        throw err;
      } finally {
        clearTimeout(timer);
      }
    },
    works: () => {
      if (smtp.verify && !looking && Date.now() - seen.at > WORKS_HOLDS_MS) {
        looking = true;
        void smtp.verify().then(() => note(true), () => note(false)).finally(() => (looking = false));
      }
      return seen.works;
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

/** As trySend, with the reason when it did not work: null when sent, else the error (see sendFailure). */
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

/** Errors that are the mail server's or this installation's, whoever the e-mail is for (nodemailer's codes). */
const SERVER_CODES = new Set(["ECONNECTION", "ETIMEDOUT", "ESOCKET", "EDNS", "ETLS", "EREQUIRETLS", "EPROTOCOL", "EAUTH", "ENOAUTH", "EOAUTH2", "ECONFIG", "EPROXY"]);

/**
 * Why a send failed, from nodemailer's error: "address", the mail server refused this address for good (a 5xx to its
 * RCPT TO, a 5xx naming it after the message) or nodemailer did before sending (malformed: `rejectedErrors` lists it);
 * "server", the server or the set-up failed whoever the e-mail is for (cannot be reached, times out, TLS, sign-in, sender
 * refused by the server or by nodemailer, DATA refused, "421 closing");
 * "other", anything else (a 4xx to the address, the message refused without naming it, an unknown error).
 */
export type SendFailure = "address" | "server" | "other";
export function sendFailure(err: unknown, to: string): SendFailure {
  const e = (err ?? {}) as { code?: unknown; command?: unknown; responseCode?: unknown; response?: unknown; message?: unknown; rejectedErrors?: unknown };
  const code = typeof e.responseCode === "number" ? e.responseCode : 0;
  const named = typeof e.response === "string" && e.response.toLowerCase().includes(to.toLowerCase());
  if (e.code === "EENVELOPE" && e.command === "RCPT TO") return code === 421 ? "server" : code >= 500 ? "address" : "other";
  if (e.code === "EENVELOPE" && e.command === "API") {
    const message = typeof e.message === "string" ? e.message : "";
    if (message.startsWith("Invalid sender")) return "server";
    return message.startsWith("Invalid recipient") || (Array.isArray(e.rejectedErrors) && e.rejectedErrors.length > 0) ? "address" : "other";
  }
  if (code >= 500 && named) return "address";
  if (typeof e.code === "string" && SERVER_CODES.has(e.code)) return "server";
  if (e.code === "EENVELOPE" && (e.command === "MAIL FROM" || e.command === "DATA")) return "server";
  return code === 421 ? "server" : "other";
}
