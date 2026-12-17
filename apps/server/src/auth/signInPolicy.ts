/**
 * The sign-in policy of an organization (`tenants.sign_in_policy`, 1.0.54): who must use a second factor, how long
 * people get to set one up, and how long a console session lasts.
 *
 * - Three layers; the stricter one always applies. The installation's floor (CONSOLE_SESSION_HOURS,
 *   CONSOLE_IDLE_MINUTES, a second factor for owners and admins with at most SECOND_FACTOR_GRACE_DAYS to set it up),
 *   the organization's policy (an owner's choice), and each person's own factors. No policy stored: the floor, as before.
 * - Where it is read: sign-in asks for a second factor through secondFactorRequired (signIn.ts), which reads the policy
 *   of the account's organization; a promotion's grace comes from promotionGraceSql (console.ts); a session in the
 *   browser's cookie ends after the organization's "no console open" limit (idleMinutesSql, cookieSession.ts); and no
 *   console session outlives the organization's maximum: a trigger shortens every new row (migration 072), and a change
 *   of the policy shortens the rows already there.
 * - Changing it (changeSignInPolicy): owners only, confirmed again on a session in the browser's cookie, under the
 *   organization's row lock. The person changing it must meet it first: an owner signed in with a password has a second
 *   factor. Everyone the policy starts asking for a second factor gets the policy's grace to set it up; no rule removes a
 *   way to sign in, so nobody is locked out: whoever has no factor yet sets one up at the next sign-in.
 * - A single sign-on session leaves the second factor to the organization's identity provider, as before.
 * - The provider's own organization (`tenants.kind = 'platform'`) keeps fixed rules, written by the database whatever
 *   writes the row (migration 072); its owners cannot change them.
 */
import { SIGN_IN_GRACE_DAYS_MAX, SIGN_IN_IDLE_MINUTES_MIN, SignInPolicy, type SignInPolicyInput, type SignInPolicyView, type SignInPresets, type SignInRules } from "@m-ai-a/protocol";
import type { Config } from "../config.js";
import type { Sql } from "../db/pool.js";
import { badRequest, conflictBecause, notFound } from "../lib/errors.js";
import { userExtras } from "./console.js";

type Tx = Sql | import("postgres").TransactionSql<{}>;
export type Floor = Pick<Config, "CONSOLE_SESSION_HOURS" | "CONSOLE_IDLE_MINUTES">;

/** Businesses: the installation's own defaults (owners and admins, 7 days, 12 hours, 60 minutes). */
export const STANDARD: SignInRules = { secondFactor: "admins", graceDays: 7, adminGraceDays: 7, sessionHours: 12, idleMinutes: 60 };
/** Public bodies and strict customers: everyone, 3 days (owners and admins at once), 8 hours, 30 minutes. */
export const STRICT: SignInRules = { secondFactor: "everyone", graceDays: 3, adminGraceDays: 0, sessionHours: 8, idleMinutes: 30 };
/** The provider's own organization; the same values are written by migration 072 (`tenants_platform_sign_in`). */
export const PLATFORM: SignInRules = { secondFactor: "everyone", graceDays: 0, adminGraceDays: 0, sessionHours: 8, idleMinutes: 30 };

/** The installation's floor: no organization goes below it. */
export const floorOf = (cfg: Floor): SignInRules => ({
  secondFactor: "admins",
  graceDays: SIGN_IN_GRACE_DAYS_MAX,
  adminGraceDays: SIGN_IN_GRACE_DAYS_MAX,
  sessionHours: cfg.CONSOLE_SESSION_HOURS,
  idleMinutes: cfg.CONSOLE_IDLE_MINUTES,
});

/** The stricter of two "no console open" limits, where 0 is none. */
const stricterIdle = (a: number, b: number): number => (a <= 0 ? Math.max(b, 0) : b <= 0 ? a : Math.min(a, b));

/** Rules within the floor: each one the stricter of the two. */
export const within = (r: SignInRules, floor: SignInRules): SignInRules => ({
  secondFactor: r.secondFactor === "everyone" || floor.secondFactor === "everyone" ? "everyone" : "admins",
  graceDays: Math.min(r.graceDays, floor.graceDays),
  adminGraceDays: Math.min(r.adminGraceDays, floor.adminGraceDays),
  sessionHours: Math.min(r.sessionHours, floor.sessionHours),
  idleMinutes: stricterIdle(r.idleMinutes, floor.idleMinutes),
});

export const presetsOf = (cfg: Floor): SignInPresets => {
  const floor = floorOf(cfg);
  return { standard: within(STANDARD, floor), strict: within(STRICT, floor) };
};

const sameRules = (a: SignInRules, b: SignInRules): boolean =>
  a.secondFactor === b.secondFactor && a.graceDays === b.graceDays && a.adminGraceDays === b.adminGraceDays && a.sessionHours === b.sessionHours && a.idleMinutes === b.idleMinutes;

/**
 * The stored policy as written, or null when none was chosen. A stored value that does not read as a policy (it never
 * should) counts as Strict: a damaged value must not loosen anything.
 */
