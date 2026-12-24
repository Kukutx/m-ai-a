// @vitest-environment happy-dom
/**
 * The console's pages that keep up by themselves, as drawn (1.0.58): what Conversations does when more came than one page
 * of the server's answer holds, and what the Inbox asks and draws, with lib/live.js as it is. The inbox's stream
 * (waiting.js) and the server are stand-ins.
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

// Hundreds of rows, drawn: slow on a busy machine.
vi.setConfig({ testTimeout: 60_000 });

const listeners = new Set<(e: unknown, again?: boolean) => boolean>();
vi.mock("../static/admin/views/widgets.js", () => ({ widgets: () => {}, choice: () => null, disclosure: () => null, secretBox: () => null }));
vi.mock("../static/admin/lib/waiting.js", () => ({
  onInboxChange: (fn: (e: unknown, again?: boolean) => boolean) => (listeners.add(fn), () => void listeners.delete(fn)),
  lastInboxChange: () => 0,
  inboxLive: () => true,
  // The menu's number, asked by itself when the page lends no list.
  countSince: async (_since: number, lent: unknown) => void (lent || (await fetch("/v1/admin/conversations?number=1"))),
  checkWaitingNow() {},
  showWith() {},
  alertSettings: () => ({}),
  saveAlertSettings() {},
  chime() {},
  watchWaiting() {},
  stopWaiting() {},
  requestKey: () => "",
  freshRequests: () => [],
}));

const T = Date.UTC(2026, 11, 23, 9);
const at = (n: number) => new Date(T + n * 1000).toISOString();
const conv = (n: number, more: object = {}) => ({ id: `conv_${n}`, title: `C${n}`, widgetId: "w", assistantId: "a", subjectId: `s${n}`, subjectKind: "anonymous", mode: "assistant", messageCount: 2, createdAt: at(n), updatedAt: at(n), ...more });
type Conv = ReturnType<typeof conv> & { waitingSince?: string };
const upTo = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => conv(from + i));

const server = {
  all: [] as Conv[],
  /** How long an answer takes, the requests on their way and the most there were at once, and what was asked. */
  takes: 0,
  busy: 0,
  most: 0,
  asked: [] as string[],
  /** The open request's own streams. */
  streams: [] as { open: boolean }[],
  /** No place for a stream. */
  full: false,
};
const reply = (body: unknown) => ({ ok: true, status: 200, headers: new Headers(), json: async () => body, text: async () => JSON.stringify(body) });
const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms);
/** What the stream says. */
const change = (conversationId: string) => listeners.forEach((fn) => fn({ conversationId, request: true }));
/** The tab is looked at again. */
const lookedAt = () => listeners.forEach((fn) => fn(null, true));
let seen = "visible";
const see = (state: "visible" | "hidden") => ((seen = state), document.dispatchEvent(new Event("visibilitychange")));

