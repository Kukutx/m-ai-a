/**
 * A passkey as the second factor: the server's challenge, the browser's own prompt, the answer back. The same calls as
 * the classic console's.
 */
import { startAuthentication, WebAuthnAbortService, type PublicKeyCredentialRequestOptionsJSON } from "@simplewebauthn/browser";
import type { SignInStep } from "@m-ai-a/protocol";
import { ApiError, api, signInCall } from "../session/api";

/** Passkeys work only on https:// (or localhost), in a browser that has them; elsewhere no step offers one. */
export const passkeysAvailable = (): boolean => window.isSecureContext && typeof window.PublicKeyCredential === "function";

/**
 * Asks this device for the account's passkey and sends its answer: the rest of the sign-in comes back. `signal`: the
 * person took another way or left; the browser's prompt goes, or does not come. An answer already given is still sent,
 * unless they `left` the sign-in.
 */
export async function passkeySignIn(pending: string, signal: AbortSignal, left: AbortSignal): Promise<SignInStep> {
  const optionsJSON = await api<PublicKeyCredentialRequestOptionsJSON>("/auth/passkey/options", { method: "POST", body: { pending }, signal });
  signal.throwIfAborted();
  const close = () => WebAuthnAbortService.cancelCeremony();
  signal.addEventListener("abort", close, { once: true });
  const response = await startAuthentication({ optionsJSON }).finally(() => signal.removeEventListener("abort", close));
  return signInCall<SignInStep>("/auth/passkey", { pending, response }, left);
}

/** What went wrong with the passkey itself; undefined for the rest, said as at every step. */
export function passkeyWords(err: unknown, t: (text: string) => string): string | undefined {
  if (err instanceof ApiError) {
    if (err.reason === "code_wrong") return t("The passkey was not accepted. Try again, or use another way.");
    if (err.reason === "no_passkey") return t("No passkey of this account works on this address of the console. Use a code.");
    return undefined;
  }
  // The prompt was closed, or nobody answered it in time.
  if (err instanceof Error && (err.name === "NotAllowedError" || err.name === "AbortError")) return t("The passkey was not used. Try again, or use another way.");
  return undefined;
}
