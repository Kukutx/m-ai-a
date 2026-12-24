/**
 * The e-mail as the mail server gets it (lib/mail.ts, through nodemailer's stream transport, no network): MAIL_FROM as
 * the sender, or its address under the organization's name for a reply to a visitor; Reply-To only when given; a name on
 * one line whatever it holds.
 */
import { createTransport } from "nodemailer";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createMailer, mailOutcome, mailWorks, sendFailure, sendOrError, SMTP_TIMEOUTS, WORKS_HOLDS_MS, type MailMessage } from "../src/lib/mail.js";

const MAIL_FROM = "Assistant console <no-reply@example.com>";

/** The raw messages the mailer hands over, headers unfolded. */
function capture(from = MAIL_FROM) {
  const stream = createTransport({ streamTransport: true, buffer: true, newline: "unix" });
  const raw: string[] = [];
  const transport = {
    sendMail: async (m: Parameters<typeof stream.sendMail>[0]) => {
      const info = await stream.sendMail(m);
      raw.push(String(info.message).replace(/\n[ \t]+/g, " "));
      return info;
    },
  };
  const mailer = createMailer({ SMTP_URL: "smtp://mail.example.com:25", MAIL_FROM: from }, transport as never);
  const header = (i: number, name: string) => new RegExp(`^${name}: (.*)$`, "mi").exec(raw[i]!.split("\n\n")[0]!)?.[1] ?? null;
  return { mailer, raw, header };
}

const base: MailMessage = { to: "visitor@example.org", subject: "Oggetto", text: "Testo" };

describe("mailWorks", () => {
  afterEach(() => void vi.useRealTimers());
  /** A mailer whose mail server answers as told: to a look (`verify`) and to a send. */
  const server = (verify: () => Promise<unknown>, sendMail: () => Promise<unknown> = async () => ({})) => {
    const look = vi.fn(verify);
    return { look, mailer: createMailer({ SMTP_URL: "smtp://mail.example.com:25", MAIL_FROM }, { sendMail, verify: look } as never) };
  };
  const down = () => Promise.reject(Object.assign(new Error("connect ECONNREFUSED"), { code: "ESOCKET" }));

  it("is false without mail; else what was last seen of the mail server, looked at in the background once that is old", async () => {
    vi.useFakeTimers();
    expect(mailWorks(createMailer({ SMTP_URL: undefined, MAIL_FROM: undefined }))).toBe(false);
    let answer = (_: boolean) => {};
    const { look, mailer } = server(() => new Promise((ok, fail) => (answer = (up) => (up ? ok(true) : fail(new Error("Connection timeout"))))));
    // Nothing known yet: it works, and nobody waits for the look, one for all who ask meanwhile.
    expect([mailWorks(mailer), mailWorks(mailer), look.mock.calls.length]).toEqual([true, true, 1]);
    answer(false);
    await vi.advanceTimersByTimeAsync(0);
    expect([mailWorks(mailer), look.mock.calls.length]).toEqual([false, 1]);
    // Old: what was seen, until the new look ends.
    await vi.advanceTimersByTimeAsync(WORKS_HOLDS_MS + 1);
    expect([mailWorks(mailer), look.mock.calls.length]).toEqual([false, 2]);
    answer(true);
    await vi.advanceTimersByTimeAsync(0);
    expect([mailWorks(mailer), look.mock.calls.length]).toEqual([true, 2]);
  });

  it("learns it from an e-mail sent, not from an address refused", async () => {
    let answer: () => Promise<unknown> = down;
    const { look, mailer } = server(down, () => answer());
    await expect(mailer.send(base)).rejects.toThrow();
    expect(mailWorks(mailer)).toBe(false);
    answer = async () => ({});
    await mailer.send(base);
    expect(mailWorks(mailer)).toBe(true);
    answer = () => Promise.reject(Object.assign(new Error("no such user"), { code: "EENVELOPE", command: "RCPT TO", responseCode: 550 }));
    await expect(mailer.send(base)).rejects.toThrow();
    expect([mailWorks(mailer), look.mock.calls.length]).toEqual([true, 0]);
  });
});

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

  it.each([
    ["Console: test (staging <no-reply@example.com>", "Console: test (staging"],
    ["[Test] Console <no-reply@example.com>", "[Test] Console"],
    ['"Offices, front desk" <no-reply@example.com>', "Offices, front desk"],
    ['"The \\"new\\" desk" <no-reply@example.com>', 'The "new" desk'],
    ["no-reply@example.com", ""],
  ])("sends from MAIL_FROM whatever its name holds: %s", async (from, name) => {
    const { mailer, header } = capture(from);
    await mailer.send(base);
    const said = header(0, "From")!;
    expect(/<?([^<>\s]+)>?$/.exec(said)?.[1]).toBe("no-reply@example.com");
    const shown = said.replace(/\s*<[^<>]+>$/, "");
    expect(name ? shown.replace(/^"(.*)"$/, "$1").replace(/\\(.)/g, "$1") : shown).toBe(name || "no-reply@example.com");
  });

  // Each was repaired by nodemailer 10 or sent as it was; 11 sends none of them, and reaches no mail server for it.
  it.each(["anna@example.org@example.net", "anna@exam ple.org", "anna@example.org bruno@example.net", '"anna@example.org"', "anna"])(
    "refuses an address that is not one, for that person only: %s",
    async (to) => {
      const { mailer, raw } = capture();
      const warned: unknown[] = [];
      const err = await sendOrError(mailer, { warn: (o: unknown) => void warned.push(o) } as never, "test", { ...base, to });
      expect(err).toMatchObject({ code: "EENVELOPE" });
      expect([sendFailure(err, to), mailOutcome(err), mailWorks(mailer), warned.length]).toEqual(["address", "refused", true, 1]);
      expect(raw).toEqual([]);
      // The next person's e-mail goes.
      await mailer.send(base);
      expect(raw).toHaveLength(1);
    },
  );

  it("counts a sender that is no address as the set-up failing, whoever the e-mail is for", async () => {
    const { mailer } = capture("Console <no(reply@example.com>");
    const err = await mailer.send(base).then(() => null, (e: unknown) => e);
    expect([sendFailure(err, base.to), mailOutcome(err), mailWorks(mailer)]).toEqual(["server", "refused", false]);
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
