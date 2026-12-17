/**
 * Alerts in the database: raised by a check while its condition holds, marked seen by a person, resolved when the
 * check no longer finds it. One open alert per organization (or the installation: null), code and subject; the
 * check that owns a code is the only one that resolves it.
 */
import type { Alert, AlertSettings, AlertSettingsInput } from "@m-ai-a/protocol";
import type { Sql } from "../db/pool.js";
import { newId } from "../lib/ids.js";
import { iso, isoOrNull } from "../lib/time.js";

type Tx = Sql | import("postgres").TransactionSql<{}>;

export type Severity = "warning" | "critical";

/** What a check found. */
export interface Finding {
  code: string;
  /** Which one within the code (a source's id); '' when the code is about the whole organization or server. */
  subject?: string;
  severity: Severity;
  params?: Record<string, unknown>;
  target?: { type: string; id: string; name: string } | null;
}

export interface AlertRow {
  id: string;
  tenant_id: string | null;
  code: string;
  subject: string;
  severity: Severity;
  params: Record<string, unknown>;
  target: { type: string; id: string; name: string } | null;
  raised_at: Date;
  held_at: Date;
  seen_at: Date | null;
  seen_by: string | null;
  resolved_at: Date | null;
  notified_at: Date | null;
  reminders: number;
  next_reminder_at: Date | null;
  resolved_notified_at: Date | null;
}

const keyOf = (code: string, subject: string) => `${code}\n${subject}`;

/**
 * The outcome of one check for one organization (`tenantId`) or the installation (null): each finding is raised, or
 * kept with its figures brought up to date; the open alerts of `codes` it did not find are resolved. Returns the
 * alerts raised now and those resolved now.
 */
export async function reconcile(db: Tx, tenantId: string | null, codes: readonly string[], findings: Finding[]): Promise<{ raised: string[]; resolved: string[] }> {
  const raised: string[] = [];
  const seen = new Set<string>();
  for (const f of findings) {
    if (!codes.includes(f.code)) throw new Error(`a check found ${f.code}, which it does not own`);
    const subject = f.subject ?? "";
    const k = keyOf(f.code, subject);
    if (seen.has(k)) continue;
    seen.add(k);
    const [row] = await db<{ id: string; fresh: boolean }[]>`
      INSERT INTO alerts (id, tenant_id, code, subject, severity, params, target)
      VALUES (${newId("alr")}, ${tenantId}, ${f.code}, ${subject}, ${f.severity}, ${db.json((f.params ?? {}) as never)}, ${f.target ? db.json(f.target as never) : null})
      ON CONFLICT ((coalesce(tenant_id, '')), code, subject) WHERE resolved_at IS NULL
      DO UPDATE SET held_at = now(), severity = EXCLUDED.severity, params = EXCLUDED.params, target = EXCLUDED.target
      RETURNING id, (xmax = 0) AS fresh`;
    if (row?.fresh) raised.push(row.id);
  }
  const keep = [...seen];
  const gone = await db<{ id: string }[]>`
    UPDATE alerts SET resolved_at = now()
    WHERE resolved_at IS NULL AND coalesce(tenant_id, '') = ${tenantId ?? ""} AND code = ANY(${codes as string[]})
      AND NOT (code || E'\\n' || subject = ANY(${keep}))
    RETURNING id`;
  return { raised, resolved: gone.map((g) => g.id) };
}

/**
 * An alert about something already over (the server not answering for a while, found when it answers again): raised
 * and resolved at once, and announced once with both times.
 */
export async function recordPast(db: Tx, tenantId: string | null, f: Finding & { from: Date; to: Date }): Promise<string> {
  const id = newId("alr");
  await db`
    INSERT INTO alerts (id, tenant_id, code, subject, severity, params, target, raised_at, held_at, resolved_at)
    VALUES (${id}, ${tenantId}, ${f.code}, ${f.subject ?? f.from.toISOString()}, ${f.severity}, ${db.json((f.params ?? {}) as never)}, ${f.target ? db.json(f.target as never) : null},
      ${f.from}, ${f.to}, ${f.to})`;
  return id;
}

export const toAlert = (r: AlertRow): Alert => ({
  id: r.id,
  scope: r.tenant_id ? "organization" : "installation",
  code: r.code,
  severity: r.severity,
  params: r.params ?? {},
  target: r.target ?? null,
  raisedAt: iso(r.raised_at),
  heldAt: iso(r.held_at),
  seenAt: isoOrNull(r.seen_at),
  seenBy: r.seen_by,
  resolvedAt: isoOrNull(r.resolved_at),
  notifiedAt: isoOrNull(r.notified_at),
  reminders: r.reminders,
});

const ORDER = (sql: Tx) => sql`(resolved_at IS NULL) DESC, CASE WHEN resolved_at IS NULL AND severity = 'critical' THEN 0 ELSE 1 END, coalesce(resolved_at, raised_at) DESC`;

/** One organization's alerts (`all`: also those resolved in the last 30 days). */
export async function listAlerts(sql: Sql, tenantId: string, all: boolean): Promise<AlertRow[]> {
  return sql<AlertRow[]>`
    SELECT * FROM alerts WHERE tenant_id = ${tenantId}
      AND (resolved_at IS NULL ${all ? sql`OR resolved_at > now() - interval '30 days'` : sql``})
    ORDER BY ${ORDER(sql)} LIMIT 200`;
}

