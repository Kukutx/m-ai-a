// One pause for what the console asks by itself (1.0.58): the page that keeps up (live.js) and the number of requests
// waiting (waiting.js). A server that refuses or does not answer is asked again after a wait that grows, whatever
// changes meanwhile, and at once when the person comes back to the page; an answer ends it.

/** After the first refusal, the second …: a little apart for each tab. No longer than this: the page is behind for as long. */
const WAITS_MS = [8000, 12_000, 20_000];
/** For the person too, not sooner than this after a refusal. */
const PERSON_MS = 5000;
/** How long an answer is waited for: longer after one that did not come in time, and as the server's last one took. */
const ANSWER_MS = 15_000;
const ANSWER_MOST_MS = 60_000;

let refusals = 0;
let last = 0;
let until = 0;
let patience = ANSWER_MS;
/** The page was refused: the number's answers do not end its pause. */
let ofPage = false;

/** Nothing is asked by itself before this moment. */
export const pausedUntil = () => until;
/** An answer is waited for this long; then the request is given up. */
export const answerWithin = () => patience;

/**
 * What was asked at `askedAt`, by the page or for the number, was refused, or had no answer (`late`: given up). Asked
 * together, refused together: once.
 */
export function refused(askedAt, { late = false, page = false } = {}) {
  ofPage ||= page;
  if (askedAt <= last) return;
  last = Date.now();
  if (late) patience = Math.min(ANSWER_MOST_MS, patience * 2);
  until = last + WAITS_MS[Math.min(refusals++, WAITS_MS.length - 1)] * (0.8 + Math.random() * 0.4);
}

/** What was asked at `askedAt`, by the page or for the number, was answered. */
export function answered(askedAt, { page = false } = {}) {
  if (askedAt <= last || (ofPage && !page)) return;
  refusals = until = 0;
  ofPage = false;
  patience = Math.min(ANSWER_MOST_MS, Math.max(ANSWER_MS, 2 * (Date.now() - askedAt)));
}

/** The person looks at the page again or did something: no need to wait any longer. `online`: the network is back, at once. */
export function askedFor(online = false) {
  until = online ? 0 : Math.min(until, last + PERSON_MS);
}

/** Someone else signs in: nothing is known yet. */
export function forgetPause() {
  refusals = last = until = 0;
  patience = ANSWER_MS;
  ofPage = false;
}
