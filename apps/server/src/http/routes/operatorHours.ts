/**
 * Operator hours (1.0.49): when people of the organization answer requests for a person. One schedule per
 * organization; none = always open, as before. Reading is open to every role with `config:read` (agents too), so the
 * Inbox can say when the team is out; saving needs `config:write`, and is audited as `operator-hours.upsert`.
 */
import type { Context, Hono } from "hono";
import { OperatorHoursInput, OperatorHoursView, type OperatorHours } from "@m-ai-a/protocol";
import { saveOperatorHours, tenantOperatorHours } from "../../db/store.js";
import { notFound } from "../../lib/errors.js";
import { hoursStatus, statusView } from "../../runs/hours.js";
import { route } from "../define.js";
import type { AppEnv, Services } from "../env.js";

const tid = (c: Context<AppEnv>) => c.get("tenantId");

/** The schedule and, with one, whether the team answers now. */
export function hoursView(hours: OperatorHours | null, now = new Date()): OperatorHoursView {
  return { hours, status: hours ? statusView(hoursStatus(hours, now)) : null };
}

export function operatorHoursRoutes(app: Hono<AppEnv>, s: Services): void {
  const A = "Admin";
  route(app, {
      method: "get", path: "/v1/admin/operator-hours", tag: A, summary: "Operator hours",
      description:
        "When people of the organization answer requests for a person, and whether they do now (`status`, computed by the server). " +
        "`hours: null` means always: every request is passed on, as before operator hours existed.",
      auth: "admin", response: { status: 200, schema: OperatorHoursView },
    },
    async (c) => c.json(hoursView(await tenantOperatorHours(s.sql, tid(c)))));

  route(app, {
      method: "put", path: "/v1/admin/operator-hours", tag: A, summary: "Set the operator hours",
      description:
        "Replaces the whole schedule; `hours: null` removes it (always open). Outside the hours a request for a person is, by `outsideHours`, " +
        "not passed on (`contact`: the visitor reads `message`, or a built-in text with the next opening, and the contact page) " +
        "or passed on for when the team is back (`message`: the wait has no limit and the Inbox marks it). Widgets show the state within a minute.",
      auth: "admin", body: OperatorHoursInput, response: { status: 200, schema: OperatorHoursView },
    },
    async (c, { body }) => {
      if (!(await saveOperatorHours(s.sql, tid(c), body.hours))) throw notFound("tenant");
      return c.json(hoursView(body.hours));
    });
}
