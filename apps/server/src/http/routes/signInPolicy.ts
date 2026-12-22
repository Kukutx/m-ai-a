/**
 * The sign-in policy of an organization (1.0.54; auth/signInPolicy.ts): read and changed by its owners in the admin
 * API, read by the platform for each customer.
 */
import type { Context, Hono } from "hono";
import { SignInFloorView, SignInPolicyInput, SignInPolicyView } from "@m-ai-a/protocol";
import { notifyOwners, type NoticeActor } from "../../auth/securityMail.js";
import { changeSignInPolicy, floorOf, presetsOf, signInPolicyView, type PolicyChanger } from "../../auth/signInPolicy.js";
import { sha256 } from "../../lib/crypto.js";
import { forbidden, notFound } from "../../lib/errors.js";
import { param, route } from "../define.js";
import type { AppEnv, Services } from "../env.js";

const A = "Admin: settings";
const P = "Platform: tenants";

/**
 * The platform's permission for these reads (platform roles, 1.0.55): honoured where the route layer knows it; without
 * it the platform API's own token guards them, as every platform route.
 */
const PLATFORM_READ = { permission: "platform:tenants.read" } as const;

export function signInPolicyRoutes(app: Hono<AppEnv>, s: Services): void {
  const { sql, cfg } = s;

  const keyPrefix = async (id: string) => (await sql<{ prefix: string }[]>`SELECT prefix FROM admin_keys WHERE id = ${id}`)[0]?.prefix ?? null;

  /** How the caller's session signed in: a single sign-on session leaves the second factor to the provider. */
  const changer = async (c: Context<AppEnv>): Promise<PolicyChanger> => {
    const actor = c.get("actor");
    if (actor.type !== "user") return { userId: null, method: "key" };
    const cookie = c.get("cookieSession");
    if (cookie) return { userId: actor.id, method: cookie.method };
    const token = c.get("consoleToken");
    const [r] = token ? await sql<{ method: "password" | "sso" }[]>`SELECT method FROM console_sessions WHERE token_hash = ${sha256(token)}` : [];
    return { userId: actor.id, method: r?.method ?? null };
  };

  route(app, {
      method: "get", path: "/v1/admin/settings/sign-in-policy", tag: A, summary: "The organization's sign-in policy",
      description:
        "Who must use two-step verification, how many days people get to set it up, and how long a console session lasts: the rules that apply " +
        "now (`policy`, within the installation's `floor`), whether an owner chose them (`chosen`), the presets as they apply here, and how many " +
        "people the policy asks for a second factor who have none yet.",
      auth: "admin", response: { status: 200, schema: SignInPolicyView },
    },
    async (c) => c.json((await signInPolicyView(sql, cfg, c.get("tenantId")))!));

  route(app, {
      method: "put", path: "/v1/admin/settings/sign-in-policy", confirm: { action: "settings.sign-in-policy", when: "on-change" }, tag: A,
      summary: "Change the organization's sign-in policy",
      description:
        "Owners only (`403 owner_only`, action `settings.sign-in-policy`); confirmed again on a session in the browser's cookie. `standard` and `strict` " +
        "take the preset's rules as they apply on this installation; `custom` sends each rule, and one looser than the installation's is refused " +
        "(`400 below_floor`, with `rule` and `floor`). An owner signed in with a password must have a second factor first (`409 second_factor_first`); " +
        "the provider's own organization keeps fixed rules (`409 platform_policy`). Asking everyone for a second factor gives each person without one " +
        "`graceDays` from now; they set it up at their next password sign-in, so nobody is locked out. Sessions older than `sessionHours` end now. " +
        "Every owner gets an e-mail.",
      auth: "admin", body: SignInPolicyInput, response: { status: 200, schema: SignInPolicyView },
    },
    async (c, { body }) => {
      const actor = c.get("actor");
      if (actor.role !== "owner") {
        throw forbidden("only owners can change the sign-in policy", { role: actor.role, reason: "owner_only", action: "settings.sign-in-policy" });
      }
      const tenantId = c.get("tenantId");
      const who = await changer(c);
      const { before, after, chosenBefore } = await sql.begin(async (tx) => {
        // Who signs in, and how, changes: confirmed again on a session in the browser's cookie, after the role check.
        await c.get("confirm")?.("settings.sign-in-policy", tx);
        return changeSignInPolicy(tx, cfg, tenantId, body, who);
      });
      const by: NoticeActor =
        actor.type === "user" ? { type: "user", email: actor.email ?? actor.name ?? actor.id } : { type: "api_key", prefix: (await keyPrefix(actor.id)) ?? "?" };
      const { preset, ...rules } = after;
      // The same policy saved again changes nothing: no notice.
      if (!chosenBefore || JSON.stringify(Object.entries(before).sort()) !== JSON.stringify(Object.entries(after).sort())) {
        notifyOwners(s, tenantId, { kind: "sign-in-policy", preset, rules }, by);
      }
      return c.json((await signInPolicyView(sql, cfg, tenantId))!);
    });

  route(app, {
      method: "get", path: "/v1/platform/tenants/{id}/sign-in-policy", tag: P, summary: "A tenant's sign-in policy",
      description: "The same view as the tenant's owners get (GET /v1/admin/settings/sign-in-policy), read-only. Only the tenant's owners change it.",
      auth: "platform", ...PLATFORM_READ, response: { status: 200, schema: SignInPolicyView },
    },
    async (c) => {
      const view = await signInPolicyView(sql, cfg, param(c, "id"));
      if (!view) throw notFound("tenant");
      return c.json(view);
    });

  route(app, {
      method: "get", path: "/v1/platform/sign-in-policy/floor", tag: P, summary: "The installation's sign-in floor and presets",
      description: "The rules no tenant goes below (`CONSOLE_SESSION_HOURS`, `CONSOLE_IDLE_MINUTES`, two-step verification for owners and admins within 7 days), and the Standard and Strict presets as they apply on it.",
      auth: "platform", ...PLATFORM_READ, response: { status: 200, schema: SignInFloorView },
    },
    async (c) => c.json({ floor: floorOf(cfg), presets: presetsOf(cfg) } satisfies SignInFloorView));
}
