// ------------------------------------------------------------------ words built from values
// Plain functions (no page needed), so they can be tested on their own. docs/console-texts.md says how the console writes.

/**
 * A confirmation's question and the rest of its message: the first sentence that asks («Eliminare il widget "X"?»,
 * «删除聊天组件“X”？») becomes the title, the sentences around it the line under it. No question: no title.
 * A full stop ends a sentence only before a space (so «1.0.43» or «example.com» stay whole); Chinese and Japanese
 * punctuation ends one as it is. The sentences before and after the question join with a space, except after Chinese
 * and Japanese punctuation, where sentences follow each other without one (docs/console-texts.md, rule 13).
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
  const before = text.slice(0, start).trim();
  const rest = `${before}${/[。！？；：]$/u.test(before) ? "" : " "}${text.slice(end).trim()}`.replace(/\s+/g, " ").trim();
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

/** Fewer ratings than these are said as counts: one more or one less would move a percentage by ten points and over. */
const FEW_RATINGS = 10;

/** Whether a period has some ratings, but too few to be compared with another's. */
export const fewRatings = ({ feedbackUp, feedbackDown }) => feedbackUp + feedbackDown > 0 && feedbackUp + feedbackDown < FEW_RATINGS;

/** The share of helpful ratings of a period; null when there are too few for a share to say anything. */
export function helpfulShare({ feedbackUp, feedbackDown }) {
  const rated = feedbackUp + feedbackDown;
  return rated < FEW_RATINGS ? null : feedbackUp / rated;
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
  return names(groups);
}

const names = (list) => [...new Set((list ?? []).map((t) => String(t).trim()).filter(Boolean))];

/**
 * A new API key's tags: it reads as a person would, everyone's knowledge always and "also" what is for anyone signed
 * in or for some groups (the server matches a key's tags as they are, so everyone's knowledge needs "public" among
 * them). For new keys only: the console never edits a key's tags (PATCH /keys renames), and a key limited to some
 * groups alone is made through the API.
 */
export function keyAccessTags(choice, groups) {
  if (choice === "everyone") return [EVERYONE];
  if (choice === "signedIn") return [EVERYONE, SIGNED_IN];
  return [EVERYONE, ...names(groups).filter((t) => t !== EVERYONE)];
}

/**
 * What is wrong with the group names typed under "these groups", or null: none ("empty"), or a name that means
 * everyone or anyone signed in ("reserved", with that name), which has an option of its own. A name read back as it
 * was stored (`kept`) is not refused, so saving unchanged keeps what is stored.
 */
export function groupsProblem(groups, kept = []) {
  const list = names(groups);
  if (!list.length) return { reason: "empty" };
  const reserved = list.find((t) => (t === EVERYONE || t === SIGNED_IN) && !kept.includes(t));
  return reserved ? { reason: "reserved", name: reserved } : null;
}

/**
 * Names as one list in a sentence, each in quotes, so long names do not run together: `quote` puts one in the
 * language's quotes (the console's tx("“{0}”")): «A» e «B», “A” and “B”, “A”和“B”.
 */
export const nameList = (names, lang, quote) => new Intl.ListFormat(lang, { type: "conjunction" }).format((names ?? []).map((n) => quote(String(n))));

/**
 * A confirmation's question and the rest, from its translated template and the values that fill it: split as written,
 * then filled, so a value's own «?», «. » or «! » (a page title, a list of questions, «Uff. Tributi») never cuts it.
 */
export function askParts(template, args = []) {
  const { title, rest } = splitQuestion(template);
  const fill = (text) => text.replace(/\{(\d+)\}/g, (_, i) => String(args[Number(i)] ?? ""));
  return { title: title === null ? null : fill(title), rest: fill(rest) };
}
