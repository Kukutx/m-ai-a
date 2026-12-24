/** Operator hours (1.0.49): status, next opening and closing, changes of the clocks, exceptions, texts. Pure. */
import { OperatorHours } from "@m-ai-a/protocol";
import { describe, expect, it, vi } from "vitest";
import { availabilityText, closedText, hoursStatus, localToInstant, recordedText } from "../src/runs/hours.js";

const day = (d: string) => Date.parse(`${d}T00:00:00Z`);
const min = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3));
const at = (d: string, hhmm: string, tz = "Europe/Rome") => localToInstant(day(d), min(hhmm), tz).toISOString();

const weekdays = { mon: [{ from: "09:00", to: "13:00" }, { from: "14:00", to: "17:30" }], tue: [{ from: "09:00", to: "17:30" }], wed: [{ from: "09:00", to: "17:30" }], thu: [{ from: "09:00", to: "17:30" }], fri: [{ from: "09:00", to: "13:00" }] };
const office = (extra: Record<string, unknown> = {}) => OperatorHours.parse({ timeZone: "Europe/Rome", weekly: weekdays, ...extra });
const status = (h: OperatorHours, iso: string) => {
  const s = hoursStatus(h, new Date(iso));
  return { open: s.open, opensAt: s.opensAt?.toISOString() ?? null, closesAt: s.closesAt?.toISOString() ?? null };
};

describe("localToInstant", () => {
  it("reads local time in the zone, winter and summer", () => {
    expect(at("2026-12-14", "09:00")).toBe("2026-12-14T08:00:00.000Z");
    expect(at("2026-07-14", "09:00")).toBe("2026-07-14T07:00:00.000Z");
  });
  it("a skipped time (2027-03-28 in Rome) is the first instant after the gap", () => {
    expect(at("2027-03-28", "02:00")).toBe("2027-03-28T01:00:00.000Z");
    expect(at("2027-03-28", "02:30")).toBe("2027-03-28T01:00:00.000Z");
    expect(at("2027-03-28", "03:00")).toBe("2027-03-28T01:00:00.000Z");
  });
  it("a time passed twice (2026-10-25 in Rome) is the earlier instant", () => {
    expect(at("2026-10-25", "02:30")).toBe("2026-10-25T00:30:00.000Z");
    expect(at("2026-10-25", "03:00")).toBe("2026-10-25T02:00:00.000Z");
  });
  it("a zone whose clocks move by 30 minutes (Australia/Lord_Howe, 2026-10-04)", () => {
    // 02:00 becomes 02:30: 02:15 does not exist.
    expect(at("2026-10-04", "02:15", "Australia/Lord_Howe")).toBe(at("2026-10-04", "02:30", "Australia/Lord_Howe"));
    expect(Date.parse(at("2026-10-04", "03:00", "Australia/Lord_Howe")) - Date.parse(at("2026-10-04", "01:00", "Australia/Lord_Howe"))).toBe(90 * 60_000);
  });
});

