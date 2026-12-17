/**
 * Operator hours (1.0.49): when people of the organization answer requests for a person. One schedule per
 * organization; none = always open, as before. Reading is open to every role with `config:read` (agents too), so the
 * Inbox can say when the team is out; saving needs `config:write`, and is audited as `operator-hours.upsert`.
 */
import type { Context, Hono } from "hono";
import { OperatorHoursInput, OperatorHoursView, type OperatorHours } from "@m-ai-a/protocol";
import { operatorHoursForm, saveOperatorHours } from "../../db/store.js";
import { notFound } from "../../lib/errors.js";
import { hoursStatus, statusView } from "../../runs/hours.js";
import { REVISION_CHECK, route } from "../define.js";
import { CURRENT_ON_CONFLICT, savedUnlessChanged } from "../revisionConflict.js";
import type { AppEnv, Services } from "../env.js";

const tid = (c: Context<AppEnv>) => c.get("tenantId");

/** The schedule and, with one, whether the team answers now; `revision`: the schedule's (081). */
export function hoursView(hours: OperatorHours | null, revision = 0, now = new Date()): OperatorHoursView {
  return { hours, status: hours ? statusView(hoursStatus(hours, now)) : null, revision };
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
    async (c) => {
      const form = await operatorHoursForm(s.sql, tid(c));
      return c.json(hoursView(form.hours, form.revision));
    });

  route(app, {
      method: "put", path: "/v1/admin/operator-hours", tag: A, summary: "Set the operator hours",
      description:
        "Replaces the whole schedule; `hours: null` removes it (always open). Outside the hours a request for a person is, by `outsideHours`, " +
        "not passed on (`contact`: the visitor reads `message`, or a built-in text with the next opening, and the contact page) " +
        "or passed on for when the team is back (`message`: the wait has no limit and the Inbox marks it). Widgets show the state within a minute. " +
        `${REVISION_CHECK} Every save raises it, also one that removes the hours. ${CURRENT_ON_CONFLICT}`,
      auth: "admin", body: OperatorHoursInput, response: { status: 200, schema: OperatorHoursView },
    },
    async (c, { body }) => {
      const revision = await savedUnlessChanged(
        () => saveOperatorHours(s.sql, tid(c), body.hours, body.revision),
        async () => {
          const form = await operatorHoursForm(s.sql, tid(c));
          return hoursView(form.hours, form.revision);
        },
      );
      if (revision === null) throw notFound("tenant");
      return c.json(hoursView(body.hours, revision));
    });
}
