/**
 * «Nuova conversazione» at the end of a conversation that is over (1.0.55), besides the menu: the team closed the
 * request for a person, the visitor said the last answer helped, or nothing happened for a while after it.
 */
import type { ViewMessage } from "../chat/model.js";
import { I, h } from "../dom.js";
import type { Strings } from "../i18n/types.js";

/** After this long without a new message, an answered conversation counts as over. */
export const IDLE_MS = 5 * 60_000;

/**
 * When the conversation counts as over: now (0), at a later time (ms since the epoch, to look again then), or never
 * (null) while it is not. `busy`: an answer is written or waited for, a person handles it or was asked for, or the
 * question whether to continue is on screen. `since`: when this page first had the last answer whole, by the visitor's
 * own clock (the server's time of the answer is another clock, which can be minutes or days apart).
 */
export function overAt(messages: readonly ViewMessage[], busy: boolean, since: number): number | null {
  const last = messages[messages.length - 1];
  if (busy || !last) return null;
  // The team closed the request: its notice is the last word.
  if (last.role === "notice") return last.resolved ? 0 : null;
  // An answer of the assistant, whole, with nothing left to answer in it (an offer of a person, an approval).
  if (last.role !== "assistant" || last.author || last.status !== "complete" || last.error || last.confirm || last.proposal?.open) return null;
  return last.feedback === "up" ? 0 : since + IDLE_MS;
}

/**
 * How long until `at` is looked at again: never longer than IDLE_MS, as a clock set back would make it hours (and a
 * timer longer than 2^31 ms runs at once, again and again).
 */
export const lookAgainIn = (at: number, now: number): number => Math.min(at - now, IDLE_MS);

/** The row with the button, under the conversation. */
export function endRow(t: Pick<Strings, "newChat">, start: () => void): HTMLElement {
  const b = h("button", { class: "ga-btn ga-end-btn", type: "button", html: I.compose }, h("span", { text: t.newChat }));
  b.addEventListener("click", start);
  return h("div", { class: "ga-end" }, b);
}
