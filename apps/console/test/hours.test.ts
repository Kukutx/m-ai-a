// The operator hours page's logic: the form as data (what it starts with, what it sends, the checks the server makes,
// what the preview reads, the merge after someone else saved meanwhile) and the hours in words, in the schedule's time
// zone (open or closed now and until or from when, the days ahead, what a visitor is told).
import { describe, expect, it } from "vitest";
import type { OperatorHours } from "@m-ai-a/protocol";
import {
  canAddRange,
  changed,
  copyMondayToWeekdays,
  emptyField,
  formOf,
  hoursOf,
  issuesOf,
  keepMyChanges,
  nextDate,
  nextRange,
  openingRanges,
  pastDays,
  previewOf,
  revisionOf,
  saveBody,
  type HoursForm,
} from "../src/pages/hours/hoursForm";
import { agenda, dayNames, rangesLine, stateWords, statusAt, visitorWords, whenText } from "../src/pages/hours/hoursWords";

const t = (key: string, ...args: unknown[]) => key.replace(/\{(\d+)\}/g, (_, i: string) => String(args[Number(i)]));
const w = { t, lang: "en" as const };

const closedWeek = { mon: [], tue: [], wed: [], thu: [], fri: [], sat: [], sun: [] };
const office = (over: Partial<OperatorHours> = {}): OperatorHours => ({
  timeZone: "Europe/Rome",
  weekly: { ...closedWeek, mon: [{ from: "09:00", to: "13:00" }, { from: "14:00", to: "17:00" }], tue: [{ from: "09:00", to: "17:00" }], wed: [{ from: "09:00", to: "17:00" }], thu: [{ from: "09:00", to: "17:00" }], fri: [{ from: "09:00", to: "17:00" }] },
  exceptions: [],
  outsideHours: "contact",
  message: null,
  ...over,
});
/** An instant given as Rome's local time in winter (UTC+1). */
const rome = (local: string) => new Date(`${local}+01:00`);

const TODAY = "2026-12-17"; // a Thursday

describe("the form as data", () => {
  it("starts always open, with Monday to Friday 09:00–17:00 ready in the viewer's zone (Europe/Rome for UTC)", () => {
    const f = formOf(null, "UTC", TODAY);
    expect(f.always).toBe(true);
    expect(f.timeZone).toBe("Europe/Rome");
    expect(f.weekly.mon).toEqual([{ from: "09:00", to: "17:00" }]);
    expect(f.weekly.fri).toEqual([{ from: "09:00", to: "17:00" }]);
    expect(f.weekly.sat).toEqual([]);
    expect(formOf(null, "America/New_York", TODAY).timeZone).toBe("America/New_York");
    expect(hoursOf(f)).toBeNull();
  });

  it("shows an end at midnight as 00:00 and sends it back as 24:00, unchanged otherwise", () => {
    const saved = office({
      weekly: { ...closedWeek, fri: [{ from: "18:00", to: "24:00" }], sat: [{ from: "00:00", to: "02:00" }] },
      exceptions: [{ date: "2026-12-25", yearly: true, ranges: [], note: "Christmas" }],
      messages: { de: "Niemand ist da." },
    });
    const f = formOf(saved, "UTC", TODAY);
    expect(f.weekly.fri).toEqual([{ from: "18:00", to: "00:00" }]);
    expect(hoursOf(f)).toEqual(saved);
    expect(saveBody(f, 4)).toEqual({ hours: saved, revision: 4 });
    expect(saveBody(f, undefined)).toEqual({ hours: saved });
  });

  it("reads the revision once the server gives one", () => {
    expect(revisionOf({ hours: null, status: {}, revision: 7 })).toBe(7);
    expect(revisionOf({ hours: null, status: {} })).toBeUndefined();
    expect(revisionOf(null)).toBeUndefined();
  });

  it("counts as a change only what a save would send", () => {
    const f = formOf(office(), "UTC", TODAY);
    expect(changed(f, { ...f, message: "   " })).toBe(false);
    expect(changed(f, { ...f, exceptions: [] })).toBe(false);
    expect(changed(f, { ...f, weekly: { ...f.weekly, sat: [{ from: "09:00", to: "12:00" }] } })).toBe(true);
    const always = formOf(null, "UTC", TODAY);
    // While always open, the week behind it is not sent.
    expect(changed(always, { ...always, weekly: { ...always.weekly, sat: [{ from: "09:00", to: "12:00" }] } })).toBe(false);
    expect(changed(always, { ...always, always: false })).toBe(true);
  });

  it("lists special days in the order they come next, past days last", () => {
    const f = formOf(
      office({
        exceptions: [
          { date: "2026-08-15", yearly: false, ranges: [], note: "Past" },
          { date: "2027-01-06", yearly: false, ranges: [], note: "Epiphany" },
          { date: "2026-12-25", yearly: true, ranges: [], note: "Christmas" },
          { date: "2026-01-01", yearly: true, ranges: [], note: "New year" },
        ],
      }),
      "UTC",
      TODAY,
    );
    expect(f.exceptions.map((e) => e.note)).toEqual(["Christmas", "New year", "Epiphany", "Past"]);
    expect(new Set(f.exceptions.map((e) => e.key)).size).toBe(4);
    expect(pastDays(f, TODAY).map((e) => e.note)).toEqual(["Past"]);
  });
});

