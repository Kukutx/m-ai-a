// ------------------------------------------------------------------ a daily token limit, in answers
// A limit in tokens says little to who sets it: how many answers it is, from what this installation really used. Never a
// figure of ours: without enough answers written by a model, nothing is shown.
import { allowed } from "./auth.js";
import { setHint } from "./form.js";
import { plural, tx } from "./i18n.js";
import { onIdentityChange } from "./session.js";
import { api, fmtNumber } from "./ui.js";

const DAYS = 30;
/** Fewer answers than these give no average worth showing. */
const FEWEST = 20;

/**
 * The tokens an answer used on average in the last 30 days, over every widget; null when it cannot be said, and for who
 * cannot set a limit: they may be limited to some sites, and the report then counts only those.
 *
 * Like with like: only answers a model wrote, with their own tokens. The report gives tokens by day, not by answer, so a
 * day with an answer that failed, or was written with quotes because no model could, is left out whole: the tokens of
 * both are in its sum. Quotes because the limit was used up ask no model and use no tokens: only they are left out.
 */
export async function tokensPerAnswer() {
  if (!allowed("analytics:read") || !allowed("config:write")) return null;
  let report;
  try {
    report = await api("GET", `/capacity?days=${DAYS}&tz=UTC`);
  } catch {
    return null;
  }
  const quotesUsedNone = report?.current?.extractiveNoModel === 0;
  let answers = 0;
  let tokens = 0;
  for (const day of report?.daily ?? []) {
    if (day.failed || (day.extractive && !quotesUsedNone)) continue;
    answers += day.answers - day.extractive;
    tokens += day.inputTokens + day.outputTokens;
  }
  return answers >= FEWEST && tokens > 0 ? tokens / answers : null;
}

/** Read once for all the fields of the console: the report is a long one, and a month's average hardly moves. */
let kept = null;
onIdentityChange(() => (kept = null));
const average = () =>
  (kept ??= tokensPerAnswer().then((n) => {
    // Not known yet: asked again by the next field.
    if (n === null) kept = null;
    return n;
  }));

/** The limit of a widget without its own, as GET /settings says it: the organization's, else the server's; null: none. */
export const sharedLimit = (settings) => settings.dailyTokenBudget ?? settings.serverDefaults?.dailyTokenBudget ?? null;

/** The same, read here; null also for who may not read Settings. */
export async function readSharedLimit() {
  if (!allowed("security:manage")) return null;
  try {
    return sharedLimit(await api("GET", "/settings"));
  } catch {
    return null;
  }
}

/** Rounded down to two figures: 1 234 answers say more than is known. */
export function roughly(n) {
  const step = 10 ** Math.max(0, Math.floor(Math.log10(Math.max(1, n))) - 1);
  return Math.floor(n / step) * step;
}

/** What a limit of `limit` tokens a day is in answers, or "" when it cannot be said (no limit, no average). */
export function answersText(limit, perAnswer) {
  if (!(limit > 0) || !(perAnswer > 0)) return "";
  const answers = roughly(limit / perAnswer);
  if (answers < 1) return tx("Less than one answer a day, by the average of all widgets over the last 30 days.");
  return plural(answers, tx("About one answer a day, by the average of all widgets over the last 30 days."), tx("About {0} answers a day, by the average of all widgets over the last 30 days.", fmtNumber(answers)));
}

/**
 * A limit's field() that says under it what the limit is in answers, as it is typed; empty, the limit that applies then
 * (`otherwise`: a number, null for none, or a promise of it). Said as soon as the average is read, not when the field is
 * used: what is below it must not move under the pointer. The page never waits for it. `hint`: the field's own line,
 * which stays first.
 */
export function tellAnswers(label, input, otherwise, hint = "") {
  const known = Promise.all([average(), otherwise]);
  const show = async () => {
    const [perAnswer, shared] = await known;
    const text = answersText(Number(input.value) || shared, perAnswer);
    setHint(label, [hint, text].filter(Boolean).join(" ") || null);
  };
  input.addEventListener("input", show);
  show();
  return label;
}
