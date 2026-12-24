/**
 * Console: the Inbox after the review of 1.0.54. Channels with requests waiting are never out of sight and none moves
 * while someone works (the order is set when the Inbox opens); a reason that only repeats the title gives way; what
 * changed in an open conversation is said for a website's chat and a messaging channel alike. The console modules run
 * on a small stand-in for the browser's DOM, in English.
 */
import { beforeAll, describe, expect, it } from "vitest";

/** Just enough of a DOM element for the console's h() helper. */
class El {
  tagName: string;
  children: (El | string)[] = [];
  attrs: Record<string, string> = {};
  style: Record<string, unknown> = {};
  className = "";
  value = "";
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
  setAttribute(k: string, v: string) {
    this.attrs[k] = String(v);
  }
  getAttribute(k: string) {
    return this.attrs[k] ?? null;
  }
  addEventListener() {}
}

type Widget = { id: string; name: string };
let channelOrder: (widgets: Widget[], waitingBy?: Record<string, number>, before?: string[] | null) => string[];
let channelRail: (widgets: Widget[], waitingBy?: Record<string, number>, current?: string, few?: number, order?: string[], kept?: Set<string>) => { shown: Widget[]; hidden: Widget[] };
let repeats: (reason: string | null, title: string | null) => boolean;
let changedText: (latest: Record<string, unknown>, ended: string | false | null, before?: Record<string, unknown>) => string;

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
  g.location = { hash: "#/inbox", pathname: "/admin/", search: "" };
  g.history = { replaceState() {} };
  Object.defineProperty(globalThis, "navigator", { value: { languages: ["en"], language: "en" }, configurable: true });
  // @ts-expect-error plain browser module without types
  ({ channelOrder, channelRail } = await import("../static/admin/lib/sites.js"));
  // @ts-expect-error plain browser module without types
  ({ repeats, changedText } = await import("../static/admin/views/inbox.js"));
});

const channels = (n: number): Widget[] => Array.from({ length: n }, (_, i) => ({ id: `wgt_${String(i + 1).padStart(2, "0")}`, name: `Channel ${String(i + 1).padStart(2, "0")}` }));
const names = (list: Widget[]) => list.map((w) => w.name);

describe("console: the Inbox's channels during a session", () => {
  it("keeps the order set when the Inbox opened, whatever waits later; channels new since then go last, by name", () => {
    const all = channels(4);
    const first = channelOrder(all, { wgt_03: 2 });
    expect(first).toEqual(["wgt_03", "wgt_01", "wgt_02", "wgt_04"]);
    // Later, others wait and the third no longer does: nothing moves.
    expect(channelOrder(all, { wgt_04: 9, wgt_02: 1 }, first)).toEqual(first);
    // A channel made meanwhile, named to sort first: after the others all the same.
    const added = [{ id: "wgt_00", name: "Aaa new" }, ...all];
    expect(channelOrder(added, { wgt_00: 5 }, first)).toEqual([...first, "wgt_00"]);
  });

  it("never leaves out a channel with requests waiting: only idle ones are not in sight", () => {
    const all = channels(12);
    const order = channelOrder(all, {});
    // Set while nothing waited; now the eleventh has three waiting.
    expect(names(channelRail(all, { wgt_11: 3 }, "", 8, order).shown)).toEqual(["Channel 11"]);
    // Ten waiting of twelve: ten in sight, two idle not.
    const busy = Object.fromEntries(all.slice(0, 10).map((w) => [w.id, 1]));
    const many = channelRail(all, busy, "", 8, channelOrder(all, busy));
    expect(many.shown).toHaveLength(10);
    expect(names(many.hidden)).toEqual(["Channel 11", "Channel 12"]);
    // A channel deleted meanwhile drops out; the others keep their places.
    expect(names(channelRail(all.slice(1), busy, "", 8, order).shown)[0]).toBe("Channel 02");
  });

  it("keeps those that had requests waiting in their places, and adds the others after them", () => {
    const all = channels(12);
    const order = channelOrder(all, {});
    const kept = new Set(["wgt_07", "wgt_04"]);
    // The last request of the seventh was just taken: it stays, first as it was.
    expect(names(channelRail(all, { wgt_04: 1 }, "", 8, order, kept).shown)).toEqual(["Channel 07", "Channel 04"]);
    // One that starts waiting, and one chosen, go after them although their names come first.
    expect(names(channelRail(all, { wgt_04: 1, wgt_02: 1 }, "wgt_01", 8, order, kept).shown)).toEqual(["Channel 07", "Channel 04", "Channel 01", "Channel 02"]);
    // One deleted meanwhile drops out.
    expect(names(channelRail(all.filter((w) => w.id !== "wgt_07"), {}, "", 8, order, kept).shown)).toEqual(["Channel 04"]);
    // With few channels all are in sight, in the session's order.
    const few = channels(3);
    expect(names(channelRail(few, { wgt_03: 1 }, "", 8, channelOrder(few, {}), new Set(["wgt_03"])).shown)).toEqual(["Channel 01", "Channel 02", "Channel 03"]);
  });
});

