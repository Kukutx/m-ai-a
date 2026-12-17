/**
 * An organisation's lifecycle on a multi-tenant installation (platform API): why it is suspended, its deletion scheduled
 * days ahead and cancellable, the recovery of access when no owner can sign in, and the daily token ceiling the
 * provider sets for the whole organisation. Self-contained (zod only), so admin.ts can use these without a cycle.
 */
import { z } from "zod";

const When = z.string().describe("RFC 3339 timestamp");
const Line = (max: number) => z.string().trim().min(1).max(max);

/** Why an organisation is suspended, for the provider's records and the platform log (not shown to its people). */
export const SuspensionCategory = z.enum(["non_payment", "contract_ended", "customer_request", "security", "abuse", "other"]);
export type SuspensionCategory = z.infer<typeof SuspensionCategory>;
export const SuspensionReason = z.object({
  category: SuspensionCategory,
  /** Free text: the ticket, the contract, what was agreed. */
  text: z.string().trim().max(1000).default(""),
});
export type SuspensionReason = z.infer<typeof SuspensionReason>;

/** A deletion waiting for its day: until `scheduledFor` it can be cancelled, and the organisation stays suspended. */
export const TenantDeletion = z.object({
  /** When the server deletes the organisation and everything it owns. */
  scheduledFor: When,
  requestedAt: When,
  /** The operator who asked (`platform token` for the installation's shared token). */
  requestedBy: z.string(),
  reason: z.string(),
});
export type TenantDeletion = z.infer<typeof TenantDeletion>;

/** Tokens per UTC day for the whole organisation, every site together. Past it, answers are quotes of the sources. */
export const DailyTokenCeiling = z.number().int().positive().max(2_000_000_000);

/** Read with each tenant of the platform API. */
export const TenantLifecycleFields = {
  /** Set while suspended with a reason; null when active. */
  suspensionReason: SuspensionReason.nullable(),
  deletion: TenantDeletion.nullable(),
  /** Set by the provider; null = no ceiling (each site keeps its own daily budget). */
  dailyTokenCeiling: DailyTokenCeiling.nullable(),
};

/** Written with PATCH /v1/platform/tenants/{id}. */
export const TenantLifecyclePatch = {
  /** With `status: "suspended"`; kept while suspended, cleared on reactivation. */
  suspensionReason: SuspensionReason,
  /** `null` removes the ceiling. */
  dailyTokenCeiling: DailyTokenCeiling.nullable(),
};

/** DELETE /v1/platform/tenants/{id}: the organisation's name typed again, and why. */
export const TenantDeletionInput = z.object({
  /** The organisation's name exactly as it is (`400`, `reason: name_mismatch` otherwise). */
  confirmName: z.string().max(200),
  reason: Line(1000),
});
export type TenantDeletionInput = z.infer<typeof TenantDeletionInput>;

/**
 * POST /v1/platform/tenants/{id}/recoveries. Without `newAddress`, `email` is an owner on record and the link goes there
 * after the wait. With it, `email` is an address not on record: a second operator approves before the wait starts.
 */
export const RecoveryInput = z.object({
  email: z.string().trim().toLowerCase().email().max(320),
  reason: Line(1000),
  /** The support ticket or case this recovery belongs to. */
  ticket: Line(200),
  newAddress: z
    .object({
      /** Where the organisation's written request is kept (a protocol number, a document reference). */
      writtenRequest: Line(500),
    })
    .optional(),
});
export type RecoveryInput = z.infer<typeof RecoveryInput>;

export const RecoveryStatus = z.enum(["awaiting_approval", "waiting", "sent", "cancelled"]);
export type RecoveryStatus = z.infer<typeof RecoveryStatus>;

export const Recovery = z.object({
  id: z.string(),
  tenantId: z.string(),
  status: RecoveryStatus,
  /** Where the set-password link goes (never shown to anyone as a link). */
  email: z.string(),
  newAddress: z.boolean(),
  writtenRequest: z.string().nullable(),
  reason: z.string(),
  ticket: z.string(),
  requestedBy: z.string(),
  requestedAt: When,
  approvedBy: z.string().nullable(),
  approvedAt: When.nullable(),
  /** When the link is sent; null until a second operator approves a new address. */
  sendAfter: When.nullable(),
  sentAt: When.nullable(),
  cancelledBy: z.string().nullable(),
  cancelledAt: When.nullable(),
});
export type Recovery = z.infer<typeof Recovery>;
export const RecoveryList = z.object({ items: z.array(Recovery) });

/** The organisation's ceiling as its own people see it (read-only, set by the provider). */
export const TokenCeilingView = z.object({
  /** null = the provider set none. */
  dailyTokenCeiling: DailyTokenCeiling.nullable(),
  /** Tokens every site of the organisation used today (UTC). */
  usedToday: z.number().int(),
  usedUp: z.boolean(),
  /** When today's count starts again (the next UTC midnight). */
  resetsAt: When,
});
export type TokenCeilingView = z.infer<typeof TokenCeilingView>;
