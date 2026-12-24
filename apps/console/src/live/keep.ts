/**
 * A page that keeps up by itself: what it shows is read again, one round at a time, when the inbox's stream says that it
 * changed (live/inbox.ts), when the tab is looked at again or the connection is back, and at a slow check besides, for
 * what the stream does not tell (a conversation with the assistant alone). The rules of the classic console's
 * lib/live.js: a tab nobody sees asks for nothing, a refusal is followed by a wait that grows (live/pace.ts), and what is
 * read is drawn in place by the page, where and when it moves nothing under the person's hand (live/hand.ts).
 */
import * as React from "react";
import { QueryCache, useQueryClient, type UseQueryResult } from "@tanstack/react-query";
import { ApiError, saidByServer, sessionId } from "../session/api";
import { seesOf } from "../session/sees";
import { useQueryKey, useSession } from "../session/session";
import { pressing } from "./hand";
import { inboxOpening, lastInboxChange, onInboxChange } from "./inbox";
import { ANSWER_MS, answered, lookedAt, moment, pausedUntil, refused, slower } from "./pace";
import type { InboxEvent } from "./stream";

/** Why a round is read. `all`: anything may have changed; `request`: more than messages. Neither: the slow check, or a message. */
export interface Why {
  all: boolean;
  request: boolean;
}

export interface Kept {
  /**
   * Reads what the page shows and draws it. Returns whether something is under way (it changed, or an answer is being
   * written): the slow check comes sooner then. A refusal is thrown. Between the answer and the drawing it waits for
   * `still`: until nothing is pressed (`hand`), so that nothing moves under it, and while the page is still somebody's.
   */
  read: (why: Why, signal: AbortSignal, still: () => Promise<void>) => Promise<boolean>;
  /** Whether an event concerns what the page shows; "message": it does, and only a message changed. */
  concerns: (event: InboxEvent) => boolean;
  /** The slow check while something is under way, and in quiet times. */
  every: readonly [number, number];
  /** Something is under way already as the page is drawn: the first slow check comes sooner too. */
  moving?: boolean;
  /** From one round to the next at least: after a change of a request, and after messages alone. */
  gap: readonly [number, number];
  /** Something is open over the page, or a round would get in the way: it waits. */
  busy?: () => boolean;
  /** A hand is on its way to something that the drawing would move: it waits, as for a press. */
  hand?: () => boolean;
  /** The server itself says that what the page shows is not there, or not theirs any more: it is not asked for again. */
  gone?: () => void;
}

/** What was asked for is gone, or not theirs, in the server's own words. A page in the place of its answer (a proxy's, a firewall's) is a failure like any other. */
export const notTheirs = (err: unknown): boolean => err instanceof ApiError && [403, 404].includes(err.status) && saidByServer(err);
/** Refused for good: that, or a session that ended (which is said where every request is, session/api.ts). */
const refusedForGood = (err: unknown): boolean => notTheirs(err) || (err instanceof ApiError && err.status === 401 && saidByServer(err));

/**
 * The cache of the console's queries (main.tsx). What a page shows stays when reading it again fails, so it says an error
 * only with nothing to show (`isError && !data`). Not after the server's own word that it is not there or not theirs:
 * what was read is dropped here, and no later failure brings it back.
 */
export const queryCache = (): QueryCache =>
  new QueryCache({
    onError: (err, query) => {
      if (notTheirs(err)) query.setState({ data: undefined });
    },
  });

/** What the person may see now (session/sees.ts): what a page keeps besides its queries goes when it changes. */
export function useSees(): string | null {
  const { state } = useSession();
  return state.status === "signed-in" ? seesOf(state.me) : null;
}

/**
 * For `placeholderData`: while another period or other filters are read, a page goes on showing its last answer, as long as
 * that is still kept. One dropped when their sites changed (session.tsx, `readAgain`) does not come back, though the page
 * had it last. A new function at each drawing, on purpose: what the same one gave before is not asked of it again.
 */
export function useLastShown(): <T>(was: T | undefined, of: { queryHash: string } | undefined) => T | undefined {
  const cache = useQueryClient().getQueryCache();
  return (was, of) => (of && cache.get(of.queryHash) === of ? was : undefined);
}