/** Every alert for whoever runs the server: the installation's own and every organization's. */
export async function listAllAlerts(sql: Sql, all: boolean): Promise<(AlertRow & { tenant_name: string | null })[]> {
  return sql<(AlertRow & { tenant_name: string | null })[]>`
    SELECT a.*, t.name AS tenant_name FROM alerts a LEFT JOIN tenants t ON t.id = a.tenant_id
    WHERE a.resolved_at IS NULL ${all ? sql`OR a.resolved_at > now() - interval '30 days'` : sql``}
    ORDER BY (a.tenant_id IS NULL) DESC, ${ORDER(sql)} LIMIT 500`;
}

/**
 * Marks an open alert seen: it is not reminded of again. Once is enough: a second call keeps the first time and
 * person. Null when the alert is not this scope's (`tenantId` null: the installation's own, for the platform).
 */
export async function markSeen(sql: Sql, id: string, tenantId: string | null | undefined, by: string): Promise<AlertRow | null> {
  const scope = tenantId === undefined ? sql`` : sql`AND coalesce(tenant_id, '') = ${tenantId ?? ""}`;
  const [r] = await sql<AlertRow[]>`
    UPDATE alerts SET seen_at = coalesce(seen_at, now()), seen_by = coalesce(seen_by, ${by.slice(0, 200)})
    WHERE id = ${id} ${scope} RETURNING *`;
  return r ?? null;
}

/** Owners and admins of an organization who get its notices of a kind: enabled, with an address, not turned off by themselves. */
export async function recipients(db: Tx, tenantId: string, kind: "alerts" | "weekly_summary"): Promise<string[]> {
  const column = kind === "alerts" ? db`p.alerts` : db`p.weekly_summary`;
  const rows = await db<{ email: string }[]>`
    SELECT DISTINCT lower(u.email) AS email FROM console_users u
    LEFT JOIN alert_person_settings p ON p.user_id = u.id
    WHERE u.tenant_id = ${tenantId} AND u.role IN ('owner', 'admin') AND NOT u.disabled
      AND u.email <> '' AND coalesce(${column}, true)
    ORDER BY 1`;
  return rows.map((r) => r.email);
}

interface SettingsRow {
  email: boolean;
  weekly_summary: boolean;
}

/** An organization's settings; the defaults without a row (alert e-mails on, weekly summary off). */
export async function orgSettings(db: Tx, tenantId: string): Promise<SettingsRow> {
  const [r] = await db<SettingsRow[]>`SELECT email, weekly_summary FROM alert_settings WHERE tenant_id = ${tenantId}`;
  return r ?? { email: true, weekly_summary: false };
}

export async function readSettings(sql: Sql, tenantId: string, userId: string | null, mailConfigured: boolean): Promise<AlertSettings> {
  const s = await orgSettings(sql, tenantId);
  const [mine] = userId ? await sql<{ alerts: boolean; weekly_summary: boolean }[]>`SELECT alerts, weekly_summary FROM alert_person_settings WHERE user_id = ${userId}` : [];
  return {
    email: s.email,
    weeklySummary: s.weekly_summary,
    mailConfigured,
    recipients: s.email ? (await recipients(sql, tenantId, "alerts")).length : 0,
    mine: userId ? { alerts: mine?.alerts ?? true, weeklySummary: mine?.weekly_summary ?? true } : null,
  };
}

/** Saves what the input names; the rest stays. `userId`: the person whose own choices `mine` holds. */
export async function saveSettings(sql: Sql, tenantId: string, userId: string | null, input: AlertSettingsInput): Promise<void> {
  await sql.begin(async (tx) => {
    if (input.email !== undefined || input.weeklySummary !== undefined) {
      await tx`
        INSERT INTO alert_settings (tenant_id, email, weekly_summary)
        VALUES (${tenantId}, ${input.email ?? true}, ${input.weeklySummary ?? false})
        ON CONFLICT (tenant_id) DO UPDATE SET
          email = ${input.email === undefined ? tx`alert_settings.email` : tx`${input.email}`},
          weekly_summary = ${input.weeklySummary === undefined ? tx`alert_settings.weekly_summary` : tx`${input.weeklySummary}`},
          updated_at = now()`;
    }
    if (userId && input.mine && (input.mine.alerts !== undefined || input.mine.weeklySummary !== undefined)) {
      await tx`
        INSERT INTO alert_person_settings (user_id, alerts, weekly_summary)
        VALUES (${userId}, ${input.mine.alerts ?? true}, ${input.mine.weeklySummary ?? true})
        ON CONFLICT (user_id) DO UPDATE SET
          alerts = ${input.mine.alerts === undefined ? tx`alert_person_settings.alerts` : tx`${input.mine.alerts}`},
          weekly_summary = ${input.mine.weeklySummary === undefined ? tx`alert_person_settings.weekly_summary` : tx`${input.mine.weeklySummary}`},
          updated_at = now()`;
    }
  });
}
