/**
 * Who is signed in, and the moves between signed out, signed in and "session ended".
 *
 * The session is in the browser's cookie (ADR 0008), so it is the browser's, not this tab's: opening the console asks
 * the server who it is (a reload and a new tab stay signed in), a sign-out ends it in every tab, and a tab learns of both
 * at once from the others (a BroadcastChannel) or, at the latest, when it is looked at again or sends its next request.
 * An operator inside a customer's console is the exception: that tab is on its support session, whose name it keeps in
 * its own tab storage (not a credential: without the operator's cookie it opens nothing), and leaving ends that alone.
 *
 * Whenever the person changes (sign-out, session ended, sign-in), every request still running is cancelled and every
 * answer kept in memory is dropped before anything is drawn for the next person, as TanStack Query advises for a
 * sign-out. And every key of the signed-in person's data starts with their organisation and themselves
 * (`useQueryKey`), so an answer for one person can never be read under another's.
 *
 * A session that ends on its own while signed in (it expired, or the key was revoked) keeps the pages as they are,
 * under a sign-in (`expired`), as the classic console's "Sign in again": the same person signing in again goes on
 * where they were, with what they typed; anyone else starts afresh. So it is when someone signed out, or someone else
 * signed in, in another tab while something typed here is not saved; but then the pages go after a while (`keptUntil`),
 * since someone left this browser or someone else uses it. A sign-out in this tab keeps nothing (it asks first), nor does
 * one in another tab where nothing waits to be saved. A support session's pages go with it, whatever ended it: nobody can
 * go on in them. They are covered, for that same while, only when the operator's own session is over (`between`): they may
 * be signing in again, and it may go on then.
 *
 * What moves a tab from one state to another is an answer of the server's own: 204 or 401 to a sign-out, `session: null`
 * or another session named. A busy server, none, or a page in the place of the answer (a proxy's, a firewall's, whatever
 * its status) says nothing: the browser may still be signed in, and the page says so (`failed`).
 */
import * as React from "react";
import { useQueryClient } from "@tanstack/react-query";
import type { ConsoleSessionInfo, ConsoleSessionProbe, Me } from "@m-ai-a/protocol";
import { abortDownloads, api, ApiError, endLeft, endThis, isSupportId, leaveSession, runOn, saidByServer, sessionId, wasLeft, watchSession, whoIs } from "./api";
import { openInbox } from "../live/inbox";
import { ANSWER_MS } from "../live/pace";
import { seesOf } from "./sees";
import { typedHere, watchDialogs } from "./typed";

export type SessionState =
  /** Asking the server who the browser's session is. `failed`: it did not answer, the browser holds two sessions, or a sign-out did not reach it. */
  | { status: "loading"; failed?: "open" | "busy" | "two-sessions" | "sign-out" }
  /**
   * `ended`: a session was there and ended. `support`: this tab was inside a customer's console, and is no longer.
   * `replaced` (a support session's end): someone signed in again in this browser since it was entered. `withOwn`: the
   * operator's own sign-in ended, and it with that.
   */
  | { status: "signed-out"; ended: boolean; support?: boolean; replaced?: boolean; withOwn?: boolean }
  | { status: "signed-in"; me: Me; expired?: boolean };

interface SessionApi {
  state: SessionState;
  /**
   * Takes the session a sign-in just put in the browser's cookie (`session` of its last answer). `wanted`: asked again
   * once the server said who it is; false when the person has left that sign-in, and this tab does not go on with it.
   */
  signedIn: (started: ConsoleSessionInfo, wanted?: () => boolean) => Promise<void>;
  /** Puts this tab inside a customer's console, on the support session of this name (platform/SupportEntry.tsx). */
  enterSupport: (name: string) => Promise<void>;
  signOut: () => Promise<void>;
  /**
   * Whether the sign-in shown here stays when somebody signs in in another tab (a function is asked then): it shows
   * something it shows only now (recovery codes), or a password or a code is being typed in it, whose rest would otherwise
   * go into the page that takes its place.
   */
  hold: (on: Hold) => void;
  /** Until when pages covered by somebody's sign-out, by somebody else's sign-in or by the end of the operator's session wait for whoever typed in them (ms); null: no such end. */
  keptUntil: number | null;
  /** Tries again what `failed`. */
  retry: () => Promise<void>;
  /** A permission of the signed-in caller (the menu is drawn from these; the server refuses as today). */
  can: (permission: string | null) => boolean;
}

