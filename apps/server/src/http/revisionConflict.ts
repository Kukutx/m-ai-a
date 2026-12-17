/**
 * The revision check's refusal with what is saved now (1.0.55): an edit sent from an older read is refused with 409
 * `changed` (see refuseOlderRevision); these routes add `details.current`, the resource as their GET returns it, so a
 * form shows what someone else saved without reading it again. `details.revision` is the one `current` carries.
 */
import { ErrorCode } from "@m-ai-a/protocol";
import { ApiError, conflictBecause } from "../lib/errors.js";

/** A 409 `changed` of the revision check (it carries the stored `revision`). */
export function isRevisionRefusal(err: unknown): err is ApiError {
  if (!(err instanceof ApiError) || err.code !== ErrorCode.Conflict) return false;
  const d = err.details as { reason?: unknown; revision?: unknown } | undefined;
  return d?.reason === "changed" && typeof d.revision === "number";
}

/**
 * Runs `save`; when it is refused for an older revision, the refusal is made again with `current()`, read once the save
 * has ended (its transaction rolled back): null when the resource is gone (as a saved order deleted meanwhile).
 */
export async function savedUnlessChanged<T>(save: () => Promise<T>, current: () => Promise<{ revision: number } | null>): Promise<T> {
  try {
    return await save();
  } catch (err) {
    if (!isRevisionRefusal(err)) throw err;
    const now = await current();
    throw conflictBecause(err.message, "changed", { revision: now?.revision ?? 0, current: now });
  }
}

/** For the descriptions of the routes that use savedUnlessChanged. */
export const CURRENT_ON_CONFLICT = "The `409 changed` also carries `details.current`: what is saved now, as GET returns it (1.0.55).";
