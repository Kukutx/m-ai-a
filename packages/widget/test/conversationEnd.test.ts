// @vitest-environment happy-dom
/**
 * The 1.0.55 rest of the panel and writing branches, in parts: when a conversation counts as over (views/end.ts) and the
 * sideways row's sides (views/home.ts).
 */
import { describe, expect, it } from "vitest";
import type { ViewMessage } from "../src/chat/model.js";
import { IDLE_MS, overAt } from "../src/views/end.js";
import { scrollSides } from "../src/views/home.js";

const T = { handoffClosed: "Richiesta chiusa.", handoffClosedPaused: "Richiesta chiusa (pausa)." };
const AT = "2026-12-21T20:00:00.000Z";
const answer = (over: Partial<ViewMessage> = {}): ViewMessage =>
  ({ role: "assistant", content: "Risposta.", status: "complete", feedback: null, error: null, confirm: null, createdAt: AT, ...over }) as ViewMessage;

describe("when a conversation counts as over", () => {
  it("a whole answer left alone: after IDLE_MS; a thumbs-up: now", () => {
    expect(overAt(T, [answer()], false)).toBe(Date.parse(AT) + IDLE_MS);
    expect(overAt(T, [answer({ feedback: "up" })], false)).toBe(0);
    expect(overAt(T, [answer({ feedback: "down" })], false)).toBe(Date.parse(AT) + IDLE_MS);
  });

  it("the team closed the request: now; another notice: not over", () => {
    const notice = (content: string) => ({ role: "notice", content, createdAt: AT }) as ViewMessage;
    expect(overAt(T, [answer(), notice(T.handoffClosed)], false)).toBe(0);
    expect(overAt(T, [answer(), notice(T.handoffClosedPaused)], false)).toBe(0);
    expect(overAt(T, [answer(), notice("Un operatore risponderà presto.")], false)).toBeNull();
  });

  it("not over while busy, empty, or with something left to answer", () => {
    expect(overAt(T, [answer({ feedback: "up" })], true)).toBeNull();
    expect(overAt(T, [], false)).toBeNull();
    expect(overAt(T, [answer({ status: "streaming" as ViewMessage["status"] })], false)).toBeNull();
    expect(overAt(T, [answer({ error: "Errore" })], false)).toBeNull();
    expect(overAt(T, [answer({ author: "Mario" })], false)).toBeNull(); // a person's reply
    expect(overAt(T, [answer({ confirm: { runId: "r", callId: "c", title: "Invia", input: {}, busy: false } })], false)).toBeNull();
    expect(overAt(T, [answer({ proposal: { open: true } as ViewMessage["proposal"] })], false)).toBeNull();
    expect(overAt(T, [answer(), { role: "user", content: "E poi?", createdAt: AT } as ViewMessage], false)).toBeNull();
    expect(overAt(T, [answer({ createdAt: "not a date" })], false)).toBeNull();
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