describe("console: the Inbox's words", () => {
  it("treats a reason that is the title, or starts with it, as a repeat", () => {
    expect(repeats("Iscrizione tardiva", "Iscrizione tardiva")).toBe(true);
    expect(repeats("  iscrizione   TARDIVA ", "Iscrizione tardiva")).toBe(true);
    expect(repeats("Iscrizione tardiva al corso: dopo il 30 novembre?", "Iscrizione tardiva")).toBe(true);
    expect(repeats("Chiede se è possibile iscriversi dopo la scadenza", "Iscrizione tardiva")).toBe(false);
    expect(repeats("Iscrizione", "Iscrizione tardiva")).toBe(false);
    expect(repeats("Qualcosa", "")).toBe(false);
    expect(repeats(null, "Iscrizione tardiva")).toBe(false);
  });

  it("says what changed in an open conversation, a reply's way for a website's chat and for a messaging channel", () => {
    expect(changedText({ channel: null }, false)).toBe("This conversation changed meanwhile: someone took it over, handed it back or resolved it.");
    expect(changedText({ channel: null }, "Nobody joined in time")).toBe("The request ended meanwhile with nobody joining. A reply still reaches the person while their chat is open.");
    expect(changedText({ channel: { provider: "whatsapp" } }, "Nobody joined in time")).toBe("The request ended meanwhile with nobody joining. You can still reply on WhatsApp.");
    expect(changedText({ channel: { provider: "telegram" } }, "Nobody joined in time")).toBe("The request ended meanwhile with nobody joining. You can still reply on Telegram.");
  });

  it("names the colleague who changed the open conversation, and what became of it", () => {
    const waiting = { mode: "assistant", waitingSince: "2026-01-01T10:00:00.000Z" };
    const theirs = { mode: "human", assignee: { id: "adm_2", name: "Marco" } };
    expect(changedText(theirs, false, waiting)).toBe("Marco took the request over meanwhile.");
    // Two people go by the same name: the server sends the whole one.
    expect(changedText({ ...theirs, assignee: { id: "adm_2", name: "Marco", fullName: "Marco Neri" } }, false, waiting)).toBe("Marco N. took the request over meanwhile.");
    expect(changedText(theirs, false, { mode: "human", assignee: { id: "adm_3", name: "Giulia" } })).toBe("The request is now in the charge of Marco.");
    expect(changedText(waiting, false, theirs)).toBe("The request is waiting again: nobody is in charge of it.");
    // Resolved by somebody on the team did not end with nobody joining.
    const resolved = { mode: "assistant", channel: null, handoffEnded: "resolved", handoffResolvedBy: "Marco" };
    expect(changedText(resolved, "Resolved by Marco: today", theirs)).toBe("Marco resolved the request meanwhile.");
    expect(changedText({ ...resolved, handoffResolvedBy: null }, "Resolved request", theirs)).toBe("The request was resolved meanwhile.");
  });
});
