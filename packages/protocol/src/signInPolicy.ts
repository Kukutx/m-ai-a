/**
 * The sign-in policy of an organization (1.0.54): who must use a second factor, how long people get to set one up,
 * and how long a console session lasts. Three layers, the stricter one always wins: the installation's floor (its
 * settings), the organization's policy (set by an owner), and each person's own factors. An organization can tighten
 * the floor, never loosen it. "Standard" and "Strict" are starting points: an owner may change any rule within the floor.
 */
import { z } from "zod";

/** Most days anyone gets to set up a second factor (the floor's grace). */
export const SIGN_IN_GRACE_DAYS_MAX = 7;

/** Shortest "no console open" limit an organization may set: the console's pages keep a session alive every few minutes. */
export const SIGN_IN_IDLE_MINUTES_MIN = 10;

export const SignInRules = z.object({
  /** Who must use a second factor when signing in with a password: owners and admins (the floor), or everyone. */
  secondFactor: z.enum(["admins", "everyone"]),
  /** Days people get to set up a second factor when the policy starts asking them for one (0: at their next sign-in). */
  graceDays: z.number().int().min(0).max(SIGN_IN_GRACE_DAYS_MAX),
  /** Days an owner or admin gets after a promotion, without a second factor (0: at their next sign-in). */
  adminGraceDays: z.number().int().min(0).max(SIGN_IN_GRACE_DAYS_MAX),
  /** A console session lasts at most this many hours. */
  sessionHours: z.number().int().min(1).max(24 * 30),
  /**
   * A session in the browser's cookie (the new console) ends this many minutes after the last console page was open.
   * 0: no such limit (only when the installation has none either).
   */
  idleMinutes: z.number().int().min(0).max(24 * 60),
});
export type SignInRules = z.infer<typeof SignInRules>;

/** `platform`: the provider's own organization, whose rules are fixed (second factor for everyone, at once, 8 h / 30 min). */
export const SignInPreset = z.enum(["standard", "strict", "custom", "platform"]);
export type SignInPreset = z.infer<typeof SignInPreset>;

export const SignInPolicy = SignInRules.extend({ preset: SignInPreset });
export type SignInPolicy = z.infer<typeof SignInPolicy>;

/** The presets as they apply on this installation (each rule within the floor). */
export const SignInPresets = z.object({ standard: SignInRules, strict: SignInRules });
export type SignInPresets = z.infer<typeof SignInPresets>;

/**
 * GET /v1/admin/settings/sign-in-policy (and, for the platform, GET /v1/platform/tenants/{id}/sign-in-policy).
 * `policy` is what applies now, already within the floor.
 */
export const SignInPolicyView = z.object({
  policy: SignInPolicy,
  /** False while no owner has chosen a policy: the organization keeps the installation's rules (shown as Standard). */
  chosen: z.boolean(),
  /** The installation's rules: no organization goes below them. */
  floor: SignInRules,
  presets: SignInPresets,
  /** People the policy asks for a second factor who have none yet (they set one up at their next password sign-in). */
  withoutSecondFactor: z.number().int().min(0),
});
export type SignInPolicyView = z.infer<typeof SignInPolicyView>;

/** GET /v1/platform/sign-in-policy/floor: the installation's floor and the presets on it. */
export const SignInFloorView = z.object({ floor: SignInRules, presets: SignInPresets });
export type SignInFloorView = z.infer<typeof SignInFloorView>;

/**
 * PUT /v1/admin/settings/sign-in-policy. A preset takes its rules as they apply on this installation; `custom` sends
 * each rule. A rule looser than the floor is refused (`400`, `reason: below_floor`).
 */
export const SignInPolicyInput = z.discriminatedUnion("preset", [
  z.object({ preset: z.literal("standard") }),
  z.object({ preset: z.literal("strict") }),
  SignInRules.extend({ preset: z.literal("custom") }),
]);
export type SignInPolicyInput = z.infer<typeof SignInPolicyInput>;
