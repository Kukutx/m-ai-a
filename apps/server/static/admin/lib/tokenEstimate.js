// ------------------------------------------------------------------ a daily token limit, in answers
// A limit in tokens says little to who sets it: how many answers it is, from what this installation really used. Never a
// figure of ours: without enough answers written by a model, nothing is shown.
import { allowed } from "./auth.js";
import { setHint } from "./form.js";
import { plural, tx } from "./i18n.js";
import { api, fmtNumber } from "./ui.js";

const DAYS = 30;
/** Fewer answers than these give no average worth showing. */
const FEWEST = 20;

/**
 * The tokens an answer used on average in the last 30 days: all those the limit counts, over the answers a model wrote
 * (those with quotes only use next to none, so they would make the average too small). null when it cannot be said.
 */
export async function tokensPerAnswer() {
  if (!allowed("analytics:read")) return null;
  const now = await api("GET", `/capacity?days=${DAYS}&tz=UTC`).then((r) => r.current).catch(() => null);
  if (!now?.byKind) return null;
  const { cloud = 0, local = 0, other = 0 } = now.byKind;
  const answers = cloud + local + other;
  const tokens = (now.inputTokens ?? 0) + (now.outputTokens ?? 0);
  return answers >= FEWEST && tokens > 0 ? tokens / answers : null;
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
  if (answers < 1) return tx("Less than one answer a day, by the average of the last 30 days.");
  return plural(answers, tx("About one answer a day, by the average of the last 30 days."), tx("About {0} answers a day, by the average of the last 30 days.", fmtNumber(answers)));
}

/**
 * A limit's field() that says under it what the limit is in answers, as it is typed; empty, the limit that applies then
 * (`otherwise`). The average is read once the field is used, or at once when it holds a limit: the page never waits for
 * it. `hint`: the field's own line, which stays first.
 */
export function tellAnswers(label, input, otherwise, hint = "") {
  let average;
  const show = async () => {
    average ??= tokensPerAnswer();
    const text = answersText(Number(input.value) || otherwise, await average);
    setHint(label, [hint, text].filter(Boolean).join(" ") || null);
  };
  input.addEventListener("focus", show);
  input.addEventListener("input", show);
  if (input.value) show();
  return label;
}
