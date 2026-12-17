/**
 * Alerts and availability (1.0.55). An organization reads its alerts (`config:read`), marks one seen and sets who
 * gets them by e-mail (`config:write`; owners and admins get them), and reads its monthly availability. Whoever runs
 * the server reads every alert, the installation's own included, and every organization's availability through the
 * platform API. Marking seen and saving the settings are audited as `alerts.seen` and `alerts.upsert`.
 */
import type { Context, Hono } from "hono";
import {
  AlertList,
  AlertListQuery,
  Alert,
  AlertSettings,
  AlertSettingsInput,
  Availability,
  AvailabilityQuery,
  PlatformAlert,
  PlatformAlertList,
  PlatformAvailability,
  PlatformAvailabilityQuery,
} from "@m-ai-a/protocol";
import { listAlerts, listAllAlerts, markSeen, readSettings, saveSettings, toAlert, type AlertRow } from "../../alerts/store.js";
import { answerFailures, lastMonths, measuredSince, monthAvailability, monthBounds, monthOf } from "../../alerts/uptime.js";
import { badRequest, notFound } from "../../lib/errors.js";
import { param, route } from "../define.js";
import type { AppEnv, Services } from "../env.js";

const tid = (c: Context<AppEnv>) => c.get("tenantId");

/** A person limited to some sites sees the alerts about their sites and those about none in particular. */
const inScope = (a: AlertRow, scope: string[] | null | undefined) => !scope || a.target?.type !== "widget" || scope.includes(a.target.id);