export function storedPolicy(stored: unknown): SignInPolicy | null {
  if (stored === null || stored === undefined) return null;
  const r = SignInPolicy.safeParse(stored);
  return r.success ? r.data : { preset: "strict", ...STRICT };
}

/** What applies to an organization: its policy within the floor, or the floor when no owner chose one. */
export function policyOf(stored: unknown, cfg: Floor): { policy: SignInPolicy; chosen: boolean } {
  const floor = floorOf(cfg);
  const saved = storedPolicy(stored);
  if (!saved) return { policy: { preset: sameRules(floor, within(STANDARD, floor)) ? "standard" : "custom", ...floor }, chosen: false };
  const { preset, ...rules } = saved;
  return { policy: { preset, ...within(rules, floor) }, chosen: true };
}

/** The "no console open" limit within the floor's `floor` minutes for an organization's stored policy (0: none). */
export const idleMinutesOf = (floor: number, stored: unknown): number => stricterIdle(floor, storedPolicy(stored)?.idleMinutes ?? 0);

/** Whether the organization's policy asks every person (not only owners and admins) for a second factor. */
export const secondFactorForEveryone = (stored: unknown): boolean => storedPolicy(stored)?.secondFactor === "everyone";

// ---------------------------------------------------------------- the policy in SQL (alias `t` for tenants)

/** The "no console open" limit of the organization `t` in minutes, within the floor's `floor` (0: none). */
export const idleMinutesSql = (sql: Tx, floor: number) => {
  const own = sql`coalesce((t.sign_in_policy ->> 'idleMinutes')::int, 0)`;
  return sql`(CASE WHEN ${own} <= 0 THEN ${floor}::int WHEN ${floor}::int <= 0 THEN ${own} ELSE least(${floor}::int, ${own}) END)`;
};

/** A cookie session `s` of organization `t` is used recently enough for its "no console open" limit. */
export const idleAliveSql = (sql: Tx, floor: number) =>
  sql`(${idleMinutesSql(sql, floor)} <= 0 OR s.last_seen_at > now() - make_interval(mins => ${idleMinutesSql(sql, floor)}))`;

/**
 * Days an owner or admin promoted without a second factor gets to set one up, for a row of console_users (alias
 * `console_users`): the organization's, at most the floor's.
 */
export const promotionGraceSql = (sql: Tx) =>
  sql`least(${SIGN_IN_GRACE_DAYS_MAX}::int, coalesce((SELECT (g.sign_in_policy ->> 'adminGraceDays')::int FROM tenants g WHERE g.id = console_users.tenant_id), ${SIGN_IN_GRACE_DAYS_MAX}::int))`;

/** The person's organization asks everyone for a second factor (a row of console_users, alias `console_users`). */
export const everyoneSql = (sql: Tx) =>
  sql`coalesce((SELECT e.sign_in_policy ->> 'secondFactor' = 'everyone' FROM tenants e WHERE e.id = console_users.tenant_id), false)`;

// ---------------------------------------------------------------- reading and changing

/** Enabled people with a password whom the policy asks for a second factor and who have none yet. */
async function withoutSecondFactor(tx: Tx, tenantId: string, everyone: boolean): Promise<number> {
  const [r] = await tx<{ n: number }[]>`
    SELECT count(*)::int AS n FROM (SELECT u.role, u.totp_secret_enc, ${userExtras(tx, "u")} FROM console_users u
      WHERE u.tenant_id = ${tenantId} AND NOT u.disabled AND u.password_hash IS NOT NULL) p
    WHERE p.totp_secret_enc IS NULL AND NOT p.has_passkey ${everyone ? tx`` : tx`AND p.role IN ('owner', 'admin')`}`;
  return r!.n;
}

/** The organization's policy as the console shows it; null for an unknown organization. */
export async function signInPolicyView(tx: Tx, cfg: Floor, tenantId: string): Promise<SignInPolicyView | null> {
  const [t] = await tx<{ sign_in_policy: unknown }[]>`SELECT sign_in_policy FROM tenants WHERE id = ${tenantId}`;
  if (!t) return null;
  const { policy, chosen } = policyOf(t.sign_in_policy, cfg);
  return { policy, chosen, floor: floorOf(cfg), presets: presetsOf(cfg), withoutSecondFactor: await withoutSecondFactor(tx, tenantId, policy.secondFactor === "everyone") };
}

/** Who is changing the policy: a person and how their session signed in, or an admin key (null person). */
export interface PolicyChanger {
  userId: string | null;
  /** How the session signed in: any but `sso` (null: not known) must already have a second factor. */
  method: "password" | "sso" | "key" | null;
}

export const belowFloor = (rule: keyof SignInRules, floor: number | string) =>
  badRequest(`this rule is looser than the installation allows (${rule}: at most ${floor})`, { reason: "below_floor", rule, floor });

