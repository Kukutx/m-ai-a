/**
 * Alerts and availability (1.0.55): what needs attention, raised by the server's own checks and resolved when the
 * condition is gone, and how much of each month the server answered. An organization's alerts are its Overview's
 * «needs attention» codes (CapacityAlertCode) plus background work and e-mail that are stuck; the installation's own
 * (no organization) are for whoever runs the server. Notices never hold what visitors wrote.
 */
import { z } from "zod";

const Id = z.string().min(1).max(64);
const Timestamp = z.string();

/** Codes besides the Overview's (CapacityAlertCode): background jobs nobody takes, e-mail given up, the server down, a month below its target. */
export const AlertCodeExtra = z.enum(["jobs_stuck", "mail_failing", "server_down", "availability_low"]);
export type AlertCodeExtra = z.infer<typeof AlertCodeExtra>;

export const Alert = z.object({
  id: Id,
  /** `organization`: this organization's; `installation`: the server's own, for whoever runs it. */
  scope: z.enum(["organization", "installation"]),
  /** A CapacityAlertCode or an AlertCodeExtra; a client shows an unknown one by its severity alone. */
  code: z.string(),
  /** `critical`: visitors are affected now; `warning`: it needs attention soon. */
  severity: z.enum(["critical", "warning"]),
  /** Figures and names for the message, as the code says (never what visitors wrote). */
  params: z.record(z.string(), z.unknown()),
  /** What it is about, when it is one thing. */
  target: z.object({ type: z.string(), id: z.string(), name: z.string() }).nullable(),
  raisedAt: Timestamp,
  /** The last check that found it still holding. */
  heldAt: Timestamp,
  /** Marked as seen by a person: no more reminders. */
  seenAt: Timestamp.nullable(),
  /** Who marked it seen (an e-mail address, or a key's name). */
  seenBy: z.string().nullable(),
  /** The condition is gone (null: it still holds). */
  resolvedAt: Timestamp.nullable(),
  /** When the first notice went (e-mail, `alert.opened`); null while it may still be a blip (under 10 minutes). */
  notifiedAt: Timestamp.nullable(),
  /** Reminders sent (after 6 h, 12 h, then every 24 h until seen or resolved). */
  reminders: z.number().int(),
});
export type Alert = z.infer<typeof Alert>;

export const AlertList = z.object({
  /** Open alerts first (critical first), then those resolved in the last 30 days, newest first; at most 200. */
  items: z.array(Alert),
  /** This server can send e-mail (SMTP_URL): without it, notices go only to webhooks. */
  mailConfigured: z.boolean(),
});
export type AlertList = z.infer<typeof AlertList>;

export const PlatformAlert = Alert.extend({ organization: z.object({ id: Id, name: z.string() }).nullable() });
export const PlatformAlertList = z.object({ items: z.array(PlatformAlert), mailConfigured: z.boolean(), alertsEmail: z.number().int() });
export type PlatformAlertList = z.infer<typeof PlatformAlertList>;

export const AlertListQuery = z.object({
  /** `open` (default): not resolved; `all`: also those resolved in the last 30 days. */
  state: z.enum(["open", "all"]).default("open"),
});

/** The person's own choices; null for a key (no person). */
export const AlertPersonSettings = z.object({ alerts: z.boolean(), weeklySummary: z.boolean() });

export const AlertSettings = z.object({
  /** Alert notices by e-mail to the organization's owners and admins (each may turn theirs off). Default on. */
  email: z.boolean(),
  /** A summary of the week by e-mail, on Mondays from 08:00 in the operator hours' time zone (else UTC). Default off. */
  weeklySummary: z.boolean(),
  /** This server can send e-mail (SMTP_URL): without it, nothing is e-mailed and the settings are kept. */
  mailConfigured: z.boolean(),
  /** Owners and admins with an e-mail address who get alert notices now. */
  recipients: z.number().int(),
  mine: AlertPersonSettings.nullable(),
});
export type AlertSettings = z.infer<typeof AlertSettings>;

export const AlertSettingsInput = z.object({
  email: z.boolean().optional(),
  weeklySummary: z.boolean().optional(),
  /** The calling person's own choices (refused with a key: `person_only`). */
  mine: AlertPersonSettings.partial().optional(),
});
export type AlertSettingsInput = z.infer<typeof AlertSettingsInput>;

/** A stretch of time nobody answered. */
export const Outage = z.object({ from: Timestamp, to: Timestamp, minutes: z.number() });

export const AvailabilityMonth = z.object({
  /** YYYY-MM, in UTC. */
  month: z.string(),
  /** What was measured: from the later of the month's start, the first measurement (the upgrade to 1.0.55) and the organization's creation; to the month's end or now. */
  from: Timestamp,
  to: Timestamp,
  /** Share of that time the server answered, percent with two decimals; null when nothing was measured. */
  availablePercent: z.number().nullable(),
  downMinutes: z.number(),
  /** Below AVAILABILITY_TARGET_PERCENT. */
  belowTarget: z.boolean(),
  outages: z.array(Outage),
  /** Questions answered or tried in the month, and the share that failed with an error (percent); absent for the server as a whole. */
  answers: z.number().int().optional(),
  failedPercent: z.number().nullable().optional(),
});
export type AvailabilityMonth = z.infer<typeof AvailabilityMonth>;

export const Availability = z.object({
  targetPercent: z.number(),
  /** When this server started measuring (null: never yet). */
  measuredSince: Timestamp.nullable(),
  /** The newest month first. */
  months: z.array(AvailabilityMonth),
});
export type Availability = z.infer<typeof Availability>;

export const AvailabilityQuery = z.object({ months: z.coerce.number().int().min(1).max(24).default(3) });

export const PlatformAvailability = z.object({
  targetPercent: z.number(),
  measuredSince: Timestamp.nullable(),
  /** The server as a whole. */
  server: AvailabilityMonth,
  organizations: z.array(
    z.object({
      id: Id,
      name: z.string(),
      status: z.string(),
      month: AvailabilityMonth,
      openAlerts: z.object({ critical: z.number().int(), warning: z.number().int() }),
    }),
  ),
});
export type PlatformAvailability = z.infer<typeof PlatformAvailability>;

export const PlatformAvailabilityQuery = z.object({
  /** YYYY-MM (UTC); default the current month. */
  month: z
    .string()
    .regex(/^\d{4}-(0[1-9]|1[0-2])$/, "YYYY-MM")
    .optional(),
});