let auth: any;
let conversations: (main: HTMLElement) => Promise<void>;
let inbox: (main: HTMLElement) => Promise<void>;
let livePart: (el: HTMLElement, options?: { hold?: boolean }) => { el: HTMLElement; put: (next: HTMLElement) => void };
beforeAll(async () => {
  localStorage.setItem("m-ai-a-admin-lang", "en");
  sessionStorage.setItem("m-ai-a-admin-key", "ga_cs_test");
  Object.defineProperty(document, "visibilityState", { get: () => seen, configurable: true });
  (globalThis as any).fetch = async (url: string, init: { signal?: AbortSignal } = {}) => {
    const u = new URL(String(url), "https://console.example");
    const path = u.pathname.replace("/v1/admin", "");
    if (path === "/me") return reply({ type: "user", id: "usr_1", name: "Anna", role: "owner", permissions: ["conversations:read", "conversations:reply", "conversations:export"], tenantId: "ten_1", brand: {}, teams: { count: 2, mine: [{ id: "team_1", name: "One" }] } });
    if (path.endsWith("/events")) {
      if (server.full) return { ok: false, status: 503, headers: new Headers(), body: null, json: async () => ({}), text: async () => "" };
      const stream = { open: true };
      server.streams.push(stream);
      init.signal?.addEventListener("abort", () => (stream.open = false));
      return { ok: true, status: 200, headers: new Headers(), body: new ReadableStream({ start: (c) => c.enqueue(new TextEncoder().encode(": ready\nid: p1\n\n")), cancel: () => void (stream.open = false) }) };
    }
    server.asked.push(path + u.search);
    server.most = Math.max(server.most, ++server.busy);
    if (server.takes) await new Promise((r) => setTimeout(r, server.takes));
    server.busy--;
    if (path === "/conversations/counts") return reply({ waiting: server.all.length, unanswered: 0, active: 0, mine: 0, resolved: 0, waitingBySite: {}, staleHours: 24 });
    if (path === "/conversations") {
      const waiting = u.searchParams.get("handoff") === "waiting";
      // A cursor is a place in the list, as the server's: it holds also when the row that ended the page is gone or has moved.
      const place = (x: Conv) => (waiting ? Date.parse(x.waitingSince!) : -Date.parse(x.updatedAt));
      const sorted = [...server.all].sort((a, b) => place(a) - place(b));
      const cursor = u.searchParams.get("cursor");
      const from = cursor ? sorted.filter((x) => place(x) <= Number(cursor)).length : 0;
      const items = sorted.slice(from, from + Number(u.searchParams.get("limit") ?? 50));
      return reply({ items, nextCursor: from + items.length < sorted.length ? String(place(items.at(-1)!)) : null });
    }
    if (/^\/conversations\/[^/]+$/.test(path)) return reply(server.all.find((c) => path.endsWith(c.id)));
    if (path.endsWith("/messages") || path.endsWith("/runs")) return reply({ items: [], nextCursor: null });
    return reply([]);
  };
  // @ts-expect-error plain browser module without types
  auth = await import("../static/admin/lib/auth.js");
  await auth.signedIn();
  // @ts-expect-error plain browser module without types
  ({ conversations } = await import("../static/admin/views/conversations.js"));
  // @ts-expect-error plain browser module without types
  ({ inbox } = await import("../static/admin/views/inbox.js"));
  // @ts-expect-error plain browser module without types
  ({ livePart } = await import("../static/admin/lib/live.js"));
}, 60_000);

let main: HTMLElement;
const realTimeout = setTimeout;
/** A page on the screen at `hash`, as admin.js puts it there. */
async function open(view: (main: HTMLElement) => Promise<void>, hash: string) {
  location.hash = hash;
  // The browser says so in its own time, not in the test's.
  await new Promise((r) => realTimeout(r, 20));
  const page = document.createElement("div");
  page.className = "page";
  page.innerHTML = '<div class="page-head"><h1>Page</h1></div>';
  main = document.createElement("div");
  page.append(main);
  document.body.replaceChildren(page);
  const drawn = view(main);
  await pass(3000);
  await drawn;
  Object.assign(server, { busy: 0, most: 0, asked: [] });
}
beforeEach(() => {
  vi.useFakeTimers({ now: T + 1e7 });
  Object.assign(server, { all: [], takes: 0, busy: 0, most: 0, asked: [], streams: [], full: false });
  listeners.clear();
  seen = "visible";
});
afterEach(async () => {
  document.body.replaceChildren();
  await pass(10);
  vi.useRealTimers();
});