/**
 * Where a page's reading stands: "there" once it has its answer, whatever failed since (a page more, a reading after the
 * network came back); "failed" when it was refused as the page opened, and is asked again by itself; null otherwise.
 */
export type Standing = "there" | "failed" | null;
export const standingOf = (q: Pick<UseQueryResult, "data" | "isPlaceholderData" | "isError" | "isFetching" | "error">): Standing =>
  q.data !== undefined ? (q.isPlaceholderData ? null : "there") : q.isError && !q.isFetching && !refusedForGood(q.error) ? "failed" : null;

/** Looked at again, what was read this lately is not read again: the focus and the visibility come together. */
const FRESH_MS = 2_000;
/** Looked at again, the stream opens first, so that one reading has everything; no longer than this. */
const OPENING_MS = 800;
/** While something waits to be read and cannot be: nothing is asked of the server. */
const HELD_MS = 400;
/** How often what is to be drawn looks whether the press is over. */
const STILL_MS = 100;
/** From one slow check to the next, in quiet times, up to the longest. */
const RESTS = 1.6;
/** A support session ends when it is not used, as the customer was told: it reads by itself only this long after the last use. */
const USED_MS = 60_000;

/** A change told while the page was being read may not be in it: as long as a reading takes, on a slow day. */
const READING_MS = 2_000;

const hidden = () => document.visibilityState === "hidden";

interface Keeping {
  from?: number;
  /** What was asked for did not come: it is asked again, after a wait that grows. */
  failed?: boolean;
  /** Whether the page may read by itself at all now. */
  used?: () => boolean;
  /** Whether somebody is still signed in here: what comes after they left is not drawn, nor kept. */
  theirs?: () => boolean;
}

/** Keeps `kept` current from now on (what it shows was asked for at `from`). Returns what ends it. */
export function keepCurrent(kept: () => Kept, { from = Date.now(), failed = false, used = () => true, theirs = () => true }: Keeping = {}): () => void {
  let wanted: (Why & { soonest: number }) | null = null;
  let round: AbortController | null = null;
  let over = false;
  let began = from;
  let between = kept().gap[0];
  let rest = kept().every[kept().moving ? 0 : 1];
  let timer: ReturnType<typeof setTimeout> | undefined;

  const dueAt = () => {
    const { gap } = kept();
    // A little apart for each console.
    if (!wanted) return Math.max(began + rest, pausedUntil());
    return Math.max(wanted.soonest, began + (wanted.request || wanted.all ? between : gap[1]), pausedUntil());
  };
  const plan = () => {
    clearTimeout(timer);
    if (over || round || hidden()) return;
    timer = setTimeout(look, Math.max(0, dueAt() - Date.now()));
  };
  const want = (why: Why, soonest: number) => {
    wanted = { all: why.all || !!wanted?.all, request: why.request || !!wanted?.request, soonest: Math.min(soonest, wanted?.soonest ?? Infinity) };
    plan();
  };
  const look = () => {
    if (over || round || hidden()) return;
    if (Date.now() < dueAt()) return plan();
    if (pressing() || kept().busy?.() || !used()) {
      timer = setTimeout(look, HELD_MS);
      return;
    }
    void start();
  };
  const start = async () => {
    const why: Why = { all: !!wanted?.all, request: !!wanted?.request };
    wanted = null;
    const { gap, every, read } = kept();
    between = slower(between, Date.now() - began, gap[0]);
    began = Date.now();
    const at = began;
    const mine = (round = new AbortController());
    const late = setTimeout(() => mine.abort(new DOMException("no answer", "TimeoutError")), ANSWER_MS);
    const still = async () => {
      mine.signal.throwIfAborted();
      clearTimeout(late);
      answered(at);
      while (!over && (pressing() || kept().hand?.())) await new Promise((go) => setTimeout(go, STILL_MS));
      mine.signal.throwIfAborted();
      if (!theirs()) throw new DOMException("", "AbortError");
    };
    try {
      const moving = await read(why, mine.signal, still);
      if (over) return;
      answered(at);
      rest = moving ? every[0] : Math.min(every[1], Math.max(rest, every[0]) * RESTS);
      rest *= 0.9 + Math.random() * 0.2;
    } catch (err) {
      if (over) return;
      if (!theirs()) return stop();
      if (refusedForGood(err)) {
        stop();
        if (notTheirs(err)) kept().gone?.();
        return;
      }
      refused(at, err instanceof ApiError ? err.retryAfter : 0);
      want(why.all || why.request ? why : { all: true, request: true }, 0);
    } finally {
      clearTimeout(late);
      round = null;
      plan();
    }
  };

  const forget = onInboxChange((event) => {
    // The stream is open: what waited for it is read now; at first, whatever came before it.
    if (!event) want({ all: true, request: true }, wanted?.all ? 0 : Date.now() + moment());
    else if (kept().concerns(event)) want({ all: false, request: event.request !== false }, Date.now() + moment());
  });
  const seen = (e: Event) => {
    if (e.type === "online") lookedAt(true);
    if (hidden()) return clearTimeout(timer);
    lookedAt();
    // Asked by the person: no longer than in quiet times.
    between = kept().gap[0];
    if (Date.now() - began > FRESH_MS) want({ all: true, request: true }, Date.now() + (inboxOpening() ? OPENING_MS : 0));
    else plan();
  };
  document.addEventListener("visibilitychange", seen);
  window.addEventListener("focus", seen);
  window.addEventListener("online", seen);
  const stop = () => {
    over = true;
    clearTimeout(timer);
    forget();
    round?.abort();
    document.removeEventListener("visibilitychange", seen);
    window.removeEventListener("focus", seen);
    window.removeEventListener("online", seen);
  };
  if (failed) {
    refused(from);
    want({ all: true, request: true }, 0);
  } else if (lastInboxChange() >= from - READING_MS) want({ all: true, request: true }, Date.now() + moment());
  else plan();
  return stop;
}

