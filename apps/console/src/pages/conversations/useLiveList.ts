/**
 * The list of conversations keeps up by itself (live/keep.ts): its first page is read again and takes its place at the
 * top. What changed in a row shows in it at once; rows come, go and change places only while nobody is at the list
 * (live/hand.ts, handAt). Until then a button says how many are new, and brings them in when it is pressed.
 */
import * as React from "react";
import { useQueryClient } from "@tanstack/react-query";
import { handAt, holdLine, pressing, windowOpen } from "../../live/hand";
import { useKept, useSees, type Standing } from "../../live/keep";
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
  /** What the list shows; `on`: whether it is its own answer (not another filter's kept meanwhile), or could not be read. */
  data: Loaded | undefined;
  on: Standing;
  askedAt: number;
  read: (cursor: string | null, limit: number | null, signal: AbortSignal) => Promise<ConversationPage>;
  box: React.RefObject<HTMLElement | null>;
}) {
  const client = useQueryClient();
  const key = useQueryKey();
  // Read for other sites of the person's, what waits to come in is not theirs to see any more.
  const of = JSON.stringify([filters, useSees()]);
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
  /** The button was pressed, and what it brings in could not take its place yet. */
  const wished = React.useRef(false);
  /** Pressed: the first new row takes the focus once it is there. */
  const bring = React.useRef(false);

  // Read by the query itself (opened, filtered, signed in again): the list is whole from its first row. A page more under
  // it changes nothing there.
  if (on === "there" && data && data !== before.current) {
    if (data !== mine.current && data.pages[0] !== before.current?.pages[0]) {
      top.current = rowsOf(data)[0] ?? null;
      latest.current = null;
    }
    before.current = data;
  }
  React.useEffect(() => {
    setWaiting(null);
    latest.current = null;
    wished.current = false;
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

  /** The latest first page takes its place, once nobody is at the list, or the button was pressed (`wished`). Returns whether anything changed. */
  const place = React.useCallback(
    (): boolean => {
      clearTimeout(looking.current);
      const now = client.getQueryData<Loaded>(key("conversations", filters));
      const asked = wished.current;
      if (!latest.current || !now) return (wished.current = false);
      const again = () => void (looking.current = setTimeout(place, LOOK_MS));
      // A page more is on its way: it would put back the list as it was when it was asked for.
      if (client.isFetching({ queryKey: key("conversations", filters), exact: true })) return again(), false;
      if (!asked && pressing()) return again(), false;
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
      wished.current = false;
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
      read: async (_why, signal, still) => {
        let page = await read(null, null, signal);
        if (!client.getQueryData(key("conversations", filters))) {
          await still();
          client.setQueryData<Loaded>(key("conversations", filters), { pages: [page], pageParams: [null] });
          return false;
        }
        if (!meets(page, top.current)) page = joined(page, await read(page.nextCursor, MORE, signal));
        await still();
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
    bringIn: () => {
      wished.current = true;
      place();
    },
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
