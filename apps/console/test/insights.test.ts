// Insights' words and figures: the report's address, the bars of the top questions, how a topic went and its name,
// the analysis shown and its line, the cards' columns, and what a suggested question and a test case send.
import { describe, expect, it } from "vitest";
import type { TopicReport } from "@m-ai-a/protocol";
import { format, makeT } from "@m-ai-a/ui/i18n";
import { CATALOGS } from "../src/i18n";
import { formats } from "../src/format";
import { columnsOf } from "../src/pages/insights/CardColumns";
import { barShare, insightsQuery, phrases, problemTone, reportFor, reportLine, suggestionBody, topicName, topicProblems } from "../src/pages/insights/insightsText";

const en = (text: string, ...args: unknown[]) => format(text, args);
const it_ = makeT("it", CATALOGS);

describe("insights", () => {
  it("asks for the period in the viewer's time zone, and one site or assistant only when chosen", () => {
    expect(insightsQuery(30, { site: "", assistant: "" }, "Europe/Rome")).toBe("days=30&tz=Europe%2FRome");
    expect(insightsQuery(7, { site: "w1", assistant: "a 1" }, "UTC")).toBe("days=7&tz=UTC&widgetId=w1&assistantId=a+1");
  });

  it("draws each question's bar against the most asked one, never too thin to see", () => {
    expect(barShare(38, 38)).toBe(100);
    expect(barShare(19, 38)).toBe(50);
    expect(barShare(1, 1000)).toBe(2);
    expect(barShare(0, 0)).toBe(0);
  });

  it("colours a topic by its share of questions with a problem, as the classic console", () => {
    expect(problemTone(0.5)).toBe("attention");
    expect(problemTone(0.49)).toBe("warning");
    expect(problemTone(0)).toBe("success");
  });

  it("names a topic without a name by its place, and says its problems with their counts", () => {
    expect(topicName(en, { name: "Opening hours" }, 0)).toBe("Opening hours");
    expect(topicName(it_, { name: "" }, 2)).toBe("Gruppo 3");
    expect(topicProblems(en, "en", formats("en"), { unanswered: 2, downvoted: 0, handoffs: 1 }).join(", ")).toBe("2 without an answer, 1 to a person");
    expect(topicProblems(en, "en", formats("en"), { unanswered: 0, downvoted: 0, handoffs: 0 }).join(", ")).toBe("");
    // Each count in its language's number, singular or plural, and written as the language writes numbers.
    expect(topicProblems(it_, "it", formats("it"), { unanswered: 1, downvoted: 1, handoffs: 1 }).join(", ")).toBe("1 senza risposta, 1 valutata negativamente, 1 passata a un operatore");
    expect(topicProblems(it_, "it", formats("it"), { unanswered: 12345, downvoted: 2, handoffs: 12345 }).join(", ")).toBe(
      "12.345 senza risposta, 2 valutate negativamente, 12.345 passate a un operatore",
    );
    expect(topicProblems(en, "en", formats("en"), { unanswered: 0, downvoted: 12345, handoffs: 0 }).join(", ")).toBe("12,345 rated down");
  });

  it("shows the analysis of the period chosen; without one, the newest of another, never one that has not completed", () => {
    const report = (id: string, days: number, status: TopicReport["status"]) => ({ id, days, status }) as TopicReport;
    const items = [report("running", 30, "running"), report("week", 7, "completed"), report("month", 30, "completed"), report("older", 30, "completed")];
    expect(reportFor(items, 30)?.id).toBe("month");
    expect(reportFor(items, 7)?.id).toBe("week");
    expect(reportFor(items, 90)?.id).toBe("week");
    expect(reportFor([report("failed", 30, "failed")], 30)).toBeUndefined();
  });

  it("puts each card under the shorter column, in the page's order, so neither column runs on beside an empty one", () => {
    expect(columnsOf([300, 100, 200, 100, 100])).toEqual(["start", "end", "end", "start", "end"]);
    expect(columnsOf([100, 100, 100])).toEqual(["start", "end", "start"]);
    expect(columnsOf([])).toEqual([]);
    // The columns end within the tallest card of each other.
    const heights = [610, 860, 420, 130, 130, 90];
    const tall = (side: string) => columnsOf(heights).reduce((sum, s, i) => sum + (s === side ? heights[i]! : 0), 0);
    expect(Math.abs(tall("start") - tall("end"))).toBeLessThanOrEqual(130);
    // Each card starts no higher than those before it: where a float may go.
    const column = { start: 0, end: 0 };
    let last = 0;
    columnsOf(heights).forEach((side, i) => {
      expect(column[side]).toBeGreaterThanOrEqual(last);
      last = column[side];
      column[side] += heights[i]!;
    });
  });

  it("says the analysis in one line, the weekly one marked", () => {
    const day = (iso: string) => iso.slice(0, 10);
    const r = { from: "2026-11-16T00:00:00Z", to: "2026-12-16T00:00:00Z", questionCount: 1234, method: "keywords" as const, trigger: "manual" as const };
    expect(reportLine(en, "en", formats("en"), day, r)).toBe("2026-11-16 – 2026-12-16 · 1,234 distinct questions · grouped by shared words");
    expect(reportLine(it_, "it", formats("it"), day, { ...r, method: "model", trigger: "schedule" })).toBe(
      "2026-11-16 – 2026-12-16 · 1234 domande distinte · raggruppate dal modello di IA · riepilogo settimanale",
    );
    expect(reportLine(it_, "it", formats("it"), day, { ...r, questionCount: 12345 })).toBe("2026-11-16 – 2026-12-16 · 12.345 domande distinte · raggruppate per parole in comune");
    expect(reportLine(it_, "it", formats("it"), day, { ...r, questionCount: 1 })).toBe("2026-11-16 – 2026-12-16 · 1 domanda distinta · raggruppata per parole in comune");
    expect(reportLine(en, "en", formats("en"), day, { ...r, questionCount: 1, trigger: "schedule" })).toBe("2026-11-16 – 2026-12-16 · 1 distinct question · grouped by shared words · weekly digest");
  });

  it("marks a suggested question as a visitor's only while it is their words, in the main list unless a language is chosen", () => {
    expect(suggestionBody("  How do I renew my card? ", "How do I renew my card?", "")).toEqual({ text: "How do I renew my card?", fromVisitor: true });
    expect(suggestionBody("How can I renew an identity card?", "How do I renew my card?", "en")).toEqual({ text: "How can I renew an identity card?", language: "en", fromVisitor: false });
  });

  it("sends one phrase per line, blank lines left out", () => {
    expect(phrases(" office hours \n\n  Monday\n")).toEqual(["office hours", "Monday"]);
  });
});
