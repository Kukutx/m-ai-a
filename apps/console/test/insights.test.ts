// Insights' words and figures: the report's address, the bars of the top questions, how a topic went and its name,
// the analysis line, and what a suggested question and a test case send.
import { describe, expect, it } from "vitest";
import { format, makeT } from "@m-ai-a/ui/i18n";
import { CATALOGS } from "../src/i18n";
import { formats } from "../src/format";
import { barShare, insightsQuery, phrases, problemTone, reportLine, resolutionText, suggestionBody, topicName, topicProblems } from "../src/pages/insights/insightsText";

const en = (text: string, ...args: unknown[]) => format(text, args);
const it_ = makeT("it", CATALOGS);

describe("insights", () => {
  it("asks for the period, and one site or assistant only when chosen", () => {
    expect(insightsQuery(30, { site: "", assistant: "" })).toBe("days=30");
    expect(insightsQuery(7, { site: "w1", assistant: "a 1" })).toBe("days=7&widgetId=w1&assistantId=a+1");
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
    expect(topicProblems(en, "en", formats("en"), { unanswered: 2, downvoted: 0, handoffs: 1 })).toBe("2 without an answer, 1 to a person");
    expect(topicProblems(en, "en", formats("en"), { unanswered: 0, downvoted: 0, handoffs: 0 })).toBe("");
    // Each count in its language's number, singular or plural, and written as the language writes numbers.
    expect(topicProblems(it_, "it", formats("it"), { unanswered: 1, downvoted: 1, handoffs: 1 })).toBe("1 senza risposta, 1 valutata negativamente, 1 passata a un operatore");
    expect(topicProblems(it_, "it", formats("it"), { unanswered: 12345, downvoted: 2, handoffs: 12345 })).toBe(
      "12.345 senza risposta, 2 valutate negativamente, 12.345 passate a un operatore",
    );
    expect(topicProblems(en, "en", formats("en"), { unanswered: 0, downvoted: 12345, handoffs: 0 })).toBe("12,345 rated down");
  });

  it("says how the conversations with an answer ended, each count in its number and written as the language writes it (Italian groups from five digits)", () => {
    const one = { rate: 1, resolved: 1, engaged: 1, handedOff: 1, downvoted: 1, noKnowledge: 1 };
    expect(resolutionText(it_, "it", formats("it"), one)).toBe(
      "Risolte: 1 su 1 conversazione con una risposta. Non risolte: 1 passata a un operatore, 1 con una risposta valutata non utile, 1 in cui l'ultima domanda è rimasta senza risposta (una conversazione può rientrare in più casi).",
    );
    const many = { rate: 0.5, resolved: 12345, engaged: 23456, handedOff: 34567, downvoted: 0, noKnowledge: 12 };
    expect(resolutionText(it_, "it", formats("it"), many)).toBe(
      "Risolte: 12.345 su 23.456 conversazioni con una risposta. Non risolte: 34.567 passate a un operatore, 0 con una risposta valutata non utile, 12 in cui l'ultima domanda è rimasta senza risposta (una conversazione può rientrare in più casi).",
    );
    expect(resolutionText(en, "en", formats("en"), one)).toBe(
      "Resolved: 1 of 1 conversation with an answer. Not resolved: 1 handed to a person, 1 with an answer rated not helpful, 1 whose last question went without an answer (a conversation can count in several).",
    );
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
