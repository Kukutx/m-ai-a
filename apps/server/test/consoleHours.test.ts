/**
 * Console: the operator hours page (1.0.49) is a thin page over /v1/admin/operator-hours. Its state in words (open until
 * when, or the next opening, in the schedule's time zone), the form's state to and from the API (an end at midnight is
 * 24:00 on the wire and 00:00 in a time field), the Inbox's line outside hours, and its place in the menu. The console
 * modules run on a small stand-in for the browser's DOM, in English.
 */
import { beforeAll, describe, expect, it } from "vitest";

/** Just enough of a DOM element for the console's h() helper. */
class El {
  tagName: string;
  children: (El | string)[] = [];
  attrs: Record<string, string> = {};
  dataset: Record<string, string> = {};
  style: Record<string, unknown> = { setProperty() {}, removeProperty() {} };
  classList = { add() {}, remove() {}, toggle() {}, contains: () => false };
  className = "";
  hidden = false;
  value = "";
  isConnected = true;
  private own: string | null = null;
  constructor(tag: string) {
    this.tagName = tag.toUpperCase();
  }
  get textContent(): string {
    return this.own ?? this.children.map((c) => (typeof c === "string" ? c : c.textContent)).join("");
  }
  set textContent(v: string) {
    this.own = String(v);
    this.children = [];
  }
  append(...c: (El | string)[]) {
    this.children.push(...c);
  }
  prepend(...c: (El | string)[]) {
    this.children.unshift(...c);
  }
  replaceChildren(...c: (El | string)[]) {
    this.children = c;
  }
  remove() {}
  setAttribute(k: string, v: string) {
    this.attrs[k] = String(v);
  }
  getAttribute(k: string) {
    return this.attrs[k] ?? null;
  }
  hasAttribute(k: string) {
    return k in this.attrs;
  }
  removeAttribute(k: string) {
    delete this.attrs[k];
  }
  addEventListener() {}
  removeEventListener() {}
  dispatchEvent() {
    return true;
  }
  showModal() {}
  close() {}
  contains() {
    return false;
  }
  querySelector() {
    return null;
  }
  querySelectorAll() {
    return [];
  }
  focus() {}
}

type View = { hours: Record<string, unknown> | null; status: { open: boolean; opensAt: string | null; closesAt: string | null } | null };
let statusText: (status: View["status"], timeZone: string, now?: Date, visitors?: View["status"]) => string | null;
let whenText: (iso: string, timeZone: string, now?: Date) => string;
let stateOf: (hours: Record<string, unknown> | null) => Record<string, unknown> & { weekly: Record<string, { from: string; to: string }[]>; timeZone: string; always: boolean };
let inputOf: (state: unknown) => { hours: Record<string, unknown> | null };
let outsideHoursBanner: (view: View | null, now?: Date, how?: { short?: boolean }) => El | null;
type Range = { from: string; to: string };
let nextRange: (ranges: Range[]) => { range?: Range; incomplete?: number; room?: false };
let typedTime: (text: string, end?: boolean) => string | null;
let pages: { GROUPS: () => [string | null, string[]][]; VIEWS: Record<string, { perm: string | null }> };

beforeAll(async () => {
  const g = globalThis as Record<string, unknown>;
  const storage = () => {
    const m = new Map<string, string>();
    return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) };
  };
  g.HTMLElement = El;
  g.Event = class {};
  g.document = {
    documentElement: new El("html"),
    body: new El("body"),
    head: new El("head"),
    visibilityState: "visible",
    createElement: (tag: string) => new El(tag),
    createElementNS: (_ns: string, tag: string) => new El(tag),
    createTextNode: (t: string) => t,
    getElementById: () => new El("div"),
    querySelector: () => null,
    querySelectorAll: () => [],
    addEventListener() {},
    dispatchEvent: () => true,
  };
  g.window = { addEventListener() {}, matchMedia: () => ({ matches: false, addEventListener() {} }) };
  g.localStorage = storage();
  g.sessionStorage = storage();
  g.location = { hash: "#/account", pathname: "/admin/", search: "" };
  g.history = { replaceState() {} };
  Object.defineProperty(globalThis, "navigator", { value: { languages: ["en"], language: "en" }, configurable: true });
  (g.sessionStorage as { setItem: (k: string, v: string) => void }).setItem("m-ai-a-admin-key", "ga_cs_test");
  g.fetch = async (url: string) => {
    const body = String(url).split("?")[0] === "/v1/admin/me" ? { type: "user", id: "usr_1", name: "Anna", role: "editor", permissions: ["knowledge:write"], tenantId: "ten_1", brand: {} } : { items: [] };
    return { ok: true, status: 200, json: async () => body, text: async () => JSON.stringify(body) };
  };
  // @ts-expect-error plain browser module without types
  const auth = await import("../static/admin/lib/auth.js");
  await auth.signedIn();
  // @ts-expect-error plain browser module without types
  ({ statusText, whenText, stateOf, inputOf, outsideHoursBanner, nextRange, typedTime } = await import("../static/admin/views/hours.js"));
  // @ts-expect-error plain browser module without types
  pages = await import("../static/admin/lib/pages.js");
});