export type Hold = boolean | (() => boolean);

const SessionContext = React.createContext<SessionApi | null>(null);

/**
 * Between the tabs of this browser: someone signed in ("in"), or out ("out"), or may see other things now ("sites": each tab
 * asks what). It says that much and nothing else; a word a tab does not know (a version before, the classic console) is nothing to it.
 */
const CHANNEL = "m-ai-a-console-session";

/** This tab's support session, by name, and the operator's own it was entered from, by its public id: kept with the tab and gone with it. */
const SUPPORT_KEY = "m-ai-a-support-session";
const SUPPORT_FROM_KEY = "m-ai-a-support-from";
const kept = (key: string): string | null => {
  try {
    return sessionStorage.getItem(key);
  } catch {
    return null;
  }
};
const keep = (key: string, value: string): void => {
  try {
    sessionStorage.setItem(key, value);
  } catch {
    // Storage refused: the tab works until its next reload.
  }
};
const supportTab = {
  name: (): string | null => {
    const name = kept(SUPPORT_KEY);
    return isSupportId(name) ? name : null;
  },
  from: (): string | null => kept(SUPPORT_FROM_KEY),
  keep: (name: string): void => keep(SUPPORT_KEY, name),
  keepFrom: (id: string): void => keep(SUPPORT_FROM_KEY, id),
  forget: (): void => {
    try {
      for (const key of [SUPPORT_KEY, SUPPORT_FROM_KEY]) sessionStorage.removeItem(key);
    } catch {
      // Storage refused: nothing was kept there.
    }
  },
};
/** The browser's session now; null without one, or without an answer. */
const browserSession = (): Promise<ConsoleSessionInfo | null> => api<ConsoleSessionProbe | null>("/auth/console-session").then((r) => r?.session ?? null, () => null);
/** Whether someone signed in again in this browser since `from`: the server gives one answer for every support session that is over. */
const replacedSince = async (from: string | null): Promise<boolean> => {
  const now = from === null ? null : await browserSession();
  return now !== null && now.id !== from;
};

/** Why the console could not be opened: the server, or what stands before it, has too much to do, or the connection. */
const notOpened = (err: unknown) => (err instanceof ApiError && (err.code === "busy" || [429, 502, 503, 504].includes(err.status)) ? "busy" : "open");
/** The server itself refuses the support session this tab asks for: it is over. */
const refusedInside = (err: unknown): err is ApiError => err instanceof ApiError && (err.status === 401 || err.status === 403) && saidByServer(err);

/** An open console says so this often, so its session ends after the last tab closed, not while someone reads. */
const KEEP_ALIVE_MS = 4 * 60_000;
const everyMs = (idleMinutes: number): number => (idleMinutes > 0 ? Math.min(KEEP_ALIVE_MS, (idleMinutes * 60_000) / 3) : KEEP_ALIVE_MS);
/** How long covered pages wait where the server has no idle limit (CONSOLE_IDLE_MINUTES 0) or the tab does not know it. */
const KEPT_MINUTES = 60;
/** A password or a code being typed over them as that time ends is not cut short: this much more. */
const TYPING_MS = 5 * 60_000;
/** Other sites: what cannot be read again within this is not shown any longer. */
const ANEW_MS = 10_000;
/** Who they are, asked a moment ago (the focus and the visibility come together): not asked again for a look. */
const ASKED_MS = 2_000;
/** Says it, and learns whether the session still is there: an ended or replaced one is handled as for any request. */
const keepAlive = (): Promise<void> => api<void>("/v1/admin/session/keep-alive", { method: "POST" }).catch(() => undefined);

