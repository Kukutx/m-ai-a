/**
 * The team's people in words, as the classic page says them (views/team.js): the roles and what each may do, how a
 * person signs in, their second factor, their state, the sites they see, and what the person looking may do to each.
 * The server refuses anything the rules below would not offer; these only keep the page from offering it.
 */
import type { ConsoleUser, Me, Role } from "@m-ai-a/protocol";
import { msg, type I18n, type Lang } from "@m-ai-a/ui/i18n";
import { dateTime } from "../../words";

type Words = Pick<I18n, "t" | "plural" | "lang">;

/** Every role, the one that may do most first. */
export const ROLE_ORDER: readonly Role[] = ["owner", "admin", "editor", "analyst", "agent", "viewer"];

export const ROLE_NAMES: Readonly<Record<Role, string>> = {
  owner: msg("Owner"),
  admin: msg("Admin"),
  editor: msg("Editor"),
  analyst: msg("Analyst"),
  agent: msg("Agent"),
  viewer: msg("Viewer"),
};

/** What each role may do, in a few plain words (the classic page's role menu). */
export const ROLE_WORK: Readonly<Record<Role, string>> = {
  owner: msg("Everything, including the other Owners, single sign-on and passwords."),
  admin: msg("Everything except what is reserved to Owners."),
  editor: msg("Keeps the knowledge up to date: sources, documents and checked answers."),
  analyst: msg("Reads conversations, exports them and reads the insights."),
  agent: msg("Reads conversations and answers the people who ask for a person."),
  viewer: msg("Figures only, without the conversations."),
};

/** Roles that change no settings and no people: only they can be limited to some sites (the server refuses the others). */
export const SCOPED_ROLES: ReadonlySet<Role> = new Set<Role>(["editor", "agent", "analyst", "viewer"]);

/** The roles the person looking may give: only an Owner (or an admin key, which acts as one) gives the Owner role. */
export const rolesToGive = (me: Pick<Me, "role">): Role[] => ROLE_ORDER.filter((r) => r !== "owner" || me.role === "owner");

/** What the person looking may do to one person of the team. */
export interface Rights {
  /** This row is the person looking: they change themselves in My account. */
  self: boolean;
  /** Change their role, sites and state, or remove them: not oneself, and an Owner only by an Owner. */
  manage: boolean;
  /** Give them a set-password link or reset their second factor: for an Owner or an Admin, an Owner only. */
  signInReset: boolean;
}

export function rightsOver(me: Pick<Me, "type" | "id" | "role">, u: Pick<ConsoleUser, "id" | "role">): Rights {
  const self = me.type === "user" && me.id === u.id;
  const manage = !self && (u.role !== "owner" || me.role === "owner");
  const signInReset = manage && (me.role === "owner" || (u.role !== "owner" && u.role !== "admin"));
  return { self, manage, signInReset };
}

/** How a person signs in: single sign-on, a password, both, or not yet. */
export function signInWay(t: I18n["t"], u: Pick<ConsoleUser, "sso" | "password">): string {
  if (u.sso && u.password) return t("Single sign-on and password");
  if (u.sso) return t("Single sign-on");
  if (u.password) return t("Password");
  return t("Invitation pending");
}

/** A person's second factor for password sign-ins: which, due by a date, required, or none; null when it does not apply. */
export function secondFactorText({ t, lang }: Pick<Words, "t" | "lang">, u: Pick<ConsoleUser, "secondFactors" | "password" | "secondFactorDueAt" | "role">): string | null {
  const names: Record<string, string> = { totp: t("authenticator app"), passkey: t("passkey") };
  if (u.secondFactors?.length) return t("Two-step verification: {0}", u.secondFactors.map((f) => names[f] ?? f).join(", "));
  if (!u.password) return null;
  if (u.secondFactorDueAt) return t("Two-step verification due by {0}", dateTime(lang, u.secondFactorDueAt));
  return u.role === "owner" || u.role === "admin" ? t("Two-step verification required at the next sign-in") : t("No two-step verification");
}

export type Tone = "success" | "warning" | "neutral" | "attention";

/** A person's state: disabled, active (has signed in), or invited (not yet). */
/** The person's set-password link while it still works: which, and until when (null: none, or an older server). */
export function openLinkText({ t, lang }: Pick<Words, "t" | "lang">, u: Pick<ConsoleUser, "passwordLink">): string | null {
  const link = u.passwordLink;
  if (!link) return null;
  const until = dateTime(lang, link.expiresAt);
  return link.purpose === "invite" ? t("Invitation link works until {0}", until) : t("Password link works until {0}", until);
}

export function statusOf(t: I18n["t"], u: Pick<ConsoleUser, "disabled" | "lastLoginAt">): { text: string; tone: Tone } {
  if (u.disabled) return { text: t("Disabled"), tone: "neutral" };
  if (u.lastLoginAt) return { text: t("Active"), tone: "success" };
  return { text: t("Invited"), tone: "warning" };
}

/** The sites a person sees: every one, or how many. */
export function sitesText({ t, plural }: Pick<Words, "t" | "plural">, scope: readonly string[] | null | undefined): string {
  return scope ? plural(scope.length, "{0} site", "{0} sites") : t("All sites");
}

/** Whether the row shows the person's sites: with more than one site, for roles that can be limited, or when a limit is kept. */
export const showsSites = (u: Pick<ConsoleUser, "role" | "widgetScope">, sites: number): boolean => (sites > 1 && SCOPED_ROLES.has(u.role)) || !!u.widgetScope;

/** The person's name as the page writes it: their name, else their address. */
export const personName = (u: Pick<ConsoleUser, "name" | "email">): string => u.name?.trim() || u.email;

/** A search over the team: every word typed is in the name or the address (case and accents ignored). */
export function matches(u: Pick<ConsoleUser, "name" | "email">, query: string, lang: Lang): boolean {
  const fold = (s: string) => s.toLocaleLowerCase(lang).normalize("NFD").replace(/\p{M}/gu, "");
  const text = fold(`${u.name ?? ""} ${u.email}`);
  return fold(query)
    .split(/\s+/)
    .filter(Boolean)
    .every((w) => text.includes(w));
}

/** Who sends a person's set-password link when the person looking may not: said in the row. */
export const linkFromOwner = (passwords: boolean, u: Pick<ConsoleUser, "password" | "sso" | "disabled">, rights: Rights): boolean =>
  passwords && !u.password && !u.sso && !u.disabled && rights.manage && !rights.signInReset;

/** The set-password link the person looking may give: for an enabled person, where passwords are allowed. */
export const linkOffered = (passwords: boolean, u: Pick<ConsoleUser, "disabled">, rights: Rights): boolean => passwords && !u.disabled && rights.signInReset;

/** The first invitation of a new organization (no Owner yet) is usually its Owner's. */
export const firstOwner = (me: Pick<Me, "role">, users: readonly Pick<ConsoleUser, "role">[]): boolean => me.role === "owner" && !users.some((u) => u.role === "owner");

/**
 * A change to a person, with the revision their row was read at when the server gives one (the revision check, S12):
 * a colleague's save in between is then refused (409 `changed`) instead of being overwritten.
 */
export function withRevision(user: object, body: Record<string, unknown>): Record<string, unknown> {
  const revision = (user as { revision?: unknown }).revision;
  return typeof revision === "number" ? { ...body, revision } : body;
}