const ROME = "Europe/Rome";
// Monday 14 December 2026, 11:00 in Rome.
const NOW = new Date("2026-12-14T10:00:00Z");
const schedule = {
  timeZone: ROME,
  weekly: { mon: [{ from: "09:00", to: "13:00" }, { from: "14:00", to: "24:00" }], tue: [{ from: "00:00", to: "12:00" }], wed: [], thu: [], fri: [], sat: [], sun: [] },
  exceptions: [{ date: "2026-12-25", yearly: true, ranges: [], note: "Natale" }],
  outsideHours: "message",
  message: null,
  messages: { en: "Back soon." },
};

describe("console: operator hours in words", () => {
  it("says the saved state in the schedule's time zone, not the browser's", () => {
    // No schedule: the page says it with the choice «At any time», not with a second line.
    expect(statusText(null, "UTC", NOW)).toBeNull();
    // Closing later today: the time only (17:30 in Rome is 16:30 UTC).
    expect(statusText({ open: true, opensAt: null, closesAt: "2026-12-14T16:30:00Z" }, ROME, NOW)).toBe("Now: someone from the team is available until 17:30.");
    // Closing on another day: the day too.
    expect(statusText({ open: true, opensAt: null, closesAt: "2026-12-15T11:00:00Z" }, ROME, NOW)).toBe("Now: someone from the team is available. Next closing: tomorrow at 12:00.");
    expect(statusText({ open: true, opensAt: null, closesAt: null }, ROME, NOW)).toBe("Now: someone from the team is available.");
    expect(statusText({ open: false, opensAt: "2026-12-14T13:00:00Z", closesAt: null }, ROME, NOW)).toBe("Now: outside hours. Next opening: today at 14:00.");
    expect(statusText({ open: false, opensAt: null, closesAt: null }, ROME, NOW)).toBe("Now: outside hours, with no opening in the next 400 days.");
  });

  it("within the hours, says what visitors are told when nobody who answers is online and available (1.0.55)", () => {
    const open = { open: true, opensAt: null, closesAt: "2026-12-14T16:30:00Z" };
    const nobody = { open: false, opensAt: null, closesAt: null };
    expect(statusText(open, ROME, NOW, nobody)).toBe("Now: within the hours, but no operator is online and available: visitors read that nobody is available right now.");
    expect(statusText(open, ROME, NOW, open)).toBe("Now: someone from the team is available until 17:30.");
    // Outside the hours, the hours say it.
    expect(statusText({ open: false, opensAt: "2026-12-14T13:00:00Z", closesAt: null }, ROME, NOW, nobody)).toBe("Now: outside hours. Next opening: today at 14:00.");
  });

  it("names today and tomorrow by the schedule's calendar, and later days by their date", () => {
    // 23:30 UTC on Monday is already Tuesday 00:30 in Rome.
    expect(whenText("2026-12-14T23:30:00Z", ROME, NOW)).toBe("tomorrow at 00:30");
    expect(whenText("2026-12-14T23:30:00Z", "UTC", NOW)).toBe("today at 23:30");
    const later = whenText("2026-12-21T08:00:00Z", ROME, NOW);
    expect(later).toMatch(/Monday/);
    expect(later).toMatch(/21/);
    expect(later).toMatch(/at 09:00$/);
  });
});

describe("console: the form's state and the API", () => {
  it("starts a new schedule on weekdays 9:00–17:00, closed at the weekend", () => {
    const s = stateOf(null);
    expect(s.always).toBe(true);
    expect(s.weekly.mon).toEqual([{ from: "09:00", to: "17:00" }]);
    expect(s.weekly.fri).toEqual([{ from: "09:00", to: "17:00" }]);
    expect(s.weekly.sat).toEqual([]);
    expect(s.timeZone).toMatch(/^[A-Z]/);
    expect(inputOf(s)).toEqual({ hours: null });
  });

  it("gives back what it read: midnight as 24:00, notes, the mode and the versions in other languages", () => {
    const s = stateOf(schedule);
    expect(s.always).toBe(false);
    // A time field stops at 23:59: midnight shows as 00:00.
    expect(s.weekly.mon[1]).toEqual({ from: "14:00", to: "00:00" });
    expect(s.weekly.tue[0]).toEqual({ from: "00:00", to: "12:00" });
    expect(inputOf(s)).toEqual({ hours: schedule });
  });

  it("sends an empty note and an empty message as none, and the time zone trimmed", () => {
    const s = stateOf({ ...schedule, outsideHours: "contact", message: "Uffici chiusi." });
    (s as Record<string, unknown>).timeZone = " Europe/Rome ";
    (s as Record<string, unknown>).message = "   ";
    (s.exceptions as { note: string }[])[0]!.note = " ";
    const out = inputOf(s).hours!;
    expect(out.timeZone).toBe(ROME);
    expect(out.message).toBeNull();
    expect(out.outsideHours).toBe("contact");
    expect((out.exceptions as { note: unknown }[])[0]!.note).toBeNull();
  });
});

