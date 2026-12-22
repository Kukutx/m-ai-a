/**
 * The e-mail as the mail server gets it (lib/mail.ts, through nodemailer's stream transport, no network): MAIL_FROM as
 * the sender, or its address under the organization's name for a reply to a visitor; Reply-To only when given; a name on
 * one line whatever it holds.
 */
import { createTransport } from "nodemailer";
import { describe, expect, it } from "vitest";
import { createMailer, mailOutcome, SMTP_TIMEOUTS, type MailMessage } from "../src/lib/mail.js";

const MAIL_FROM = "Assistant console <no-reply@example.com>";

/** The raw messages the mailer hands over, headers unfolded. */
function capture() {
  const stream = createTransport({ streamTransport: true, buffer: true, newline: "unix" });
  const raw: string[] = [];
  const transport = {
    sendMail: async (m: Parameters<typeof stream.sendMail>[0]) => {
      const info = await stream.sendMail(m);
      raw.push(String(info.message).replace(/\n[ \t]+/g, " "));
      return info;
    },
  };
  const mailer = createMailer({ SMTP_URL: "smtp://mail.example.com:25", MAIL_FROM }, transport as never);
  const header = (i: number, name: string) => new RegExp(`^${name}: (.*)$`, "mi").exec(raw[i]!.split("\n\n")[0]!)?.[1] ?? null;
  return { mailer, raw, header };
}

const base: MailMessage = { to: "visitor@example.org", subject: "Oggetto", text: "Testo" };

describe("createMailer", () => {
  it("sends from MAIL_FROM, with no Reply-To, when nothing else is given", async () => {
    const { mailer, header } = capture();
    expect(mailer.configured).toBe(true);
    await mailer.send(base);
    expect(header(0, "From")).toBe("Assistant console <no-reply@example.com>");
    expect(header(0, "To")).toBe("visitor@example.org");
    expect(header(0, "Reply-To")).toBeNull();
  });

  it("puts the organization's name on MAIL_FROM's address, and Reply-To when given", async () => {
    const { mailer, header } = capture();
    await mailer.send({ ...base, fromName: "Ufficio di prova", replyTo: "anagrafe@example.org" });
    expect(header(0, "From")).toBe("Ufficio di prova <no-reply@example.com>");
    expect(header(0, "Reply-To")).toBe("anagrafe@example.org");
  });

  it("keeps a name with line breaks on one line, and adds no header from it", async () => {
    const { mailer, raw, header } = capture();
    await mailer.send({ ...base, fromName: "Ufficio\r\nBcc: someone@example.net" });
    expect(header(0, "From")).toBe('"Ufficio Bcc: someone@example.net" <no-reply@example.com>');
    expect(header(0, "Bcc")).toBeNull();
    expect(raw[0]).not.toMatch(/^Bcc:/m);
  });

  it("sends nothing without SMTP_URL", async () => {
    const mailer = createMailer({ SMTP_URL: undefined, MAIL_FROM: undefined } as never);
    expect(mailer.configured).toBe(false);
    await expect(mailer.send(base)).rejects.toThrow(/not set up/);
  });

  it("gives the SMTP transport its timeouts", () => {
    const made: Record<string, unknown>[] = [];
    createMailer({ SMTP_URL: "smtp://mail.example.com:25", MAIL_FROM }, undefined, {
      createTransport: (o) => {
        made.push(o);
        return { sendMail: async () => ({}) } as never;
      },
    });
    expect(made).toEqual([{ url: "smtp://mail.example.com:25", ...SMTP_TIMEOUTS }]);
    expect(SMTP_TIMEOUTS).toMatchObject({ connectionTimeout: expect.any(Number), greetingTimeout: expect.any(Number), socketTimeout: expect.any(Number) });
  });

  it("gives up on a send past the deadline, its outcome uncertain", async () => {
    const never = { sendMail: () => new Promise(() => {}) };
    const mailer = createMailer({ SMTP_URL: "smtp://mail.example.com:25", MAIL_FROM }, never as never, { deadlineMs: 50 });
    const err = await mailer.send(base).then(() => null, (e: unknown) => e);
    expect(err).toMatchObject({ code: "EDEADLINE" });
    expect(mailOutcome(err)).toBe("uncertain");
  });

  it("tells a refusal from an uncertain outcome", () => {
    expect(mailOutcome(Object.assign(new Error("550"), { responseCode: 550, code: "EENVELOPE" }))).toBe("refused");
    expect(mailOutcome(Object.assign(new Error("451"), { responseCode: 451, code: "EMESSAGE" }))).toBe("refused");
    expect(mailOutcome(Object.assign(new Error("refused"), { code: "ESOCKET", syscall: "connect" }))).toBe("refused");
    expect(mailOutcome(Object.assign(new Error("Timeout"), { code: "ETIMEDOUT", timeoutType: "SOCKET_TIMEOUT" }))).toBe("uncertain");
    expect(mailOutcome(Object.assign(new Error("closed"), { code: "ECONNECTION" }))).toBe("uncertain");
    expect(mailOutcome(new Error("anything else"))).toBe("uncertain");
  });
});
