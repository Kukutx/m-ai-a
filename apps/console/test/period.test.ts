// A page's address after its path: a known period only, and list filters that are words, kept within their length.
import { describe, expect, it } from "vitest";
import { cleanSearch, pageSearch } from "../src/period";

describe("a page's address", () => {
  it("keeps a known period only", () => {
    expect(pageSearch({ days: 30 })).toEqual({ days: 30 });
    expect(pageSearch({ days: "90" })).toEqual({ days: 90 });
    for (const days of [14, "7d", "", null, undefined, 0]) expect(pageSearch({ days }), String(days)).toEqual({});
  });

  it("reads a filter the router took for a number as words, trimmed, and drops an empty one", () => {
    expect(pageSearch({ q: 123 })).toEqual({ q: "123" });
    expect(pageSearch({ site: "  w1  ", assistant: "a1", q: "   " })).toEqual({ site: "w1", assistant: "a1" });
    expect(pageSearch({ q: { nested: true }, site: ["w1"], assistant: true })).toEqual({});
  });

  it("keeps a filter of up to 200 characters and drops a longer one", () => {
    const most = "x".repeat(200);
    expect(pageSearch({ q: most, site: `${most}y` })).toEqual({ q: most });
    expect(pageSearch({ assistant: ` ${most} ` })).toEqual({ assistant: most });
  });

  it("leaves empty filters out of the address", () => {
    expect(cleanSearch({ days: 7, site: "", q: undefined, assistant: "a1" })).toEqual({ days: 7, assistant: "a1" });
  });
});