describe("Conversations, when more came than one page of the list holds", () => {
  const rows = () => [...main.querySelectorAll("table .cell-btn")].map((b) => Number(b.textContent!.slice(1)));
  const button = (text: RegExp) => [...main.querySelectorAll("button")].find((b) => text.test(b.textContent!))!;
  /** Every «Load more», until there is none. */
  const loadAll = async () => {
    for (let i = 0; i < 30 && !button(/^Load more$/).hidden; i++) {
      button(/^Load more$/).click();
      await pass(20);
    }
  };
  /** The whole list, newest first: nothing missing, nothing twice. */
  const whole = () => [...server.all].sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt)).map((c) => Number(c.title.slice(1)));

  for (const [came, asks] of [[30, 1], [80, 2], [249, 2], [300, 2]] as const)
    it(`${came} while nobody looked: none is missing, and it takes ${asks} at most`, async () => {
      server.all = upTo(1, 200);
      await open(conversations, "#/conversations");
      expect(rows()).toHaveLength(50);
      see("hidden");
      server.all.push(...upTo(201, 200 + came));
      await pass(5000);
      see("visible");
      lookedAt();
      await pass(1000);
      expect(server.asked).toHaveLength(asks);
      const shown = rows();
      expect(shown).toEqual(whole().slice(0, shown.length));
      await loadAll();
      expect(rows()).toEqual(whole());
    });

  it("one of the list that changed since, on that page, does not stand for the ones between", async () => {
    server.all = upTo(1, 200);
    await open(conversations, "#/conversations");
    server.all.push(...upTo(201, 300));
    server.all[179] = conv(180, { updatedAt: at(400) });
    lookedAt();
    await pass(3000);
    await loadAll();
    expect(rows()).toEqual(whole());
  });

  it("also in a list that was empty", async () => {
    await open(conversations, "#/conversations");
    expect(rows()).toEqual([]);
    server.all = upTo(1, 400);
    lookedAt();
    await pass(3000);
    expect(button(/^Load more$/).hidden).toBe(false);
    await loadAll();
    expect(rows()).toEqual(whole());
  });

  it("opened empty, has its search, filters and export with the first one that comes in by itself, and keeps them", async () => {
    await open(conversations, "#/conversations");
    // look.css hides the bar on a phone while it is marked so.
    // The export at the end of the title's row: in words, and as an icon where a phone shows that instead (look.css).
    const tools = () => [!main.querySelector(".cv-toolbar")!.classList.contains("none"), document.querySelectorAll(".page-head .head-acts .head-word button[aria-haspopup]").length];
    expect(tools()).toEqual([false, 0]);
    server.all = upTo(1, 4);
    lookedAt();
    await pass(3000);
    expect(rows()).toHaveLength(4);
    expect(tools()).toEqual([true, 1]);
    const button = document.querySelector(".page-head .head-acts button[aria-haspopup]");
    server.all = upTo(1, 5);
    lookedAt();
    await pass(3000);
    expect(rows()).toHaveLength(5);
    server.all = [];
    lookedAt();
    await pass(3000);
    expect(rows()).toEqual([]);
    expect(tools()).toEqual([true, 1]);
    // The same one all along: its menu may be open.
    expect(document.querySelector(".page-head .head-acts button[aria-haspopup]")).toBe(button);
  });

  for (const [what, gone] of [["the last row", 1], ["the last thirty", 30], ["all that are shown", 51]] as const)
    it(`«Load more» goes on when ${what} were deleted by somebody else, also after the list has kept up by itself`, async () => {
      server.all = upTo(1, 200);
      await open(conversations, "#/conversations");
      server.all.push(conv(201));
      lookedAt();
      await pass(3000);
      expect([rows().length, rows()[0], rows().at(-1)]).toEqual([51, 201, 151]);
      const lost = server.all.splice(150, gone).map((c) => Number(c.title.slice(1)));
      expect(lost[0]).toBe(151);
      server.asked = [];
      button(/^Load more$/).click();
      await pass(20);
      expect(server.asked.filter((a) => a.includes("cursor="))).toHaveLength(1);
      expect(rows().at(-1)).toBe(101);
      await loadAll();
      expect(rows().filter((n) => !lost.includes(n))).toEqual(whole());
    });

  it("«Load more» goes on from the end of what was read, not over what the list has already", async () => {
    server.all = upTo(1, 400);
    await open(conversations, "#/conversations");
    // Two readings that reach far below the last row shown.
    server.all.push(...upTo(401, 480));
    lookedAt();
    await pass(3000);
    expect(rows()).toEqual(whole().slice(0, 250));
    server.asked = [];
    button(/^Load more$/).click();
    await pass(20);
    expect(server.asked.filter((a) => a.includes("cursor="))).toHaveLength(1);
    expect(rows()).toEqual(whole().slice(0, 300));
  });

  it("leaves someone at a row where they are, and says that there are more than it counts", async () => {
    server.all = upTo(1, 200);
    await open(conversations, "#/conversations");
    const before = rows();
    main.querySelectorAll<HTMLElement>("table .cell-btn")[20]!.focus();
    server.all.push(...upTo(201, 600));
    lookedAt();
    await pass(3000);
    expect(rows()).toEqual(before);
    expect(button(/new conversations/).textContent).toContain("250+");
    button(/new conversations/).click();
    await pass(20);
    expect(rows()).toEqual(whole().slice(0, 250));
    await loadAll();
    expect(rows()).toEqual(whole());
  });

  it("«Load more» asked before the list started again goes on from its new end", async () => {
    server.all = upTo(1, 200);
    await open(conversations, "#/conversations");
    server.all.push(...upTo(201, 600));
    // Its answer comes when the list has started again already.
    server.takes = 700;
    button(/^Load more$/).click();
    server.takes = 100;
    lookedAt();
    await pass(500);
    expect(rows()).toEqual(whole().slice(0, 250));
    await pass(8000);
    server.takes = 0;
    await loadAll();
    expect(rows()).toEqual(whole());
  });
});