/** Calls `seen` whenever this tab is looked at again; `restored`: the browser had kept the page as it was left (Back). */
function onSeen(seen: (restored: boolean) => void): () => void {
  const looked = () => {
    if (document.visibilityState === "visible") seen(false);
  };
  const shown = (e: PageTransitionEvent) => {
    if (e.persisted) seen(true);
  };
  document.addEventListener("visibilitychange", looked);
  // Two windows side by side: this one was visible all along.
  window.addEventListener("focus", looked);
  window.addEventListener("pageshow", shown);
  return () => {
    document.removeEventListener("visibilitychange", looked);
    window.removeEventListener("focus", looked);
    window.removeEventListener("pageshow", shown);
  };
}

/** Whose pages these are: one person in one role of one organization. Another key is drawn afresh (main.tsx), with nothing kept. */
export const pagesOf = (me: Me): string => [me.tenantId, me.type, me.id, me.role].join(":");

/** Whether the browser's session is the one of the person on this tab's pages, in the same role (an operator is a person of their organization). */
const samePerson = (me: Me, now: ConsoleSessionInfo): boolean =>
  now.tenantId === me.tenantId && now.actor.type === (me.type === "operator" ? "user" : me.type) && now.actor.id === me.id && now.actor.role === me.role;

/**
 * `ownWay`: this page signs in by itself, whoever the browser's session is (a set-password link is for one person's
 * account; the tab opened to enter a customer's console waits for its own session): nothing is looked for then.
 */
