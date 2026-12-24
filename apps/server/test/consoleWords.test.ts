import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { accessChoice, accessTags, askParts, fewRatings, groupsProblem, helpfulShare, keyAccessTags, msToSeconds, nameList, secondsToMs, splitQuestion, utcMidnightClock } from "../static/admin/lib/words.js";

/** A template as the console shows it in each language (the English text is the key). */
const catalogs: Record<string, Record<string, string>> = Object.fromEntries(
  ["it", "zh"].map((lang) => [lang, JSON.parse(readFileSync(new URL(`../static/admin/i18n/${lang}.json`, import.meta.url), "utf8"))]),
);
const inEach = (en: string) => ({ en, it: catalogs.it![en]!, zh: catalogs.zh![en]! });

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

  it("compares a period's ratings with another's only when both have none or ten: Overview says why", () => {
    expect([[0, 0], [3, 1], [9, 0], [8, 2]].map(([feedbackUp, feedbackDown]) => fewRatings({ feedbackUp: feedbackUp!, feedbackDown: feedbackDown! }))).toEqual([false, true, true, false]);
  });
  it("shares out the ratings only from ten on: a few are said as counts", () => {
    expect(helpfulShare({ feedbackUp: 0, feedbackDown: 0 })).toBeNull();
    expect(helpfulShare({ feedbackUp: 8, feedbackDown: 1 })).toBeNull();
    expect(helpfulShare({ feedbackUp: 8, feedbackDown: 2 })).toBe(0.8);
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

  it("gives a new API key everyone's knowledge always, and also what its choice adds", () => {
    // The server matches a key's tags as they are: without "public" it would read none of everyone's knowledge.
    expect(keyAccessTags("everyone", [])).toEqual(["public"]);
    expect(keyAccessTags("signedIn", [])).toEqual(["public", "users"]);
    expect(keyAccessTags("groups", [" staff ", "hr", "public", ""])).toEqual(["public", "staff", "hr"]);
    expect(keyAccessTags("groups", ["users", "staff"])).toEqual(["public", "users", "staff"]);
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

  it("finds a confirmation's question in its template, so a value's own «?» or «. » stays in the title", () => {
    const cases = [
      // A page title with a question in it.
      {
        template: inEach("Delete “{0}”? If it is still at its source, the next syncs read it again. If the answers should never use it, choose «Do not use»."),
        values: ["How do I renew my ID card? | City of Example"],
      },
      // Questions listed in a message whose question comes last.
      {
        template: inEach("{0} questions are already in this test set or listed twice: {1}. Import the others only?"),
        values: [2, "“When do you open?”, “Where are you? Near the station.”"],
      },
      // A name with a full stop in it.
      {
        template: inEach("Delete assistant \"{0}\"? Its widgets (the chat disappears from every site that uses them), all their conversations, its quality tests and its version history are deleted too. This cannot be undone."),
        values: ["Uff. Tributi"],
      },
    ];
    for (const { template, values } of cases) {
      for (const [lang, text] of Object.entries(template)) {
        expect(text, `${lang}: ${template.en}`).toBeTruthy();
        const fill = (t: string) => t.replace(/\{(\d+)\}/g, (_, i) => String(values[Number(i)]));
        const { title, rest } = askParts(text, values);
        const parts = splitQuestion(text);
        expect({ lang, title, rest }).toEqual({ lang, title: fill(parts.title!), rest: fill(parts.rest) });
        // The title is a whole question with every value that is in it.
        expect(title, lang).toMatch(/[?？]$/u);
        for (const v of values) if (parts.title!.includes(`{${values.indexOf(v)}}`)) expect(title, lang).toContain(String(v));
      }
    }
    // In English, as read.
    expect(askParts(cases[0]!.template.en, cases[0]!.values)).toEqual({
      title: "Delete “How do I renew my ID card? | City of Example”?",
      rest: "If it is still at its source, the next syncs read it again. If the answers should never use it, choose «Do not use».",
    });
    expect(askParts(cases[1]!.template.en, cases[1]!.values)).toEqual({
      title: "Import the others only?",
      rest: "2 questions are already in this test set or listed twice: “When do you open?”, “Where are you? Near the station.”.",
    });
    expect(askParts(cases[2]!.template.en, cases[2]!.values).title).toBe('Delete assistant "Uff. Tributi"?');
    // Without a question: the generic title, the whole message under it.
    expect(askParts("{0} is gone.", ["Help desk"])).toEqual({ title: null, rest: "Help desk is gone." });
  });

  it("joins the sentences around the question without a space after Chinese punctuation, with one in Italian and English", () => {
    const template = inEach("Someone else saved this MCP server meanwhile. Replace their version with yours? To see their changes, close this window and open the MCP server again.");
    expect(splitQuestion(template.zh).rest).toBe("在此期间有其他人保存了这个 MCP 服务器。要查看对方的更改，请关闭此窗口并重新打开该 MCP 服务器。");
    expect(splitQuestion(template.it).rest).toBe(
      "Nel frattempo qualcun altro ha salvato questo server MCP. Per vedere le sue modifiche, chiudi questa finestra e apri di nuovo il server MCP.",
    );
    expect(splitQuestion(template.en).rest).toBe("Someone else saved this MCP server meanwhile. To see their changes, close this window and open the MCP server again.");
    // With values filled in after the split, too.
    const answer = inEach("Someone else saved this verified answer meanwhile. Replace their answer with yours? To see theirs, open Knowledge and choose Answers on the source “{0}”.");
    expect(askParts(answer.zh, ["Fees"]).rest).not.toMatch(/[。！？；：]\s/u);
    expect(askParts(answer.it, ["Fees"]).rest).toBe("Nel frattempo qualcun altro ha salvato questa risposta verificata. Per vederla, apri Base di conoscenza e scegli Risposte sulla fonte «Fees».");
    // Every Chinese question with a sentence before it and one after: the two follow each other without a space.
    const joined = Object.values(catalogs.zh!).filter((text) => {
      const { title, rest } = splitQuestion(text);
      return title !== null && !text.startsWith(title) && !text.endsWith(title) && rest.length > 0;
    });
    // The scan finds them (it would pass on finding none).
    expect(joined.length).toBeGreaterThanOrEqual(11);
    for (const text of joined) expect(splitQuestion(text).rest, text).not.toMatch(/[。！？；：]\s/u);
  });

  it("lists the names of deleted items each in its language's quotes, so long names do not run together", () => {
    const quote = (lang: "en" | "it" | "zh") => (n: string) => (lang === "en" ? "“{0}”" : catalogs[lang]!["“{0}”"]!).replace("{0}", () => n);
    const two = ["Opening hours of the front desk", "Fees and payments"];
    expect(nameList(two, "en", quote("en"))).toBe("“Opening hours of the front desk” and “Fees and payments”");
    expect(nameList(two, "it", quote("it"))).toBe("«Opening hours of the front desk» e «Fees and payments»");
    expect(nameList(two, "zh", quote("zh"))).toBe("“Opening hours of the front desk”和“Fees and payments”");
    const three = ["A", "B", "C"];
    expect(nameList(three, "en", quote("en"))).toBe("“A”, “B”, and “C”");
    expect(nameList(three, "it", quote("it"))).toBe("«A», «B» e «C»");
    expect(nameList(three, "zh", quote("zh"))).toBe("“A”、“B”和“C”");
    // A name's own "$&" is kept as written.
    expect(nameList(["Price $& tax", "B"], "en", quote("en"))).toBe("“Price $& tax” and “B”");
  });
});
