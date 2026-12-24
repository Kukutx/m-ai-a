/**
 * When this tab asks the server for something by itself: one pace for all of it. A server that refuses, or does not
 * answer, is asked again after a wait that grows, whatever changes meanwhile, and soon when the person comes back to the
 * page; an answer ends the wait. Every console hears of a change at the same moment, so each asks after a moment of its
 * own. The rules of the classic console's lib/pause.js.
 */

/** After the first refusal, the second …; a little apart for each tab. */
const WAITS_MS = [8_000, 12_000, 20_000, 40_000];
/** For the person too, not sooner than this after a refusal. */
const PERSON_MS = 5_000;
/** An answer is waited for this long, then the request is given up: a refusal like any other. */
export const ANSWER_MS = 30_000;
/** The longest moment before a change is read; where a reading takes long, so many times that long, up to a limit. */
const SPREAD_MS = 600;
const SPREAD_TIMES = 2.5;
const SPREAD_MOST_MS = 2_500;
/** While changes keep coming, the time from one reading to the next grows by this much each, up to a limit. */
const GROWS = 1.6;
const BETWEEN_MOST_MS = 3_000;

let refusals = 0;
let last = 0;
let until = 0;
let took = 0;

/** Nothing is asked by itself before this moment. */
export const pausedUntil = (): number => until;

/** What was asked at `askedAt` was refused, or had no answer. `retryAfter`: the seconds the server asks to wait. Asked together, refused together: once. */
export function refused(askedAt: number, retryAfter = 0): void {
  if (askedAt <= last) return;
  last = Date.now();
  const wait = WAITS_MS[Math.min(refusals++, WAITS_MS.length - 1)]! * (0.8 + Math.random() * 0.4);
  until = last + Math.max(wait, retryAfter * 1000);
}

/** What was asked at `askedAt` was answered. */
export function answered(askedAt: number): void {
  if (askedAt <= last) return;
  refusals = until = 0;
  took = Date.now() - askedAt;
}

/** The person looks at the page again: no need to wait much longer. `online`: the network is back, at once. */
export function lookedAt(online = false): void {
  until = online ? 0 : Math.min(until, last + PERSON_MS);
}

/** How long after a change what it changed is asked for. */
export const moment = (): number => 80 + Math.random() * (Math.min(SPREAD_MOST_MS, Math.max(SPREAD_MS, SPREAD_TIMES * took)) - 80);

/** The time to the reading after the next, when the last one was `ago` and `between` was the time to the next; `least`: in quiet times. */
export const slower = (between: number, ago: number, least: number): number =>
  ago < 2 * between ? Math.max(least, Math.min(BETWEEN_MOST_MS, between * GROWS) * (0.85 + Math.random() * 0.3)) : least;

/** Someone else signs in: nothing is known yet. */
export function forgetPace(): void {
  refusals = last = until = took = 0;
}
