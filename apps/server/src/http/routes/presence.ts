/**
 * A person's own state for visitors (1.0.55): available, or away (the Inbox's «Disponibile» switch, as the away mode of
 * mature help desks). Whether someone of the team can answer is read from who has the console open (db/store.ts,
 * operatorOnline); a person who is away does not count, as with the console closed, so the widget tells visitors that
 * nobody is available when nobody else is, and offers no person. Away people still see and answer requests. Stored on
 * the person (`console_users.away_since`), so it follows them to every device until they switch it back.
 */
import type { Context, Hono } from "hono";
import { MyPresence, MyPresenceInput } from "@m-ai-a/protocol";
import { can } from "../../auth/permissions.js";
import { forbidden } from "../../lib/errors.js";
import { teamNow } from "../../runs/handoff.js";
import { statusView } from "../../runs/hours.js";
import { route } from "../define.js";
import type { AppEnv, Services } from "../env.js";

export function presenceRoutes(app: Hono<AppEnv>, s: Services): void {
  const { sql } = s;
  const ME = "Admin: my account";

  /** A console user who answers requests: the only callers with a state of their own. */
  const answers = (c: Context<AppEnv>) => {
    const a = c.get("actor");
    return a.type === "user" && can(a.role, "conversations:reply");
  };

  const view = async (c: Context<AppEnv>): Promise<MyPresence> => {
    const a = c.get("actor");
    const mine = answers(c);
    const [[u], team] = await Promise.all([
      mine ? sql<{ away_since: Date | null }[]>`SELECT away_since FROM console_users WHERE tenant_id = ${a.tenantId} AND id = ${a.id}` : [],
      teamNow(sql, a.tenantId, new Date()),
    ]);
    return { answers: mine, away: !!u?.away_since, awaySince: u?.away_since?.toISOString() ?? null, team: team ? statusView(team.status) : null };
  };

  route(app, {
      method: "get", path: "/v1/admin/me/presence", tag: ME, summary: "Whether I am available for visitors",
      description:
        "1.0.55. `away`: the caller said they are away (since `awaySince`); away, they do not count as online for visitors, as with the console closed. " +
        "`answers`: the caller is a console user whose role answers requests (`conversations:reply`); for others there is nothing to set. " +
        "`team`: what visitors are told now about the general queue (null without operator hours).",
      auth: "admin", response: { status: 200, schema: MyPresence },
    },
    async (c) => c.json(await view(c)));

  route(app, {
      method: "put", path: "/v1/admin/me/presence", tag: ME, summary: "Set myself away, or available again",
      description:
        "1.0.55. Away until set available again, on every device. While nobody else who answers is online, visitors are told that nobody is " +
        "available and are offered no person. 403 `console_user_only` for an admin key, 403 `cannot_answer` for a role that does not answer requests.",
      auth: "admin", body: MyPresenceInput, response: { status: 200, schema: MyPresence },
    },
    async (c, { body }) => {
      const a = c.get("actor");
      if (a.type !== "user") throw forbidden("an admin key has no state for visitors: sign in to the console as a person", { reason: "console_user_only" });
      if (!answers(c)) throw forbidden("only people who answer requests are available or away", { reason: "cannot_answer" });
      // Away keeps the time it started; available clears it.
      if (body.away) await sql`UPDATE console_users SET away_since = coalesce(away_since, now()) WHERE tenant_id = ${a.tenantId} AND id = ${a.id}`;
      else await sql`UPDATE console_users SET away_since = NULL WHERE tenant_id = ${a.tenantId} AND id = ${a.id}`;
      return c.json(await view(c));
    });
}
