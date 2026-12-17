/**
 * The clock of operator hours has a copy in the protocol (packages/protocol/src/hoursState.ts), which the console's
 * preview of unsaved hours uses. Until runs/hours.ts re-exports it, both must give the same answer: the same schedules
 * at instants around changes of the clocks, midnight, 24:00, exceptions and 29 February, through both.
 */
import { dayRule, hoursStatus as sharedStatus, localDay, localToInstant as sharedInstant, OperatorHours, rangesOn as sharedRanges } from "@m-ai-a/protocol";
import { describe, expect, it } from "vitest";
import { hoursStatus, localToInstant, rangesOn } from "../src/runs/hours.js";

const DAY = 86_400_000;
const HOUR = 3_600_000;
const all = [{ from: "00:00", to: "24:00" }];
const weekdays = { mon: [{ from: "09:00", to: "13:00" }, { from: "14:00", to: "17:30" }], tue: [{ from: "09:00", to: "17:30" }], wed: [{ from: "09:00", to: "17:30" }], thu: [{ from: "09:00", to: "17:30" }], fri: [{ from: "09:00", to: "13:00" }] };

const SCHEDULES: Record<string, unknown> = {
  office: { timeZone: "Europe/Rome", weekly: weekdays },
  night: { timeZone: "Europe/Rome", weekly: { mon: [{ from: "20:00", to: "24:00" }], tue: [{ from: "00:00", to: "02:00" }], sun: [{ from: "01:00", to: "03:30" }] } },
  "always, closing beyond the horizon": { timeZone: "Europe/Rome", weekly: { mon: all, tue: all, wed: all, thu: all, fri: all, sat: all, sun: all } },
  exceptions: {
    timeZone: "Europe/Rome",
    weekly: weekdays,
    exceptions: [
      { date: "2026-12-25", yearly: true, ranges: [], note: "Natale" },
      { date: "2027-12-25", ranges: [{ from: "10:00", to: "12:00" }] },
      { date: "2028-02-29", yearly: true, ranges: [{ from: "08:00", to: "09:00" }] },
      { date: "2027-03-28", ranges: [{ from: "01:00", to: "02:30" }, { from: "02:30", to: "04:00" }] },
      { date: "2026-10-25", ranges: [{ from: "02:00", to: "03:00" }] },
    ],
  },
  "only one day ahead": { timeZone: "UTC", weekly: {}, exceptions: [{ date: "2027-01-10", ranges: [{ from: "09:00", to: "10:00" }] }] },
  "New York": { timeZone: "America/New_York", weekly: { sun: [{ from: "01:00", to: "04:00" }], sat: [{ from: "22:00", to: "24:00" }] } },
  "Lord Howe": { timeZone: "Australia/Lord_Howe", weekly: { sun: [{ from: "01:00", to: "03:00" }], mon: [{ from: "00:00", to: "24:00" }] } },
  Kiribati: { timeZone: "Pacific/Kiritimati", weekly: { mon: [{ from: "08:00", to: "12:00" }], fri: [{ from: "20:00", to: "24:00" }], sat: [{ from: "00:00", to: "01:00" }] } },
  Santiago: { timeZone: "America/Santiago", weekly: { sat: [{ from: "22:00", to: "24:00" }], sun: [{ from: "00:00", to: "02:00" }] } },
};

/** Every 37 minutes around a week, plus each hour of the days the clocks change (Rome, New York, Lord Howe, Santiago). */
function instants(): number[] {
  const out: number[] = [];
  for (let t = Date.parse("2026-12-14T00:00:00Z"); t < Date.parse("2026-12-22T00:00:00Z"); t += 37 * 60_000) out.push(t);
  for (const d of ["2026-10-24", "2026-10-25", "2027-03-27", "2027-03-28", "2027-03-14", "2026-11-01", "2026-10-04", "2027-04-04", "2027-09-05", "2028-02-28", "2028-02-29", "2027-12-24", "2027-12-25", "2027-01-09"])
    for (let h = -12; h < 36; h++) out.push(Date.parse(`${d}T00:00:00Z`) + h * HOUR);
  return out;
}

const view = (s: { open: boolean; opensAt: Date | null; closesAt: Date | null }) => ({ open: s.open, opensAt: s.opensAt?.getTime() ?? null, closesAt: s.closesAt?.getTime() ?? null });

describe("the protocol's copy of the hours clock gives the server's answers", () => {
  const at = instants();
  it.each(Object.keys(SCHEDULES))("%s", (name) => {
    const h = OperatorHours.parse(SCHEDULES[name]);
    const differ: string[] = [];
    for (const t of at) {
      const server = view(hoursStatus(h, new Date(t)));
      const shared = view(sharedStatus(h, new Date(t)));
      if (JSON.stringify(server) !== JSON.stringify(shared)) differ.push(`${new Date(t).toISOString()}: ${JSON.stringify(server)} vs ${JSON.stringify(shared)}`);
    }
    expect(differ).toEqual([]);
  });

  it("local times, the ranges of a day and the local day", () => {
    const zones = ["Europe/Rome", "America/New_York", "Australia/Lord_Howe", "Pacific/Kiritimati", "America/Santiago", "UTC"];
    const h = OperatorHours.parse(SCHEDULES.exceptions);
    for (const tz of zones)
      for (const d of ["2026-10-25", "2027-03-28", "2027-03-14", "2026-11-01", "2026-10-04", "2027-04-04", "2027-09-05"])
        for (let m = 0; m <= 1440; m += 15) expect(sharedInstant(Date.parse(`${d}T00:00:00Z`), m, tz).getTime(), `${tz} ${d} ${m}`).toBe(localToInstant(Date.parse(`${d}T00:00:00Z`), m, tz).getTime());
    for (let d = Date.parse("2027-12-20T00:00:00Z"); d < Date.parse("2028-03-05T00:00:00Z"); d += DAY) {
      expect(sharedRanges(h, d)).toEqual(rangesOn(h, d));
      expect(dayRule(h, d).ranges).toEqual(rangesOn(h, d));
    }
    // Christmas: the exact date of 2027 wins over the yearly one; 29 February only in a leap year.
    expect(dayRule(h, Date.parse("2027-12-25T00:00:00Z")).exception?.yearly).toBe(false);
    expect(dayRule(h, Date.parse("2026-12-25T00:00:00Z")).exception?.note).toBe("Natale");
    expect(dayRule(h, Date.parse("2028-02-29T00:00:00Z")).ranges).toEqual([{ from: "08:00", to: "09:00" }]);
    expect(dayRule(h, Date.parse("2027-03-01T00:00:00Z")).exception).toBeNull();
    // 23:30 UTC on 14 December is already the 15th in Kiritimati (UTC+14) and still the 14th in New York.
    expect(new Date(localDay(Date.parse("2026-12-14T23:30:00Z"), "Pacific/Kiritimati")).toISOString().slice(0, 10)).toBe("2026-12-15");
    expect(new Date(localDay(Date.parse("2026-12-14T23:30:00Z"), "America/New_York")).toISOString().slice(0, 10)).toBe("2026-12-14");
  });
});
