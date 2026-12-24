/** What a refused sign-in step says to the person: by the server's stable reason, never its raw text. */
import { msg } from "@m-ai-a/ui/i18n";
import { ApiError } from "../session/api";
import { CODE_WORDS } from "../shell/codes";
import { errorWords } from "../shell/errorWords";

type T = (text: string, ...args: unknown[]) => string;

/** Setting the app up, the person's passwords and codes are counted together (429 `code_limit`): their account waits, not the network. */
const ACCOUNT_LIMIT = msg("Too many tries with your account in a short time. Wait a few minutes and try again.");

/** The words, and what the server itself said when these pages have none of their own for it (shown folded). */
export function signInWords(err: unknown, t: T): { text: string; technical: string | null } {
  const own = ownWords(err, t);
  if (own) return { text: own, technical: null };
  // A server that is busy, away or broken says the same here as everywhere, in both consoles.
  return errorWords({ t, lang: globalThis.document?.documentElement.lang === "it" ? "it" : "en" }, err);
}

function ownWords(err: unknown, t: T): string | null {
  const refused = err instanceof ApiError ? err : null;
  switch (refused?.reason) {
    case "sign_in_failed":
      return t("E-mail or password is wrong, or there were too many attempts. Wait a few minutes and try again.");
    case "account_disabled":
      return t("Your access has been deactivated: ask an owner or administrator.");
    case "passwords_off":
      return t("Your organization does not allow passwords: sign in with single sign-on, or ask an owner.");
    case "code_wrong":
      return t(CODE_WORDS.wrong);
    case "code_used":
      return t(CODE_WORDS.used);
    case "code_limit":
      return t(ACCOUNT_LIMIT);
    case "too_many_codes":
      return t("Too many wrong codes. For your safety, sign in again from the start.");
    case "pending_expired":
      return t("This sign-in has expired. Start again.");
    case "factor_added":
      return t("This sign-in has ended: two-step verification was set up meanwhile (in another tab, say). Sign in again and use it.");
    case "held": {
      const minutes = Math.ceil((refused?.retryAfter ?? 60) / 60);
      return minutes > 1 ? t("Too many wrong codes. Wait {0} minutes and try again.", minutes) : t("Too many wrong codes. Wait one minute and try again.");
    }
    case "not_postponable":
      return t("Two-step verification is required now: set it up.");
    case "secret_unreadable":
      return t("Your authenticator app cannot be checked on this server. Use a recovery code, or ask an administrator to reset your two-step verification.");
    case "link_invalid":
      return t("This link has expired, was used or was replaced. Ask whoever invited you for a new one.");
    case "password_rule":
      return passwordRuleText(refused?.details?.rule, t);
    case "https_required":
      return t("On this server this console signs in only over https. Until its address starts with https://, use the classic console at /admin/.");
  }
  return refused?.status === 429 ? t("Too many attempts from this network. Wait a few minutes and try again.") : null;
}

/** A new password the server refused, by its rule (as the classic console says it). */
function passwordRuleText(rule: unknown, t: T): string {
  switch (rule) {
    case "too_short":
      return t("Too short: use at least 15 characters.");
    case "too_long":
      return t("Too long: use at most 128 characters.");
    case "contains_email":
      return t("Do not use your e-mail address in the password.");
    case "contains_org":
      return t("Do not use the organization's name in the password.");
    case "common":
      return t("This password is too common: choose another one.");
  }
  return t("This password cannot be used: choose another one.");
}

/**
 * What the next wrong code does, said before the reason (parts.tsx `refusal`): it ends this sign-in (`left`: the tries the
 * sign-in still has), or makes the person wait (`checksLeft`: the checks their account still has, while they add the app
 * signed in). Null while there are more tries.
 */
export function lastTry(err: unknown): string | null {
  if (!(err instanceof ApiError)) return null;
  if (err.details?.left === 1) return msg("Last try: if the next code is wrong too, you will have to start the sign-in again.");
  if (err.details?.checksLeft === 1) return msg("Last try: if the next code is wrong too, you will have to wait a few minutes.");
  if (err.details?.checksLeft === 0) return ACCOUNT_LIMIT;
  return null;
}

/** This sign-in has ended: its step stays, says why, and leaves only the way back. */
export function hasEnded(err: unknown): boolean {
  return err instanceof ApiError && ["pending_expired", "factor_added", "too_many_codes"].includes(err.reason ?? "");
}
