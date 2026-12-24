/**
 * The platform API (`/v1/platform/*`, 1.0.55): the provider's staff ("operators") over every customer organization.
 *
 * - Operators are the people of a reserved organization of `kind: "platform"` (the platform organization). They sign
 *   in to the console like anyone else; each holds one platform role, and the role's permissions decide which
 *   `/v1/platform` calls they may make (`403`, `reason: "platform_permission"` otherwise, with `permission`).
 * - An operator never reaches a customer's `/v1/admin`: the platform organization's own `/v1/admin` answers only its
 *   Team (read), Audit, Settings (single sign-on) and My account; anything else is `403`, `reason: "platform_route"`.
 * - Automation uses named platform keys (`ga_platform_…`): one role, an expiry, never the managing of operators or keys.
 * - The installation's shared `PLATFORM_ADMIN_TOKEN` stays for scripts: it holds `PLATFORM_TOKEN_PERMISSIONS`.
 * - The platform API is on with `PLATFORM_API=on` (or, as before, when `PLATFORM_ADMIN_TOKEN` is set and `PLATFORM_API`
 *   is unset); off, every `/v1/platform` route answers 404.
 *
 * The tenant shapes (`Tenant`, `TenantInput`, `TenantPatch`…) stay in admin.ts; this file adds the rest.
 */
import { z } from "zod";
import { AuditEvent, PLATFORM_ROLES, Tenant } from "./admin.js";
import { TenantHealth } from "./platformHealth.js";

export * from "./platformHealth.js";

const Id = z.string().min(1).max(64);
const Timestamp = z.string();
const Email = z.string().trim().toLowerCase().pipe(z.email().max(320));

// ---------------------------------------------------------------------------
// Organizations, roles and permissions
// ---------------------------------------------------------------------------

/** A customer organization, or the one platform organization whose people are the operators. */
export const TenantKind = z.enum(["customer", "platform"]);
export type TenantKind = z.infer<typeof TenantKind>;

/**
 * Platform roles, from most to least privileged:
 * - `platform_owner`: everything below; manage operators and platform keys; vendor settings; schedule a deletion.
 * - `operations`: create, label and suspend organizations; limits and token ceilings; recovery; ask for support access.
 * - `support`: read the customer list and health; ask for and use support access; search a person by e-mail.
 * - `billing`: usage and billing exports, contract fields.
 * - `viewer`: read the customer list and health.
 */
export const PlatformRole = z.enum(PLATFORM_ROLES);
export type PlatformRole = z.infer<typeof PlatformRole>;

/**
 * What a platform call needs. Each `/v1/platform` route declares one; a route without one is refused to everyone.
 * - `tenants.read`: the customer list, a customer's page and its health figures.
 * - `tenants.write`: create, rename, relabel, suspend and reactivate a customer; cancel a scheduled deletion.
 * - `tenants.delete`: schedule a customer's deletion.
 * - `tenants.export`: export a customer's data (`platform_owner` only; not the shared token).
 * - `limits.write`: limits and the daily token ceiling of a customer.
 * - `recovery`: recover a customer's access (a link to an address on record).
 * - `recovery-key`: today's recovery key (every permission, no end): the shared token only, no role holds it.
 * - `support`: ask for, enter and end support access to a customer (a named operator only, never a key or the token).
 * - `people.search`: find which organizations a person's e-mail belongs to (each search recorded).
 * - `billing.read`: usage and billing exports, contract fields.
 * - `log.read`: the platform log, every operator's actions.
 * - `operators.read`, `operators.manage`: the operators and their roles; invite, change and remove them.
 * - `keys.manage`: create and revoke named platform keys.
 * - `vendor.read`, `vendor.write`: the installation's vendor settings, sign-in page and theme.
 */
export const PlatformPermission = z.enum([
  "platform:tenants.read",
  "platform:tenants.write",
  "platform:tenants.delete",
  "platform:tenants.export",
  "platform:limits.write",
  "platform:recovery",
  "platform:recovery-key",
  "platform:support",
  "platform:people.search",
  "platform:billing.read",
  "platform:log.read",
  "platform:operators.read",
  "platform:operators.manage",
  "platform:keys.manage",
  "platform:vendor.read",
  "platform:vendor.write",
]);
export type PlatformPermission = z.infer<typeof PlatformPermission>;

const ALWAYS: readonly PlatformPermission[] = ["platform:tenants.read", "platform:operators.read", "platform:vendor.read"];

export const PLATFORM_ROLE_PERMISSIONS: Record<PlatformRole, readonly PlatformPermission[]> = {
  platform_owner: PlatformPermission.options.filter((p) => p !== "platform:recovery-key"),
  operations: [...ALWAYS, "platform:tenants.write", "platform:limits.write", "platform:recovery", "platform:support", "platform:log.read"],
  support: [...ALWAYS, "platform:support", "platform:people.search"],
  billing: [...ALWAYS, "platform:billing.read"],
  viewer: ALWAYS,
};

