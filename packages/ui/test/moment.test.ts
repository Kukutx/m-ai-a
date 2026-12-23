// A date and its time never part at the end of a line (src/lib/moment.ts).
import { describe, expect, it } from "vitest";
import { dateWithTime, unparted } from "../src/lib/moment";

describe("a moment in words", () => {
  const at = new Date(2026, 11, 22, 19, 4).toISOString();

  it("has no space a line can end at, in every language and in the longer styles", () => {
    for (const lang of ["it", "en", "zh"])
      for (const style of [undefined, { dateStyle: "medium", timeStyle: "short" }, { weekday: "long", hour: "2-digit", minute: "2-digit" }] as const) {
        const words = dateWithTime(lang, at, style);
        expect(words.replace(/\u00a0/g, "")).not.toMatch(/\s/);
        expect(words.replace(/\u00a0/g, " ")).toBe(new Date(at).toLocaleString(lang, style ?? { year: "numeric", month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" }).replace(/\s/g, " "));
      }
    expect(dateWithTime("it", at)).toBe("22/12/2026,\u00a019:04");
  });

  it("holds the words a page writes itself together too", () => {
    expect(unparted("ieri, 23:05")).toBe("ieri,\u00a023:05");
  });
});