export function SessionProvider({ children, ownWay = () => false }: { children: React.ReactNode; ownWay?: () => boolean }) {
  const [state, setShown] = React.useState<SessionState>({ status: "loading" });
  const queryClient = useQueryClient();
  /** The state as the handlers below read it: they outlive a render. */
  const now = React.useRef<SessionState>(state);
  const [keptUntil, setKeptUntil] = React.useState<number | null>(null);
  const setState = React.useCallback((next: SessionState) => {
    now.current = next;
    if (!(next.status === "signed-in" && next.expired)) setKeptUntil(null);
    setShown(next);
  }, []);
  const own = React.useRef(ownWay);
  own.current = ownWay;
  const [idleMinutes, setIdle] = React.useState(0);
  const idle = React.useRef(0);
  const setIdleMinutes = React.useCallback((minutes: number) => {
    idle.current = minutes;
    setIdle(minutes);
  }, []);
  /** The covered pages of this tab end after a while from now, unless they do already. */
  const keepForAWhile = React.useCallback(() => setKeptUntil((until) => until ?? Date.now() + (idle.current || KEPT_MINUTES) * 60_000), []);
  const others = React.useRef<BroadcastChannel | null>(null);
  /** Each move to another session or person takes the next number: what an earlier one still waits for is dropped. */
  const moves = React.useRef(0);
  /** Someone signed in in another tab, and the sign-in shown here has not gone on with them (something was being typed, or no answer came). */
  const missed = React.useRef(false);
  /** How many sign-outs of other tabs this one has heard of: what the server answered before the last one may not hold any more. */
  const outs = React.useRef(0);
  /** Who they are, asked (`recheck`): how many times, and when last. */
  const asks = React.useRef({ n: 0, at: 0 });
  const rights = React.useRef<() => Promise<void>>(async () => undefined);
  /** A sign-out of this tab is on its way: a refusal of it is not an ended session. */
  const leaving = React.useRef(false);
  const held = React.useRef<Hold>(false);
  const hold = React.useCallback((on: Hold) => void (held.current = on), []);
  const isHeld = () => (typeof held.current === "function" ? held.current() : held.current);

  /**
   * Between two people: stop what is running for the last one (files too) and forget every answer they got.
   * Every way to change person or organisation in place (someone else signed in in another tab, say) calls this first: a
   * page that keeps its previous answer while the next loads (`useLastShown`, UsagePage) would otherwise show the
   * last one's figures until the next one's arrive.
   */
  const forget = React.useCallback(async () => {
    abortDownloads();
    // clear() would cancel them too (TanStack removes each query): cancelling first says so and waits for it.
    await queryClient.cancelQueries();
    queryClient.clear();
  }, [queryClient]);

  /**
   * Goes on as the same person, whose data is read again. `before`: who they were here. Where they may see other things now
   * (their sites), nothing of before stays: what no page shows is dropped at once, what is on its way is asked again, and
   * what is on the page gives way to its new answer, in one go and in its place (what is still theirs does not blink), or
   * goes without one. The other tabs are told, for one that follows nothing would not hear of it.
   */
  const readAgain = React.useCallback(
    async (before: Me, me: Me) => {
      if (seesOf(before) === seesOf(me)) return void queryClient.invalidateQueries();
      others.current?.postMessage("sites");
      const move = moves.current;
      const theirs = () => move === moves.current && now.current.status === "signed-in" && seesOf(now.current.me) === seesOf(me);
      queryClient.removeQueries({ type: "inactive" });
      await queryClient.cancelQueries();
      if (!theirs()) return;
      let late: ReturnType<typeof setTimeout> | undefined;
      await Promise.race([queryClient.invalidateQueries(), new Promise((go) => void (late = setTimeout(go, ANEW_MS)))]);
      clearTimeout(late);
      if (theirs()) await queryClient.resetQueries({ predicate: (q) => q.state.isInvalidated });
    },
    [queryClient],
  );

  /** Nobody on this tab from now on: nothing of the last person stays, then `next` is shown. */
  const leaveTo = React.useCallback(
    async (next: SessionState) => {
      const move = ++moves.current;
      leaving.current = false;
      runOn(null);
      await forget();
      if (move === moves.current) setState(next);
    },
    [forget, setState],
  );

  /** The support session this tab is on is over: nobody goes on in the customer's pages, so nothing of them stays. `withOwn`: with the operator's own. */
  const supportOver = React.useCallback((withOwn = false) => {
    const from = supportTab.from();
    supportTab.forget();
    moves.current++;
    runOn(null);
    const over: SessionState = { status: "signed-out", ended: true, support: true, ...(withOwn ? { withOwn } : {}) };
    setState(over);
    void forget();
    // Why, once the server says.
    void replacedSince(from).then((yes) => void (yes && now.current === over && setState({ status: "signed-out", ended: true, support: true, replaced: true })));
  }, [forget, setState]);

  /** Goes on with a session, once the server says who it is. False: something else happened meanwhile, or it is no longer `wanted`. */
  const take = React.useCallback(
    async (id: string, minutes: number, wanted: () => boolean = () => true): Promise<boolean> => {
      const move = ++moves.current;
      // A session refused here is a failed sign-in, not an ended session: it is named with this check only.
      const me = await whoIs(id);
      if (move !== moves.current || !wanted()) return false;
      runOn(id);
      setIdleMinutes(minutes);
      missed.current = false;
      const s = now.current;
      const before = s.status === "signed-in" && s.expired ? s.me : null;
      if (before && pagesOf(before) === pagesOf(me)) {
        // The same person again: the pages go on as they were, and read their data again (their sites may have changed).
        setState({ status: "signed-in", me });
        void readAgain(before, me);
        return true;
      }
      await forget();
      if (move !== moves.current) return false;
      setState({ status: "signed-in", me });
      return true;
    },
    [forget, readAgain, setIdleMinutes, setState],
  );

  /** Goes on with the browser's session, if there is one: the console opened, or someone signed in in another tab. */
  const find = React.useCallback(async (): Promise<void> => {
    let move = ++moves.current;
    const heard = outs.current;
    // Typed in the sign-in shown while the server was asked, or signed out in another tab since.
    const wanted = () => outs.current === heard && (now.current.status === "loading" || !isHeld());
    // Where a sign-in is already shown (over the pages of an ended session, or alone), it stays when nobody is found.
    const show = (next: SessionState) => {
      if (move === moves.current && now.current.status === "loading") setState(next);
    };
    try {
      const { session } = await api<ConsoleSessionProbe>("/auth/console-session");
      if (move !== moves.current) return;
      if (session === undefined) throw new Error("not an answer");
      const left = wasLeft(session?.id ?? null);
      // Ended before, with no answer to say so: the tabs still open on it learn it now.
      if (left === "over") others.current?.postMessage("out");
      if (left === "now") {
        // Left before, and the server was not told: ended now, never opened for whoever is here.
        const over = await endLeft(session!.id);
        // The tabs still open on it hear of it as of any sign-out.
        if (over === "ended") others.current?.postMessage("out");
        missed.current = false;
        return show(over ? { status: "signed-out", ended: false } : { status: "loading", failed: "sign-out" });
      }
      if (!session) {
        missed.current = false;
        return show({ status: "signed-out", ended: false });
      }
      if (!wanted()) return;
      // Someone else signed in in another tab, and something typed waits here under the sign-in for whoever typed it.
      const s = now.current;
      if (s.status === "signed-in" && typedHere() && !samePerson(s.me, session)) {
        missed.current = false;
        return keepForAWhile();
      }
      move = moves.current + 1; // the one `take` makes now
      await take(session.id, session.idleMinutes, wanted);
    } catch (err) {
      const refused = err instanceof ApiError ? err : null;
      // Ended between the two questions, or this server has no such session: the sign-in.
      if (refused && saidByServer(refused) && (refused.status === 401 || refused.status === 404)) show({ status: "signed-out", ended: false });
      else show({ status: "loading", failed: refused?.reason === "cookie_ambiguous" ? "two-sessions" : notOpened(err) });
    }
  }, [keepForAWhile, setState, take]);

  /** The sign-in shown here goes on with whoever signed in in another tab, unless a password or a code is being typed in it: asked again once it is looked at. */
  const goOnWithThem = React.useCallback(() => {
    const s = now.current;
    const shown = s.status === "signed-in" ? s.expired === true && s.me.type !== "support" : !(s.status === "signed-out" && s.support);
    if (shown && missed.current && !isHeld() && !own.current() && !supportTab.name()) void find();
  }, [find]);

  /** The operator's session this tab's support session rests on: its idle time is how long the tab waits once covered. */
  const enteredFrom = React.useCallback(
    (from: ConsoleSessionInfo) => {
      supportTab.keepFrom(from.id);
      setIdleMinutes(from.idleMinutes);
    },
    [setIdleMinutes],
  );

  const enterSupport = React.useCallback(
    async (name: string) => {
      if (!isSupportId(name)) throw new ApiError(0, "unknown", undefined, undefined, "not a support session");
      const heard = outs.current;
      const inside = await take(name, 0, () => outs.current === heard);
      // The operator signed out in another tab meanwhile: it ended with their session.
      if (outs.current !== heard) throw new ApiError(401, "unauthorized", "session_ended", undefined, "signed out");
      if (!inside) return;
      supportTab.keep(name);
      const from = await browserSession();
      if (from && supportTab.name() === name) enteredFrom(from);
    },
    [enteredFrom, take],
  );

  /** What this tab opens on: the customer's console it is inside, or the browser's session. */
  const open = React.useCallback(async (): Promise<void> => {
    setState({ status: "loading" });
    if (own.current()) {
      supportTab.forget();
      return setState({ status: "signed-out", ended: false });
    }
    const name = supportTab.name();
    if (!name) return find();
    try {
      await enterSupport(name);
    } catch (err) {
      if (!refusedInside(err)) return setState({ status: "loading", failed: notOpened(err) });
      // The name stays until it is known: without it, a sign-in in another tab meanwhile would open that person's console here.
      const replaced = await replacedSince(supportTab.from());
      supportTab.forget();
      return setState({ status: "signed-out", ended: true, support: true, ...(replaced ? { replaced } : {}), ...(err.status === 401 && err.reason !== "support_ended" ? { withOwn: true } : {}) });
    }
  }, [enterSupport, find, setState]);

  /**
   * A support session that ended here while the operator was signing in again (`ended`, `between`): it goes on once the
   * browser has the new session's cookie. Refused, or the operator signed out meanwhile, it is over; without an answer, the
   * next sign-in or a reload asks again.
   */
  const backInside = React.useCallback(async () => {
    const name = supportTab.name();
    const over = now.current;
    if (name === null || over.status !== "signed-in" || !over.expired) return;
    const heard = outs.current;
    try {
      if (!(await take(name, 0, () => outs.current === heard))) return;
      const own = await browserSession();
      if (own && supportTab.name() === name) enteredFrom(own);
    } catch (err) {
      if (refusedInside(err) && now.current === over) supportOver(true);
    }
  }, [enteredFrom, supportOver, take]);

  /**
   * This tab's session is over: its pages stay as they were, under a sign-in. A support session's go with it, but stay
   * covered for a while, and its name kept, when the operator's own is over (`between`, see SessionWatch): whether they are
   * signing in again cannot be told from a session that expired or was ended elsewhere. `withOwn`: see `supportOver`.
   */
  const ended = React.useCallback(
    (between = false, withOwn = false) => {
      const s = now.current;
      if (leaving.current || s.status !== "signed-in") return;
      const support = s.me.type === "support";
      if (support && !between) return supportOver(withOwn);
      if (s.expired) return;
      moves.current++;
      runOn(null);
      const over: SessionState = { ...s, expired: true };
      setState(over);
      // Under a sign-in nothing is saved: whoever is here now may not be who asked for the file.
      if (!support) return abortDownloads();
      keepForAWhile();
      void replacedSince(supportTab.from()).then((yes) => void (yes && now.current === over && backInside()));
    },
    [backInside, keepForAWhile, setState, supportOver],
  );

  /** Someone signed in in another tab: asks whether this tab's support session went on with them, and from which sign-in. */
  const stillInside = React.useCallback(async () => {
    const name = supportTab.name();
    await whoIs();
    const from = await browserSession();
    if (from && name !== null && supportTab.name() === name) enteredFrom(from);
    // Refused, the session watch has ended it; without an answer, the next request tells.
  }, [enteredFrom]);

  React.useEffect(() => {
    watchSession({
      ended,
      changed: (session) => {
        const s = now.current;
        if (s.status === "signed-in" && samePerson(s.me, session)) {
          // The same person signed in again in another tab: this one goes on, asks who they are now and reads its data again
          // (their sites may have changed).
          const move = ++moves.current;
          setIdleMinutes(session.idleMinutes);
          void whoIs(session.id).then(
            (me) => {
              if (move !== moves.current) return;
              setState({ status: "signed-in", me });
              void readAgain(s.me, me);
            },
            () => undefined,
          );
          return true;
        }
        // Someone else, or the same person in another role. What is typed here is not dropped without a word: the pages
        // stay under a sign-in, as after a session that ended by itself.
        if (s.status === "signed-in" && !leaving.current && typedHere()) {
          ended();
          keepForAWhile();
          return "kept";
        }
        // Nothing of the last one stays, and the console opens for them.
        void leaveTo({ status: "loading" }).then(find);
        return false;
      },
    });
    void open();
    return () => watchSession(null);
    // Once, as the console opens: every function here keeps its identity.
  }, [ended, find, keepForAWhile, leaveTo, open, readAgain, setIdleMinutes, setState]);

  React.useEffect(() => watchDialogs(() => now.current.status === "signed-in" && !now.current.expired), []);

  // What happened in the other tabs of this browser.
  React.useEffect(() => {
    if (typeof BroadcastChannel === "undefined") return;
    const bus = new BroadcastChannel(CHANNEL);
    others.current = bus;
    bus.onmessage = ({ data }: MessageEvent) => {
      // A tab nobody sees asks once somebody does.
      if (data === "sites" && document.visibilityState !== "hidden") void rights.current();
      if (data !== "in" && data !== "out") return;
      const s = now.current;
      if (data === "out") outs.current++;
      if (s.status === "signed-in" && s.me.type === "support") {
        // The operator's own session ended, and the support sessions opened from it with it.
        if (data === "out") return ended(false, true);
        // It was replaced: by the same operator's this tab goes on, by anyone else's it is over (the refusal says so).
        void (s.expired ? backInside() : stillInside().catch(() => undefined));
        return;
      }
      if (data === "out") {
        // The console was opening, or said that this browser is still signed in: asked again.
        if (s.status === "loading" && !supportTab.name()) void leaveTo({ status: "loading" }).then(find);
        if (s.status !== "signed-in") return;
        // What is typed here waits, covered, for whoever typed it: anyone else who signs in never sees it.
        if (typedHere()) {
          ended();
          keepForAWhile();
        } else void leaveTo({ status: "signed-out", ended: false });
        return;
      }
      // This tab's session was replaced (asking tells it by whom), or it has none and there is one now.
      if (s.status === "signed-in" && !s.expired) void keepAlive();
      else {
        missed.current = true;
        goOnWithThem();
      }
    };
    return () => {
      bus.close();
      others.current = null;
    };
  }, [backInside, ended, find, goOnWithThem, keepForAWhile, leaveTo, stillInside]);

  // A sign-in shown, looked at again: whoever signed in elsewhere meanwhile, once nothing is typed in it any more.
  const waits = state.status === "signed-out" || (state.status === "signed-in" && state.expired === true);
  React.useEffect(() => {
    if (!waits) return;
    return onSeen((restored) => {
      // Kept by the browser and shown again: it heard nothing meanwhile.
      if (restored) missed.current = true;
      goOnWithThem();
    });
  }, [goOnWithThem, waits]);

  // Covered pages that wait no longer: nothing of them stays. By the clock, since a computer that slept counts no time.
  React.useEffect(() => {
    if (keptUntil === null) return;
    const check = () => {
      const s = now.current;
      if (s.status !== "signed-in" || Date.now() < keptUntil + (isHeld() ? TYPING_MS : 0)) return;
      if (s.me.type === "support") return supportOver(true);
      // Who signed in meanwhile, if anybody did, goes on here.
      missed.current = true;
      void leaveTo({ status: "signed-out", ended: true }).then(goOnWithThem);
    };
    const timer = setInterval(check, 15_000);
    const stop = onSeen(check);
    return () => {
      clearInterval(timer);
      stop();
    };
  }, [goOnWithThem, keptUntil, leaveTo, supportOver]);

  // A tab looked at again asks at once: one left open while its session ended shows the sign-in before it is read. A
  // support session is not kept alive: it ends after a while without use, as the customer was told.
  const live = state.status === "signed-in" && !state.expired && state.me.type !== "support";
  /**
   * What this person may see is something else now, or may be (their sites): who they are is asked, again after a while when
   * it is refused or no answer comes. Another role ends their session. The last one asked counts.
   */
  const recheck = React.useCallback(async () => {
    const ask = ++asks.current.n;
    const move = moves.current;
    const person = () => {
      const s = now.current;
      return ask === asks.current.n && move === moves.current && s.status === "signed-in" && !s.expired && s.me.type !== "support" ? s.me : null;
    };
    for (let wait = 2_000; person(); wait = Math.min(2 * wait, 30_000)) {
      asks.current.at = Date.now();
      let late: ReturnType<typeof setTimeout> | undefined;
      const me = await Promise.race([whoIs().catch(() => null), new Promise<null>((none) => void (late = setTimeout(none, ANSWER_MS, null)))]);
      clearTimeout(late);
      const before = person();
      if (!before) return;
      if (me) {
        if (pagesOf(me) !== pagesOf(before) || JSON.stringify(me) === JSON.stringify(before)) return;
        setState({ status: "signed-in", me });
        if (seesOf(me) !== seesOf(before)) void readAgain(before, me);
        return;
      }
      await new Promise((go) => setTimeout(go, wait * (0.8 + Math.random() * 0.4)));
      // Nobody looks: asked once somebody does.
      if (document.visibilityState === "hidden") return;
    }
  }, [readAgain, setState]);
  rights.current = recheck;

  // Looked at again, a tab also asks who they are: hidden, it heard nothing of the inbox. So does one that lies open on a
  // page that follows nothing.
  React.useEffect(() => {
    if (!live) return;
    const asked = asks.current;
    const seen = () =>
      void keepAlive().then(() => {
        if (document.visibilityState !== "hidden" && Date.now() - asked.at > ASKED_MS) void recheck();
      });
    const timer = setInterval(seen, everyMs(idleMinutes));
    const stop = onSeen(seen);
    return () => {
      asked.n++;
      clearInterval(timer);
      stop();
    };
  }, [live, idleMinutes, recheck]);

  // The stream of what changes (live/inbox.ts) is this person's, in this role, and ends with them. A support session has
  // none: it ends when nobody uses it, and a stream would be a use.
  const reads = live && state.me.permissions.includes("conversations:read") ? state.me : null;
  const [tenantId, personId, role] = [reads?.tenantId, reads?.id, reads?.role];
  React.useEffect(() => {
    if (tenantId === undefined || personId === undefined) return;
    return openInbox({ tenantId, id: personId, onRights: () => void recheck() });
  }, [tenantId, personId, role, recheck]);

  const signOut = React.useCallback(async () => {
    const id = sessionId();
    const inSupport = isSupportId(id);
    if (id !== null) {
      leaving.current = true;
      try {
        await endThis();
      } catch (err) {
        // Already over: signed out all the same. Anything else: the browser is still signed in, and the page says so.
        if (!(err instanceof ApiError && err.status === 401 && saidByServer(err))) {
          moves.current++;
          // Also for a reload, or a tab opened next: they asked to be out.
          if (!inSupport) leaveSession(id);
          await forget();
          setState({ status: "loading", failed: "sign-out" });
          return;
        }
      } finally {
        leaving.current = false;
      }
    }
    if (inSupport) supportTab.forget();
    else others.current?.postMessage("out");
    await leaveTo({ status: "signed-out", ended: false, ...(inSupport ? { support: true } : {}) });
  }, [forget, leaveTo, setState]);

  const value = React.useMemo<SessionApi>(() => {
    const signedIn = async (started: ConsoleSessionInfo, wanted: () => boolean = () => true) => {
      await take(started.id, started.idleMinutes, wanted);
      if (wanted()) others.current?.postMessage("in");
    };
    return {
      state,
      signedIn,
      enterSupport,
      signOut,
      hold,
      keptUntil,
      retry: () => (state.status === "loading" && state.failed === "sign-out" && sessionId() !== null ? signOut() : open()),
      can: (permission) =>
        permission === null || (state.status === "signed-in" && (state.me.permissions as string[]).includes(permission)),
    };
  }, [state, keptUntil, take, enterSupport, signOut, hold, open]);

  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

export function useSession(): SessionApi {
  const v = React.useContext(SessionContext);
  if (!v) throw new Error("useSession outside SessionProvider");
  return v;
}

/** The session where there is one; null outside its provider (a part shown on its own: the gallery, a test). */
export function useSessionIfAny(): SessionApi | null {
  return React.useContext(SessionContext);
}

/**
 * The key of a query for the signed-in person's data: their organisation and themselves first, then `parts`. Every
 * page builds its query keys here (a test checks it), so a late answer for one person lands where the next one
 * never reads.
 */
export function useQueryKey(): (...parts: readonly unknown[]) => readonly unknown[] {
  const { state } = useSession();
  const tenant = state.status === "signed-in" ? state.me.tenantId : null;
  const who = state.status === "signed-in" ? `${state.me.type}:${state.me.id}` : null;
  return React.useCallback((...parts: readonly unknown[]) => [tenant, who, ...parts], [tenant, who]);
}
