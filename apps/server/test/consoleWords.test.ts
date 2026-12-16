import { describe, expect, it } from "vitest";
import { accessChoice, accessTags, groupsProblem, keyAccessChoice, keyAccessTags, msToSeconds, secondsToMs, splitQuestion, utcMidnightClock } from "../static/admin/lib/words.js";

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

  it("says when a daily count starts again (00:00 UTC) on the reader's clock, by the day's offset", () => {
    // Rome: 01:00 in winter, 02:00 in summer; the reset that comes next after `now`.
    expect(utcMidnightClock("it", new Date("2026-12-16T21:00:00Z"), "Europe/Rome")).toBe("01:00");
    expect(utcMidnightClock("it", new Date("2026-07-16T21:00:00Z"), "Europe/Rome")).toBe("02:00");
    // Past 22:00 UTC in Rome's summer the next reset is still tonight's 00:00 UTC.
    expect(utcMidnightClock("it", new Date("2026-07-16T23:30:00Z"), "Europe/Rome")).toBe("02:00");
    // The day the clocks change: the next reset is already on the new offset.
    expect(utcMidnightClock("it", new Date("2026-03-29T12:00:00Z"), "Europe/Rome")).toBe("02:00");
    expect(utcMidnightClock("it", new Date("2026-10-25T12:00:00Z"), "Europe/Rome")).toBe("01:00");
    expect(utcMidnightClock("zh", new Date("2026-12-16T03:00:00Z"), "Asia/Shanghai")).toBe("08:00");
    // The reader's format: a 12-hour clock where the language uses one.
    expect(utcMidnightClock("en-US", new Date("2026-12-16T15:00:00Z"), "America/New_York")).toMatch(/^07:00\sPM$/);
  });

  it("shows an action's timeout in seconds and sends it in milliseconds", () => {
    expect(msToSeconds(10_000)).toBe("10");
    expect(msToSeconds(2500)).toBe("2.5");
    expect(secondsToMs("10")).toBe(10_000);
    // A value saved in milliseconds comes back unchanged when saved again as shown.
    expect(secondsToMs(msToSeconds(2501))).toBe(2501);
    expect(secondsToMs("1.5")).toBe(1500);
  });

  it("reads access tags as everyone, anyone signed in or groups, and writes them back as stored", () => {
    expect(accessChoice(["public"])).toEqual({ choice: "everyone", groups: [] });
    expect(accessChoice(["users"])).toEqual({ choice: "signedIn", groups: [] });
    expect(accessChoice(["staff", "hr"])).toEqual({ choice: "groups", groups: ["staff", "hr"] });
    // A mix the first two choices cannot say keeps every tag, so saving it unchanged changes nothing.
    expect(accessChoice(["public", "staff"])).toEqual({ choice: "groups", groups: ["public", "staff"] });
    expect(accessTags("groups", accessChoice(["public", "staff"]).groups)).toEqual(["public", "staff"]);
    expect(accessTags("everyone", ["staff"])).toEqual(["public"]);
    expect(accessTags("signedIn", [])).toEqual(["users"]);
    expect(accessTags("groups", [" staff ", "hr", "staff", ""])).toEqual(["staff", "hr"]);
  });

  it("gives an API key everyone's knowledge always, and also what its choice adds", () => {
    // The server matches a key's tags as they are: without "public" it would read none of everyone's knowledge.
    expect(keyAccessTags("everyone", [])).toEqual(["public"]);
    expect(keyAccessTags("signedIn", [])).toEqual(["public", "users"]);
    expect(keyAccessTags("groups", [" staff ", "hr", "public", ""])).toEqual(["public", "staff", "hr"]);
    // Read back to the same choice.
    for (const [choice, groups] of [["everyone", []], ["signedIn", []], ["groups", ["staff", "hr"]]] as const) {
      expect(keyAccessChoice(keyAccessTags(choice, [...groups]))).toEqual({ choice, groups });
    }
    // Keys saved before, with any other mix, show as groups and save unchanged (everyone's knowledge added).
    expect(keyAccessChoice(["staff"])).toEqual({ choice: "groups", groups: ["staff"] });
    expect(keyAccessChoice(["public", "users", "staff"])).toEqual({ choice: "groups", groups: ["users", "staff"] });
    expect(keyAccessTags("groups", keyAccessChoice(["public", "users", "staff"]).groups)).toEqual(["public", "users", "staff"]);
  });

  it("refuses no groups, and the names of everyone and anyone signed in, under these groups", () => {
    expect(groupsProblem([])).toEqual({ reason: "empty" });
    expect(groupsProblem([" ", ""])).toEqual({ reason: "empty" });
    expect(groupsProblem(["staff", "public"])).toEqual({ reason: "reserved", name: "public" });
    expect(groupsProblem(["users"])).toEqual({ reason: "reserved", name: "users" });
    expect(groupsProblem(["staff", "hr"])).toBeNull();
    // A mix read back as stored saves unchanged.
    expect(groupsProblem(["public", "staff"], ["public", "staff"])).toBeNull();
    expect(groupsProblem(["public", "users"], ["public"])).toEqual({ reason: "reserved", name: "users" });
  });
});
