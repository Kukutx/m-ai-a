import { describe, expect, it } from "vitest";
import { calendarDay, eventRange, eventRangeOf, overlaps, searchPeriod } from "../src/knowledge/eventDates.js";

describe("event dates", () => {
  it("reads ISO dates, date-times and Unix times as days", () => {
    expect(eventRange("2026-12-20")).toEqual({ start: "2026-12-20", end: null });
    expect(eventRange("2026-12-20T17:00:00+01:00")).toEqual({ start: "2026-12-20", end: null });
    expect(eventRange(Date.UTC(2026, 11, 27, 10) / 1000)).toEqual({ start: "2026-12-27", end: null });
    expect(eventRange("2026-12-19/2026-12-21")).toEqual({ start: "2026-12-19", end: "2026-12-21" });
    expect(eventRange(["2026-12-19", "2026-12-21", "2026-12-20"])).toEqual({ start: "2026-12-19", end: "2026-12-21" });
  });

  it("reads the ranges a CMS writes, with month names in Italian and English", () => {
    // Drupal's date range field as the demo portal's API gives it.
    expect(eventRange("Ven, Set 18 2026 - Mar, Set 18 2029, All day")).toEqual({ start: "2026-09-18", end: "2029-09-18" });
    expect(eventRange("Sab, Set 21 2024, 10am - 2pm")).toEqual({ start: "2024-09-21", end: null });
    expect(eventRange("Ven, Set 20 2024, 12 - 10pm")).toEqual({ start: "2024-09-20", end: null });
    expect(eventRange("Lun, Mag 15 2023, 4:10 - 6:10pm")).toEqual({ start: "2023-05-15", end: null });
    expect(eventRange("December 20, 2026")).toEqual({ start: "2026-12-20", end: null });
    expect(eventRange("domenica 20 dicembre 2026, alle ore 18:00")).toEqual({ start: "2026-12-20", end: null });
    expect(eventRange("dal 19 al 21 dicembre 2026")).toEqual({ start: "2026-12-19", end: "2026-12-21" });
    expect(eventRange("19-21 dicembre 2026")).toEqual({ start: "2026-12-19", end: "2026-12-21" });
    expect(eventRange("20 Dic/26")).toEqual({ start: "2026-12-20", end: null });
    expect(eventRange("20. Dezember 2026")).toEqual({ start: "2026-12-20", end: null });
    expect(eventRange("1er décembre 2026")).toEqual({ start: "2026-12-01", end: null });
    // "Mar" is also Tuesday: the reading with a year wins.
    expect(eventRange("mar 3 dicembre 2026")).toEqual({ start: "2026-12-03", end: null });
    expect(eventRange("<time datetime=\"2026-12-19T08:00:00Z\">19/12</time> - <time datetime=\"2026-12-20T18:00:00Z\">20/12</time>")).toEqual({
      start: "2026-12-19",
      end: "2026-12-20",
    });
  });

  it("gives a first date without a year the year of the last one", () => {
    expect(eventRange("Mer, Set 4 - Ven, Set 20 2024, All day")).toEqual({ start: "2024-09-04", end: "2024-09-20" });
    // Across the new year: the first date is in the year before.
    expect(eventRange("Lun, Dic 28 - Mer, Gen 6 2027")).toEqual({ start: "2026-12-28", end: "2027-01-06" });
    expect(eventRange("19 dicembre 2026 - 6 gennaio")).toEqual({ start: "2026-12-19", end: "2027-01-06" });
  });

  it("reads an event without any year only against the document's date", () => {
    expect(eventRange("domenica 20 dicembre")).toBeNull();
    expect(eventRange("domenica 20 dicembre", { reference: "2026-12-11T12:06:00+01:00" })).toEqual({ start: "2026-12-20", end: null });
    // Announced in late December for early January: the next year.
    expect(eventRange("6 gennaio", { reference: "2026-12-28" })).toEqual({ start: "2027-01-06", end: null });
    // A recap written after the event: the same year.
    expect(eventRange("20 dicembre", { reference: "2027-01-03" })).toEqual({ start: "2026-12-20", end: null });
    expect(eventRange("28 dicembre - 2 gennaio", { reference: "2026-12-01" })).toEqual({ start: "2026-12-28", end: "2027-01-02" });
  });

  it("reads numeric dates as the source orders them and never guesses", () => {
    expect(eventRange("20/12/2026")).toEqual({ start: "2026-12-20", end: null });
    expect(eventRange("05/01/2026")).toEqual({ start: "2026-01-05", end: null });
    expect(eventRange("05/01/2026", { order: "mdy" })).toEqual({ start: "2026-05-01", end: null });
    // Inside other text, a date that reads both ways is not read.
    expect(eventRange("Thu, 05/01/2026 - 11:40")).toBeNull();
    expect(eventRange("Thu, 01/15/2026 - 11:40")).toEqual({ start: "2026-01-15", end: null });
  });

  it("reads no event day from a publication or update line, nor from an hour", () => {
    expect(eventRange("Pubblicato il 10 dicembre 2026 - Evento il 19 dicembre 2026")).toEqual({ start: "2026-12-19", end: null });
    expect(eventRange("Aggiornato il 02/12/2026")).toBeNull();
    expect(eventRange("Ultima modifica: 1 dicembre 2026. Sabato 19 dicembre 2026, ore 21")).toEqual({ start: "2026-12-19", end: null });
    expect(eventRange("Updated: December 2, 2026 · December 19, 2026, 9pm")).toEqual({ start: "2026-12-19", end: null });
    expect(eventRange("Veröffentlicht am 2. Dezember 2026 – 19. Dezember 2026")).toEqual({ start: "2026-12-19", end: null });
    // "ore 10 - 12 dicembre" is 12 December from 10 o'clock, not 10 to 12 December.
    expect(eventRange("ore 10 - 12 dicembre 2026")).toEqual({ start: "2026-12-12", end: null });
    expect(eventRange("dalle 10 alle 12 del 19 dicembre 2026")).toEqual({ start: "2026-12-19", end: null });
  });

  it("reads days of one month written in other ways", () => {
    expect(eventRange("December 19-20, 2026")).toEqual({ start: "2026-12-19", end: "2026-12-20" });
    expect(eventRange("Dec 19 to 21")).toBeNull();
    expect(eventRange("Dec 19 to 21", { reference: "2026-12-01" })).toEqual({ start: "2026-12-19", end: "2026-12-21" });
    expect(eventRange("il 19 e il 20 dicembre 2026")).toEqual({ start: "2026-12-19", end: "2026-12-20" });
    expect(eventRange("19, 20 e 27 dicembre 2026")).toEqual({ start: "2026-12-19", end: "2026-12-27" });
    expect(eventRange("Lunedì 25 dicembre 2026, dalle 18:00 alle 20:00")).toEqual({ start: "2026-12-25", end: null });
  });

  it("takes the day of a UTC moment in the organization's time zone, and keeps the day of a local one", () => {
    const rome = { timeZone: "Europe/Rome" };
    // Midnight in Rome as a UTC date-time, as many APIs serialize an all-day event.
    expect(eventRange("2026-12-19T23:00:00.000Z", rome)).toEqual({ start: "2026-12-20", end: null });
    expect(eventRange("2026-12-19T23:00:00.000Z")).toEqual({ start: "2026-12-19", end: null });
    expect(eventRange(Date.UTC(2026, 11, 19, 23, 30) / 1000, rome)).toEqual({ start: "2026-12-20", end: null });
    expect(eventRange("2026-12-19T23:30:00+00:00", rome)).toEqual({ start: "2026-12-20", end: null });
    // A date-time written with its own offset keeps its day.
    expect(eventRange("2026-12-20T00:30:00+01:00", rome)).toEqual({ start: "2026-12-20", end: null });
    expect(eventRange("2026-12-19T20:00:00-05:00", rome)).toEqual({ start: "2026-12-19", end: null });
    expect(eventRangeOf("2026-12-18T23:00:00Z", "2026-12-20T22:59:00Z", rome)).toEqual({ start: "2026-12-19", end: "2026-12-20" });
    // Not a time zone: UTC.
    expect(eventRange("2026-12-19T23:00:00Z", { timeZone: "Mars/Olympus" })).toEqual({ start: "2026-12-19", end: null });
  });

  it("reads nothing from values without a date, with more than two, or that end before they start", () => {
    for (const v of ["", "All day", "ore 17:00", null, undefined, {}, "2026-02-30", "1 gennaio 2026, 2 gennaio 2026, 3 gennaio 2026", "20 dicembre 2026 - 1 dicembre 2026"]) {
      expect(eventRange(v)).toBeNull();
    }
    expect(eventRange("x".repeat(500) + " 20 dicembre 2026")).toBeNull();
  });

  it("joins a start field and an end field", () => {
    expect(eventRangeOf("2026-12-19T08:00:00Z", "2026-12-21T18:00:00Z")).toEqual({ start: "2026-12-19", end: "2026-12-21" });
    expect(eventRangeOf("2026-12-19", null)).toEqual({ start: "2026-12-19", end: null });
    expect(eventRangeOf("2026-12-19", "21 dicembre")).toEqual({ start: "2026-12-19", end: "2026-12-21" });
    // An unreadable end keeps the start; an end before the start is unsure.
    expect(eventRangeOf("2026-12-19", "soon")).toEqual({ start: "2026-12-19", end: null });
    expect(eventRangeOf("2026-12-19", "2026-12-01")).toBeNull();
    expect(eventRangeOf(undefined, "2026-12-01")).toBeNull();
  });

  it("tells whether an event falls in a period, edges included", () => {
    const one = { start: "2026-12-20", end: null };
    const several = { start: "2026-12-19", end: "2026-12-21" };
    expect(overlaps(one, "2026-12-20", "2026-12-20")).toBe(true);
    expect(overlaps(one, "2026-12-14", "2026-12-19")).toBe(false);
    expect(overlaps(one, "2026-12-21", "2027-01-13")).toBe(false);
    expect(overlaps(several, "2026-12-21", "2026-12-31")).toBe(true);
    expect(overlaps(several, "2026-12-01", "2026-12-19")).toBe(true);
    expect(overlaps(several, "2026-12-22", "2026-12-31")).toBe(false);
    // Still going on today.
    expect(overlaps({ start: "2026-09-18", end: "2029-09-18" }, "2026-12-14", "2027-01-13")).toBe(true);
  });

  it("reads the period a search asks for", () => {
    expect(searchPeriod("2026-12-14", "2027-01-13")).toEqual({ from: "2026-12-14", to: "2027-01-13" });
    expect(searchPeriod("2027-01-13", "2026-12-14")).toEqual({ from: "2026-12-14", to: "2027-01-13" });
    expect(searchPeriod("2026-12-27", undefined)).toEqual({ from: "2026-12-27", to: "2026-12-27" });
    expect(searchPeriod(undefined, "2026-12-27")).toEqual({ from: "2026-12-27", to: "2026-12-27" });
    expect(searchPeriod("2026-02-30", "dicembre")).toBeNull();
    expect(searchPeriod(undefined, undefined)).toBeNull();
    expect(calendarDay(" 2026-12-20 ")).toBe("2026-12-20");
    expect(calendarDay("2026-12-20T10:00")).toBeNull();
  });
});
