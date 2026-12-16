import { describe, expect, it } from "vitest";
import { splitQuestion } from "../static/admin/lib/words.js";

// Words the console builds from values (static/admin/lib/words.js): plain functions, no page needed.
describe("console words", () => {
  it("makes a confirmation's question its title and the rest the line under it", () => {
    expect(splitQuestion('Delete widget "Help desk"?')).toEqual({ title: 'Delete widget "Help desk"?', rest: "" });
    expect(splitQuestion("Rotate the signing secret? The receiving side must check deliveries with the new one.")).toEqual({
      title: "Rotate the signing secret?",
      rest: "The receiving side must check deliveries with the new one.",
    });
    // The sentence before the question stays, under it.
    expect(splitQuestion("Maria Rossi is already handling it. Take it over anyway?")).toEqual({ title: "Take it over anyway?", rest: "Maria Rossi is already handling it." });
    // A full stop inside a word (a version, an address) does not end a sentence.
    expect(splitQuestion("Answers saved before 1.0.43 change. Check www.example.com now?").title).toBe("Check www.example.com now?");
    // Chinese punctuation.
    expect(splitQuestion("删除聊天组件“帮助”？对话会一并删除。")).toEqual({ title: "删除聊天组件“帮助”？", rest: "对话会一并删除。" });
    // No question: no title, the whole message under the generic one.
    expect(splitQuestion("This cannot be undone.")).toEqual({ title: null, rest: "This cannot be undone." });
  });
});