describe("when a special day next falls", () => {
  it("gives the date of an exact day, and the next one of a yearly day", () => {
    expect(nextDate({ date: "2027-01-06", yearly: false }, TODAY)).toBe("2027-01-06");
    expect(nextDate({ date: "2020-12-25", yearly: true }, "2026-12-25")).toBe("2026-12-25");
    expect(nextDate({ date: "2020-12-25", yearly: true }, "2026-12-26")).toBe("2027-12-25");
  });

  it("puts a yearly 29 February on the next leap year", () => {
    expect(nextDate({ date: "2024-02-29", yearly: true }, "2026-03-01")).toBe("2028-02-29");
    expect(nextDate({ date: "2024-02-29", yearly: true }, "2028-02-29")).toBe("2028-02-29");
  });

  it("has none for a date that is not a day", () => {
    expect(nextDate({ date: "", yearly: false }, TODAY)).toBeNull();
    expect(nextDate({ date: "2027-02-29", yearly: false }, TODAY)).toBeNull();
    expect(nextDate({ date: "2026-02-30", yearly: true }, TODAY)).toBeNull();
  });
});

describe("the server's checks, before Save", () => {
  const form = (over: Partial<HoursForm> = {}): HoursForm => ({ ...formOf(office(), "UTC", TODAY), ...over });
  const reasons = (f: HoursForm) => issuesOf(f).map((i) => [i.path, i.reason ?? i.code]);

  it("passes the hours as saved", () => {
    expect(issuesOf(form())).toEqual([]);
  });

  it("names each refused value by the path the server names, with its reason", () => {
    const f = form();
    expect(reasons({ ...f, weekly: { ...f.weekly, tue: [{ from: "17:00", to: "09:00" }] } })).toEqual([["hours.weekly.tue.0.to", "hours_order"]]);
    expect(reasons({ ...f, weekly: { ...f.weekly, tue: [{ from: "09:00", to: "13:00" }, { from: "12:00", to: "15:00" }] } })).toEqual([["hours.weekly.tue.1", "hours_overlap"]]);
    expect(reasons({ ...f, timeZone: "Europe/Atlantis" })).toEqual([["hours.timeZone", "time_zone"]]);
    expect(reasons({ ...f, weekly: { mon: [], tue: [], wed: [], thu: [], fri: [], sat: [], sun: [] } })).toEqual([["hours.weekly", "hours_never_open"]]);
    const day = { key: "k", yearly: false, ranges: [], note: "" };
    expect(reasons({ ...f, exceptions: [{ ...day, date: "2026-12-25" }, { ...day, key: "j", date: "2026-12-25" }] })).toEqual([["hours.exceptions.1.date", "hours_duplicate_date"]]);
    expect(reasons({ ...f, exceptions: [{ ...day, date: "2027-02-29" }] })).toEqual([["hours.exceptions.0.date", "hours_date"]]);
    expect(issuesOf({ ...f, message: "x".repeat(1001) }).map((i) => [i.path, i.code, i.maximum])).toEqual([["hours.message", "too_big", 1000]]);
  });

  it("tells a field left empty from a wrong one", () => {
    const f = form();
    const empty = { ...f, weekly: { ...f.weekly, tue: [{ from: "", to: "17:00" }] } };
    expect(issuesOf(empty).every((i) => emptyField(empty, i))).toBe(true);
    const wrong = { ...f, weekly: { ...f.weekly, tue: [{ from: "18:00", to: "17:00" }] } };
    expect(issuesOf(wrong).some((i) => emptyField(wrong, i))).toBe(false);
  });

  it("previews what is complete while the rest is being filled in", () => {
    const f = form();
    const draft = {
      ...f,
      weekly: { ...f.weekly, sat: [{ from: "10:00", to: "" }] },
      exceptions: [{ key: "k", date: "", yearly: false, ranges: [], note: "" }],
    };
    const p = previewOf(draft);
    expect(p.issues).toEqual([]);
    expect(p.hours?.weekly.sat).toEqual([]);
    expect(p.hours?.exceptions).toEqual([]);
    const blocked = previewOf({ ...f, timeZone: "Nowhere/Else" });
    expect(blocked.hours).toBeNull();
    expect(blocked.issues.map((i) => i.path)).toEqual(["hours.timeZone"]);
    expect(previewOf(formOf(null, "UTC", TODAY))).toEqual({ hours: null, issues: [] });
  });
});

