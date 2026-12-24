/**
 * The list of conversations keeps up by itself (live/keep.ts): its first page is read again and takes its place at the
 * top. What changed in a row shows in it at once; rows come, go and change places only while nobody is at the list
 * (live/hand.ts, handAt). Until then a button says how many are new, and brings them in when it is pressed.
 */
import * as React from "react";
import { useQueryClient } from "@tanstack/react-query";
import { handAt, holdLine, windowOpen } from "../../live/hand";
import { useKept } from "../../live/keep";
import { useQueryKey } from "../../session/session";
import { freshIn, inPlace, joined, meets, placed, rowsOf, type ConversationPage, type Loaded, type Top } from "./listKeeps";

/** How often what waits for the hand to go looks again. */
const LOOK_MS = 400;
/** More came than a page holds, as in a tab nobody saw for hours: this many more are read at once. */
const MORE = 200;

interface Latest {
  page: ConversationPage;
  whole: boolean;
}

export function useLiveList({
  filters,
  data,
  on,
  askedAt,
  read,
  box,
}: {
  /** What the list is filtered by, as in its key; the same object while they are the same. */
  filters: { site: string; assistant: string; q: string };
  /** What the list shows; `on`: it is its own answer, not another filter's kept meanwhile. */
  data: Loaded | undefined;
  on: boolean;
  askedAt: number;
  read: (cursor: string | null, limit: number | null, signal: AbortSignal) => Promise<ConversationPage>;
  box: React.RefObject<HTMLElement | null>;
}) {
  const client = useQueryClient();
  const key = useQueryKey();
  const of = JSON.stringify(filters);
  /** How many are new above, waiting for the hand to go; `more`: at least as many. */
  const [waiting, setWaiting] = React.useState<{ n: number; more: boolean } | null>(null);
  const top = React.useRef<Top>(null);
  const latest = React.useRef<Latest | null>(null);
  const looking = React.useRef<ReturnType<typeof setTimeout>>(undefined);
  /** The data this put in the list, apart from what the query read. */
  const mine = React.useRef<Loaded | undefined>(undefined);
  const before = React.useRef<Loaded | undefined>(undefined);
  /** Deleted here: a page asked for before does not bring them back. */
  const forgotten = React.useRef(new Set<string>());
  /** Puts the line being read back where it was. */
  const line = React.useRef<(() => void) | null>(null);
  /** Pressed: the first new row takes the focus once it is there. */
  const bring = React.useRef(false);

  // Read by the query itself (opened, filtered, signed in again): the list is whole from its first row. A page more under
  // it changes nothing there.
  if (on && data && data !== before.current) {
    if (data !== mine.current && data.pages[0] !== before.current?.pages[0]) {
      top.current = rowsOf(data)[0] ?? null;
      latest.current = null;
    }
    before.current = data;
  }
  React.useEffect(() => {
    setWaiting(null);
    latest.current = null;
    return () => clearTimeout(looking.current);
  }, [of]);
  React.useLayoutEffect(() => {
    line.current?.();
    line.current = null;
    // Read whole by the query meanwhile: nothing waits any more.
    if (!latest.current) setWaiting(null);
    if (!bring.current) return;
    bring.current = false;
    window.scrollTo({ top: 0 });
    // Drawn twice, as a list and as a table (DataTable): the one in sight.
    const rows = [...(box.current?.querySelectorAll<HTMLElement>("li button, tbody tr button") ?? [])];
    rows.find((b) => b.getClientRects().length > 0)?.focus({ preventScroll: true });
  }, [data, box]);

  const put = React.useCallback(
    (next: Loaded, was: Loaded) => {
      if (next === was) return;
      if (box.current) line.current = holdLine(null, box.current.querySelectorAll<HTMLElement>("li, tbody tr"));
      client.setQueryData<Loaded>(key("conversations", filters), next);
      mine.current = client.getQueryData<Loaded>(key("conversations", filters));
    },
    [box, client, filters, key],
  );

  /** The latest first page takes its place, once nobody is at the list; `asked`: pressed. Returns whether anything changed. */
  const place = React.useCallback(
    (asked = false): boolean => {
      clearTimeout(looking.current);
      const now = client.getQueryData<Loaded>(key("conversations", filters));
      if (!latest.current || !now) return false;
      const again = () => void (looking.current = setTimeout(place, LOOK_MS));
      // A page more is on its way: it would put back the list as it was when it was asked for.
      if (client.isFetching({ queryKey: key("conversations", filters), exact: true })) return again(), false;
      const { page, whole } = latest.current;
      const next = placed(now, page, whole, forgotten.current);
      const still = inPlace(now, page.items);
      const fresh = freshIn(now, page, forgotten.current);
      const moves = rowsOf(next).map((c) => c.id).join() !== rowsOf(now).map((c) => c.id).join();
      if (moves && !asked && (windowOpen() || (box.current !== null && handAt(box.current)))) {
        put(still, now);
        setWaiting(fresh.length ? { n: fresh.length, more: !whole } : null);
        again();
        return fresh.length > 0 || still !== now;
      }
      top.current = page.items[0] ?? null;
      latest.current = null;
      bring.current = asked && next !== now;
      put(next, now);
      setWaiting(null);
      return next !== now;
    },
    [box, client, filters, key, put],
  );

  useKept(
    on,
    of,
    {
      read: async (_why, signal) => {
        let page = await read(null, null, signal);
        if (!meets(page, top.current)) page = joined(page, await read(page.nextCursor, MORE, signal));
        signal.throwIfAborted();
        latest.current = { page, whole: meets(page, top.current) };
        return place();
      },
      concerns: () => true,
      every: [10_000, 30_000],
      gap: [1_000, 5_000],
      busy: windowOpen,
    },
    askedAt,
  );

  return {
    waiting,
    bringIn: () => void place(true),
    /** Deleted here: it does not come back with a page asked for before. */
    forget: (id: string) => {
      forgotten.current.add(id);
      mine.current = client.getQueryData<Loaded>(key("conversations", filters));
    },
    /** What another window read of one of them. */
    changed: React.useCallback(
      (c: ConversationPage["items"][number]) => {
        const now = client.getQueryData<Loaded>(key("conversations", filters));
        if (now) put(inPlace(now, [c]), now);
      },
      [client, filters, key, put],
    ),
  };
}
