// @vitest-environment happy-dom
// Where the settings keep conversations, each is kept on its own (1.0.55 with the close question, features.keepAsk;
// always since 1.0.56): the client starts each new conversation under a new anonymous id, keeping the visitor's own
// choices; never while a request for a person is followed in the tab. The record of conversations asked about holds each
// one once, and nothing while the question is off.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Client } from "../src/client.js";

const KEY = (name: string) => `m-ai-a:wgt_1:${name}`;
const ASK = { storage: "session", keep: true, keepDays: 7, keepAsk: true };
const OLD = "2025-11-20T10:39:00.000Z";

let anonIds: (string | undefined)[] = [];
/** The session each anonymous start named as the one before it (previousSession). */
let prevs: (string | undefined)[] = [];
let n = 0;
/** The anonymous ids the server closed to a conversation (close-identity); close-identity waits for closeGate. */
let closed: Record<string, string> = {};
let closeGate: Promise<void> | null = null;
/** The end close-identity gives (the server's days), else 7 days from now. */
let closeUntil: number | null = null;
/** The server refuses the page's sign-in token (expired, wrong secret): 401. */
let refuseUser = false;
/** The anonymous ids the server was asked to end (POST /v1/sessions/end), and those it ended at once. */
let told: string[] = [];
let ended: string[] = [];
/** The conversations a person was asked for in: their id ends later, closed to its one conversation (none, "", with more). */
let asked: string[] = [];
/** Who started each conversation (its anonymous id), and each read of one: the conversation and the id whose session read it. */
let owners: Record<string, string> = {};
let reads: { c: string; anon: string }[] = [];
/** The anonymous id of each request to start a conversation. */
let posts: string[] = [];

function stub(features: object) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const path = new URL(url).pathname;
      const body = init?.body ? (JSON.parse(String(init.body)) as { anonymousId?: string; userToken?: string; previousSession?: string }) : {};
      const json = (v: unknown, status = 200) => new Response(JSON.stringify(v), { status, headers: { "content-type": "application/json" } });
      const anon = String((init?.headers as Record<string, string> | undefined)?.authorization ?? "").replace("Bearer tok_", "");
      if (path.endsWith("/config")) return json({ widgetId: "wgt_1", theme: {}, features });
      if (path === "/v1/sessions") {
        if (body.userToken && refuseUser) return json({ error: { code: "unauthorized", message: "refused" } }, 401);
        if (body.userToken) return json({ token: "tok_user", expiresAt: new Date(Date.now() + 3600_000).toISOString(), subject: { id: "user:42", kind: "user", name: null } });
        anonIds.push(body.anonymousId);
        prevs.push(body.previousSession);
        return json({ token: `tok_${body.anonymousId}`, expiresAt: new Date(Date.now() + 3600_000).toISOString(), subject: { id: `anon:${body.anonymousId}`, kind: "anonymous", name: null }, closedTo: closed[body.anonymousId!] || null });
      }
      const close = /^\/v1\/conversations\/([^/]+)\/close-identity$/.exec(path);
      if (close) {
        if (closeGate) await closeGate;
        closed[anon] = close[1]!;
        return json({ conversationId: close[1], until: new Date(closeUntil ?? Date.now() + 7 * 86_400_000).toISOString() });
      }
      if (path === "/v1/sessions/end") {
        const own = Object.keys(owners).filter((x) => owners[x] === body.anonymousId);
        told.push(body.anonymousId!);
        if (own.some((x) => asked.includes(x))) {
          closed[body.anonymousId!] ??= own.length === 1 ? own[0]! : "";
          return json({ error: { code: "conflict", message: "asked", details: { reason: "request_waiting" } } }, 409);
        }
        ended.push(body.anonymousId!);
        return new Response(null, { status: 204 });
      }
      if (path === "/v1/conversations" && (init?.method ?? "GET") === "POST") posts.push(anon);
      if (path === "/v1/conversations" && (init?.method ?? "GET") === "GET")
        return json({ items: Object.keys(owners).filter((x) => owners[x] === anon && (!closed[anon] || closed[anon] === x)).map((id) => ({ id, title: "Orari", createdAt: OLD, updatedAt: OLD })), nextCursor: null });
      if (path === "/v1/conversations" && anon in closed) return json({ error: { code: "conflict", message: "closed", details: { reason: "identity_closed" } } }, 409);
      if (path === "/v1/conversations" && (init?.method ?? "GET") === "POST") {
        owners[`conv_${++n}`] = anon;
        return json({ id: `conv_${n}`, title: null, createdAt: OLD, updatedAt: OLD });
      }
      const one = /^\/v1\/conversations\/([^/]+)$/.exec(path);
      if (one && (init?.method ?? "GET") === "GET") {
        reads.push({ c: one[1]!, anon });
        // Another id's, or one this id is not closed to: not found.
        if (owners[one[1]!] !== anon || (closed[anon] && closed[anon] !== one[1])) return json({ error: { code: "not_found", message: "no" } }, 404);
        return json({ id: one[1], title: "Orari", createdAt: OLD, updatedAt: OLD });
      }
      return new Response("{}", { status: 404 });
    }),
  );
}