/** The roles a platform key may hold: none that manages operators or keys, deletes, or enters a customer. */
export const PLATFORM_KEY_ROLES = ["operations", "billing", "viewer"] as const satisfies readonly PlatformRole[];
export const PlatformKeyRole = z.enum(PLATFORM_KEY_ROLES);
export type PlatformKeyRole = z.infer<typeof PlatformKeyRole>;

/** What a platform key of this role holds: its role's permissions without support access and person search. */
export const platformKeyPermissions = (role: PlatformKeyRole): PlatformPermission[] =>
  PLATFORM_ROLE_PERMISSIONS[role].filter((p) => p !== "platform:support" && p !== "platform:people.search");

/**
 * What the installation's shared PLATFORM_ADMIN_TOKEN holds (for scripts): what it could do before 1.0.55, without
 * support access, person search, exports, the deletion of a customer and the managing of operators and keys. A deletion
 * removes a customer's data, so only a named operator schedules one, with a code of their authenticator app. One
 * exception: while the platform organization has no enabled `platform_owner`, the token may invite one (POST /v1/platform/operators).
 */
export const PLATFORM_TOKEN_PERMISSIONS: readonly PlatformPermission[] = PlatformPermission.options.filter(
  (p) =>
    p !== "platform:support" && p !== "platform:people.search" && p !== "platform:tenants.export" && p !== "platform:tenants.delete" &&
    p !== "platform:operators.manage" && p !== "platform:keys.manage",
);

/**
 * Marked platform calls (inviting or changing an operator, creating a platform key, a deletion, recovery, support
 * access) on an operator's session in Authorization carry a current code of the operator's authenticator app in this
 * header; without one `403`, `reason: "confirm_required"` with `action`, for one that does not confirm `403`,
 * `reason: "step_up"` with `cause` (`code_wrong`, `code_used`). On a session in the browser's cookie
 * they are confirmed again as on /v1/admin. Keys and the shared token are not asked.
 */
export const PLATFORM_CODE_HEADER = "x-m-ai-a-code";

// ---------------------------------------------------------------------------
// Who is calling: GET /v1/platform/me
// ---------------------------------------------------------------------------

/** `operator`: a person of the platform organization (a console session); `key`: a platform key; `token`: the shared token. */
export const PlatformCallerKind = z.enum(["operator", "key", "token"]);
export type PlatformCallerKind = z.infer<typeof PlatformCallerKind>;

export const PlatformMe = z.object({
  kind: PlatformCallerKind,
  /** The operator's account id or the key's id; null for the token. */
  id: Id.nullable(),
  name: z.string().nullable(),
  /** The operator's e-mail; null for a key and the token. */
  email: z.string().nullable(),
  /** null for the token. */
  role: PlatformRole.nullable(),
  permissions: z.array(PlatformPermission),
  /** The platform organization (its own console: Team, Audit, Settings, My account); null until it exists. */
  organization: z.object({ id: Id, name: z.string() }).nullable(),
});
export type PlatformMe = z.infer<typeof PlatformMe>;

// ---------------------------------------------------------------------------
// Operators: /v1/platform/operators
// ---------------------------------------------------------------------------

export const PlatformOperator = z.object({
  id: Id,
  email: z.string(),
  name: z.string().nullable(),
  role: PlatformRole,
  disabled: z.boolean(),
  /** Has signed in at least once (otherwise the invitation is pending). */
  lastLoginAt: Timestamp.nullable(),
  createdAt: Timestamp,
  updatedAt: Timestamp,
  /** Second factors set up; an operator without one cannot use /v1/platform (`403`, `reason: "second_factor_required"`). */
  secondFactors: z.array(z.enum(["totp", "passkey"])),
  /** Has a password of the console's own. */
  password: z.boolean(),
  /** Linked to the platform organization's single sign-on. */
  sso: z.boolean(),
});
export type PlatformOperator = z.infer<typeof PlatformOperator>;
export const PlatformOperatorList = z.object({ items: z.array(PlatformOperator) });
export type PlatformOperatorList = z.infer<typeof PlatformOperatorList>;

/**
 * Invite an operator: an account in the platform organization and an invitation link, e-mailed when the server can
 * (`url` only when it was not). `409 email_taken` when the platform organization has the address already;
 * `409 address_in_customer` when a customer organization has it (an operator holds no customer membership).
 */
export const PlatformOperatorInvite = z.object({
  email: Email,
  name: z.string().trim().min(1).max(200).nullable().default(null),
  role: PlatformRole,
  /** E-mail the invitation (default: when the server can send e-mail). */
  send: z.boolean().optional(),
});
export type PlatformOperatorInvite = z.infer<typeof PlatformOperatorInvite>;
export const PlatformOperatorInvited = z.object({
  operator: PlatformOperator,
  invitation: z.object({ expiresAt: Timestamp, sent: z.boolean(), url: z.string().optional() }),
});
export type PlatformOperatorInvited = z.infer<typeof PlatformOperatorInvited>;

