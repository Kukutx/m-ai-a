/**
 * What changes in the inbox, told to the page on screen in every tab. One tab of a person follows the stream and tells the
 * others: a browser opens six connections to one server over HTTP/1.1, and a stream per tab would use them up. The tabs
 * of the classic console share it too: the same lock (Web Locks) says who follows, and the same channel (BroadcastChannel)
 * carries what it hears, in the words of the classic console's lib/waiting.js, which must stay the same in both: an event as the
 * stream gives it, null when anything may have been missed, { live } that the stream goes on (each minute) or is down.
 *
 * Unlike a classic tab, which has a number in its title to keep right, a tab of this console that nobody sees asks for nothing:
 * it lets the stream go, and a tab that is seen (or a classic one) takes it over. It is followed while a page listens.
 */
import { forgetPace } from "./pace";
import { followInbox, newPlace, type InboxEvent, type Place } from "./stream";

/** Who the stream is for. `onRights`: what they may see is something else now, as the server says, or may be, as far as this tab can tell. */
export interface Follower {
  tenantId: string;
  id: string;
  onRights: () => void;
}
/** A change (null: any may have been missed). */
export type Listener = (event: InboxEvent | null) => void;

/** The name of the lock and of the channel, the classic console's (lib/waiting.js, follow). */
export const sharedName = (who: Pick<Follower, "tenantId" | "id">): string => `m-ai-a-admin-inbox:${who.tenantId}:${who.id}`;
/** The tab that follows says each minute that the stream goes on. */
const HEARD_MS = 75_000;
/** From one page to the next nobody listens for a moment: the stream is kept. */
const LINGER_MS = 2_000;

const listeners = new Set<Listener>();
let who: Follower | null = null;
let place: Place = newPlace();
/** What ends the following of now. */
let following: AbortController | null = null;
let lingering: ReturnType<typeof setTimeout> | undefined;
/** Followed here, open; or until when another tab is taken to follow it. */
let own = false;
let othersUntil = 0;
/** Refused for this person: not asked again until somebody signs in, or the tab is seen again. */
let refusedNow = false;

const hidden = () => document.visibilityState === "hidden";
/** When a change was last told. */
let toldAt = 0;
export const lastInboxChange = (): number => toldAt;
const tell = (event: InboxEvent | null) => {
  toldAt = Date.now();
  for (const listener of [...listeners]) listener(event);
};

/** Whether what changes is told, here or by the tab that follows it for all. */
export const inboxLive = (): boolean => own || Date.now() < othersUntil;
/** Whether the stream is on its way to be open here: what is read before it opens may miss a change. */
export const inboxOpening = (): boolean => following !== null && !inboxLive();

function stop(): void {
  clearTimeout(lingering);
  lingering = undefined;
  following?.abort();
  following = null;
  own = false;
  othersUntil = 0;
}

function start(person: Follower): void {
  const stopper = (following = new AbortController());
  const { signal } = stopper;
  const name = sharedName(person);
  const shared = typeof BroadcastChannel !== "undefined" && navigator.locks ? new BroadcastChannel(name) : null;
  signal.addEventListener("abort", () => shared?.close(), { once: true });
  /** Another tab followed: what it had not told yet is not known here. */
  let after = false;
  const say = (message: unknown) => {
    if (!signal.aborted) shared?.postMessage(message);
  };
  shared?.addEventListener("message", ({ data }: MessageEvent) => {
    if (signal.aborted) return;
    after = true;
    const up = (data as { live?: boolean } | null)?.live;
    othersUntil = up === false ? 0 : Date.now() + HEARD_MS;
    if (up !== undefined) return;
    tell(data as InboxEvent | null);
    // The tab that follows says so also when it was opened for other sites; and does not say which it was.
    if (data === null) person.onRights();
  });
  const lead = async () => {
    othersUntil = 0;
    const status = await followInbox(
      place,
      {
        onOpen: (resumed) => {
          own = true;
          if (resumed) return say({ live: true });
          say(null);
          tell(null);
          if (after) person.onRights();
          after = false;
        },
        onEvent: (event) => {
          say(event);
          tell(event);
        },
        onDown: () => {
          own = false;
          say({ live: false });
        },
        onRights: () => person.onRights(),
      },
      signal,
    );
    if (signal.aborted) return;
    own = false;
    refusedNow = status !== null;
    // Not theirs any more: who they are now is asked. A session that ended was said by the request itself.
    if (status === 403) person.onRights();
  };
  void (async () => {
    if (!shared) return lead();
    // Followed by another tab already: it says so only each minute.
    const held = await navigator.locks.query().then((q) => q.held?.some((l) => l.name === name) ?? false, () => false);
    if (signal.aborted) return;
    if (held && !own) {
      after = true;
      othersUntil = Math.max(othersUntil, Date.now() + HEARD_MS);
    }
    await navigator.locks.request(name, { signal }, lead);
  })().catch(() => undefined);
}

function update(): void {
  const wanted = who !== null && listeners.size > 0 && !hidden();
  if (wanted) {
    clearTimeout(lingering);
    lingering = undefined;
    if (!following && !refusedNow) start(who!);
  } else if (following) {
    if (who === null || hidden()) stop();
    else lingering ??= setTimeout(stop, LINGER_MS);
  }
}

const onVisibility = () => {
  if (hidden()) refusedNow = false;
  update();
};

/** Follows for this person from now on, while a page listens. What it returns ends it at once: nothing of theirs comes after. */
export function openInbox(person: Follower): () => void {
  who = person;
  refusedNow = false;
  document.addEventListener("visibilitychange", onVisibility);
  update();
  return () => {
    document.removeEventListener("visibilitychange", onVisibility);
    who = null;
    stop();
    place = newPlace();
    toldAt = 0;
    forgetPace();
  };
}

/** Calls `fn` at every change, until what it returns is called. */
export function onInboxChange(fn: Listener): () => void {
  listeners.add(fn);
  update();
  return () => {
    listeners.delete(fn);
    update();
  };
}