describe("editing a day", () => {
  it("adds the morning, then the afternoon, then empty times, up to the server's limit", () => {
    expect(nextRange([])).toEqual({ from: "09:00", to: "13:00" });
    expect(nextRange([{ from: "09:00", to: "13:00" }])).toEqual({ from: "14:00", to: "17:00" });
    expect(nextRange([{ from: "09:00", to: "13:00" }, { from: "14:00", to: "17:00" }])).toEqual({ from: "", to: "" });
    expect(nextRange([{ from: "20:00", to: "00:00" }])).toEqual({ from: "", to: "" });
    const four = Array.from({ length: 4 }, () => ({ from: "", to: "" }));
    expect(canAddRange(four.slice(1))).toBe(true);
    expect(canAddRange(four)).toBe(false);
  });

  it("gives a day turned on again the ranges it had before in this visit", () => {
    expect(openingRanges(undefined)).toEqual([{ from: "09:00", to: "17:00" }]);
    expect(openingRanges([])).toEqual([{ from: "09:00", to: "17:00" }]);
    expect(openingRanges([{ from: "08:00", to: "12:00" }])).toEqual([{ from: "08:00", to: "12:00" }]);
  });

  it("copies Monday to Tuesday–Friday, each its own copy", () => {
    const f = formOf(office(), "UTC", TODAY);
    const c = copyMondayToWeekdays(f);
    for (const d of ["tue", "wed", "thu", "fri"] as const) expect(c.weekly[d]).toEqual(f.weekly.mon);
    expect(c.weekly.sat).toEqual([]);
    expect(c.weekly.tue).not.toBe(c.weekly.wed);
    expect(c.weekly.tue[0]).not.toBe(f.weekly.mon[0]);
  });
});

describe("after someone else saved meanwhile", () => {
  it("puts this person's changes on the hours as saved now, field by field", () => {
    const opened = formOf(office({ messages: { de: "alt" } }), "UTC", TODAY);
    const mine: HoursForm = { ...opened, weekly: { ...opened.weekly, sat: [{ from: "09:00", to: "12:00" }] }, message: "Back soon." };
    const saved = formOf(
      office({ weekly: { ...office().weekly, tue: [{ from: "08:00", to: "14:00" }] }, exceptions: [{ date: "2026-12-25", yearly: true, ranges: [], note: "Christmas" }], outsideHours: "message", messages: { de: "neu" } }),
      "UTC",
      TODAY,
    );
    const merged = keepMyChanges(opened, mine, saved);
    expect(merged.weekly.sat).toEqual([{ from: "09:00", to: "12:00" }]);
    expect(merged.weekly.tue).toEqual([{ from: "08:00", to: "14:00" }]);
    expect(merged.message).toBe("Back soon.");
    expect(merged.outsideHours).toBe("message");
    expect(merged.exceptions.map((e) => e.note)).toEqual(["Christmas"]);
    expect(merged.messages).toEqual({ de: "neu" });
  });

  it("keeps this person's special days as one list when they changed it", () => {
    const opened = formOf(office(), "UTC", TODAY);
    const mine: HoursForm = { ...opened, exceptions: [{ key: "x", date: "2027-01-06", yearly: false, ranges: [], note: "Epiphany" }] };
    const saved = formOf(office({ exceptions: [{ date: "2026-12-25", yearly: true, ranges: [], note: "Christmas" }] }), "UTC", TODAY);
    expect(keepMyChanges(opened, mine, saved).exceptions.map((e) => e.note)).toEqual(["Epiphany"]);
  });
});

