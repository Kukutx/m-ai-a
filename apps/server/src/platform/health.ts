/**
 * The health of each organisation for the provider's console (`GET /v1/platform/tenants?health=true` and
 * `GET /v1/platform/tenants/{id}`): figures only, from what each organisation already stores. Never a conversation, a
 * visitor, a person's address or knowledge content (design: provider and customer consoles, §1.1, §2 item 1).
 *
 * Computed for the page shown, not for every organisation at once: four queries over the page's ids (each figure
 * read through an index on tenant_id), then each organisation's readiness check, two organisations at a time, as the
 * console's reports share the pool with visitors' answers. docs/operations.md, "Platform health", has the cost measured.
 */
import type { Logger } from "pino";
import type { SiteHealth, TenantHealth, WidgetKind } from "@m-ai-a/protocol";
import type { Sql } from "../db/pool.js";
import { userExtras } from "../auth/console.js";
import { REPORT_QUERY_WIDTH, fewAtATime } from "../insights/fewAtATime.js";
import { isoOrNull } from "../lib/time.js";
import { widgetReadiness, type ReadinessDeps } from "../readiness/readiness.js";
import type { Services } from "../http/env.js";
import { invitationSignal, openInvitations } from "./ownerInvitation.js";

export interface HealthDeps {
  readiness: ReadinessDeps;
  /** DEFAULT_DAILY_TOKEN_BUDGET: a site's budget when neither it nor its organisation sets one (0: no limit). */
  defaultDailyBudget: number | null;
  log?: Pick<Logger, "warn">;
}

export const healthDeps = (s: Pick<Services, "sql" | "models" | "cfg" | "secretsKey" | "log">): HealthDeps => ({
  readiness: {
    sql: s.sql,
    models: s.models,
    defaultRetentionDays: s.cfg.DEFAULT_RETENTION_DAYS,
    secretsKey: s.secretsKey,
    publicBaseUrl: s.cfg.PUBLIC_BASE_URL,
    warnDays: s.cfg.MODEL_EXPIRY_WARNING_DAYS,
    evalPassPercent: s.cfg.READINESS_EVAL_PASS_PERCENT,
  },
  defaultDailyBudget: s.cfg.DEFAULT_DAILY_TOKEN_BUDGET,
  log: s.log,
});

interface PeopleRow {
  tenant_id: string;
  active: number;
  owners: number;
  owners_without_factor: number;
  last_sign_in: Date | null;
}
interface SiteRow {
  tenant_id: string;
  id: string;
  name: string;
  kind: WidgetKind | null;
  paused: boolean;
  used: string | number;
  own_budget: number | null;
  tenant_budget: number | null;
}
interface ActivityRow {
  tenant_id: string;
  last_conversation: Date | null;
  waiting: number;
  failing: number;
  failing_since: Date | null;
  tokens_today: string | number | null;
}
type Open = { blocking: number; advice: number };

/** A site's daily budget as the widget's answers apply it (lib/rateLimit.ts budgetUsedUp): 0 or none is no limit. */
export const siteBudget = (own: number | null, tenant: number | null, installation: number | null): number | null => {
  const budget = own ?? tenant ?? installation ?? null;
  return budget ? budget : null;
};

/** Health of each organisation in `ids` (unknown ids are left out). `sites`: each site's figures too (the customer page). */
export async function tenantHealth(d: HealthDeps, ids: readonly string[], opts: { sites?: boolean } = {}): Promise<Map<string, TenantHealth>> {
  const out = new Map<string, TenantHealth>();
  const list = [...new Set(ids)];
  if (!list.length) return out;
  const { sql } = d.readiness;
  const [people, sites, activity, invitations] = await fewAtATime(REPORT_QUERY_WIDTH, [
    () => peopleOf(sql, list), () => sitesOf(sql, list), () => activityOf(sql, list), () => openInvitations(sql, list),
  ] as const);
  const readiness = await readinessOf(d, [...new Set(sites.map((s) => s.tenant_id))]);
  const computedAt = new Date().toISOString();
  for (const a of activity) {
    const id = a.tenant_id;
    const p = people.find((r) => r.tenant_id === id);
    const ready = readiness.get(id);
    const invitation = invitations.get(id);
    const siteList: SiteHealth[] = sites
      .filter((s) => s.tenant_id === id)
      .map((s) => {
        const open = ready?.get(s.id) ?? null;
        return {
          id: s.id,
          name: s.name,
          kind: s.kind ?? "website",
          paused: s.paused,
          ready: open ? open.blocking === 0 : null,
          open,
          tokensToday: Number(s.used),
          dailyBudget: siteBudget(s.own_budget, s.tenant_budget, d.defaultDailyBudget),
        };
      });
    const shares = siteList.flatMap((s) => (s.dailyBudget ? [s.tokensToday / s.dailyBudget] : []));
    // Unknown when a site's readiness could not be computed: never counted as ready.
    const known = siteList.every((s) => s.open !== null);
    out.set(id, {
      lastConversationAt: isoOrNull(a.last_conversation),
      lastSignInAt: isoOrNull(p?.last_sign_in ?? null),
      people: { active: p?.active ?? 0, owners: p?.owners ?? 0, ownersWithoutSecondFactor: p?.owners_without_factor ?? 0 },
      ownerInvitation: invitation ? invitationSignal(invitation) : null,
      sites: {
        total: siteList.length,
        paused: siteList.filter((s) => s.paused).length,
        notReady: known ? siteList.filter((s) => s.ready === false).length : null,
        blockingSteps: known ? siteList.reduce((n, s) => n + (s.open?.blocking ?? 0), 0) : null,
      },
      tokensToday: Number(a.tokens_today ?? 0),
      budgetUsedToday: shares.length ? Math.round(Math.max(...shares) * 10_000) / 10_000 : null,
      sitesOverBudget: shares.filter((x) => x >= 1).length,
      failingSources: { count: a.failing, since: isoOrNull(a.failing_since) },
      handoffsWaiting: a.waiting,
      ...(opts.sites ? { siteList } : {}),
      computedAt,
    });
  }
  return out;
}