describe("hoursStatus", () => {
  const h = office();
  it("open: until the end of the range", () => {
    expect(status(h, "2026-12-14T09:00:00Z")).toEqual({ open: true, opensAt: null, closesAt: at("2026-12-14", "13:00") });
  });
  it("closed at lunch: opens again the same day", () => {
    expect(status(h, "2026-12-14T12:30:00Z")).toEqual({ open: false, opensAt: at("2026-12-14", "14:00"), closesAt: null });
  });
  it("the start is open, the end is not", () => {
    expect(status(h, at("2026-12-14", "09:00")).open).toBe(true);
    expect(status(h, at("2026-12-14", "13:00")).open).toBe(false);
  });
  it("Friday afternoon: closed until Monday at 9:00", () => {
    expect(status(h, "2026-12-18T15:00:00Z")).toEqual({ open: false, opensAt: at("2026-12-21", "09:00"), closesAt: null });
  });
  it("a range ending at 24:00 runs on into the next day's 00:00", () => {
    const night = OperatorHours.parse({ timeZone: "Europe/Rome", weekly: { mon: [{ from: "20:00", to: "24:00" }], tue: [{ from: "00:00", to: "02:00" }] } });
    expect(status(night, at("2026-12-14", "23:00"))).toEqual({ open: true, opensAt: null, closesAt: at("2026-12-15", "02:00") });
    expect(status(night, at("2026-12-15", "01:00"))).toEqual({ open: true, opensAt: null, closesAt: at("2026-12-15", "02:00") });
  });
  it("on 2027-03-28 (clocks forward) 02:00-03:00 is empty and 01:00-02:30 ends at 03:00 summer time", () => {
    const empty = OperatorHours.parse({ timeZone: "Europe/Rome", weekly: { sun: [{ from: "02:00", to: "03:00" }], mon: [{ from: "09:00", to: "10:00" }] } });
    expect(status(empty, "2027-03-28T00:30:00Z")).toEqual({ open: false, opensAt: at("2027-03-29", "09:00"), closesAt: null });
    const early = OperatorHours.parse({ timeZone: "Europe/Rome", weekly: { sun: [{ from: "01:00", to: "02:30" }] } });
    expect(status(early, at("2027-03-28", "01:59"))).toEqual({ open: true, opensAt: null, closesAt: "2027-03-28T01:00:00.000Z" });
    expect(status(early, "2027-03-28T01:00:00Z").open).toBe(false);
  });
  it("on 2026-10-25 (clocks back) 02:00-03:00 lasts two hours", () => {
    const back = OperatorHours.parse({ timeZone: "Europe/Rome", weekly: { sun: [{ from: "02:00", to: "03:00" }] } });
    const s = hoursStatus(back, new Date("2026-10-25T00:00:00Z"));
    expect(s.open).toBe(true);
    expect(s.closesAt!.getTime() - Date.parse("2026-10-25T00:00:00Z")).toBe(2 * 3_600_000);
  });
  it("an exact date wins over a yearly one; a yearly one over the week day", () => {
    const h2 = office({
      exceptions: [
        { date: "2000-12-25", yearly: true, ranges: [] },
        { date: "2026-12-25", ranges: [{ from: "10:00", to: "11:00" }] },
      ],
    });
    // Friday 2026-12-25: the exact date (10-11) applies.
    expect(status(h2, at("2026-12-25", "10:30")).open).toBe(true);
    // Friday 2026-12-25 at 9:30: the week day would be open, the exception is not.
    expect(status(h2, at("2026-12-25", "09:30"))).toEqual({ open: false, opensAt: at("2026-12-25", "10:00"), closesAt: null });
    // 2028-12-25 is a Monday: the yearly closing applies.
    expect(status(h2, at("2028-12-25", "09:30"))).toEqual({ open: false, opensAt: at("2028-12-26", "09:00"), closesAt: null });
  });
  it("a yearly 29 February applies only in leap years", () => {
    const leap = OperatorHours.parse({ timeZone: "Europe/Rome", weekly: {}, exceptions: [{ date: "2000-02-29", yearly: true, ranges: [{ from: "09:00", to: "12:00" }] }] });
    // None in 2027 (no 29 February): from 1 February 2027 the next is in 2028.
    expect(status(leap, "2027-02-01T00:00:00Z").opensAt).toBe(at("2028-02-29", "09:00"));
  });
  it("no opening within 400 days: opensAt null", () => {
    const past = OperatorHours.parse({ timeZone: "Europe/Rome", weekly: {}, exceptions: [{ date: "2026-01-02", ranges: [{ from: "09:00", to: "12:00" }] }] });
    expect(status(past, "2026-12-14T10:00:00Z")).toEqual({ open: false, opensAt: null, closesAt: null });
  });
  it("open without a break for 400 days: closesAt null", () => {
    const all = [{ from: "00:00", to: "24:00" }];
    const always = OperatorHours.parse({ timeZone: "Europe/Rome", weekly: { mon: all, tue: all, wed: all, thu: all, fri: all, sat: all, sun: all } });
    expect(status(always, "2026-12-14T10:00:00Z")).toEqual({ open: true, opensAt: null, closesAt: null });
  });
  it("a closing is looked for 8 days ahead: one in 7 days is said, one in 10 is not", () => {
    const all = [{ from: "00:00", to: "24:00" }];
    // Open every day from Monday 14 December: closed only on the day named.
    const until = (closed: string) =>
      OperatorHours.parse({ timeZone: "Europe/Rome", weekly: { mon: all, tue: all, wed: all, thu: all, fri: all, sat: all, sun: all }, exceptions: [{ date: closed, ranges: [] }] });
    expect(status(until("2026-12-21"), "2026-12-14T10:00:00Z")).toEqual({ open: true, opensAt: null, closesAt: at("2026-12-21", "00:00") });
    expect(status(until("2026-12-24"), "2026-12-14T10:00:00Z")).toEqual({ open: true, opensAt: null, closesAt: null });
  });
  it("the last opening there is: closes at its end", () => {
    const once = OperatorHours.parse({ timeZone: "Europe/Rome", weekly: {}, exceptions: [{ date: "2026-12-14", ranges: [{ from: "09:00", to: "13:00" }] }] });
    expect(status(once, at("2026-12-14", "10:00"))).toEqual({ open: true, opensAt: null, closesAt: at("2026-12-14", "13:00") });
  });
  it("another zone: New York office hours", () => {
    const ny = OperatorHours.parse({ timeZone: "America/New_York", weekly: { mon: [{ from: "09:00", to: "17:00" }] } });
    expect(status(ny, "2026-12-14T14:30:00Z")).toEqual({ open: true, opensAt: null, closesAt: "2026-12-14T22:00:00.000Z" });
    expect(status(ny, "2026-12-14T13:30:00Z")).toEqual({ open: false, opensAt: "2026-12-14T14:00:00.000Z", closesAt: null });
  });
});

