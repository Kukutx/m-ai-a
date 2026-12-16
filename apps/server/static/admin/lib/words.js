// ------------------------------------------------------------------ words built from values
// Plain functions (no page needed), so they can be tested on their own. docs/console-texts.md says how the console writes.

/**
 * A confirmation's question and the rest of its message: the first sentence that asks («Eliminare il widget "X"?»,
 * «删除聊天组件“X”？») becomes the title, the sentences around it the line under it. No question: no title.
 * A full stop ends a sentence only before a space (so «1.0.43» or «example.com» stay whole); Chinese and Japanese
 * punctuation ends one as it is.
 */
export function splitQuestion(message) {
  const text = String(message ?? "");
  const ends = /[.!](?=\s)|[。！]/gu;
  const q = /[?？]/u.exec(text);
  if (!q) return { title: null, rest: text };
  // The question runs from the end of the sentence before it.
  let start = 0;
  for (const e of text.slice(0, q.index).matchAll(ends)) start = e.index + e[0].length;
  const end = q.index + q[0].length;
  const rest = `${text.slice(0, start)} ${text.slice(end)}`.replace(/\s+/g, " ").trim();
  return { title: text.slice(start, end).trim(), rest };
}

/**
 * The clock time, on the reader's own clock, when a count that starts again at 00:00 UTC starts again next: the
 * hour depends on the day (01:00 in Rome in winter, 02:00 in summer), so it is worked out for the next reset after
 * `now`. `timeZone` is for tests; the console leaves it to the browser.
 */
export function utcMidnightClock(lang, now = new Date(), timeZone = undefined) {
  const next = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1));
  return next.toLocaleTimeString(lang, { hour: "2-digit", minute: "2-digit", ...(timeZone ? { timeZone } : {}) });
}

/** A duration the API keeps in milliseconds, as a person types it: in seconds (2500 → "2.5"). */
export const msToSeconds = (ms) => String(Number(ms) / 1000);

/** Seconds as typed in a number field → whole milliseconds for the API ("2.5" → 2500). */
export const secondsToMs = (value) => Math.round(Number(value) * 1000);
