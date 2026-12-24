/**
 * Confirming a marked call again, and when the proof is checked: a call uses one database connection at a time. A proof
 * read and used up on the call's own transaction may be taken inside it (requireConfirmation). One checked on a connection
 * of its own (an operator's code, platformAuth.ts) is checked before that transaction: ConfirmFirst.
 */
import type { Context } from "hono";
import { ErrorCode, type ConfirmAction, type ConfirmProof } from "@m-ai-a/protocol";
import { ApiError } from "../lib/errors.js";
import type { AppEnv } from "./env.js";

/** Refused until confirmed again: names the action and the proofs this session can give. */
export const confirmRequired = (action: ConfirmAction, methods: ConfirmProof[]) =>
  new ApiError(ErrorCode.Forbidden, "confirm this action again: with a code from your authenticator app, your password, or the key", { reason: "confirm_required", action, methods });

/**
 * Thrown by `confirm` inside a transaction that has to end before the proof is checked. The transaction has written
 * nothing yet that has to stay. Where nobody starts again (confirmedFirst), the call is refused like one without a proof.
 */
export class ConfirmFirst extends ApiError {
  constructor(
    readonly action: ConfirmAction,
    methods: ConfirmProof[],
  ) {
    const refused = confirmRequired(action, methods);
    super(refused.code, refused.message, refused.details);
  }
}

/**
 * Runs `work`. When its transaction finds that this call has to be confirmed first, it ends, the proof is checked, and
 * `work` runs again from its first look, since things may have changed meanwhile: so `work` writes nothing outside that
 * transaction before it asks. `refused`: a last look when the proof was refused; null leaves the refusal as it is.
 */
export async function confirmedFirst<T>(c: Context<AppEnv>, work: () => Promise<T>, refused?: (refusal: unknown) => Promise<T | null>): Promise<T> {
  try {
    return await work();
  } catch (err) {
    if (!(err instanceof ConfirmFirst)) throw err;
    try {
      await c.get("confirm")?.(err.action);
    } catch (refusal) {
      const found = await refused?.(refusal);
      if (found) return found;
      throw refusal;
    }
    return work();
  }
}