async function client(features: object = ASK) {
  stub(features);
  const c = new Client("https://a.example", "wgt_1", "it");
  await c.config();
  return c;
}

beforeEach(() => {
  window.localStorage.clear();
  window.sessionStorage.clear();
  anonIds = [];
  prevs = [];
  n = 0;
  closed = {};
  closeGate = null;
  closeUntil = null;
  refuseUser = false;
  told = [];
  ended = [];
  asked = [];
  owners = {};
  reads = [];
  posts = [];
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("each conversation kept on its own (keepAsk)", () => {
  it("a new conversation starts under a new anonymous id; the language chosen, the privacy acknowledgement and what History lists no more stay, the rest of the earlier id goes", async () => {
    const c = await client();
    await c.createConversation();
    const first = c.get("anon");
    c.set("lang", "en");
    c.set("privacyAck", `v1,${Date.now()}`);
    c.set("hidden", JSON.stringify(["conv_0"]));
    c.set("shown", JSON.stringify(["conv_1"]));
    await c.createConversation();
    expect(anonIds).toHaveLength(2);
    expect(anonIds[1]).not.toBe(anonIds[0]);
    expect(c.get("anon")).not.toBe(first);
    expect(c.get("lang")).toBe("en");
    expect(c.get("privacyAck")).toMatch(/^v1,/);
    // The earlier id may come back (opened from History): what was deleted here is not listed with it.
    expect(c.get("hidden")).toBe(JSON.stringify(["conv_0"]));
    expect(c.get("shown")).toBeNull();
    // Written under the new id, not refused as another visitor's.
    c.set("hidden", JSON.stringify(["conv_1"]));
    expect(c.get("hidden")).toBe(JSON.stringify(["conv_1"]));
  });

  it("not while a request for a person is followed in this tab: its conversation stays reachable", async () => {
    const c = await client();
    await c.createConversation();
    c.set("handoff", JSON.stringify({ c: "conv_1", t: Date.now() }));
    await c.createConversation();
    expect(anonIds).toHaveLength(1);
    expect(sessionStorage.getItem(KEY("handoff"))).not.toBeNull();
  });

  it("nor after New conversation stopped following that request (the note gone): the id stays for the next one", async () => {
    const c = await client();
    await c.createConversation();
    c.set("handoff", JSON.stringify({ c: "conv_1", t: Date.now() }));
    c.set("handoff", null); // New conversation: the request is not followed in this tab any more
    await c.createConversation();
    expect(anonIds).toHaveLength(1);
  });

  it("Delete conversation on the next one under that id: hidden here and the server told, which ends the id later; it stays here, so the conversation the person answers stays reachable, and the next one starts under a new id", async () => {
    const c = await client();
    const first = await c.createConversation();
    c.set("conversation", first.id); // in use (the chat sets it)
    c.set("handoff", JSON.stringify({ c: first.id, t: Date.now() }));
    asked = [first.id];
    c.set("handoff", null); // New conversation: the note goes, the id stays
    const next = await c.createConversation();
    c.set("conversation", next.id);
    const anon = c.get("anon")!;
    expect(anonIds).toHaveLength(1);
    const { gone, ended: said } = c.forget(next.id);
    expect(gone).toBe(true);
    // Nothing to say: this device lists it no more.
    expect(said).toBeNull();
    expect(c.get("anon")).toBe(anon);
    expect(c.listed(next.id)).toBe(false);
    expect(c.listed(first.id)).toBe(true);
    await new Promise((r) => setTimeout(r, 20));
    expect([told, ended, closed]).toEqual([[anon], [], { [anon]: "" }]);
    // The next conversation: refused under that id, started under a new one; History still finds the first.
    const third = await c.createConversation();
    c.set("conversation", third.id);
    expect(posts.slice(-2)).toEqual([anon, c.get("anon")]);
    expect(owners[third.id]).not.toBe(anon);
    expect((await c.heldConversations()).map((x) => x.id)).toEqual([first.id]);
    // Opened again there, also after a page load: the one deleted is not listed with it.
    expect(c.takeUp(first.id)).toBe(true);
    const later = new Client("https://a.example", "wgt_1", "it");
    await later.config();
    expect((await later.listConversations()).items.map((x) => x.id)).toEqual([first.id, next.id]);
    expect([first.id, next.id].map((id) => later.listed(id))).toEqual([true, false]);
  });

  it("Delete on the conversation a person was asked in: its id and session go from the tab and the server ends it, also after a reload", async () => {
    for (const reload of [false, true]) {
      window.sessionStorage.clear();
      ended = [];
      const before = await client();
      const first = await before.createConversation();
      before.set("handoff", JSON.stringify({ c: first.id, t: Date.now() }));
      const c = reload ? new Client("https://a.example", "wgt_1", "it") : before;
      if (reload) await c.config();
      const anon = c.get("anon");
      expect(anon).not.toBeNull();
      const { gone, ended: said } = c.forget(first.id);
      expect(gone, `reload ${reload}`).toBe(true);
      expect(await said, `reload ${reload}`).toBe(true);
      expect(ended).toEqual([anon]);
      expect(c.get("anon")).toBeNull();
      expect(c.get("session")).toBeNull();
      expect(c.get("handoff")).toBeNull();
      expect(c.get("helped")).toBeNull();
    }
  });

  it("a page load after New conversation stopped following the request: Delete on the next one under that id hides it, the person's conversation stays reachable", async () => {
    const before = await client();
    const first = await before.createConversation();
    before.set("handoff", JSON.stringify({ c: first.id, t: Date.now() }));
    asked = [first.id];
    before.set("handoff", null); // New conversation: the note goes, the id stays
    const next = await before.createConversation();
    expect(anonIds).toHaveLength(1);
    // The next page of the site: a new client in the same tab.
    const c = new Client("https://a.example", "wgt_1", "it");
    await c.config();
    const anon = c.get("anon");
    // Another new conversation there shares the id too.
    await c.createConversation();
    expect(anonIds).toHaveLength(1);
    const { gone, ended: said } = c.forget(next.id);
    expect(gone).toBe(true);
    expect(said).toBeNull();
    expect(c.get("anon")).toBe(anon);
    expect(c.listed(first.id)).toBe(true);
    await new Promise((r) => setTimeout(r, 20));
    expect([told, ended]).toEqual([[anon], []]);
  });

  it("after Delete or No, the next id's start names no session of the id given up", async () => {
    const c = await client();
    const first = await c.createConversation();
    expect(await c.forget(first.id).ended).toBe(true);
    await c.createConversation();
    expect(anonIds).toHaveLength(2);
    expect(prevs).toEqual([undefined, undefined]);
  });

  it("the question off: the same; keeping off: one id for the tab", async () => {
    const c = await client({ storage: "session", keep: true, keepDays: 7 });
    await c.createConversation();
    await c.createConversation();
    expect(anonIds).toHaveLength(2);
    expect(anonIds[1]).not.toBe(anonIds[0]);
    // The visitor is still counted once.
    expect(prevs).toEqual([undefined, `tok_${anonIds[0]}`]);
    window.sessionStorage.clear();
    anonIds = [];
    const off = await client({ storage: "session", keepAsk: true });
    await off.createConversation();
    await off.createConversation();
    expect(anonIds).toHaveLength(1);
  });

  it("the record of conversations asked about holds each one once, the latest last", async () => {
    const c = await client();
    for (const id of ["conv_a", "conv_b", "conv_a", "conv_c"]) c.asked(id);
    expect(JSON.parse(sessionStorage.getItem(KEY("asked"))!)).toEqual(["conv_b", "conv_a", "conv_c"]);
  });

  it("the question off: nothing is written about it", async () => {
    const c = await client({ storage: "session", keep: true, keepDays: 7 });
    c.asked("conv_a");
    expect(sessionStorage.getItem(KEY("asked"))).toBeNull();
  });
});

describe("each conversation on its own whatever the page's sign-in gives (the session decides, 1.0.55)", () => {
  const kept = () => JSON.parse(localStorage.getItem(KEY("kept")) ?? "[]") as { c: string; a: string; v?: number }[];

  it("a sign-in provider that gives nobody (null), set after a conversation was kept: the next one starts under a new id", async () => {
    const c = await client();
    const a = await c.createConversation();
    expect(await c.keep(a.id)).not.toBeNull();
    expect(kept()).toMatchObject([{ c: a.id, v: 2 }]);
    c.setTokenProvider(async () => null);
    await c.createConversation();
    expect(anonIds).toHaveLength(2);
    expect(anonIds[1]).not.toBe(anonIds[0]);
  });

  it("a sign-in provider that fails (the visitor goes on anonymously): the next one starts under a new id", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const c = await client();
    await c.createConversation();
    c.setTokenProvider(async () => {
      throw new Error("down");
    });
    await c.createConversation();
    expect(anonIds).toHaveLength(2);
    expect(anonIds[1]).not.toBe(anonIds[0]);
    warn.mockRestore();
  });

  it("a sign-in token the server refuses (the visitor goes on anonymously, apart): one id per conversation, and Delete leaves nothing of it and ends it", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    refuseUser = true;
    const c = await client();
    c.setTokenProvider(async () => "refused-token");
    await c.createConversation();
    expect(c.get("who")?.[0]).toBe("r");
    const b = await c.createConversation();
    expect(anonIds).toHaveLength(2);
    expect(anonIds[1]).not.toBe(anonIds[0]);
    const { gone, ended: told } = c.forget(b.id);
    expect(gone).toBe(true);
    for (const k of ["anon", "session", "who"]) expect(c.get(k), k).toBeNull();
    expect(await told).toBe(true);
    expect(ended).toEqual([anonIds[1]]);
    warn.mockRestore();
  });

  it("a provider from the start that gives nobody: still one id per conversation", async () => {
    stub(ASK);
    const c = new Client("https://a.example", "wgt_1", "it");
    c.setTokenProvider(async () => undefined as unknown as null);
    await c.config();
    await c.createConversation();
    await c.createConversation();
    expect(anonIds).toHaveLength(2);
    expect(anonIds[1]).not.toBe(anonIds[0]);
  });

  it("a signed-in user: one session, no id of their own per conversation, nothing closed", async () => {
    const c = await client();
    c.setTokenProvider(async () => "user-token");
    await c.createConversation();
    await c.createConversation();
    expect(anonIds).toHaveLength(0);
    expect(c.isolated).toBe(false);
    expect(Object.keys(closed)).toEqual([]);
  });

  it("the server holds the id closed (a page that kept the old way): the new conversation starts under a new id all the same", async () => {
    const c = await client({ storage: "session", keep: true, keepDays: 7 });
    await c.createConversation();
    closed[anonIds[0]!] = "conv_1";
    const b = await c.createConversation();
    expect(b.id).toBe("conv_2");
    expect(anonIds).toHaveLength(2);
    expect(anonIds[1]).not.toBe(anonIds[0]);
  });

  it("keep: written only while the choice stands when the server answers, and for the same visitor", async () => {
    const c = await client();
    const a = await c.createConversation();
    let release!: () => void;
    closeGate = new Promise<void>((r) => (release = r));
    let stands = true;
    const pending = c.keep(a.id, () => stands);
    stands = false;
    release();
    expect(await pending).toBeNull();
    expect(localStorage.getItem(KEY("kept"))).toBeNull();

    // Another visitor meanwhile (signed in): nothing written either.
    const b = await c.createConversation();
    closeGate = new Promise<void>((r) => (release = r));
    const later = c.keep(b.id);
    await new Promise((r) => setTimeout(r, 10));
    c.setTokenProvider(async () => "user-token");
    release();
    expect(await later).toBeNull();
    expect(localStorage.getItem(KEY("kept"))).toBeNull();
  });

  it("a visitor's own conversations are read past the browser's cache; the public settings are not", async () => {
    const c = await client();
    await c.createConversation();
    await c.listConversations();
    const calls = (fetch as unknown as { mock: { calls: [string, RequestInit?][] } }).mock.calls;
    const cacheOf = (p: string) => calls.filter(([u]) => new URL(u).pathname === p).map(([, i]) => i?.cache);
    expect(cacheOf("/v1/conversations")).toEqual(["no-store", "no-store"]);
    expect(cacheOf("/v1/widgets/wgt_1/config")).not.toContain("no-store");
  });

  it("keep: until the server's end where it is sooner (the days as the server read them)", async () => {
    const c = await client();
    const a = await c.createConversation();
    closeUntil = Date.now() + 2 * 86_400_000;
    expect(await c.keep(a.id)).toBe(closeUntil);
  });

  it("keep: refused by the server, nothing written", async () => {
    const c = await client();
    const a = await c.createConversation();
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ error: { code: "conflict", message: "others", details: { reason: "other_conversations" } } }), { status: 409, headers: { "content-type": "application/json" } })));
    expect(await c.keep(a.id)).toBeNull();
    expect(localStorage.getItem(KEY("kept"))).toBeNull();
  });
});

