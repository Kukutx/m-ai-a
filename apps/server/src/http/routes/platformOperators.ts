/**
 * The platform's own people and tools (1.0.55): who is calling, the operators and their roles, named platform keys
 * and the platform log. Operators change only here, never through their organization's own console.
 */
import type { Context, Hono } from "hono";
import {
  CreatedPlatformApiKey,
  PLATFORM_ROLE_PERMISSIONS,
  PlatformApiKeyInput,
  PlatformApiKeyList,
  PlatformLogList,
  PlatformLogQuery,
  PlatformMe,
  PlatformOperator,
  PlatformOperatorInvite,
  PlatformOperatorInvited,
  PlatformOperatorList,
  PlatformOperatorPatch,
  type PlatformPermission,
  type PlatformRole,
} from "@m-ai-a/protocol";
import { LINK_SECONDS } from "../../auth/limits.js";
import { issueLink, linkFor } from "../../auth/links.js";
import { mailText } from "../../auth/mailTexts.js";
import { platformCan, platformRolePermissions, requirePlatform } from "../../auth/permissions.js";
import { badRequest, conflictBecause, notFound, unauthorized } from "../../lib/errors.js";
import { organizationForPeople } from "../../lib/firstRunOrganization.js";
import { trySend } from "../../lib/mail.js";
import { createPlatformKey, listPlatformKeys, revokePlatformKey } from "../../platform/keys.js";
import { listPlatformLog, recordPlatformLog } from "../../platform/log.js";
import {
  createOperator,
  enabledPlatformOwners,
  getOperator,
  listOperators,
  lockOperators,
  removeOperator,
  toOperator,
  updateOperator,
} from "../../platform/operators.js";
import { ensurePlatformOrganization, platformOrganizationId } from "../../platform/organization.js";
import { param, route } from "../define.js";
import type { AppEnv, Services } from "../env.js";

const LAST_PLATFORM_OWNER = "the platform needs an enabled platform owner: make another operator one first";

/** A role that can do something the other cannot. */
const widens = (from: PlatformRole, to: PlatformRole): boolean => PLATFORM_ROLE_PERMISSIONS[to].some((p) => !PLATFORM_ROLE_PERMISSIONS[from].includes(p));