describe("the hours in words", () => {
  it("says when in the schedule's zone: today, tomorrow, or the day", () => {
    const now = rome("2026-12-17T10:00:00");
    expect(whenText(w, rome("2026-12-17T14:00:00"), "Europe/Rome", now)).toBe("today at 14:00");
    expect(whenText(w, rome("2026-12-18T09:00:00"), "Europe/Rome", now)).toBe("tomorrow at 09:00");
    expect(whenText(w, rome("2026-12-21T09:00:00"), "Europe/Rome", now)).toMatch(/^Monday.*21.* at 09:00$/);
    // Late evening in Rome is already tomorrow in Tokyo.
    expect(whenText(w, new Date("2026-12-17T23:30:00Z"), "Asia/Tokyo", new Date("2026-12-17T14:00:00Z"))).toBe("tomorrow at 08:30");
  });

  const words = (h: OperatorHours, now: Date) => stateWords(w, statusAt(h, now), h.timeZone, now);

  it("says open until the closing of today, and closed until the next opening", () => {
    expect(words(office(), rome("2026-12-17T10:00:00"))).toEqual({ open: true, title: "Open now", detail: "Someone from the team answers until 17:00." });
    expect(words(office(), rome("2026-12-17T18:00:00"))).toEqual({ open: false, title: "Closed now", detail: "Opens again tomorrow at 09:00." });
    expect(words(office(), rome("2026-12-18T18:00:00")).detail).toMatch(/^Opens again Monday.*21.* at 09:00\.$/);
    expect(words(office(), rome("2026-12-21T13:30:00")).detail).toBe("Opens again today at 14:00.");
  });

  it("says until midnight, and the next closing of a night that goes on past it", () => {
    const evening = office({ weekly: { ...closedWeek, thu: [{ from: "18:00", to: "24:00" }] } });
    expect(words(evening, rome("2026-12-17T20:00:00")).detail).toBe("Someone from the team answers until midnight.");
    const night = office({ weekly: { ...closedWeek, thu: [{ from: "22:00", to: "24:00" }], fri: [{ from: "00:00", to: "06:00" }] } });
    expect(words(night, rome("2026-12-17T23:00:00")).detail).toBe("Someone from the team answers. Next closing: tomorrow at 06:00.");
    const allWeek = office({ weekly: Object.fromEntries(Object.keys(closedWeek).map((d) => [d, [{ from: "00:00", to: "24:00" }]])) as OperatorHours["weekly"] });
    expect(words(allWeek, rome("2026-12-17T20:00:00")).detail).toBe("Someone from the team answers, with no closing in the next 8 days.");
  });

  it("follows the change to summer time, and says when nothing opens in the next 400 days", () => {
    // Saturday evening before the change (27–28 March 2027): Monday 09:00 is 07:00 UTC, no longer 08:00.
    const s = statusAt(office(), rome("2027-03-27T20:00:00"));
    expect(s.opensAt?.toISOString()).toBe("2027-03-29T07:00:00.000Z");
    expect(words(office(), rome("2027-03-27T20:00:00")).detail).toMatch(/at 09:00\.$/);
    const far = office({ weekly: closedWeek, exceptions: [{ date: "2029-06-01", yearly: false, ranges: [{ from: "09:00", to: "12:00" }], note: null }] });
    expect(words(far, rome("2026-12-17T10:00:00"))).toEqual({ open: false, title: "Closed now", detail: "No opening in the next 400 days." });
  });

  it("lists the next seven days with the special days among them", () => {
    const h = office({ exceptions: [{ date: "2026-12-25", yearly: true, ranges: [], note: "Christmas" }, { date: "2026-12-24", yearly: false, ranges: [{ from: "09:00", to: "12:00" }], note: null }] });
    const days = agenda(w, h, rome("2026-12-21T08:00:00"));
    expect(days.map((d) => d.date)).toEqual(["2026-12-21", "2026-12-22", "2026-12-23", "2026-12-24", "2026-12-25", "2026-12-26", "2026-12-27"]);
    expect(days[0]!.label).toMatch(/^Today, Monday/);
    expect(days[1]!.label).toMatch(/^Tomorrow, Tuesday/);
    expect(days[2]!.label).toMatch(/^Wednesday/);
    expect(rangesLine(days[0]!.ranges)).toBe("09:00–13:00, 14:00–17:00");
    expect(days[3]).toMatchObject({ ranges: [{ from: "09:00", to: "12:00" }], special: { note: null, yearly: false } });
    expect(days[4]).toMatchObject({ ranges: [], special: { note: "Christmas", yearly: true } });
    expect(days[5]).toMatchObject({ ranges: [], special: null });
    expect(rangesLine([{ from: "18:00", to: "00:00" }, { from: "08:00", to: "12:00" }])).toBe("08:00–12:00, 18:00–24:00");
  });

  it("names the week days Monday first, in the console's language", () => {
    expect(dayNames("en")).toEqual(["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"]);
    expect(dayNames("it")[0]).toBe("Lunedì");
  });

  it("says what a visitor outside the hours is told, by the choice made", () => {
    const now = rome("2026-12-17T18:00:00");
    const at = rome("2026-12-18T09:00:00");
    expect(visitorWords(w, "message", false, at, "Europe/Rome", now)).toBe("The request waits in the Inbox, marked as left outside hours. The visitor reads that the team will reply tomorrow at 09:00.");
    expect(visitorWords(w, "message", false, null, "Europe/Rome", now)).toContain("when it is back");
    expect(visitorWords(w, "contact", true, at, "Europe/Rome", now)).toBe("Nothing reaches the team. The visitor reads your message, then the contacts set in the assistant's handoff.");
    expect(visitorWords(w, "contact", false, at, "Europe/Rome", now)).toContain("the team is back tomorrow at 09:00");
    expect(visitorWords(w, "contact", false, null, "Europe/Rome", now)).toContain("and when the team is back");
  });
});