describe("a part drawn again in its place", () => {
  it("does not take a pressed link away, also when it waited for the pointer to go", async () => {
    const link = (text: string) => Object.assign(document.createElement("a"), { href: "#/inbox", textContent: text });
    const press = (type: string) => document.dispatchEvent(Object.assign(new Event(type), { pointerType: "mouse" }));
    const el = link("5");
    document.body.replaceChildren(el);
    let over = true;
    el.matches = () => over;
    const part = livePart(el, { hold: true });
    part.put(link("6"));
    await pass(600);
    // The pointer is somewhere else, and its button goes down.
    over = false;
    press("pointerdown");
    await pass(900);
    expect(document.body.textContent).toBe("5");
    press("pointerup");
    await pass(1100);
    expect(document.body.textContent).toBe("6");
  });
});

describe("the Inbox", () => {
  const waiting = (...ns: number[]) => ns.map((n) => conv(n, { waitingSince: at(n), handoffRequestedAt: at(n) })) as Conv[];
  const rows = () => [...main.querySelectorAll<HTMLElement>(".ib-item")].map((r) => `${r.dataset.id}${r.classList.contains("is-gone") ? " (pale)" : ""}`);

  it("changes no row under an open dialog, also one that waited for the hand to go", async () => {
    server.all = waiting(10, 20, 30, 40);
    await open(inbox, "#/inbox?tab=waiting&groups=all");
    const list = main.querySelector<HTMLElement>(".ib-list")!;
    let hand = true;
    const matches = list.matches.bind(list);
    list.matches = (q: string) => (q === ":hover" ? hand : matches(q));
    server.all = waiting(5, 20, 30, 40);
    change("conv_10");
    await pass(3000);
    const under = rows();
    expect(under).toEqual(["conv_10 (pale)", "conv_20", "conv_30", "conv_40"]);
    // «Resolve» pressed: its question opens, and the pointer leaves the rows for it.
    const dialog = document.createElement("dialog");
    dialog.setAttribute("open", "");
    document.body.append(dialog);
    hand = false;
    await pass(5000);
    expect(rows()).toEqual(under);
    dialog.remove();
    await pass(1000);
    expect(rows()).toEqual(["conv_5", "conv_20", "conv_30", "conv_40"]);
  });

  for (const [whose, hash, asks] of [["every request", "groups=all", 2], ["one's own groups", "team=mine", 4]] as const)
    it(`asks for one thing at a time by itself, with ${whose} shown`, async () => {
      server.all = waiting(10, 20, 30);
      await open(inbox, `#/inbox?tab=waiting&${hash}`);
      server.takes = 200;
      server.all = waiting(10, 20, 30, 40);
      change("conv_40");
      await pass(4000);
      expect(rows()).toContain("conv_40");
      expect(server.asked).toHaveLength(asks);
      expect(server.most).toBe(1);
    });

  it("lets go of the open request's stream in a tab nobody looks at for a minute, and follows and reads it again once seen", async () => {
    server.all = waiting(10, 20);
    await open(inbox, "#/inbox?tab=waiting&groups=all&c=conv_10");
    expect(server.streams.map((s) => s.open)).toEqual([true]);
    const reads = () => server.asked.filter((x) => x.startsWith("/conversations/conv_10/messages")).length;
    // Away for less than that: as before.
    see("hidden");
    await pass(50_000);
    see("visible");
    await pass(30_000);
    expect(server.streams.map((s) => s.open).filter(Boolean)).toHaveLength(1);
    see("hidden");
    await pass(61_000);
    expect(server.streams.some((s) => s.open)).toBe(false);
    const [n, opened] = [reads(), server.streams.length];
    await pass(10 * 60_000);
    expect(reads()).toBe(n);
    expect(server.streams).toHaveLength(opened);
    // Read at once also where the stream does not open yet.
    server.full = true;
    see("visible");
    await pass(100);
    expect(reads()).toBeGreaterThan(n);
    server.full = false;
    await pass(30_000);
    expect(server.streams.filter((s) => s.open)).toHaveLength(1);
  });
});