describe("console: a day's ranges", () => {
  it("proposes the next free hours for a new range, never one without its times", () => {
    expect(nextRange([])).toEqual({ range: { from: "09:00", to: "13:00" } });
    expect(nextRange([{ from: "08:30", to: "12:45" }])).toEqual({ range: { from: "14:00", to: "17:00" } });
    expect(nextRange([{ from: "09:00", to: "17:00" }])).toEqual({ range: { from: "17:00", to: "19:00" } });
    // From the latest end, whatever the order; up to midnight (00:00 in the form's state).
    expect(nextRange([{ from: "18:00", to: "23:10" }, { from: "09:00", to: "13:00" }])).toEqual({ range: { from: "23:10", to: "00:00" } });
    // A day that ends at 24:00: the morning or the afternoon if free, else the two hours before the first free time.
    expect(nextRange([{ from: "22:00", to: "00:00" }])).toEqual({ range: { from: "09:00", to: "13:00" } });
    expect(nextRange([{ from: "08:00", to: "12:00" }, { from: "18:00", to: "00:00" }])).toEqual({ range: { from: "14:00", to: "17:00" } });
    expect(nextRange([{ from: "08:50", to: "13:00" }, { from: "14:00", to: "00:00" }])).toEqual({ range: { from: "06:50", to: "08:50" } });
    expect(nextRange([{ from: "00:00", to: "08:00" }, { from: "08:10", to: "00:00" }])).toEqual({ room: false });
    expect(nextRange([{ from: "00:00", to: "00:00" }])).toEqual({ room: false });
    expect(nextRange([{ from: "09:00", to: "13:00" }, { from: "", to: "" }])).toEqual({ incomplete: 1 });
  });

  it("reads a time typed to the minute as people write it, an end up to 24:00", () => {
    expect(typedTime("8:55")).toBe("08:55");
    expect(typedTime(" 08.55 ")).toBe("08:55");
    expect(typedTime("0855")).toBe("08:55");
    expect(typedTime("17")).toBe("17:00");
    expect(typedTime("23:59")).toBe("23:59");
    expect(typedTime("24:00")).toBeNull();
    expect(typedTime("24:00", true)).toBe("00:00");
    expect(typedTime("24:01", true)).toBeNull();
    for (const wrong of ["", "25:00", "12:60", "8:5", "noon", "12:30:00"]) expect(typedTime(wrong, true)).toBeNull();
  });
});

describe("console: the Inbox outside hours", () => {
  const closed = { open: false, opensAt: "2026-12-15T08:00:00Z", closesAt: null };

  it("shows nothing while open, without hours or without an answer", () => {
    expect(outsideHoursBanner(null, NOW)).toBeNull();
    expect(outsideHoursBanner({ hours: null, status: null }, NOW)).toBeNull();
    expect(outsideHoursBanner({ hours: schedule, status: { open: true, opensAt: null, closesAt: "2026-12-14T16:30:00Z" } }, NOW)).toBeNull();
  });

  it("says when requests will be answered, or that none comes in, by the mode", () => {
    expect(outsideHoursBanner({ hours: schedule, status: closed }, NOW)?.textContent).toBe(
      "Outside operator hours. Requests received now will be answered from tomorrow at 09:00. Operator hours",
    );
    expect(outsideHoursBanner({ hours: { ...schedule, outsideHours: "contact" }, status: closed }, NOW)?.textContent).toBe(
      "Outside operator hours, next opening tomorrow at 09:00. Whoever asks for a person now gets the contacts, and no request comes in here. Operator hours",
    );
    expect(outsideHoursBanner({ hours: schedule, status: { open: false, opensAt: null, closesAt: null } }, NOW)?.textContent).toMatch(/^Outside operator hours. Requests received now wait here/);
  });

  it("says it in a line above the list, with the whole of it in its tip", () => {
    const never = { open: false, opensAt: null, closesAt: null };
    const line = (outsideHours: string, status: object) => outsideHoursBanner({ hours: { ...schedule, outsideHours }, status } as View, NOW, { short: true });
    expect(line("message", closed)?.textContent).toBe("Outside hours. Requests are answered from tomorrow at 09:00. Opening hours");
    expect(line("message", never)?.textContent).toBe("Outside hours. Requests wait here. Opening hours");
    expect(line("contact", closed)?.textContent).toBe("Outside hours. No new requests until tomorrow at 09:00. Opening hours");
    expect(line("contact", never)?.textContent).toBe("Outside hours. No new requests come in here. Opening hours");
    expect(line("message", { ...closed, open: true })).toBeNull();
    expect(line("contact", closed)?.getAttribute("title")).toBe("Outside operator hours, next opening tomorrow at 09:00. Whoever asks for a person now gets the contacts, and no request comes in here.");
  });
});

describe("console: the page in the menu", () => {
  it("comes right after the Inbox, for whoever may read the configuration", () => {
    const activity = pages.GROUPS().find(([, ids]) => ids.includes("inbox"))![1];
    expect(activity.slice(0, 2)).toEqual(["inbox", "hours"]);
    expect(pages.VIEWS.hours!.perm).toBe("config:read");
  });
});
