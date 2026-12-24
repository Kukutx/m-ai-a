/**
 * How the list of conversations takes in its first page read again (useLiveList): the rows loaded with «Load more» stay,
 * what is new comes in at the top, what is gone leaves, and no gap is left between what was read and what was there. The
 * rules of the classic console's list (views/conversations.js).
 */
import type { InfiniteData } from "@tanstack/react-query";
import type { AdminConversation } from "@m-ai-a/protocol";

export interface ConversationPage {
  items: AdminConversation[];
  nextCursor: string | null;
}
export type Loaded = InfiniteData<ConversationPage, string | null>;

/** Rows of a page, as the list asks for them. */
export const PAGE = 50;

const time = (c: Pick<AdminConversation, "updatedAt">) => Date.parse(c.updatedAt);
export const rowsOf = (data: Loaded | undefined): AdminConversation[] => data?.pages.flatMap((p) => p.items) ?? [];

/** The newest one when the list was last put in place: from it down the list is whole. */
export type Top = Pick<AdminConversation, "id" | "updatedAt"> | null;

/** Whether nothing is missing between a first page and the list. One of the list on it says nothing by itself: it may have changed since. */
export function meets({ items, nextCursor }: ConversationPage, top: Top): boolean {
  if (!nextCursor) return true;
  const last = items.at(-1);
  return !!top && ((!!last && time(last) < time(top)) || items.some((c) => c.id === top.id && c.updatedAt === top.updatedAt));
}

/** The first page and the one read after it, for more than a page of news. */
export function joined(first: ConversationPage, next: ConversationPage): ConversationPage {
  const ids = new Set(first.items.map((c) => c.id));
  return { items: [...first.items, ...next.items.filter((c) => !ids.has(c.id))], nextCursor: next.nextCursor };
}

/** The same rows in the same places, each as it is now. The same `data` when none changed. */
export function inPlace(data: Loaded, items: readonly AdminConversation[]): Loaded {
  const now = new Map(items.map((c) => [c.id, c]));
  let changed = false;
  const pages = data.pages.map((p) => ({
    ...p,
    items: p.items.map((c) => {
      const next = now.get(c.id);
      if (!next || JSON.stringify(next) === JSON.stringify(c)) return c;
      changed = true;
      return next;
    }),
  }));
  return changed ? { ...data, pages } : data;
}

/** Those of the first page that are not in the list: new, not older ones that took the place of one deleted. */
export function freshIn(data: Loaded, page: ConversationPage, forgotten: ReadonlySet<string>): AdminConversation[] {
  const rows = rowsOf(data);
  const here = new Set(rows.map((c) => c.id));
  const oldest = Math.min(...rows.map(time));
  return page.items.filter((c) => !here.has(c.id) && !forgotten.has(c.id) && (oldest === Infinity || time(c) > oldest));
}

/**
 * The list with the first page in its place at the top. The others follow it, less those as recent as the page and not on it
 * (deleted, or no longer what the filters show); when some between were never read (not `whole`) the list starts again
 * from the page. «Load more» goes on from the end of what is there: a cursor is a place in the list, so it holds also when
 * the row it came with is gone or has moved. The same `data` when nothing changes.
 */
export function placed(data: Loaded, page: ConversationPage, whole: boolean, forgotten: ReadonlySet<string>): Loaded {
  const rows = rowsOf(data);
  const first = page.items.filter((c) => !forgotten.has(c.id));
  const ids = new Set(first.map((c) => c.id));
  const last = page.items.at(-1);
  const since = page.nextCursor && last ? time(last) : -Infinity;
  const others = whole ? rows.filter((c) => !ids.has(c.id) && time(c) <= since) : [];
  const cursor = whole && others.length ? (data.pages.at(-1)?.nextCursor ?? null) : page.nextCursor;
  const all = [...first, ...others];
  const now = inPlace(data, first);
  if (cursor === (data.pages.at(-1)?.nextCursor ?? null) && rowsOf(now).map((c) => c.id).join() === all.map((c) => c.id).join()) return now;
  // As many pages as it would take to read it all: read whole again (signed in again), the list is as long as it was. Only
  // the last page's cursor is ever followed.
  const pages: ConversationPage[] = [];
  for (let i = 0; i === 0 || i < all.length; i += PAGE) pages.push({ items: all.slice(i, i + PAGE), nextCursor: cursor });
  return { pages, pageParams: pages.map((_, i) => (i ? cursor : null)) };
}
