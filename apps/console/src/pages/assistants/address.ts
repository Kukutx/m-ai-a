/**
 * Where the Assistants page is: the list at /console/assistants, one assistant's editor at ?open=<id>, a new one at
 * ?open=new, each with the category to show first (&section=handoff, as the readiness check links it). The editor can
 * be bookmarked and left with Back, as the classic console's `#/assistants?open=<id>&section=…`.
 */
import { useNavigate, useRouterState } from "@tanstack/react-router";
import type { PageSearch } from "../../period";
import { isSection, type SectionKey } from "./assistantWords";

/** What the address opens: the list (null), a new assistant or a saved one, and the category to show first. */
export type Opened = { id: string | null; section: SectionKey | null } | null;

/** The id that opens a new assistant: no saved id has this form (they start with a letter and hold a «_»). */
export const NEW = "new";

export function openedIn(search: Record<string, unknown>): Opened {
  const open = typeof search.open === "string" ? search.open.trim() : "";
  if (!open) return null;
  return { id: open === NEW ? null : open, section: isSection(search.section) ? search.section : null };
}

/** The search of an address: the list (null), a new assistant (id null) or a saved one. */
export function assistantSearch(opened: Opened): PageSearch {
  if (!opened) return {};
  const search: PageSearch & { open: string; section?: SectionKey } = { open: opened.id ?? NEW };
  if (opened.section) search.section = opened.section;
  return search;
}

export function useOpened(): Opened {
  return useRouterState({ select: (s) => openedIn(s.location.search as Record<string, unknown>) });
}

/** Opens the list (null), a new assistant or a saved one. `replace`: the address of a just created one takes the place of «new». */
export function useGoTo(): (opened: Opened, opts?: { replace?: boolean }) => void {
  const navigate = useNavigate();
  return (opened, opts) => void navigate({ to: "/$pageId", params: { pageId: "assistants" }, search: assistantSearch(opened), replace: opts?.replace ?? false });
}
