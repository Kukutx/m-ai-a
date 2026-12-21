// Quality tests: two runs compared question by question; a question's change sends only the fields this person
// changed (a colleague's change to another field stays); pasted questions read as JSON, JSON Lines or one per line,
// with a mistake placed where it is and repeats named before anything is added; a test set has its own address.
import { describe, expect, it } from "vitest";
import type { EvalResult } from "@m-ai-a/protocol";
import { openedIn, setSearch } from "../src/pages/evals/address";
import {
  caseFormOf,
  casePatch,
  changeSince,
  compareResults,
  exportCases,
  ImportProblem,
  parseCases,
  parseHistory,
  repeatedCases,
  turnWords,
} from "../src/pages/evals/evalWords";

const t = (s: string, ...a: unknown[]) => s.replace(/\{(\d+)\}/g, (_m, i: string) => String(a[Number(i)]));
const words = turnWords(t as never);
const result = (caseId: string, passed: boolean, extra: Partial<EvalResult> = {}) => ({ caseId, question: `q ${caseId}`, passed, score: passed ? 1 : 0, ...extra }) as EvalResult;

describe("two runs side by side", () => {
  it("sorts each question by what changed, and names those only in one run", () => {
    const before = [result("a", true), result("b", false), result("c", false), result("d", true), result("gone", true)];
    const after = [result("a", false), result("b", true), result("c", false), result("d", true), result("new", true)];
    const c = compareResults(before, after);
    expect(c.worse.map((x) => x.caseId)).toEqual(["a"]);
    expect(c.better.map((x) => x.caseId)).toEqual(["b"]);
    expect(c.stillFailing.map((x) => x.caseId)).toEqual(["c"]);
    expect(c.stillPassing.map((x) => x.caseId)).toEqual(["d"]);
    expect(c.onlyAfter.map((x) => x.caseId)).toEqual(["new"]);
    expect(c.onlyBefore.map((x) => x.caseId)).toEqual(["gone"]);
  });

  it("says a change since the last run only when it matters", () => {
    const w = { t: t as never, lang: "en" as const };
    expect(changeSince(w, { passed: false, score: 0.2, previous: { passed: true, score: 0.9 } } as never)?.text).toBe("Got worse");
    expect(changeSince(w, { passed: true, score: 0.9, previous: { passed: false, score: 0.2 } } as never)?.text).toBe("Now passes");
    // Under 5 points either way is noise.
    expect(changeSince(w, { passed: true, score: 0.93, previous: { passed: true, score: 0.9 } } as never)).toBeNull();
    expect(changeSince(w, { passed: true, score: 0.8, previous: { passed: true, score: 0.9 } } as never)).toEqual({ tone: "warning", text: "-10 points" });
  });
});

describe("a question changed", () => {
  it("sends only the fields this person changed", () => {
    const opened = caseFormOf(t as never, { question: "Opening hours?", expectedAnswer: "9 to 12", mustInclude: ["9"], mustNotInclude: [], expectedSources: [], expectedOutcome: null, access: [], tags: ["office"], history: [] } as never);
    const now = { ...opened, mustInclude: "9\n12\n\n", tags: "office" };
    expect(casePatch(opened, now, words)).toEqual({ mustInclude: ["9", "12"] });
    expect(casePatch(opened, { ...opened, question: "  Opening hours?  " }, words)).toEqual({});
  });

  it("reads an earlier conversation typed as «User: …» and «Assistant: …» lines", () => {
    expect(parseHistory("User: hello\nAssistant: hi\nhow can I help?\n\nvisitor: thanks", words)).toEqual([
      { role: "user", content: "hello" },
      { role: "assistant", content: "hi\nhow can I help?" },
      { role: "user", content: "thanks" },
    ]);
  });
});

describe("pasted questions", () => {
  it("reads one per line, JSON Lines and a JSON list", () => {
    expect(parseCases("Where is the office?\n\n[draft] A question in brackets")).toEqual([{ question: "Where is the office?" }, { question: "[draft] A question in brackets" }]);
    expect(parseCases('{"question":"A","mustInclude":["x"]}\nB')).toEqual([{ question: "A", mustInclude: ["x"] }, { question: "B" }]);
    expect(parseCases('[{"question":"A"},{"question":"B"}]')).toEqual([{ question: "A" }, { question: "B" }]);
  });

  it("places a JSON mistake on its line, and refuses items without a question", () => {
    const wrong = (text: string) => {
      try {
        parseCases(text);
      } catch (err) {
        return err instanceof ImportProblem ? { kind: err.kind, line: err.line } : err;
      }
      return null;
    };
    expect(wrong("A\n{\"question\": \"B\",}")).toEqual({ kind: "json", line: 2 });
    expect(wrong('[{"title":"A"}]')).toEqual({ kind: "no_question", line: null });
    expect(wrong("   ")).toEqual({ kind: "empty", line: null });
  });

  it("names the questions already in the set or listed twice, whatever their case and spaces", () => {
    const pasted = [{ question: "Opening  hours?" }, { question: "Fees" }, { question: "fees " }] as never[];
    expect(repeatedCases(pasted, ["opening hours?"]).map((c: { question: string }) => c.question)).toEqual(["Opening  hours?", "fees "]);
  });

  it("exports questions without their ids and dates, ready to import elsewhere", () => {
    expect(exportCases([{ id: "c1", createdAt: "x", updatedAt: "y", question: "Q", mustInclude: [] }] as never)).toEqual([{ question: "Q", mustInclude: [] }]);
  });
});

describe("a test set's address", () => {
  it("opens a set by its id and the list without one", () => {
    expect(openedIn({ open: " set_1 " })).toBe("set_1");
    expect(openedIn({ open: "" })).toBeNull();
    expect(setSearch("set_1")).toEqual({ open: "set_1" });
    expect(setSearch(null)).toEqual({});
  });
});
