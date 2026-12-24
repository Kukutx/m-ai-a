// @vitest-environment happy-dom
/**
 * Why a quality test without checks failed, in the console: an answer that cites a page and still counts as one without
 * an answer says that its sources lack what was asked (1.0.59), not that it found or cited nothing.
 */
import { beforeAll, describe, expect, it, vi } from "vitest";

// The menu's pages are not needed here, nor is the widget editor, which loads the widget's look from the built widget:
// a browser test environment cannot resolve that.
vi.mock("../static/admin/lib/auth.js", () => ({ allowed: () => true, isOwner: () => false, me: null }));
vi.mock("../static/admin/views/widgets.js", () => ({ widgets: () => {}, choice: () => null, disclosure: () => null, secretBox: () => null }));

let notAnswered: (r: { outcome: string; answer: string; citations: unknown[] }) => string;
let runBadge: (r: { status: string; total: number; completed: number; passed: number }) => HTMLElement;

beforeAll(async () => {
  localStorage.setItem("m-ai-a-admin-lang", "en");
  // @ts-expect-error plain browser module without types
  ({ notAnswered, runBadge } = await import("../static/admin/views/evals.js"));
});

describe("console: why a quality test without checks failed", () => {
  const answer = "The sources do not say how to apply; page [1] says who the service is for.";

  it("says that the answer cites a page but the sources lack it", () => {
    expect(notAnswered({ outcome: "answer", answer, citations: [{ index: 1 }] })).toMatch(/^Not answered: it cites a page, but says that the sources do not have what was asked/);
  });
  it("says that nothing was found or cited when the answer cites nothing", () => {
    expect(notAnswered({ outcome: "answer", answer: "I don't know.", citations: [] })).toMatch(/^Not answered: it found nothing for it or cites none of its sources/);
  });
  it("names a refusal, a hand-off and an empty answer first", () => {
    expect(notAnswered({ outcome: "refuse", answer, citations: [] })).toBe("Not answered: it refused.");
    expect(notAnswered({ outcome: "handoff", answer, citations: [] })).toBe("Not answered: it handed over to a person.");
    expect(notAnswered({ outcome: "answer", answer: " ", citations: [] })).toBe("Not answered: no answer.");
  });
});

describe("console: the result of a run in the list", () => {
  const badge = (total: number, passed: number) => {
    const el = runBadge({ status: "completed", total, completed: total, passed });
    return [el.textContent, el.className];
  };
  it("is how many passed, and no result once every question of the run was deleted", () => {
    expect(badge(10, 10)).toEqual(["10/10 passed", "badge ok"]);
    expect(badge(10, 9)).toEqual(["9/10 passed", "badge warn"]);
    expect(badge(0, 0)).toEqual(["questions deleted", "badge"]);
  });
});