/** People who can sign in, owners, owners with a password and no second factor, and the latest sign-in. */
function peopleOf(sql: Sql, ids: string[]) {
  return sql<PeopleRow[]>`
    SELECT p.tenant_id,
      count(*) FILTER (WHERE NOT p.disabled)::int AS active,
      count(*) FILTER (WHERE NOT p.disabled AND p.role = 'owner')::int AS owners,
      count(*) FILTER (WHERE NOT p.disabled AND p.role = 'owner' AND p.has_password AND NOT p.has_totp AND NOT p.has_passkey)::int AS owners_without_factor,
      max(p.last_login_at) AS last_sign_in
    FROM (
      SELECT u.tenant_id, u.disabled, u.role, u.last_login_at, u.password_hash IS NOT NULL AS has_password,
        u.totp_secret_enc IS NOT NULL AS has_totp, ${userExtras(sql, "u")}
      FROM console_users u WHERE u.tenant_id = ANY(${ids})
    ) p
    GROUP BY p.tenant_id`;
}

/** Each site with today's tokens (UTC day, as the budget counts them) and the budgets it falls back on. */
function sitesOf(sql: Sql, ids: string[]) {
  return sql<SiteRow[]>`
    SELECT w.tenant_id, w.id, w.name, w.kind, w.paused_at IS NOT NULL AS paused,
      coalesce(u.input_tokens + u.output_tokens, 0) AS used,
      w.daily_token_budget AS own_budget, t.daily_token_budget AS tenant_budget
    FROM widgets w
    JOIN tenants t ON t.id = w.tenant_id
    LEFT JOIN usage_ledger u ON u.tenant_id = w.tenant_id AND u.widget_id = w.id AND u.day = (now() AT TIME ZONE 'UTC')::date
    WHERE w.tenant_id = ANY(${ids})
    ORDER BY w.tenant_id, w.created_at, w.id`;
}

/**
 * Per organisation, each figure read through its own index: the latest conversation (tenant_id, updated_at), visitors
 * waiting for a person (the partial index on handoff_at), failing sources (tenant_id) and today's tokens (the ledger's
 * key). One row per organisation that exists.
 */
function activityOf(sql: Sql, ids: string[]) {
  return sql<ActivityRow[]>`
    SELECT t.id AS tenant_id,
      (SELECT max(c.updated_at) FROM conversations c WHERE c.tenant_id = t.id) AS last_conversation,
      (SELECT count(*) FROM conversations c WHERE c.tenant_id = t.id AND c.handoff_at IS NOT NULL
         AND c.handoff_resolved_at IS NULL AND c.mode = 'assistant' AND c.deleted_at IS NULL)::int AS waiting,
      (SELECT count(*) FROM knowledge_sources k WHERE k.tenant_id = t.id AND k.status = 'failed')::int AS failing,
      (SELECT min(coalesce(k.failing_since, k.updated_at)) FROM knowledge_sources k WHERE k.tenant_id = t.id AND k.status = 'failed') AS failing_since,
      (SELECT sum(u.input_tokens + u.output_tokens) FROM usage_ledger u WHERE u.tenant_id = t.id AND u.day = (now() AT TIME ZONE 'UTC')::date) AS tokens_today
    FROM tenants t WHERE t.id = ANY(${ids})
    ORDER BY t.id`;
}

/**
 * Each organisation's readiness check (the one GET /v1/admin/readiness runs), two at a time. One that cannot be
 * computed is left out and logged: its figures read "unknown" (null), never "ready".
 */
async function readinessOf(d: HealthDeps, ids: string[]): Promise<Map<string, Map<string, Open>>> {
  const out = new Map<string, Map<string, Open>>();
  await fewAtATime(
    REPORT_QUERY_WIDTH,
    ids.map((id) => async () => {
      try {
        const rows = await widgetReadiness(d.readiness, id);
        out.set(id, new Map(rows.map((r) => [r.widgetId, { blocking: r.open.blocking, advice: r.open.advice }])));
      } catch (err) {
        d.log?.warn({ tenant: id, err: (err as Error).message }, "platform health: readiness could not be computed");
      }
    }),
  );
  return out;
}

/** Items with their health, in the order given; an id no longer there gets none. */
export async function withHealth<T extends { id: string }>(d: HealthDeps, items: readonly T[], opts: { sites?: boolean } = {}): Promise<(T & { health?: TenantHealth })[]> {
  const health = await tenantHealth(d, items.map((t) => t.id), opts);
  return items.map((t) => {
    const h = health.get(t.id);
    return h ? { ...t, health: h } : t;
  });
}
