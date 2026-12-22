/**
 * A refused code of the authenticator app, the same way for every step that asks for one: why (the server's stable
 * reason), its words, and the codes this page has already used. Each works once, so one of those is refused here,
 * without asking the server: someone who goes straight from the sign-in to an action still reads that code on the phone.
 */
import { msg } from "@m-ai-a/ui/i18n";
import { ApiError } from "../session/api";

export type CodeRefusal = "wrong" | "used" | "limit";

export const CODE_WORDS: Record<CodeRefusal, string> = {
  wrong: msg("The code is wrong. Check that your phone's time is correct."),
  used: msg("This code was already used. Wait for the next code (at most 30 seconds)."),
  limit: msg("Too many codes in a short time. Wait a few minutes and try again."),
};

/** What the server says about the code itself; null when it refused something else. */
export function codeRefusal(err: unknown): CodeRefusal | null {
  if (!(err instanceof ApiError)) return null;
  // The sign-in names the code as its reason, an action confirmed with a code as the refusal's cause.
  switch (err.reason === "step_up" ? err.details?.cause : err.reason) {
    case "code_wrong":
      return "wrong";
    case "code_used":
      return "used";
    case "code_limit":
      return "limit";
    default:
      return null;
  }
}

/** How long a code can still be one the server would take: its own 30 seconds and the ones around them. */
const ALIVE_MS = 90_000;
/** In this page's memory only: a used code opens nothing. */
let used: { code: string; until: number }[] = [];

/** The server took this code, or said it had been used: it works no more. A recovery code (the sign-in takes one too) is not kept. */
export function codeUsed(code: string): void {
  if (!/^\d{6}$/.test(code)) return;
  used = [...used.filter((u) => u.until > Date.now() && u.code !== code), { code, until: Date.now() + ALIVE_MS }];
}

export const wasCodeUsed = (code: string): boolean => used.some((u) => u.code === code && u.until > Date.now());

export function forgetUsedCodes(): void {
  used = [];
}
