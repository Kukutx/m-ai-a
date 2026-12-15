/**
 * A source's stored sync error as the API returns it (SourceSyncError, 1.0.51). Kept apart from syncErrors.ts, which
 * reads the errors of the readers, so the store needs nothing of them.
 */
import { SourceSyncError } from "@m-ai-a/protocol";
import { originOnly } from "../lib/addresses.js";

/**
 * A stored code with its figures, as the API returns it (SourceSyncError); null for none, and for one this version
 * does not know (a later version's, read after a rollback) or whose figures do not fit. `whole`: whether the caller
 * may see whole addresses (else only their origin, as the source's own `url`).
 */
export function storedSyncError(code: string | null | undefined, params: unknown, whole: boolean): SourceSyncError | null {
  if (!code) return null;
  const parsed = SourceSyncError.safeParse({ code, params: params ?? {} });
  if (!parsed.success) return null;
  const e = parsed.data;
  if (!whole && "url" in e.params) return { ...e, params: { ...e.params, url: shownUrl(e.params.url) } } as SourceSyncError;
  return e;
}

/** An address a role may not see whole: its origin (robots.txt keeps its own path, which holds nothing of the source's). */
const shownUrl = (url: string) => (/\/robots\.txt$/.test(url) ? `${originOnly(url)}/robots.txt` : originOnly(url));
