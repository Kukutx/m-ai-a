/** The platform area's words for the server's codes: roles, states, scopes, log actions; and times as "3 days ago". */
import type { PlatformRole, SupportGrantStatus, SupportScope } from "@m-ai-a/protocol";
import { msg, type I18n, type Lang } from "@m-ai-a/ui/i18n";
import { dateWithTime } from "@m-ai-a/ui/lib/moment";

export const PLATFORM_ROLE: Record<PlatformRole, string> = {
  platform_owner: msg("Provider administrator"),
  operations: msg("Operations"),
  support: msg("Support"),
  billing: msg("Billing"),
  viewer: msg("Viewer"),
};

/** What each role may do, in one line (platform.ts in the protocol). */
export const PLATFORM_ROLE_HINT: Record<PlatformRole, string> = {
  platform_owner: msg("Everything, including operators, keys, provider settings and deleting a customer"),
  operations: msg("Creates, labels and suspends customers; limits, recovery and support access"),
  support: msg("Reads customers and their health; asks for and uses support access"),
  billing: msg("Reads customers, usage and billing exports"),
  viewer: msg("Reads customers and their health"),
};

export const GRANT_STATUS: Record<SupportGrantStatus, string> = {
  requested: msg("Waiting for the customer"),
  active: msg("Active"),
  denied: msg("Denied"),
  cancelled: msg("Withdrawn"),
  expired: msg("Expired"),
  revoked: msg("Revoked by the customer"),
  ended: msg("Ended"),
};

/** A grant's state as a badge: running, waiting, or over. */
export const grantTone = (s: SupportGrantStatus): "success" | "warning" | "neutral" | "attention" =>
  s === "active" ? "success" : s === "requested" ? "warning" : s === "denied" || s === "revoked" ? "attention" : "neutral";

export const GRANT_SCOPE: Record<SupportScope, string> = {
  configuration: msg("Configuration, read only"),
  conversations: msg("Configuration and conversations, read only"),
  write: msg("Configuration, with changes"),
};

/** Log actions with a name of their own; any other is shown as the server writes it. */
export const LOG_ACTION: Record<string, string> = {
  "tenant.create": msg("Customer created"),
  "tenant.owner-invite": msg("First owner invited again"),
  "tenant.update": msg("Customer changed"),
  "tenant.management": msg("Management changed"),
  "tenant.suspend": msg("Customer suspended"),
  "tenant.reactivate": msg("Customer reactivated"),
  "tenant.delete": msg("Customer deleted"),
  "tenant.deletion-schedule": msg("Deletion scheduled"),
  "tenant.deletion-cancel": msg("Deletion cancelled"),
  "tenant.recovery-start": msg("Recovery of access started"),
  "tenant.recovery-approve": msg("Recovery of access approved"),
  "tenant.recovery-cancel": msg("Recovery of access cancelled"),
  "tenant.recovery-link": msg("Recovery link sent"),
  "tenant.token-ceiling": msg("Daily ceiling changed"),
  "keys.create": msg("Recovery key issued"),
  "operators.invite": msg("Operator invited"),
  "operators.update": msg("Operator changed"),
  "operators.remove": msg("Operator removed"),
  "platform-keys.create": msg("Platform key created"),
  "platform-keys.revoke": msg("Platform key revoked"),
  "vendor.update": msg("Provider settings changed"),
  "sign-in-page.update": msg("Sign-in page changed"),
  "console-theme.update": msg("Console theme changed"),
  "support.request": msg("Support access requested"),
  "support.cancel": msg("Support request withdrawn"),
  "support.extension-request": msg("More time requested"),
  "support.approve": msg("Support access approved"),
  "support.deny": msg("Support access denied"),
  "support.enter": msg("Support session opened"),
  "support.read": msg("Read during support access"),
  "support.read-conversation": msg("Conversation opened during support access"),
  "support.leave": msg("Support session left"),
  "support.end": msg("Support access ended"),
  "support.revoke": msg("Support access revoked"),
  "support.update": msg("Support access rule changed"),
};

/** "3 days ago", "in 2 hours", "now": a time against now, in the console's language. */
export function ago(lang: Lang, iso: string, now = Date.now()): string {
  const s = Math.round((new Date(iso).getTime() - now) / 1000);
  const rtf = new Intl.RelativeTimeFormat(lang, { numeric: "auto", style: "long" });
  const a = Math.abs(s);
  if (a < 60) return rtf.format(0, "second");
  if (a < 3600) return rtf.format(Math.round(s / 60), "minute");
  if (a < 86_400) return rtf.format(Math.round(s / 3600), "hour");
  if (a < 30 * 86_400) return rtf.format(Math.round(s / 86_400), "day");
  if (a < 365 * 86_400) return rtf.format(Math.round(s / (30 * 86_400)), "month");
  return rtf.format(Math.round(s / (365 * 86_400)), "year");
}

/** A date and time in full, for a tooltip or a list of events. */
export const fullTime = (lang: Lang, iso: string): string => dateWithTime(lang, iso, { dateStyle: "medium", timeStyle: "short" });

/** A day, for dates far from now. */
export const day = (lang: Lang, iso: string): string => new Date(iso).toLocaleDateString(lang, { dateStyle: "medium" });

/** Large token counts short: 1,2 Mln, 350 mila. */
export const compact = (lang: Lang, n: number): string => new Intl.NumberFormat(lang, { notation: "compact", maximumFractionDigits: 1 }).format(n);

/**
 * A count in words with its number written as the language writes it (1.234): `one` or `other` by the language's
 * rules. Pass the texts through msg() so the catalogue check finds them.
 */
export function counted({ t, lang }: Pick<I18n, "t" | "lang">, n: number, one: string, other: string): string {
  return t(new Intl.PluralRules(lang).select(n) === "one" ? one : other, new Intl.NumberFormat(lang).format(n));
}
