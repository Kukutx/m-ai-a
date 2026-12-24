/**
 * The e-mail reminder for requests a person has not opened (1.0.55, inbox/reminders.ts), the console's side: each
 * person turns it on or off for themselves, and the console says what it showed them of a conversation (their read
 * position), so that nobody is reminded of what they have seen.
 */
import type { Context, Hono } from "hono";
import { z } from "zod";
import { ErrorCode, MyReminders, MyRemindersInput, ReadMark } from "@m-ai-a/protocol";
import { can } from "../../auth/permissions.js";
import { markRead, reminderLanguage, remindersAvailable } from "../../inbox/reminders.js";
import { ApiError, forbidden, notFound } from "../../lib/errors.js";
import { route } from "../define.js";
import type { AppEnv, Services } from "../env.js";

export function operatorReminderRoutes(app: Hono<AppEnv>, s: Services): void {
  const { sql, cfg } = s;
  const ME = "Admin: my account";

  const state = async (c: Context<AppEnv>): Promise<MyReminders> => {
    const actor = c.get("actor");
    const answers = actor.type === "user" && can(actor, "conversations:reply");
    const [row] = answers ? await sql`SELECT 1 FROM operator_reminders WHERE user_id = ${actor.id} AND tenant_id = ${actor.tenantId}` : [];
    const reason = !s.mailer.configured ? "mail_off" : cfg.OPERATOR_REMINDER_MINUTES === 0 ? "reminders_off" : null;
    return { available: reason === null, reason, on: !!row, minutes: cfg.OPERATOR_REMINDER_MINUTES, answers };
  };

  route(app, {
      method: "get", path: "/v1/admin/me/reminders", tag: ME, summary: "My e-mail reminder",
      description:
        "1.0.55. Whether this server sends e-mail reminders (`available`: mail is set up and OPERATOR_REMINDER_MINUTES is not 0; else `reason`, " +
        "`mail_off` or `reminders_off`), whether the caller " +
        "turned theirs on (`on`), after how many minutes of waiting (`minutes`), and whether the caller answers requests (`answers`: reminders are only " +
        "for console users who may).",
      auth: "admin", response: { status: 200, schema: MyReminders },
    },
    async (c) => c.json(await state(c)));

  route(app, {
      method: "put", path: "/v1/admin/me/reminders", tag: ME, summary: "Turn my e-mail reminder on or off",
      description:
        "1.0.55. On: a request for a person that has waited `minutes` (or whose wait ends within a minute), which nobody has taken and the caller has " +
        "not opened, is e-mailed to the caller's address once, during the organization's operator hours: that requests wait, the site's name, since when, " +
        "and a link to the Inbox, never what anyone wrote. Only requests that begin to wait after it is turned on. 409 `mail_off` when this server sends " +
        "no reminders.",
      auth: "admin", body: MyRemindersInput, response: { status: 200, schema: MyReminders },
    },
    async (c, { body }) => {
      const actor = c.get("actor");
      if (actor.type !== "user") throw forbidden("the e-mail reminder is for people signed in to the console", { reason: "console_user_only" });
      if (!can(actor, "conversations:reply")) throw forbidden("the e-mail reminder is for people who answer requests", { reason: "cannot_answer" });
      await s.limiter.hit(`reminders:${actor.id}`, 20, 60);
      if (body.on) {
        if (!remindersAvailable(cfg, s.mailer)) throw new ApiError(ErrorCode.Conflict, "this server sends no e-mail reminders (SMTP_URL, OPERATOR_REMINDER_MINUTES)", { reason: "mail_off" });
        await sql`
          INSERT INTO operator_reminders (user_id, tenant_id, language) VALUES (${actor.id}, ${actor.tenantId}, ${reminderLanguage(body.language)})
          ON CONFLICT (user_id) DO UPDATE SET language = excluded.language`;
      } else {
        await sql`DELETE FROM operator_reminders WHERE user_id = ${actor.id}`;
      }
      return c.json(await state(c));
    });

  route(app, {
      method: "post", path: "/v1/admin/me/reads", tag: ME, summary: "Say what I have seen of a conversation",
      description:
        "1.0.55. The console sends it while a conversation is open in front of the caller: `at` is the time of the newest thing it shows (a message, " +
        "the request). The caller is not reminded of the request, nor alerted, for anything up to then. A position only moves forward and is never " +
        "later than now. 404 for a conversation the caller cannot see. Console users only; not recorded in the audit log. 1.0.59: the first time a " +
        "person opens a request a colleague passed to them, the inbox's stream says so (`/conversations/events`).",
      auth: "admin", body: ReadMark, response: { status: 200, schema: z.object({ read: z.boolean() }) },
    },
    async (c, { body }) => {
      const actor = c.get("actor");
      if (actor.type !== "user") throw forbidden("read positions are for people signed in to the console", { reason: "console_user_only" });
      await s.limiter.hit(`reads:${actor.id}`, 300, 60);
      const read = await markRead(sql, { tenantId: actor.tenantId, userId: actor.id, widgetScope: actor.widgetScope ?? null }, body.conversationId, new Date(body.at));
      if (!read) throw notFound("conversation");
      if (read.opened) await s.bus.requestOpened({ id: body.conversationId, tenantId: actor.tenantId, widgetId: read.opened });
      return c.json({ read: true });
    });
}
