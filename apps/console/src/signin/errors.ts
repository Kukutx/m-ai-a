/** What a refused sign-in step says to the person: by the server's stable reason, never its raw text. */
import { ApiError } from "../session/api";

type T = (text: string, ...args: unknown[]) => string;

export function signInMessage(err: unknown, t: T): string {
  if (!(err instanceof ApiError)) return t("Something went wrong. Try again.");
  if (err.status === 0) return t("The server cannot be reached. Check the connection and try again.");
  switch (err.reason) {
    case "sign_in_failed":
      return t("E-mail or password is wrong, or there were too many attempts. Wait a few minutes and try again.");
    case "account_disabled":
      return t("Your access has been deactivated: ask an owner or administrator.");
    case "passwords_off":
      return t("Your organization does not allow passwords: sign in with single sign-on, or ask an owner.");
    case "code_wrong":
      return t("The code is wrong. Check that your phone's time is correct.");
    case "code_used":
      return t("This code was already used. Wait for the next code (at most 30 seconds).");
    case "too_many_codes":
      return t("Too many wrong codes. For your safety, sign in again from the start.");
    case "pending_expired":
      return t("This sign-in has expired. Start again.");
    case "factor_added":
      return t("This sign-in has ended: two-step verification was set up meanwhile (in another tab, say). Sign in again and use it.");
    case "held":
      return t("Too many wrong codes. Wait {0} minutes and try again.", Math.max(1, Math.ceil((err.retryAfter ?? 60) / 60)));
    case "not_postponable":
      return t("Two-step verification is required now: set it up.");
    case "secret_unreadable":
      return t("Your authenticator app cannot be checked on this server. Use a recovery code, or ask an administrator to reset your two-step verification.");
    case "link_invalid":
      return t("This link has expired, was used or was replaced. Ask whoever invited you for a new one.");
    case "password_rule":
      return passwordRuleText(err.details?.rule, t);
    case "https_required":
      return t("On this server this console signs in only over https. Until its address starts with https://, use the classic console at /admin/.");
  }
  if (err.status === 429) return t("Too many attempts from this network. Wait a few minutes and try again.");
  if (err.status === 503) return t("The server is busy. Try again in a moment.");
  return t("Something went wrong. Try again.");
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

/** One more wrong code ends this sign-in: said before the reason (parts.tsx `refusal`). */
export function lastTry(err: unknown): boolean {
  return err instanceof ApiError && err.details?.left === 1;
}

/** This sign-in has ended: its step stays, says why, and leaves only the way back. */
export function hasEnded(err: unknown): boolean {
  return err instanceof ApiError && ["pending_expired", "factor_added", "too_many_codes"].includes(err.reason ?? "");
}