/** When the person last did something here. */
let usedAt = Date.now();
if (typeof document !== "undefined") for (const type of ["pointermove", "pointerdown", "keydown", "wheel", "touchmove"]) document.addEventListener(type, () => void (usedAt = Date.now()), { capture: true, passive: true });

/**
 * Keeps what a page shows current, by where its reading stands, while somebody is signed in. `of`: what is shown; another
 * one starts afresh, and so do other sites of the person's. `from`: when what it shows was asked for, or when that failed.
 */
export function useKept(on: Standing, of: string, kept: Kept, from?: number): void {
  const { state } = useSession();
  const now = React.useRef(kept);
  now.current = kept;
  const start = React.useRef(from);
  start.current = from;
  const signedIn = state.status === "signed-in" && !state.expired;
  const support = signedIn && state.me.type === "support";
  const sees = useSees();
  React.useEffect(() => {
    if (!on || !signedIn) return;
    return keepCurrent(() => now.current, {
      from: start.current,
      failed: on === "failed",
      used: support ? () => Date.now() - usedAt < USED_MS : undefined,
      theirs: () => sessionId() !== null,
    });
  }, [on, of, signedIn, support, sees]);
}

/**
 * A reading beside the page's own (a card of its own) that failed, as the page opened or later, is asked again by itself
 * until it is there. What it showed, or what says that it could not be read, stays meanwhile and gives way to the answer.
 * `parts`: its key's (useQueryKey).
 */
export function useAgain<T>(q: UseQueryResult<T>, parts: readonly unknown[], ask: (context: { signal: AbortSignal }) => Promise<T>): void {
  const client = useQueryClient();
  const key = useQueryKey();
  useKept(
    q.isError && !q.isFetching && !refusedForGood(q.error) ? "failed" : null,
    JSON.stringify(parts),
    {
      read: async (_why, signal, still) => {
        const next = await ask({ signal });
        await still();
        client.setQueryData(key(...parts), next);
        return false;
      },
      concerns: () => false,
      every: [60_000, 60_000],
      gap: [30_000, 30_000],
    },
    q.errorUpdatedAt,
  );
}
