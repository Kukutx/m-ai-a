// @vitest-environment happy-dom
/**
 * The 1.0.55 rest of the panel and writing branches, in parts: when a conversation counts as over (views/end.ts) and the
 * sideways row's sides (views/home.ts).
 */
import { describe, expect, it } from "vitest";
import type { ViewMessage } from "../src/chat/model.js";
import { IDLE_MS, lookAgainIn, overAt } from "../src/views/end.js";

/** When the page first had the answer whole, by the visitor's clock. */
const SINCE = 1_000_000;
import { scrollSides } from "../src/views/home.js";

const T = { handoffClosed: "Richiesta chiusa.", handoffClosedPaused: "Richiesta chiusa (pausa)." };
const AT = "2026-12-21T20:00:00.000Z";
const answer = (over: Partial<ViewMessage> = {}): ViewMessage =>
  ({ role: "assistant", content: "Risposta.", status: "complete", feedback: null, error: null, confirm: null, createdAt: AT, ...over }) as ViewMessage;

describe("when a conversation counts as over", () => {
  it("a whole answer left alone: after IDLE_MS; a thumbs-up: now", () => {
    expect(overAt([answer()], false, SINCE)).toBe(SINCE + IDLE_MS);
    expect(overAt([answer({ feedback: "up" })], false, SINCE)).toBe(0);
    expect(overAt([answer({ feedback: "down" })], false, SINCE)).toBe(SINCE + IDLE_MS);
  });

  it("looked at again at the time, never later than IDLE_MS (a clock set back)", () => {
    expect(lookAgainIn(SINCE + 1000, SINCE)).toBe(1000);
    expect(lookAgainIn(SINCE + IDLE_MS, SINCE)).toBe(IDLE_MS);
    expect(lookAgainIn(SINCE + IDLE_MS + 3 * 3600_000, SINCE)).toBe(IDLE_MS);
  });

  it("the team closed the request (its notice marked so, in any language): now; another notice, even with those words: not over", () => {
    const notice = (content: string, more: Partial<ViewMessage> = {}) => ({ role: "notice", content, createdAt: AT, ...more }) as ViewMessage;
    expect(overAt([answer(), notice(T.handoffClosed, { resolved: true })], false, SINCE)).toBe(0);
    expect(overAt([answer(), notice("Request closed.", { resolved: true })], false, SINCE)).toBe(0);
    expect(overAt([answer(), notice(T.handoffClosed)], false, SINCE)).toBeNull();
    expect(overAt([answer(), notice("Un operatore risponderà presto.")], false, SINCE)).toBeNull();
  });

  it("not over while busy, empty, or with something left to answer", () => {
    expect(overAt([answer({ feedback: "up" })], true, SINCE)).toBeNull();
    expect(overAt([], false, SINCE)).toBeNull();
    expect(overAt([answer({ status: "streaming" as ViewMessage["status"] })], false, SINCE)).toBeNull();
    expect(overAt([answer({ error: "Errore" })], false, SINCE)).toBeNull();
    expect(overAt([answer({ author: "Mario" })], false, SINCE)).toBeNull(); // a person's reply
    expect(overAt([answer({ confirm: { runId: "r", callId: "c", title: "Invia", input: {}, busy: false } })], false, SINCE)).toBeNull();
    expect(overAt([answer({ proposal: { open: true } as ViewMessage["proposal"] })], false, SINCE)).toBeNull();
    expect(overAt([answer(), { role: "user", content: "E poi?", createdAt: AT } as ViewMessage], false, SINCE)).toBeNull();
    // The server's time of the answer is another clock: the idle time counts from SINCE whatever it says.
    expect(overAt([answer({ createdAt: "not a date" })], false, SINCE)).toBe(SINCE + IDLE_MS);
    expect(overAt([answer({ createdAt: new Date(SINCE - 10 * IDLE_MS).toISOString() })], false, SINCE)).toBe(SINCE + IDLE_MS);
  });
});

describe("a row that scrolls sideways", () => {
  it("marks the sides that hide more, as it scrolls (left to right and right to left)", () => {
    const row = document.createElement("div");
    const size = { scrollWidth: 600, clientWidth: 300, scrollLeft: 0 };
    for (const k of Object.keys(size) as (keyof typeof size)[]) Object.defineProperty(row, k, { get: () => size[k], configurable: true });
    scrollSides(row);
    row.dispatchEvent(new Event("scroll"));
    expect([row.classList.contains("ga-more-start"), row.classList.contains("ga-more-end")]).toEqual([false, true]);
    size.scrollLeft = 150;
    row.dispatchEvent(new Event("scroll"));
    expect([row.classList.contains("ga-more-start"), row.classList.contains("ga-more-end")]).toEqual([true, true]);
    size.scrollLeft = -300; // right to left, at its far end
    row.dispatchEvent(new Event("scroll"));
    expect([row.classList.contains("ga-more-start"), row.classList.contains("ga-more-end")]).toEqual([true, false]);
    size.scrollWidth = 300; // all in view (wrapped)
    size.scrollLeft = 0;
    row.dispatchEvent(new Event("scroll"));
    expect([row.classList.contains("ga-more-start"), row.classList.contains("ga-more-end")]).toEqual([false, false]);
  });
});
