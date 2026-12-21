/**
 * Where the Quality tests page is: the list of test sets at /console/evals, one test set at /console/evals?open=<id>
 * (the classic console's `#/evals/<id>`, under the name its other pages give the item to open), so a test set can be
 * bookmarked and Back returns to the list.
 */
import { useNavigate, useRouterState } from "@tanstack/react-router";
import type { PageSearch } from "../../period";

/** The address's search with the test set to open. */
type OpenSearch = PageSearch & { open?: string };

/** The search of a test set's address, or of the list (null). */
export function setSearch(id: string | null): PageSearch {
  const search: OpenSearch = id ? { open: id } : {};
  return search;
}

/** The test set the address opens, or null for the list. */
export function openedIn(search: Record<string, unknown>): string | null {
  const v = search.open;
  return typeof v === "string" && v.trim() ? v.trim() : null;
}

export function useOpenSet(): string | null {
  return useRouterState({ select: (s) => openedIn(s.location.search as Record<string, unknown>) });
}

/** Opens a test set, or the list (null). */
export function useGoTo(): (id: string | null, opts?: { replace?: boolean }) => void {
  const navigate = useNavigate();
  return (id, opts) =>
    void navigate({ to: "/$pageId", params: { pageId: "evals" }, search: setSearch(id), replace: opts?.replace ?? false });
}
