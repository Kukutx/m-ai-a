// A read asked again when the server was too busy to take it, or the connection was lost before its answer.
// 503 and 508 come from what stands in front of the application (a proxy, a shared host with a limit of requests at once):
// the request never reached the application and a moment later it does. 508 always does, in JSON too (deploy/unavailable).
// A 503 in JSON is an answer and is never asked again: the application's own, or that of a front that has waited already.
const WAITS_MS = [400, 1200, 2500];
const busy = (res) => res.status === 508 || (res.status === 503 && !/json/i.test(res.headers.get("content-type") ?? ""));

/**
 * fetch() for a GET, asked again up to three times while the server is too busy or cannot be reached; the last answer, or
 * the last error, as it came. A request the page cancelled is not asked again.
 */
export async function fetchRead(url, init = {}) {
  for (let i = 0; ; i++) {
    const last = i >= WAITS_MS.length;
    let res = null;
    try {
      res = await fetch(url, init);
    } catch (err) {
      if (last || init.signal?.aborted || err.name === "AbortError") throw err;
      // From the server, not a damaged answer the browser kept.
      init = { ...init, cache: "reload" };
    }
    if (res && (last || !busy(res))) return res;
    // Not all at the same moment: the requests of a page were refused together.
    await new Promise((resolve) => setTimeout(resolve, WAITS_MS[i] * (0.75 + Math.random() / 2)));
    init.signal?.throwIfAborted();
  }
}

/** How long a busy server asks to be left alone, in seconds (Retry-After: seconds, or a date); null when it does not say. */
export function retryAfter(res) {
  const said = res?.headers.get("retry-after");
  const seconds = Number(said) || (Date.parse(said) - Date.now()) / 1000;
  return seconds > 0 ? seconds : null;
}

/** The waits of a page that asks a busy server by itself, before each question; the last one goes on. */
const PATIENT_MS = [600, 1500, 3000, 5000, 10_000, 15_000];
/** That last wait while nobody can see the page. */
const UNSEEN_MS = 60_000;
/** Someone looks at the page again, or the connection is back: it asks at once, but not sooner than this after an answer. */
const LOOKED_MS = 2000;
/** What the server asks for (Retry-After) is kept to, up to this. */
const ASKED_MS = 60_000;

/**
 * Until a page that waits for a busy server asks again, after `i` questions without an answer: it asks once each time
 * (never fetchRead, whose own repeats would come on top), and not all pages at the same moment. `after`: what the server
 * asked for, in seconds (retryAfter).
 */
export function nextAsk(i, after = null) {
  // Not the computer's clock: set back while the page waits, it would put the next question off by as much.
  const from = performance.now();
  const spread = 0.75 + Math.random() / 2;
  const least = Math.min((after ?? 0) * 1000, ASKED_MS) * (1 + Math.random() / 4);
  const usual = () => (document.visibilityState !== "visible" && i >= PATIENT_MS.length - 1 ? UNSEEN_MS : PATIENT_MS[Math.min(i, PATIENT_MS.length - 1)]) * spread;
  return new Promise((resolve) => {
    let timer;
    const at = (ms) => {
      clearTimeout(timer);
      timer = setTimeout(done, Math.max(ms, least) - (performance.now() - from));
    };
    const looked = () => at(document.visibilityState === "visible" ? Math.min(LOOKED_MS, usual()) : usual());
    const events = [[document, "visibilitychange"], [window, "focus"], [window, "online"]];
    const done = () => {
      for (const [on, type] of events) on.removeEventListener(type, looked);
      resolve();
    };
    for (const [on, type] of events) on.addEventListener(type, looked);
    at(usual());
  });
}