export function alertRoutes(app: Hono<AppEnv>, s: Services): void {
  const { sql, cfg } = s;
  const A = "Admin: alerts";
  const P = "Platform: alerts";
  const actorName = (c: Context<AppEnv>) => {
    const a = c.get("actor");
    return a.type === "user" ? (a.email ?? a.name ?? a.id) : `key ${a.name ?? a.id}`;
  };

  route(app, {
      method: "get", path: "/v1/admin/alerts", tag: A, summary: "What needs attention",
      description:
        "The organization's alerts: the Overview's «needs attention» codes (as `GET /v1/admin/capacity`, checked every 5 minutes over " +
        "today), background work nobody takes (`jobs_stuck`) and e-mail given up (`mail_failing`). An alert is raised when found, " +
        "announced once it has held 10 minutes (e-mail to owners and admins, webhook `alert.opened`), reminded of after 6 h, 12 h " +
        "and then every 24 h until marked seen, and resolved when the check no longer finds it (`alert.resolved`, one e-mail). " +
        "`state=all` adds those resolved in the last 30 days.",
      auth: "admin", query: AlertListQuery, response: { status: 200, schema: AlertList },
    },
    async (c, { query }) => {
      const rows = await listAlerts(sql, tid(c), query.state === "all");
      const scope = c.get("actor").widgetScope;
      return c.json({ items: rows.filter((r) => inScope(r, scope)).map(toAlert), mailConfigured: s.mailer.configured });
    });

  route(app, {
      method: "post", path: "/v1/admin/alerts/{id}/seen", tag: A, summary: "Mark an alert seen",
      description: "No more reminders for it; it stays open until its condition is gone. Marking again keeps the first time and person.",
      auth: "admin", response: { status: 200, schema: Alert },
    },
    async (c) => {
      const scope = c.get("actor").widgetScope;
      const [current] = await sql<AlertRow[]>`SELECT * FROM alerts WHERE id = ${param(c, "id")} AND tenant_id = ${tid(c)}`;
      if (!current || !inScope(current, scope)) throw notFound("alert");
      const r = await markSeen(sql, current.id, tid(c), actorName(c));
      if (!r) throw notFound("alert");
      return c.json(toAlert(r));
    });

  route(app, {
      method: "get", path: "/v1/admin/alerts/settings", tag: A, summary: "Who gets alerts and the weekly summary by e-mail",
      description:
        "`email` (default on): alert notices to the organization's owners and admins; `weeklySummary` (default off): the week in figures " +
        "on Mondays from 08:00 (operator hours' time zone, else UTC). `mine`: the calling person's own choices (null for a key). Nothing " +
        "is e-mailed while `mailConfigured` is false; webhooks get `alert.opened` and `alert.resolved` whatever these say.",
      auth: "admin", response: { status: 200, schema: AlertSettings },
    },
    async (c) => {
      const a = c.get("actor");
      return c.json(await readSettings(sql, tid(c), a.type === "user" ? a.id : null, s.mailer.configured));
    });

  route(app, {
      method: "put", path: "/v1/admin/alerts/settings", tag: A, summary: "Set who gets alerts and the weekly summary by e-mail",
      description: "Fields left out stay. `mine` sets the calling person's own choices; with a key (no person) it is refused (`400`).",
      auth: "admin", body: AlertSettingsInput, response: { status: 200, schema: AlertSettings },
    },
    async (c, { body }) => {
      const a = c.get("actor");
      if (body.mine && a.type !== "user") throw badRequest("`mine` is a person's own choice: sign in as that person");
      await saveSettings(sql, tid(c), a.type === "user" ? a.id : null, body);
      return c.json(await readSettings(sql, tid(c), a.type === "user" ? a.id : null, s.mailer.configured));
    });

  route(app, {
      method: "get", path: "/v1/admin/availability", tag: A, summary: "How much of each month the assistant answered",
      description:
        "Per UTC month, newest first: the share of time the server answered (from its own heartbeat every minute; a gap over 2.5 " +
        "minutes is an outage), the outages, whether it is below `AVAILABILITY_TARGET_PERCENT`, and the organization's answers with " +
        "the share that failed. Measured from the upgrade to 1.0.55 and from the organization's creation. An outside probe of " +
        "`/readyz` adds what the server cannot see of itself (proxy, certificate, network).",
      auth: "admin", query: AvailabilityQuery, response: { status: 200, schema: Availability },
    },
    async (c, { query }) => {
      const now = new Date();
      const [t] = await sql<{ created_at: Date }[]>`SELECT created_at FROM tenants WHERE id = ${tid(c)}`;
      const since = await measuredSince(sql);
      const months = [];
      for (const m of lastMonths(now, query.months)) {
        const figure = await monthAvailability(sql, m, { targetPercent: cfg.AVAILABILITY_TARGET_PERCENT, notBefore: t?.created_at ?? null, now, since });
        const b = monthBounds(m);
        months.push({ ...figure, ...(await answerFailures(sql, tid(c), b.from, new Date(Math.min(b.to.getTime(), now.getTime())))) });
      }
      return c.json({ targetPercent: cfg.AVAILABILITY_TARGET_PERCENT, measuredSince: since?.toISOString() ?? null, months });
    });

  route(app, {
      method: "get", path: "/v1/platform/alerts", tag: P, summary: "Every alert: the installation's own and every organization's",
      description:
        "The installation's own first (`scope: installation`: background jobs nobody takes, e-mail given up, the server not answering, " +
        "a month below its availability target), then every organization's. `alertsEmail`: how many addresses ALERTS_EMAIL sets.",
      auth: "platform", query: AlertListQuery, response: { status: 200, schema: PlatformAlertList },
    },
    async (c, { query }) => {
      const rows = await listAllAlerts(sql, query.state === "all");
      const items = rows.map((r) => ({ ...toAlert(r), organization: r.tenant_id ? { id: r.tenant_id, name: r.tenant_name ?? "" } : null }));
      return c.json({ items, mailConfigured: s.mailer.configured, alertsEmail: cfg.ALERTS_EMAIL.length });
    });

  route(app, {
      method: "post", path: "/v1/platform/alerts/{id}/seen", tag: P, summary: "Mark an alert seen (no more reminders)",
      auth: "platform", response: { status: 200, schema: PlatformAlert },
    },
    async (c) => {
      const r = await markSeen(sql, param(c, "id"), undefined, "platform operator");
      if (!r) throw notFound("alert");
      const [t] = r.tenant_id ? await sql<{ name: string }[]>`SELECT name FROM tenants WHERE id = ${r.tenant_id}` : [];
      return c.json({ ...toAlert(r), organization: r.tenant_id ? { id: r.tenant_id, name: t?.name ?? "" } : null });
    });

  route(app, {
      method: "get", path: "/v1/platform/availability", tag: P, summary: "Availability of one month, for the server and each organization",
      description: "A UTC month (`month=YYYY-MM`, default the current one): the server's figure and each organization's, with its open alerts.",
      auth: "platform", query: PlatformAvailabilityQuery, response: { status: 200, schema: PlatformAvailability },
    },
    async (c, { query }) => {
      const now = new Date();
      const month = query.month ?? monthOf(now);
      const b = monthBounds(month);
      const since = await measuredSince(sql);
      const target = cfg.AVAILABILITY_TARGET_PERCENT;
      const server = await monthAvailability(sql, month, { targetPercent: target, now, since });
      const tenants = await sql<{ id: string; name: string; status: string; created_at: Date; critical: number; warning: number }[]>`
        SELECT t.id, t.name, t.status, t.created_at,
          count(a.id) FILTER (WHERE a.severity = 'critical')::int AS critical, count(a.id) FILTER (WHERE a.severity = 'warning')::int AS warning
        FROM tenants t LEFT JOIN alerts a ON a.tenant_id = t.id AND a.resolved_at IS NULL
        WHERE t.created_at < ${b.to}
        GROUP BY t.id ORDER BY t.name, t.id`;
      const organizations = [];
      for (const t of tenants) {
        const figure = await monthAvailability(sql, month, { targetPercent: target, notBefore: t.created_at, now, since });
        const answers = await answerFailures(sql, t.id, b.from, new Date(Math.min(b.to.getTime(), now.getTime())));
        organizations.push({ id: t.id, name: t.name, status: t.status, month: { ...figure, ...answers }, openAlerts: { critical: t.critical, warning: t.warning } });
      }
      return c.json({ targetPercent: target, measuredSince: since?.toISOString() ?? null, server, organizations });
    });
}
