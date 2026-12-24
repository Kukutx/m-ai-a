/**
 * Support access (1.0.55): a named operator of the provider asks to enter a customer's console, an owner of the
 * customer approves or denies, and an approved grant lets that operator open support sessions in the customer's console
 * until it ends. Off unless the installation turns it on (`SUPPORT_ACCESS=on`): off, every route below answers 404 and
 * support sessions are refused.
 *
 * - A grant has a scope, an allow-list of the customer's `/v1/admin` routes, never a role:
 *   - `configuration`: configuration and figures, read only; knowledge content included; the lists that quote visitors
 *     withheld; the people list with e-mails masked; the audit log. Never the assistant's search test, quality-test cases
 *     and runs (they may hold visitors' words), keys, single sign-on, settings or any export.
 *   - `conversations`: `configuration` and the reads of conversations (needs the owner's explicit approval).
 *   - `write`: `configuration` and a listed set of changes (assistants, knowledge sources except `api` and
 *     `suggestions` ones, documents and verified answers, playbooks, quality tests), for the whole organization. Never
 *     widgets, webhooks, actions, MCP servers, model connections, channels, people, keys, settings, exports, erasure
 *     or an owner-only action.
 * - A support session never sees a whole address (`url`, `baseUrl`): only where it points.
 * - Every request of a support session is in the customer's audit log under the actor `support` with the grant's id,
 *   reads included (`support.read`, `support.read-conversation`); each step of a grant too (`support.request`,
 *   `.approve`, `.deny`, `.cancel`, `.enter`, `.leave`, `.extension-request`, `.end`, `.revoke`, and `.update` for the
 *   organization's rule), and the owners get an e-mail when a request comes and when a session starts.
 */
import { z } from "zod";
import { PlatformRole, TenantManagement } from "./platform.js";

const Id = z.string().min(1).max(64);
const Timestamp = z.string();

/** What a grant lets the operator do (see above). `managed` (the provider answering visitors) is not built. */
export const SupportScope = z.enum(["configuration", "conversations", "write"]);
export type SupportScope = z.infer<typeof SupportScope>;

/**
 * - `requested`: waiting for an owner (at most `SUPPORT_REQUEST_HOURS`, 72 by default; then `expired`).
 * - `active`: approved, until `expiresAt`; then `expired`.
 * - `denied`, `cancelled` (the operator withdrew the request), `revoked` (an owner or an admin ended it), `ended`
 *   (the operator finished, or the server ended it: `endReason`).
 */
export const SupportGrantStatus = z.enum(["requested", "active", "denied", "cancelled", "expired", "revoked", "ended"]);
export type SupportGrantStatus = z.infer<typeof SupportGrantStatus>;

/**
 * The customer's rule for support access:
 * - `owner_approves` (the default): each request waits for an owner;
 * - `standing_configuration`: requests for the `configuration` scope are approved at once until `standingUntil`
 *   (the owners are told each time); the other scopes still wait for an owner;
 * - `off`: requests are refused, and switching to it ends every grant.
 */
export const SupportPolicyMode = z.enum(["owner_approves", "standing_configuration", "off"]);
export type SupportPolicyMode = z.infer<typeof SupportPolicyMode>;

export const SUPPORT_REASON_MAX = 500;
export const SUPPORT_TICKET_MAX = 100;
/** The longest a standing approval of the `configuration` scope lasts, in months. */
export const SUPPORT_STANDING_MAX_MONTHS = 12;

const Reason = z.string().trim().min(10, "say why, in at least 10 characters").max(SUPPORT_REASON_MAX);
const Ticket = z.string().trim().min(1).max(SUPPORT_TICKET_MAX);
/** Hours of one grant or one extension: at most SUPPORT_GRANT_HOURS (24 by default), checked by the server. */
const Hours = z.number().int().min(1).max(168);
/** Sites (widget ids) the grant is limited to; null or omitted: every site. Never with `write`. */
const Sites = z.array(Id).min(1).max(100);

const Person = z.object({ id: Id.nullable(), name: z.string().nullable() });

/**
 * What approved a grant: `owner` (an owner of the customer, `decidedBy`), `standing` (the customer's standing rule),
 * `management` (the management agreement: the customer is managed by the provider, `management` says who set it and
 * when). Null while requested, and for a request denied, withdrawn or unanswered.
 */
export const SupportApprovedBy = z.enum(["owner", "standing", "management"]);
export type SupportApprovedBy = z.infer<typeof SupportApprovedBy>;

/** Who set a customer's management mode, and when (null: not known, set before 1.0.55's final build). */
const ManagementSetting = z.object({ setBy: z.string().nullable(), setAt: Timestamp.nullable() });