describe("a kept conversation in which a person was asked for, then New conversation (1.0.55)", () => {
  it("History lists it, read with its own id's session; opened, its id is the tab's and the new one is put aside, still listed", async () => {
    const c = await client();
    const a = await c.createConversation();
    const kept = c.get("anon")!;
    expect(await c.keep(a.id)).not.toBeNull();
    // A request for a person in it, followed in this tab; then New conversation: refused under the kept id, started under a new one.
    c.set("handoff", JSON.stringify({ c: a.id, t: Date.now() }));
    posts = [];
    const b = await c.createConversation();
    c.set("conversation", b.id); // in use (the chat sets it)
    const next = c.get("anon")!;
    expect(next).not.toBe(kept);
    // Started under the new id at once: the kept id, closed to its conversation, is not asked to start another.
    expect(posts).toEqual([next]);
    expect(owners[b.id]).toBe(next);
    expect(c.isHeld(a.id)).toBe(true);
    expect((await c.heldConversations()).map((x) => x.id)).toEqual([a.id]);
    expect(reads).toEqual([{ c: a.id, anon: kept }]);
    // Opened from History: the kept id is the tab's again; the new conversation is listed under its own id.
    expect(c.takeUp(a.id)).toBe(true);
    expect(c.get("anon")).toBe(kept);
    expect(c.get("conversation")).toBe(a.id);
    expect(c.isHeld(b.id)).toBe(true);
    reads = [];
    expect((await c.heldConversations()).map((x) => x.id)).toEqual([b.id]);
    expect(reads).toEqual([{ c: b.id, anon: next }]);
  });

  it("the question off: the same", async () => {
    const c = await client({ storage: "session", keep: true, keepDays: 7 });
    const a = await c.createConversation();
    const kept = c.get("anon")!;
    await c.keep(a.id);
    expect(closed).toEqual({ [kept]: a.id });
    expect(c.isHeld(a.id)).toBe(false); // the tab's own
    await c.createConversation();
    expect((await c.heldConversations()).map((x) => x.id)).toEqual([a.id]);
    expect(reads).toEqual([{ c: a.id, anon: kept }]);
  });
});

