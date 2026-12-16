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

/** The access tags with a meaning of their own: everyone, and anyone signed in. Any other tag is a group's name. */
export const EVERYONE = "public";
export const SIGNED_IN = "users";

/**
 * Who may read some knowledge, from its access tags, as the chooser shows it: "everyone" (only public),
 * "signedIn" (only users) or "groups" with the tags as typed. A mix the first two cannot say (public with a group,
 * say) is shown as groups with every tag, so saving it unchanged keeps the same tags.
 */
export function accessChoice(tags) {
  const list = [...new Set((tags ?? []).map((t) => String(t).trim()).filter(Boolean))];
  if (list.length === 1 && list[0] === EVERYONE) return { choice: "everyone", groups: [] };
  if (list.length === 1 && list[0] === SIGNED_IN) return { choice: "signedIn", groups: [] };
  return { choice: "groups", groups: list };
}

/** The access tags for a choice of the chooser: what accessChoice reads back. */
export function accessTags(choice, groups) {
  if (choice === "everyone") return [EVERYONE];
  if (choice === "signedIn") return [SIGNED_IN];
  return [...new Set((groups ?? []).map((t) => String(t).trim()).filter(Boolean))];
}
