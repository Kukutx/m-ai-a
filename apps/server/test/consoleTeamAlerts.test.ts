/**
 * Console, groups (1.0.55): a request's group history shows also after its group is deleted, and the tab's own alert for
 * a new request follows the server's (`alertMe`); a request moved to another group is new to that group's people. The
 * console modules run on a small stand-in for the browser's DOM, in English.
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
  constructor(tag: string) {
    this.tagName = tag.toUpperCase();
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

type Waiting = { id: string; team?: { id: string; name: string } | null; alertMe?: boolean };
type Shared = { ids: string[]; keys?: string[] } | null;
let showsTeam: (state: { team?: unknown; hasTeamHistory?: boolean } | null, teams?: number) => boolean;
let requestKey: (c: Waiting) => string;
let freshRequests: (items: Waiting[], prev: Shared) => Waiting[];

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
  ({ showsTeam } = await import("../static/admin/views/inbox.js"));
  // @ts-expect-error plain browser module without types
  ({ requestKey, freshRequests } = await import("../static/admin/lib/waiting.js"));
});

describe("console: a request's group", () => {
  it("shows its group and history with groups, in one, or once it had one (its group deleted since)", () => {
    expect(showsTeam({}, 0)).toBe(false);
    expect(showsTeam({}, 2)).toBe(true);
    expect(showsTeam({ team: { id: "team_1", name: "Tributi" } }, 0)).toBe(true);
    // Every group deleted: the request's moves stay readable.
    expect(showsTeam({ team: null, hasTeamHistory: true }, 0)).toBe(true);
  });
});

describe("console: the tab's alert for a new request", () => {
  const tributi = { id: "team_t", name: "Tributi" };
  const anagrafe = { id: "team_a", name: "Anagrafe" };

  it("tells only of requests the server alerts this person for; the count is not affected", () => {
    const items: Waiting[] = [
      { id: "conv_1", team: tributi, alertMe: true },
      { id: "conv_2", team: anagrafe, alertMe: false },
    ];
    expect(freshRequests(items, { ids: [], keys: [] }).map((c) => c.id)).toEqual(["conv_1"]);
  });

  it("a request moved to another group is new to that group's people; one seen in its group is not told again", () => {
    const before = [{ id: "conv_1", team: tributi, alertMe: false }];
    const prev = { ids: before.map((c) => c.id), keys: before.map(requestKey) };
    // Moved to Anagrafe, whose member reads the list: told once.
    const moved = [{ id: "conv_1", team: anagrafe, alertMe: true }];
    expect(freshRequests(moved, prev).map((c) => c.id)).toEqual(["conv_1"]);
    expect(freshRequests(moved, { ids: ["conv_1"], keys: moved.map(requestKey) })).toEqual([]);
    // An answer kept by a tab from before 1.0.55 (ids only): by id, as then.
    expect(freshRequests(moved, { ids: ["conv_1"] })).toEqual([]);
    expect(freshRequests([{ id: "conv_9", alertMe: true }], { ids: ["conv_1"] }).map((c) => c.id)).toEqual(["conv_9"]);
  });
});