/** The rules a request asks for: a preset as it applies here, or each rule sent, refused when looser than the floor. */
export function requestedRules(input: SignInPolicyInput, cfg: Floor): SignInRules {
  const floor = floorOf(cfg);
  if (input.preset !== "custom") return presetsOf(cfg)[input.preset];
  const { preset: _preset, ...rules } = input;
  if (rules.graceDays > floor.graceDays) throw belowFloor("graceDays", floor.graceDays);
  if (rules.adminGraceDays > floor.adminGraceDays) throw belowFloor("adminGraceDays", floor.adminGraceDays);
  if (rules.sessionHours > floor.sessionHours) throw belowFloor("sessionHours", floor.sessionHours);
  if (floor.idleMinutes > 0 && (rules.idleMinutes <= 0 || rules.idleMinutes > floor.idleMinutes)) throw belowFloor("idleMinutes", floor.idleMinutes);
  if (rules.idleMinutes > 0 && rules.idleMinutes < SIGN_IN_IDLE_MINUTES_MIN) {
    throw badRequest(`the console keeps a session alive every few minutes: at least ${SIGN_IN_IDLE_MINUTES_MIN} minutes`, { reason: "idle_too_short", minimum: SIGN_IN_IDLE_MINUTES_MIN });
  }
  return rules;
}

/**
 * Changes the organization's policy, in the caller's transaction (owners only: the route checks the role and the
 * confirmation). Refused (409) for the provider's own organization (`platform_policy`) and for an owner with no second
 * factor who did not sign in through single sign-on (`second_factor_first`). Returns the policy before and after.
 *
 * - A second factor for everyone, newly: each person who has none gets the policy's grace from now (0: at their next
 *   sign-in). Back to owners and admins: the others' dates are cleared.
 * - Sessions older than the new maximum end now (their expiry moves to their start plus the maximum).
 * - Locks: the organization's row, then its people's rows in id order (the order a role change and endPasswordWork take).
 */
export async function changeSignInPolicy(
  tx: Tx,
  cfg: Floor,
  tenantId: string,
  input: SignInPolicyInput,
  who: PolicyChanger,
): Promise<{ before: SignInPolicy; after: SignInPolicy; chosenBefore: boolean }> {
  const [t] = await tx<{ sign_in_policy: unknown }[]>`SELECT sign_in_policy FROM tenants WHERE id = ${tenantId} FOR NO KEY UPDATE`;
  if (!t) throw notFound("organization");
  if (storedPolicy(t.sign_in_policy)?.preset === "platform") {
    throw conflictBecause("the provider's own organization keeps its fixed sign-in rules", "platform_policy");
  }
  const rules = requestedRules(input, cfg);
  const { policy: before, chosen: chosenBefore } = policyOf(t.sign_in_policy, cfg);
  await tx`SELECT 1 FROM console_users WHERE tenant_id = ${tenantId} ORDER BY id FOR NO KEY UPDATE`;
  if (who.userId && who.method !== "sso") {
    const [me] = await tx<{ totp: boolean; has_passkey: boolean }[]>`
      SELECT u.totp_secret_enc IS NOT NULL AS totp, ${userExtras(tx, "u")} FROM console_users u WHERE u.id = ${who.userId}`;
    if (!me || !(me.totp || me.has_passkey)) {
      throw conflictBecause("set up your own two-step verification first (My account): the sign-in policy applies to you too", "second_factor_first");
    }
  }
  const after: SignInPolicy = { preset: input.preset, ...rules };
  await tx`UPDATE tenants SET sign_in_policy = ${tx.json(after as never)} WHERE id = ${tenantId}`;
  if (rules.secondFactor === "everyone" && before.secondFactor !== "everyone") {
    await tx`
      UPDATE console_users u SET second_factor_due_at = now() + make_interval(days => ${rules.graceDays}), updated_at = now()
      FROM (SELECT x.id, x.totp_secret_enc, ${userExtras(tx, "x")} FROM console_users x WHERE x.tenant_id = ${tenantId}) p
      WHERE u.id = p.id AND u.role NOT IN ('owner', 'admin') AND p.totp_secret_enc IS NULL AND NOT p.has_passkey`;
  } else if (rules.secondFactor !== "everyone" && before.secondFactor === "everyone") {
    await tx`UPDATE console_users SET second_factor_due_at = NULL, updated_at = now() WHERE tenant_id = ${tenantId} AND role NOT IN ('owner', 'admin') AND second_factor_due_at IS NOT NULL`;
  }
  const hours = Math.min(rules.sessionHours, cfg.CONSOLE_SESSION_HOURS);
  await tx`
    UPDATE console_sessions SET expires_at = least(expires_at, created_at + make_interval(hours => ${hours}))
    WHERE expires_at > created_at + make_interval(hours => ${hours})
      AND (user_id IN (SELECT id FROM console_users WHERE tenant_id = ${tenantId}) OR key_id IN (SELECT id FROM admin_keys WHERE tenant_id = ${tenantId}))`;
  return { before, after: { preset: after.preset, ...within(rules, floorOf(cfg)) }, chosenBefore };
}