export function platformOperatorRoutes(app: Hono<AppEnv>, s: Services): void {
  const { sql, cfg } = s;
  const O = "Platform: operators";

  /**
   * Under the operators' lock: an operator caller still holds `p` as their row stands now. One demoted or disabled while
   * this request waited (by another owner's call) is refused, not served on the role it started with.
   */
  const stillHolds = async (tx: Parameters<typeof getOperator>[0], c: Context<AppEnv>, platformId: string, p: PlatformPermission) => {
    const op = c.get("operator");
    if (op.kind !== "operator") return;
    const me = await getOperator(tx, platformId, op.id!);
    if (!me || me.disabled) throw unauthorized("your console session has ended; sign in again");
    requirePlatform({ ...op, role: me.platform_role, permissions: platformRolePermissions(me.platform_role) }, p);
  };

  /** The operator of the `{id}` path, when the caller may change them (not themselves). */
  const notSelf = (c: Context<AppEnv>) => {
    const op = c.get("operator");
    if (op.kind === "operator" && op.id === param(c, "id")) throw badRequest("you cannot change or remove yourself; ask another platform owner", { reason: "self" });
  };

  route(app, {
      method: "get", path: "/v1/platform/me", tag: O, summary: "Who is calling the platform API",
      description: "An operator (with their platform role), a platform key (with its role) or the shared token, and the permissions each holds.",
      auth: "platform", permission: "platform:tenants.read", response: { status: 200, schema: PlatformMe },
    },
    async (c) => {
      const op = c.get("operator");
      const id = op.tenantId ?? (await platformOrganizationId(sql));
      const [org] = id ? await sql<{ id: string; name: string }[]>`SELECT id, name FROM tenants WHERE id = ${id}` : [];
      const me: PlatformMe = {
        kind: op.kind, id: op.id, name: op.name, email: op.email, role: op.role, permissions: [...op.permissions].sort(), organization: org ?? null,
      };
      return c.json(me);
    });

  route(app, {
      method: "get", path: "/v1/platform/operators", tag: O, summary: "List the operators",
      auth: "platform", permission: "platform:operators.read", response: { status: 200, schema: PlatformOperatorList },
    },
    async (c) => {
      const id = await platformOrganizationId(sql);
      return c.json({ items: id ? (await listOperators(sql, id)).map(toOperator) : [] });
    });

  route(app, {
      method: "post", path: "/v1/platform/operators", confirm: { action: "platform.operator", when: "on-change" }, tag: O, summary: "Invite an operator",
      description:
        "An account in the platform organization with the role given, and an invitation link (72 hours): e-mailed when the server can send e-mail " +
        "(`send`, default true), `url` only when it was not. The link opens the new console where it is served to operators (`CONSOLE_PREVIEW`), " +
        "else the classic one. Needs `platform:operators.manage`; the shared token may invite a `platform_owner` " +
        "only while the platform has no enabled one (the first operator). `409 email_taken` when an operator has the address, " +
        "`409 address_in_customer` when a customer organization has it (an operator holds no customer membership). The operator signs in to " +
        "the console like anyone else and sets up a second factor before using the platform. Confirmed again (every invitation gives access), " +
        "after the permission check.",
      auth: "platform", permission: "platform:operators.read", body: PlatformOperatorInvite, response: { status: 201, schema: PlatformOperatorInvited },
    },
    async (c, { body }) => {
      const op = c.get("operator");
      const bootstrap = op.kind === "token" && body.role === "platform_owner";
      if (!platformCan(op, "platform:operators.manage") && !bootstrap) requirePlatform(op, "platform:operators.manage");
      const platform = await ensurePlatformOrganization(sql);
      const { operator, link } = await sql.begin(async (tx) => {
        await lockOperators(tx, platform.id);
        if (!platformCan(op, "platform:operators.manage") && (await enabledPlatformOwners(tx, platform.id)) > 0) requirePlatform(op, "platform:operators.manage");
        await stillHolds(tx, c, platform.id, "platform:operators.manage");
        // Every invitation gives access: asked here, once the caller is known to be allowed (not before the refusal).
        await c.get("confirm")?.("platform.operator", tx);
        const row = await createOperator(tx, platform.id, { email: body.email, name: body.name, role: body.role });
        const link = await issueLink(tx, row.id, "invite", op.kind === "operator" ? `user:${op.id}` : `platform:${op.kind}`);
        await recordPlatformLog(tx, c, { action: "operators.invite", status: 201, tenantId: null, target: { type: "operator", id: row.id }, changes: { email: body.email, role: body.role } });
        return { operator: row, link };
      });
      const url = await linkFor(sql, cfg, { tenantId: platform.id }, link.token);
      const send = body.send ?? s.mailer.configured;
      const text = mailText({ kind: "invite", organisation: await organizationForPeople(sql, platform, cfg), inviter: op.kind === "operator" ? op.name : null, url, hours: LINK_SECONDS.invite / 3600 });
      const sent = send && (await trySend(s.mailer, s.log, "invite", { to: operator.email, ...text }));
      return c.json({ operator: toOperator(operator), invitation: { expiresAt: link.expiresAt.toISOString(), sent, ...(sent ? {} : { url }) } } satisfies PlatformOperatorInvited, 201);
    });

  route(app, {
      method: "patch", path: "/v1/platform/operators/{id}", confirm: { action: "platform.operator", when: "on-change" }, tag: O, summary: "Change an operator",
      description:
        "Name, role, or disabled. A new role or disabling ends the operator's sessions and support access at once. Not oneself (`400 self`); " +
        "the last enabled `platform_owner` keeps the role and stays enabled (`409 last_platform_owner`). A role that can do more, or enabling, " +
        "is confirmed again.",
      auth: "platform", permission: "platform:operators.manage", body: PlatformOperatorPatch, response: { status: 200, schema: PlatformOperator },
    },
    async (c, { body }) => {
      notSelf(c);
      const platformId = await platformOrganizationId(sql);
      if (!platformId) throw notFound("operator");
      const updated = await sql.begin(async (tx) => {
        await lockOperators(tx, platformId);
        await stillHolds(tx, c, platformId, "platform:operators.manage");
        const now = await getOperator(tx, platformId, param(c, "id"));
        if (!now) throw notFound("operator");
        const next = { role: body.role ?? now.platform_role, disabled: body.disabled ?? now.disabled };
        const ownerLeaves = now.platform_role === "platform_owner" && !now.disabled && (next.role !== "platform_owner" || next.disabled);
        if (ownerLeaves && (await enabledPlatformOwners(tx, platformId)) <= 1) throw conflictBecause(LAST_PLATFORM_OWNER, "last_platform_owner");
        if ((now.disabled && !next.disabled) || widens(now.platform_role, next.role)) await c.get("confirm")?.("platform.operator", tx);
        const row = await updateOperator(tx, platformId, now.id, {
          name: body.name,
          role: body.role !== undefined && body.role !== now.platform_role ? body.role : undefined,
          disabled: body.disabled !== undefined && body.disabled !== now.disabled ? body.disabled : undefined,
        });
        await recordPlatformLog(tx, c, { action: "operators.update", status: 200, tenantId: null, target: { type: "operator", id: now.id }, changes: body });
        return row!;
      });
      return c.json(toOperator(updated));
    });

  route(app, {
      method: "delete", path: "/v1/platform/operators/{id}", tag: O, summary: "Remove an operator",
      description: "Ends their sessions and support access at once. Not oneself (`400 self`); never the last enabled `platform_owner` (`409 last_platform_owner`).",
      auth: "platform", permission: "platform:operators.manage", response: { status: 204 },
    },
    async (c) => {
      notSelf(c);
      const platformId = await platformOrganizationId(sql);
      if (!platformId) throw notFound("operator");
      await sql.begin(async (tx) => {
        await lockOperators(tx, platformId);
        await stillHolds(tx, c, platformId, "platform:operators.manage");
        const now = await getOperator(tx, platformId, param(c, "id"));
        if (!now) throw notFound("operator");
        if (now.platform_role === "platform_owner" && !now.disabled && (await enabledPlatformOwners(tx, platformId)) <= 1) {
          throw conflictBecause(LAST_PLATFORM_OWNER, "last_platform_owner");
        }
        await removeOperator(tx, platformId, now.id);
        await recordPlatformLog(tx, c, { action: "operators.remove", status: 204, tenantId: null, target: { type: "operator", id: now.id }, changes: { email: now.email } });
      });
      return c.body(null, 204);
    });

  const K = "Platform: keys";
  route(app, {
      method: "get", path: "/v1/platform/keys", tag: K, summary: "List the platform keys",
      auth: "platform", permission: "platform:keys.manage", response: { status: 200, schema: PlatformApiKeyList },
    },
    async (c) => c.json({ items: await listPlatformKeys(sql) }));

  route(app, {
      method: "post", path: "/v1/platform/keys", confirm: { action: "platform.key", when: "always" }, tag: K, summary: "Create a platform key",
      description:
        "For automation of the platform API: one role (`operations`, `billing` or `viewer`), an expiry (default 90 days, at most 365). " +
        "The key (`ga_platform_…`) is shown once. It opens /v1/platform only, never a customer's /v1/admin or /mcp.",
      auth: "platform", permission: "platform:keys.manage", body: PlatformApiKeyInput, response: { status: 201, schema: CreatedPlatformApiKey },
    },
    async (c, { body }) => {
      const op = c.get("operator");
      const created = await sql.begin(async (tx) => {
        if (op.kind === "operator") {
          await lockOperators(tx, op.tenantId!);
          await stillHolds(tx, c, op.tenantId!, "platform:keys.manage");
        }
        const k = await createPlatformKey(tx, { name: body.name, role: body.role, days: body.days, createdBy: op.kind === "operator" ? op.id : null });
        await recordPlatformLog(tx, c, { action: "platform-keys.create", status: 201, tenantId: null, target: { type: "platform-key", id: k.apiKey.id }, changes: body });
        return k;
      });
      return c.json({ apiKey: created.apiKey, key: created.key } satisfies CreatedPlatformApiKey, 201);
    });

  route(app, {
      method: "delete", path: "/v1/platform/keys/{id}", tag: K, summary: "Revoke a platform key",
      description: "It stops working at once.",
      auth: "platform", permission: "platform:keys.manage", response: { status: 204 },
    },
    async (c) => {
      const op = c.get("operator");
      await sql.begin(async (tx) => {
        if (op.kind === "operator") {
          await lockOperators(tx, op.tenantId!);
          await stillHolds(tx, c, op.tenantId!, "platform:keys.manage");
        }
        if (!(await revokePlatformKey(tx, param(c, "id")))) throw notFound("platform key");
        await recordPlatformLog(tx, c, { action: "platform-keys.revoke", status: 204, tenantId: null, target: { type: "platform-key", id: param(c, "id") } });
      });
      return c.body(null, 204);
    });

  route(app, {
      method: "get", path: "/v1/platform/log", tag: "Platform: log", summary: "The platform log",
      description:
        "Every action of the operators, platform keys and the shared token (and the platform's scheduled jobs), newest first, with the customer each " +
        "was about. `tenantId`: about this customer; `actorId`: by this operator or key; `action`: exact, or a prefix ending in `.`.",
      auth: "platform", permission: "platform:log.read", query: PlatformLogQuery, response: { status: 200, schema: PlatformLogList },
    },
    async (c, { query }) => c.json(await listPlatformLog(sql, query)));
}