export const SupportGrant = z.object({
  id: Id,
  tenantId: Id,
  /** The customer's name, for the provider's lists. */
  tenantName: z.string().nullable(),
  operator: z.object({ id: Id, name: z.string() }),
  scope: SupportScope,
  sites: z.array(Id).nullable(),
  /** The length approved (or asked, while `requested`), in hours, extensions included. */
  hours: z.number().int(),
  reason: z.string(),
  ticket: z.string().nullable(),
  status: SupportGrantStatus,
  requestedAt: Timestamp,
  /** A request nobody answers ends then. */
  requestExpiresAt: Timestamp,
  decidedAt: Timestamp.nullable(),
  /** The owner who approved or denied; null while requested, and when the standing rule or the management approved it. */
  decidedBy: Person.nullable(),
  /** What approved it (see SupportApprovedBy). */
  approvedBy: SupportApprovedBy.nullable(),
  /** Approved at once by the customer's standing rule (`standing_configuration`): `approvedBy` `standing`. */
  standing: z.boolean(),
  /** For `approvedBy` `management`: the management mode it was approved under, who set it and when. */
  management: ManagementSetting.nullable(),
  startsAt: Timestamp.nullable(),
  expiresAt: Timestamp.nullable(),
  endedAt: Timestamp.nullable(),
  endedBy: z.object({ kind: z.enum(["owner", "operator", "system"]), id: Id.nullable(), name: z.string().nullable() }).nullable(),
  /**
   * Why it ended: `revoked`, `finished` (the operator), `unanswered`, `expired`, `operator_ended` (the operator was
   * removed, disabled or lost support access), `policy_off` (the customer turned support access off), `suspended`,
   * `management_ended` (the provider set the customer back to its state only), `management_paused` (an owner or admin
   * revoked another entry of the management).
   */
  endReason: z.string().nullable(),
  /** More time the operator asked for, waiting for an owner. */
  extension: z.object({ hours: z.number().int(), reason: z.string(), requestedAt: Timestamp }).nullable(),
  /** What was asked, when the owner approved less (a narrower scope, fewer sites, fewer hours). */
  requested: z.object({ scope: SupportScope, sites: z.array(Id).nullable(), hours: z.number().int() }),
  /** Support sessions open on it now. */
  openSessions: z.number().int(),
});
export type SupportGrant = z.infer<typeof SupportGrant>;
export const SupportGrantList = z.object({ items: z.array(SupportGrant), nextCursor: z.string().nullable() });
export type SupportGrantList = z.infer<typeof SupportGrantList>;

export const SupportGrantQuery = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(50),
  cursor: z.string().max(64).optional(),
  status: SupportGrantStatus.optional(),
});

/** POST /v1/platform/tenants/{id}/support-grants. Confirmed with the operator's code (`x-m-ai-a-code`). */
export const SupportRequestInput = z
  .object({
    scope: SupportScope.default("configuration"),
    sites: Sites.nullable().optional(),
    hours: Hours.optional(),
    reason: Reason,
    ticket: Ticket.nullable().optional(),
  })
  .refine((v) => v.scope !== "write" || !v.sites, { message: "a write grant covers the whole organization: leave sites out", path: ["sites"], params: { reason: "write_whole_organization" } });
export type SupportRequestInput = z.infer<typeof SupportRequestInput>;

/**
 * POST /v1/platform/tenants/{id}/enter: a customer the provider manages (`management: managed`) entered in one step,
 * confirmed with one code: the operator's active grant there is used, else one is made and approved at once by the
 * management agreement (`approvedBy: management`). `configuration` reads; `write` also changes what that scope lists,
 * without the quality tests' cases and runs (they hold visitors' words: those need an owner's approval).
 */
export const SupportEnterInput = z.object({
  scope: z.enum(["configuration", "write"]).default("configuration"),
  reason: Reason,
  ticket: Ticket.nullable().optional(),
});
export type SupportEnterInput = z.infer<typeof SupportEnterInput>;

/** POST /v1/platform/support-grants/{id}/extension. Confirmed with the operator's code. */
export const SupportExtensionInput = z.object({ hours: Hours, reason: Reason });
export type SupportExtensionInput = z.infer<typeof SupportExtensionInput>;

/**
 * POST /v1/admin/support/{id}/approve (owners, in person): approves what waits on the grant: the request, or an
 * extension. Approving may narrow the request: a smaller scope, fewer sites, fewer hours; never more than asked. A
 * request for `conversations` or `write` is approved only with `scope` named (400 `scope_confirm` otherwise). An
 * extension takes `hours` only. POST /v1/admin/support/{id}/deny refuses it, with no body.
 */
