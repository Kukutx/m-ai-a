/**
 * E-mail to the office about requests for a person (1.0.55), beside the operator hours: reading needs `config:read`,
 * saving and the test e-mail `config:write`, as the operator hours. Saving is audited as `handoff-mail.upsert` with the
 * addresses, as an invitation is with the person's address: they are the organization's own, and who sent its notices
 * where is what the audit is for. The test is audited as `handoff-mail.test`.
 */
import type { Context, Hono } from "hono";
import { HandoffMail, HandoffMailInput, HandoffMailTest } from "@m-ai-a/protocol";
import { conflictBecause } from "../../lib/errors.js";
import { readHandoffMail, saveHandoffMail, sendTestMail } from "../../runs/handoffMail.js";
import { route } from "../define.js";
import type { AppEnv, Services } from "../env.js";

const tid = (c: Context<AppEnv>) => c.get("tenantId");

export function handoffMailRoutes(app: Hono<AppEnv>, s: Services): void {
  const A = "Admin";
  route(app, {
      method: "get", path: "/v1/admin/handoff-mail", tag: A, summary: "E-mail to the office about requests for a person",
      description:
        "The office's addresses (empty: off, the default) and the reminder. `mailConfigured` is false when this server cannot send e-mail " +
        "(`SMTP_URL` unset): the addresses are kept and nothing is sent.",
      auth: "admin", response: { status: 200, schema: HandoffMail },
    },
    async (c) => c.json(await readHandoffMail(s.sql, tid(c), s.mailer.configured)));

  route(app, {
      method: "put", path: "/v1/admin/handoff-mail", tag: A, summary: "Set the e-mail to the office",
      description:
        "Replaces the list of addresses (at most 10; empty: off). The addresses get one e-mail when someone starts waiting for a person and " +
        "nobody who answers in the Inbox is online and available (after 30 s), or leaves a contact, and one reminder `reminderMinutes` after the " +
        "wait started if nobody has taken the request (null: none; omitted: unchanged, 15 on a first save). Events close together go in one " +
        "e-mail, at most one every 2 minutes. The e-mail names the channel, the time and a link to the request, never what the person wrote. " +
        "Requests already waiting when the first address is saved are not mailed about.",
      auth: "admin", body: HandoffMailInput, response: { status: 200, schema: HandoffMail },
    },
    async (c, { body }) => {
      await saveHandoffMail(s.sql, tid(c), body);
      return c.json(await readHandoffMail(s.sql, tid(c), s.mailer.configured));
    });

  route(app, {
      method: "post", path: "/v1/admin/handoff-mail/test", tag: A, summary: "Send a test e-mail to the office",
      description:
        "Sends a short test e-mail to each saved address: `sent` the mail server took, `failed` it refused (the server log says why). " +
        "409 `mail_not_configured` when this server cannot send e-mail, `no_addresses` when none is saved.",
      auth: "admin", response: { status: 200, schema: HandoffMailTest },
    },
    async (c) => {
      if (!s.mailer.configured) throw conflictBecause("this server cannot send e-mail: ask whoever runs it to set up the mail server", "mail_not_configured");
      const r = await sendTestMail({ sql: s.sql, mailer: s.mailer, log: s.log, publicBaseUrl: s.cfg.PUBLIC_BASE_URL }, tid(c));
      if (!r.addresses) throw conflictBecause("save at least one address first", "no_addresses");
      return c.json({ sent: r.sent, failed: r.failed });
    });
}