/**
 * Change an operator (not oneself: `400`, `reason: "self"`). The last enabled `platform_owner` keeps the role and stays
 * enabled (`409 last_platform_owner`). Disabling ends the operator's sessions and support access at once.
 */
export const PlatformOperatorPatch = z
  .object({
    name: z.string().trim().min(1).max(200).nullable(),
    role: PlatformRole,
    disabled: z.boolean(),
  })
  .partial();
export type PlatformOperatorPatch = z.infer<typeof PlatformOperatorPatch>;

// ---------------------------------------------------------------------------
// Platform keys: /v1/platform/keys
// ---------------------------------------------------------------------------

/** The longest a platform key lasts, in days. */
export const PLATFORM_KEY_MAX_DAYS = 365;

export const PlatformApiKey = z.object({
  id: Id,
  name: z.string(),
  role: PlatformKeyRole,
  /** The key's first characters, to tell keys apart. */
  prefix: z.string(),
  createdAt: Timestamp,
  /** The operator who created it (null: removed since). */
  createdBy: z.object({ id: Id, name: z.string().nullable() }).nullable(),
  expiresAt: Timestamp,
  lastUsedAt: Timestamp.nullable(),
  revokedAt: Timestamp.nullable(),
});
export type PlatformApiKey = z.infer<typeof PlatformApiKey>;
export const PlatformApiKeyList = z.object({ items: z.array(PlatformApiKey) });
export type PlatformApiKeyList = z.infer<typeof PlatformApiKeyList>;
export const PlatformApiKeyInput = z.object({
  name: z.string().trim().min(1).max(100),
  role: PlatformKeyRole,
  /** Days until it stops working (default 90). */
  days: z.number().int().min(1).max(PLATFORM_KEY_MAX_DAYS).default(90),
});
export type PlatformApiKeyInput = z.infer<typeof PlatformApiKeyInput>;
/** The key itself (`key`) is shown once. */
export const CreatedPlatformApiKey = z.object({ apiKey: PlatformApiKey, key: z.string() });
export type CreatedPlatformApiKey = z.infer<typeof CreatedPlatformApiKey>;

// ---------------------------------------------------------------------------
// The platform log: GET /v1/platform/log
// ---------------------------------------------------------------------------

/**
 * One entry of the platform log, the platform organization's own audit log: every operator's (and key's, and the
 * token's) action, with the customer it was about. An action on a customer is also in that customer's own audit log,
 * under actor type `operator` (`system` for the token).
 */
export const PlatformLogEntry = AuditEvent.extend({
  /** The customer organization the action was about; null for the platform's own (operators, keys, vendor settings). */
  tenant: z.object({ id: Id, name: z.string().nullable() }).nullable(),
});
export type PlatformLogEntry = z.infer<typeof PlatformLogEntry>;
export const PlatformLogList = z.object({ items: z.array(PlatformLogEntry), nextCursor: z.string().nullable() });
export type PlatformLogList = z.infer<typeof PlatformLogList>;
/** Newest first. `tenantId`: about this customer; `actorId`: by this operator or key; `action`: exact, or a prefix ending in `.` (`tenant.`). */
export const PlatformLogQuery = z.object({
  limit: z.coerce.number().int().min(1).max(200).default(50),
  cursor: z.string().max(64).optional(),
  tenantId: Id.optional(),
  actorId: Id.optional(),
  action: z.string().max(100).optional(),
  from: z.iso.datetime({ offset: true }).optional(),
  to: z.iso.datetime({ offset: true }).optional(),
});
export type PlatformLogQuery = z.infer<typeof PlatformLogQuery>;

// ---------------------------------------------------------------------------
// Customers as the platform sees them: GET /v1/platform/tenants (customers only), GET /v1/platform/tenants/{id}
// ---------------------------------------------------------------------------

/**
 * How the provider looks after a customer:
 * - `status_only` (the default): the provider sees its state and health only;
 * - `managed`: the customer entrusted its management to the provider. Its operators may enter the customer's console
 *   through support access without asking each time (configuration and changes of it; conversations still need an
 *   owner's approval), even where SUPPORT_ACCESS is off; each entry and action is in the platform log and in the
 *   customer's own audit log. The customer's own rule `off` still refuses it.
 */
export const TenantManagement = z.enum(["status_only", "managed"]);
export type TenantManagement = z.infer<typeof TenantManagement>;

/** PUT /v1/platform/tenants/{id}/management (`platform:tenants.write`). */
export const TenantManagementInput = z.object({ management: TenantManagement });
export type TenantManagementInput = z.infer<typeof TenantManagementInput>;

/** A customer with its health: in the list with `health=true`, always on a customer's own page (with each site's). */
export const PlatformTenant = Tenant.extend({ management: TenantManagement, health: TenantHealth.optional() });
export type PlatformTenant = z.infer<typeof PlatformTenant>;
export const PlatformTenantList = z.object({ items: z.array(PlatformTenant), nextCursor: z.string().nullable() });
export type PlatformTenantList = z.infer<typeof PlatformTenantList>;