export const SupportApprovalInput = z.object({
  scope: SupportScope.optional(),
  sites: Sites.nullable().optional(),
  hours: Hours.optional(),
});
export type SupportApprovalInput = z.infer<typeof SupportApprovalInput>;

/** PATCH /v1/admin/support (owners, in person): the customer's rule. `standingMonths` with `standing_configuration` only. */
export const SupportPolicyInput = z
  .object({
    mode: SupportPolicyMode,
    standingMonths: z.number().int().min(1).max(SUPPORT_STANDING_MAX_MONTHS).optional(),
  })
  .refine((v) => (v.mode === "standing_configuration") === (v.standingMonths !== undefined), {
    message: "standingMonths goes with standing_configuration, and only with it",
    path: ["standingMonths"],
    params: { reason: "standing_months" },
  });
export type SupportPolicyInput = z.infer<typeof SupportPolicyInput>;

export const SupportPolicy = z.object({
  mode: SupportPolicyMode,
  standingUntil: Timestamp.nullable(),
  updatedAt: Timestamp.nullable(),
  updatedBy: z.string().nullable(),
});
export type SupportPolicy = z.infer<typeof SupportPolicy>;

/**
 * How the provider looks after this organization (tenants.management), as its own page shows it:
 * - `mode` `managed`: the provider's operators enter without asking each time, for configuration and changes of it
 *   (never conversations, nor the quality tests' cases and runs, without an owner); the owners get an e-mail at each
 *   entry; the rule `off` stops it.
 * - `paused`: an owner or admin revoked an entry approved by the management: its other entries ended with it, and none is
 *   approved that way until an owner allows it again (POST /v1/admin/support/management/allow); the provider setting
 *   the mode again does not lift it.
 */
export const SupportManagement = ManagementSetting.extend({
  mode: TenantManagement,
  paused: z.object({ at: Timestamp, by: z.string().nullable() }).nullable(),
});
export type SupportManagement = z.infer<typeof SupportManagement>;

/**
 * GET /v1/admin/support (owners and admins): the page «What the provider can see and when». Every figure and list on it
 * comes from here; it changes nothing.
 */
export const SupportOverview = z.object({
  /**
   * Support access reaches this organization now (SUPPORT_ACCESS on, or managed by the provider). False: the page
   * shows the history only (an organization the provider managed before).
   */
  available: z.boolean(),
  policy: SupportPolicy,
  management: SupportManagement,
  /** The defaults of this installation, for the page to say them. */
  rules: z.object({
    grantHours: z.number().int(),
    maxHours: z.number().int(),
    requestHours: z.number().int(),
    /** Support access while the organization is suspended. */
    whenSuspended: z.boolean(),
  }),
  pending: z.array(SupportGrant),
  active: z.array(SupportGrant),
  /** The provider's operators who may ask for support access: names and platform roles. */
  operators: z.array(z.object({ name: z.string(), role: PlatformRole })),
  /** Who supplies the service, from the vendor settings (null fields: not set). */
  provider: z.object({
    legalName: z.string().nullable(),
    hostingProvider: z.string().nullable(),
    hostingCountry: z.string().nullable(),
    privacyContact: z.string().nullable(),
    securityContact: z.string().nullable(),
  }),
});
export type SupportOverview = z.infer<typeof SupportOverview>;

/**
 * POST /v1/platform/support-grants/{id}/enter. `token`: the support session's, shown once (a bearer for /v1/admin), for an
 * operator whose own session is in Authorization. `session`: its public id. An operator whose session is in the browser's
 * cookie gets no token (1.0.57): the new tab names `session` in CONSOLE_SESSION_HEADER, which opens nothing without that
 * operator's own cookie.
 */
export const SupportSessionStarted = z.object({ token: z.string().optional(), session: Id, expiresAt: Timestamp, grant: SupportGrant });
export type SupportSessionStarted = z.infer<typeof SupportSessionStarted>;

/** GET /v1/admin/me/support-session, inside a support session: what the console's banner says (leaving: POST /v1/admin/logout). */
export const SupportSessionInfo = z.object({
  grantId: Id,
  scope: SupportScope,
  sites: z.array(Id).nullable(),
  operator: z.object({ id: Id, name: z.string() }),
  /** The provider's name (vendor settings), or null. */
  provider: z.string().nullable(),
  tenantName: z.string().nullable(),
  expiresAt: Timestamp,
});
export type SupportSessionInfo = z.infer<typeof SupportSessionInfo>;

/** The prefix of a support session's token. */
export const SUPPORT_SESSION_PREFIX = "ga_sp_";