describe("the visitor counted once across the tab's ids (1.0.55)", () => {
  it("a new id of the same tab names the session of the one before it; the first names none", async () => {
    const c = await client();
    await c.createConversation();
    await c.createConversation();
    await c.createConversation();
    expect(anonIds).toHaveLength(3);
    expect(prevs).toEqual([undefined, `tok_${anonIds[0]}`, `tok_${anonIds[1]}`]);
  });

  it("not after a sign-in or sign-out (someone else), nor for a conversation reached under its own id (History)", async () => {
    const c = await client();
    const a = await c.createConversation();
    await c.keep(a.id);
    c.set("handoff", JSON.stringify({ c: a.id, t: Date.now() }));
    const b = await c.createConversation();
    // Deleted from the device: its id goes, the next start would name it; History opens the kept one instead.
    c.forget(b.id);
    expect(c.takeUp(a.id)).toBe(true);
    await c.canStart();
    expect(anonIds[anonIds.length - 1]).toBe(anonIds[0]);
    expect(prevs[prevs.length - 1]).toBeUndefined();
    c.setTokenProvider(async () => "user-token");
    await c.canStart();
    c.setTokenProvider(null);
    await c.createConversation();
    expect(prevs[prevs.length - 1]).toBeUndefined();
  });
});

describe("a sign-in provider that fails (1.0.55)", () => {
  it("a fixed line in the console, nothing of the error", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const c = await client();
    c.setTokenProvider(async () => {
      throw new Error("token for visitor@example.org expired");
    });
    await c.createConversation();
    const logged = JSON.stringify(warn.mock.calls.map((a) => a.map((x) => (x instanceof Error ? `${x.message} ${x.stack}` : String(x)))));
    expect(logged).toContain("identify_failed");
    expect(logged).not.toContain("visitor@example.org");
    warn.mockRestore();
  });
});