describe("texts", () => {
  const h = office();
  const now = (iso: string) => new Date(iso);
  const text = (iso: string, l = "it") => availabilityText(hoursStatus(h, now(iso)), h.timeZone, l, now(iso));
  it("closed: when the team is back", () => {
    expect(text("2026-12-18T15:00:00Z")).toBe("Il team torna lunedì alle 9:00.");
    expect(text("2026-12-14T12:30:00Z")).toBe("Il team torna oggi alle 14:00.");
    expect(text("2026-12-14T17:00:00Z", "en")).toBe("The team is back tomorrow at 9:00.");
  });
  it("open: until when, closing today", () => {
    expect(text("2026-12-15T09:00:00Z")).toBe("Una persona del team è disponibile fino alle 17:30.");
  });
  it("open and not closing today: available now", () => {
    const all = [{ from: "00:00", to: "24:00" }];
    const always = OperatorHours.parse({ timeZone: "Europe/Rome", weekly: { mon: all, tue: all, wed: all, thu: all, fri: all, sat: all, sun: all } });
    const n = now("2026-12-14T10:00:00Z");
    expect(availabilityText(hoursStatus(always, n), "Europe/Rome", "it", n)).toBe("Una persona del team è disponibile ora.");
  });
  it("closed with no opening ahead: only that nobody is there", () => {
    const n = now("2026-12-14T10:00:00Z");
    expect(availabilityText({ open: false, opensAt: null, closesAt: null }, "Europe/Rome", "it", n)).toBe("Al momento non c'è nessuno del team disponibile.");
  });
  it("closedText: the admin's version in the visitor's language, else the main one, else the built-in one", () => {
    const n = now("2026-12-18T15:00:00Z");
    const s = hoursStatus(h, n);
    expect(closedText(h, s, "it", "it", n)).toEqual({ message: "Al momento non c'è nessuno del team disponibile. Il team torna lunedì alle 9:00.", lang: "it" });
    const own = office({ message: "Ufficio chiuso. Scrivete a urp@comune.example.", messages: { en: "Office closed." } });
    expect(closedText(own, s, "en", "en", n)).toEqual({ message: "Office closed." });
    expect(closedText(own, s, "it", "it", n)).toEqual({ message: "Ufficio chiuso. Scrivete a urp@comune.example." });
  });
  it("recordedText: when the team is back, with no reply promised at that time; none without an opening", () => {
    const n = now("2026-12-18T15:00:00Z");
    expect(recordedText(h, hoursStatus(h, n), "it", n)).toBe(
      "Ho inoltrato la richiesta al team. Al momento non c'è nessuno disponibile. Il team torna lunedì alle 9:00: la risposta arriverà qui.",
    );
    expect(recordedText(h, { open: false, opensAt: null, closesAt: null }, "it", n)).toBeNull();
  });
  it("is cheap enough for every public config read (a schedule open without a break): the clock of a few days only", () => {
    const all = [{ from: "00:00", to: "24:00" }];
    const always = OperatorHours.parse({ timeZone: "Europe/Rome", weekly: { mon: all, tue: all, wed: all, thu: all, fri: all, sat: all, sun: all } });
    // Reading the clock (formatToParts) is what costs; 400 days of it took 15–37 ms on every read.
    const reads = vi.spyOn(Intl.DateTimeFormat.prototype, "formatToParts");
    try {
      expect(hoursStatus(always, new Date()).open).toBe(true);
      expect(reads.mock.calls.length).toBeLessThan(200);
    } finally {
      reads.mockRestore();
    }
  });
});
