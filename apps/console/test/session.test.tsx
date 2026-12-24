// @vitest-environment happy-dom
// The browser's session as the console's tabs live it (ADR 0008): a reload and a new tab find it, a sign-out reaches
// every tab, a tab learns that another person signed in before it reads or writes anything as them, and a tab inside a
// customer's console is on its support session alone. Each tab is its own copy of the console's modules, on one cookie.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { act, cleanup, render } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CONSOLE_HEADER as SERVER_HEADER, CONSOLE_KEEP_COOKIE_HEADER, CONSOLE_SESSION_HEADER } from "@m-ai-a/protocol";
import { browser, INSIDE, json, ME, refusal, SUPPORT, type Who } from "./browser";

type Api = typeof import("../src/session/api");
type Session = ReturnType<typeof import("../src/session/session")["useSession"]>;

const KEPT = "m-ai-a-support-session";
const KEPT_FROM = "m-ai-a-support-from";
const CHANNEL = "m-ai-a-console-session";
const KEEP = "X-M-AI-A-Keep-Cookie";
const LEFT = "m-ai-a-console-left";
const settle = (ms = 20) => act(async () => await new Promise((r) => setTimeout(r, ms)));

/** Opens the console in a tab of its own, as a new tab or a reload does: nothing is left of any other tab's memory. `typed`: a form of its page holds text not saved. */
async function open(ownWay?: () => boolean, typed = false) {
  vi.resetModules();
  const api: Api = await import("../src/session/api");
  const { SessionProvider, useSession } = await import("../src/session/session");
  const { useUnsavedChanges } = await import("@m-ai-a/ui/components/unsaved-changes");
  const tab = { api, session: null as unknown as Session, close: () => undefined as void };
  function Read() {
    tab.session = useSession();
    useUnsavedChanges(typed);
    return null;
  }
  const view = render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <SessionProvider {...(ownWay ? { ownWay } : {})}>
        <Read />
      </SessionProvider>
    </QueryClientProvider>,
  );
  tab.close = () => view.unmount();
  await settle();
  return tab;
}
const signedInAs = (who: Who) => ({ status: "signed-in", me: ME[who] });
const lookedAt = async () => {
  await act(async () => void window.dispatchEvent(new Event("focus")));
  await settle();
};
/** The server answers `path` at once, and the answer reaches the tab only once let go. */
function onItsWay(path: string) {
  const server = globalThis.fetch;
  let arrive!: () => void;
  const until = new Promise<void>((r) => (arrive = r));
  let held = true;
  vi.stubGlobal("fetch", async (p: string, init?: RequestInit) => {
    const answer = await server(p, init);
    if (held && p === path) await until;
    return answer;
  });
  return async () => {
    held = false;
    arrive();
    await settle();
  };
}
/** Something in front of the server answers in its place at `path` (everywhere without one), until `gone()`. */
function inFrontOf(status: number, path?: string, body = "<h1>Not here</h1>") {
  const server = globalThis.fetch;
  let there = true;
  vi.stubGlobal("fetch", (p: string, init?: RequestInit) => (there && (path === undefined || p === path) ? Promise.resolve(new Response(body, { status })) : server(p, init)));
  return { gone: () => void (there = false) };
}
/** What another tab of this browser says. */
async function said(what: "in" | "out") {
  const bus = new BroadcastChannel(CHANNEL);
  bus.postMessage(what);
  await settle();
  bus.close();
}

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  sessionStorage.clear();
  localStorage.clear();
});

describe("a tab of the console", () => {
  it("names itself and its session with the server's own headers", async () => {
    const { CONSOLE_HEADER, KEEP_COOKIE_HEADER, SESSION_HEADER } = await import("../src/session/api");
    expect(CONSOLE_HEADER.toLowerCase()).toBe(SERVER_HEADER.toLowerCase());
    expect(KEEP_COOKIE_HEADER.toLowerCase()).toBe(CONSOLE_KEEP_COOKIE_HEADER.toLowerCase());
    expect(SESSION_HEADER.toLowerCase()).toBe(CONSOLE_SESSION_HEADER.toLowerCase());
  });

  it("is signed in after a reload and in a new tab, with nothing of the session in the page's reach", async () => {
    const b = browser();
    const { id } = b.signIn("A");
    const first = await open();
    expect(first.session.state).toEqual(signedInAs("A"));
    expect(b.calls.map((c) => [c.path, c.session])).toEqual([["/auth/console-session", undefined], ["/v1/admin/me", id]]);
    const second = await open();
    expect(second.session.state).toEqual(signedInAs("A"));
    expect(second.api.sessionId()).toBe(id);
    for (const c of b.calls) {
      expect(c.headers["X-M-AI-A-Console"]).toBe("1");
      expect(Object.keys(c.headers).map((h) => h.toLowerCase())).not.toContain("authorization");
    }
    expect([localStorage.length, sessionStorage.length, document.cookie]).toEqual([0, 0, ""]);
  });

  it("asks to sign in when nobody is, or where this server has no such session", async () => {
    browser();
    expect((await open()).session.state).toEqual({ status: "signed-out", ended: false });
    vi.stubGlobal("fetch", vi.fn(async () => refusal(404, "not_found")));
    expect((await open()).session.state).toEqual({ status: "signed-out", ended: false });
  });

  it.each([
    [200, "open"],
    [401, "open"],
    [403, "open"],
    // Of a host whose application is switched off: the server is away.
    [404, "busy"],
  ])("a page with %s in the place of who is signed in says nothing: the console could not be opened, and nobody is signed out", async (status, failed) => {
    const b = browser();
    b.signIn("A");
    const server = globalThis.fetch;
    let inFront = true;
    vi.stubGlobal("fetch", (path: string, init?: RequestInit) => (inFront ? Promise.resolve(new Response("<h1>Not here</h1>", { status })) : server(path, init)));
    const tab = await open();
    expect(tab.session.state).toEqual({ status: "loading", failed });
    inFront = false;
    await act(() => tab.session.retry());
    expect(tab.session.state).toEqual(signedInAs("A"));
  });

  it.each([401, 404, 503, 508])("a front's %s in JSON, while the server is off, is no sign-out either: the server has too much to do", async (status) => {
    const b = browser();
    b.signIn("A");
    const server = globalThis.fetch;
    const front = readFileSync(join(import.meta.dirname, "../../../deploy/unavailable/unavailable.json"), "utf8");
    let off = true;
    vi.stubGlobal("fetch", (path: string, init?: RequestInit) => (off ? Promise.resolve(new Response(front, { status, headers: { "content-type": "application/json" } })) : server(path, init)));
    const tab = await open();
    expect(tab.session.state).toEqual({ status: "loading", failed: "busy" });
    off = false;
    await act(() => tab.session.retry());
    expect(tab.session.state).toEqual(signedInAs("A"));
  });

  it("a page with 200 in the place of who the person is opens nothing, on a sign-in found and on one of now", async () => {
    const b = browser();
    const info = b.signIn("A");
    const front = inFrontOf(200, "/v1/admin/me");
    const tab = await open();
    expect(tab.session.state).toEqual({ status: "loading", failed: "open" });
    await act(() => expect(tab.session.signedIn(info)).rejects.toMatchObject({ status: 200 }));
    expect(tab.api.sessionId()).toBeNull();
    front.gone();
    await act(() => tab.session.retry());
    expect(tab.session.state).toEqual(signedInAs("A"));
    // The same person signed in again elsewhere: this tab goes on as it was until the server says who they are now.
    inFrontOf(200, "/v1/admin/me");
    b.signIn("A");
    await said("in");
    expect(tab.session.state).toEqual(signedInAs("A"));
  });

  it("says when it cannot know, and tries again", async () => {
    const b = browser();
    b.signIn("A");
    b.offline = true;
    const tab = await open();
    expect(tab.session.state).toEqual({ status: "loading", failed: "open" });
    b.offline = false;
    await act(() => tab.session.retry());
    expect(tab.session.state).toEqual(signedInAs("A"));

    vi.stubGlobal("fetch", vi.fn(async () => refusal(400, "cookie_ambiguous")));
    expect((await open()).session.state).toEqual({ status: "loading", failed: "two-sessions" });
  });

  it.each([
    ["503 who the browser's session is", "/auth/console-session", 503],
    ["429 who the browser's session is", "/auth/console-session", 429],
    ["503 who the person is", "/v1/admin/me", 503],
    ["502 who the person is", "/v1/admin/me", 502],
  ])("answered %s: it stays signed in, says that the server is busy, and opens the console once asked again", async (_, busyAt, status) => {
    const b = browser();
    const { id } = b.signIn("A");
    const server = globalThis.fetch;
    let busy = true;
    vi.stubGlobal("fetch", (path: string, init?: RequestInit) => (busy && path === busyAt ? Promise.resolve(json({}, status)) : server(path, init)));
    const tab = await open();
    expect(tab.session.state).toEqual({ status: "loading", failed: "busy" });
    expect([b.cookie?.id, b.paths().includes("POST /v1/admin/logout"), localStorage.length]).toEqual([id, false, 0]);
    busy = false;
    await act(() => tab.session.retry());
    expect(tab.session.state).toEqual(signedInAs("A"));
  });

  it("looks for nobody where the page signs in by itself (a set-password link)", async () => {
    const b = browser();
    b.signIn("A");
    const tab = await open(() => true);
    expect(tab.session.state).toEqual({ status: "signed-out", ended: false });
    await said("in");
    expect(b.calls).toEqual([]);
    expect(tab.session.state).toEqual({ status: "signed-out", ended: false });
  });
});

describe("two tabs of one browser", () => {
  it("signed out in the other tab while something is typed here: it stays under a sign-in, out of reach of anyone else, and is saved by whoever typed it", async () => {
    const writes: string[] = [];
    const b = browser((path, who, init) => (init?.method === "POST" ? (writes.push(who.id), json({ ok: true })) : null));
    b.signIn("A");
    const [one, two] = [await open(), await open(undefined, true)];
    const save = () => two.api.api("/v1/admin/assistants", { method: "POST", body: { name: "A's own" } });
    const stays = () => expect([two.session.state, two.api.sessionId()]).toEqual([{ ...signedInAs("A"), expired: true }, null]);
    await act(() => one.session.signOut());
    await settle();
    expect(one.session.state).toEqual({ status: "signed-out", ended: false });
    stays();
    // Someone else sits down and signs in, in the other tab: nothing of what is typed here is theirs.
    await act(() => one.session.signedIn(b.signIn("B")));
    await settle();
    stays();
    await act(() => expect(save()).rejects.toMatchObject({ status: 409 }));
    expect(writes).toEqual([]);
    stays();
    await act(() => two.session.signedIn(b.signIn("A")));
    expect(two.session.state).toEqual(signedInAs("A"));
    await act(() => expect(save()).resolves.toEqual({ ok: true }));
    expect(writes).toEqual([ME.A.id]);
  });

  it("signed out in the other tab once this one's session had ended: its pages go when nothing is typed, and stay covered when something is", async () => {
    for (const typed of [false, true]) {
      const b = browser();
      const { id } = b.signIn("A");
      const tab = await open(undefined, typed);
      b.over.add(id);
      await act(() => expect(tab.api.api("/v1/admin/assistants")).rejects.toMatchObject({ status: 401 }));
      await said("out");
      expect([typed, tab.session.state]).toEqual([typed, typed ? { ...signedInAs("A"), expired: true } : { status: "signed-out", ended: false }]);
      tab.close();
    }
  });

  it.each([
    ["typed in a dialog that is still open", "dialog", true, false, true],
    ["filled in there by the browser", "dialog", false, false, false],
    ["typed in a dialog closed since (saved, or left)", "dialog", true, true, false],
    ["typed in the page's own search", "search", true, false, false],
    ["(a file chosen, nothing typed) in a dialog that is still open", "dialog", "file", false, true],
  ])("signed out in the other tab with a text %s: covered only while somebody's typing would be lost", async (_, role, byHand, closed, stays) => {
    const b = browser();
    b.signIn("A");
    const tab = await open();
    const form = document.body.appendChild(document.createElement("div"));
    form.setAttribute("role", role);
    const field = form.appendChild(document.createElement(byHand === "file" ? "input" : "textarea"));
    if (byHand === "file") {
      field.setAttribute("type", "file");
      Object.defineProperty(field, "value", { value: "C:\\fakepath\\minutes.pdf" });
      field.dispatchEvent(new Event("change", { bubbles: true }));
    } else {
      if (byHand) field.dispatchEvent(new Event("beforeinput", { bubbles: true }));
      field.value = "What was agreed";
    }
    if (closed) form.remove();
    await said("out");
    expect(tab.session.state).toEqual(stays ? { ...signedInAs("A"), expired: true } : { status: "signed-out", ended: false });
    form.remove();
  });

  it("sign out together: the other tab leaves its pages at once, and asks nothing more for that person", async () => {
    const b = browser();
    b.signIn("A");
    const [one, two] = [await open(), await open()];
    await act(() => one.session.signOut());
    await settle();
    expect(b.paths().filter((p) => p === "POST /v1/admin/logout")).toHaveLength(1);
    for (const tab of [one, two]) {
      expect(tab.session.state).toEqual({ status: "signed-out", ended: false });
      expect(tab.api.sessionId()).toBeNull();
    }
    expect((await open()).session.state).toEqual({ status: "signed-out", ended: false });
  });

  it("sign in together: a tab on the sign-in goes on with who signed in in the other", async () => {
    const b = browser();
    const [one, two] = [await open(), await open()];
    await act(() => one.session.signedIn(b.signIn("A")));
    await settle();
    expect(two.session.state).toEqual(signedInAs("A"));
  });

  it("a sign-in shown stays as it is when the other tab's word leads to nobody, or to no answer", async () => {
    const b = browser();
    const tab = await open();
    await said("in");
    b.offline = true;
    await said("in");
    expect(b.calls).toHaveLength(3);
    expect(tab.session.state).toEqual({ status: "signed-out", ended: false });
  });

  it("without a word between them, a tab learns of the sign-out with its next request", async () => {
    vi.stubGlobal("BroadcastChannel", undefined);
    const b = browser();
    b.signIn("A");
    const [one, two] = [await open(), await open()];
    await act(() => one.session.signOut());
    await settle();
    expect(two.session.state).toEqual(signedInAs("A"));
    await act(() => expect(two.api.api("/v1/admin/assistants")).rejects.toMatchObject({ status: 401 }));
    expect(two.session.state).toEqual({ ...signedInAs("A"), expired: true });
  });

  it("someone else signed in in the other tab: what this one sends is never done as them, and it starts over with them", async () => {
    vi.stubGlobal("BroadcastChannel", undefined);
    const writes: string[] = [];
    const b = browser((path, who, init) => (init?.method === "POST" ? (writes.push(who.id), json({ ok: true })) : null));
    b.signIn("A");
    const [one, two] = [await open(), await open()];
    await act(() => one.session.signedIn(b.signIn("B")));
    let settled = false;
    void two.api.api("/v1/admin/assistants", { method: "POST", body: { name: "A's own" } }).finally(() => (settled = true));
    await settle();
    expect(writes).toEqual([]);
    expect(settled).toBe(false);
    expect(two.session.state).toEqual(signedInAs("B"));
    expect(two.api.sessionId()).toBe(b.cookie!.id);
  });

  it("someone else signed in in the other tab while something is typed here: it stays under a sign-in, every request is refused, and nothing is done as them", async () => {
    for (const told of [false, true]) {
      const writes: string[] = [];
      const b = browser((path, who, init) => (init?.method === "POST" ? (writes.push(who.id), json({ ok: true })) : null));
      b.signIn("A");
      const [one, two] = [await open(), await open(undefined, true)];
      const mine = two.api.sessionId();
      const stays = () => expect([told, two.session.state, two.api.sessionId()]).toEqual([told, { ...signedInAs("A"), expired: true }, null]);
      const save = () => two.api.api("/v1/admin/assistants", { method: "POST", body: { name: "A's own" } });
      const theirs = b.signIn("B");
      if (told) {
        await act(() => one.session.signedIn(theirs));
        await settle();
      } else {
        // Two at once: each is answered, so no form waits for ever.
        const refused = await act(() => Promise.allSettled([save(), two.api.api("/v1/admin/assistants")]));
        for (const r of refused) expect(r).toMatchObject({ status: "rejected", reason: { status: 401, code: "session_ended" } });
        expect(b.calls.filter((c) => c.path === "/v1/admin/assistants").map((c) => c.session)).toEqual([mine, mine]);
      }
      stays();
      // Told again, or for the first time: still whoever typed it, not the one who signed in.
      await said("in");
      stays();
      expect(writes).toEqual([]);

      // Whoever typed it signs in again here, and saves it.
      await act(() => two.session.signedIn(b.signIn("A")));
      expect(two.session.state).toEqual(signedInAs("A"));
      await act(() => expect(save()).resolves.toEqual({ ok: true }));
      expect(writes).toEqual([ME.A.id]);
      one.close();
      two.close();
    }
  });

  it("the same person signed in again in the other tab: this one goes on, its request sent once more and done once", async () => {
    vi.stubGlobal("BroadcastChannel", undefined);
    const writes: string[] = [];
    const b = browser((path, who, init) => (init?.method === "POST" ? (writes.push(who.id), json({ ok: true })) : null));
    b.signIn("A");
    const [one, two] = [await open(), await open()];
    await act(() => one.session.signedIn(b.signIn("A")));
    const before = b.calls.length;
    await act(() => expect(two.api.api("/v1/admin/assistants", { method: "POST", body: { name: "New" } })).resolves.toEqual({ ok: true }));
    expect(writes).toEqual([ME.A.id]);
    expect(b.calls.slice(before).filter((c) => c.path === "/v1/admin/assistants").map((c) => c.session)).toEqual(["ses_A1", "ses_A2"]);
    expect(two.session.state).toEqual(signedInAs("A"));
  });

  it("the session ended while something was typed, and the same person signed in again in the other tab: told of it, this one goes on at once", async () => {
    const b = browser(() => json({ ok: true }));
    const { id } = b.signIn("A");
    const [one, two] = [await open(), await open(undefined, true)];
    b.over.add(id);
    await act(() => expect(two.api.api("/v1/admin/assistants")).rejects.toMatchObject({ status: 401 }));
    expect([two.session.state, two.api.sessionId()]).toEqual([{ ...signedInAs("A"), expired: true }, null]);
    await act(() => one.session.signedIn(b.signIn("A")));
    await settle();
    expect([two.session.state, two.api.sessionId()]).toEqual([signedInAs("A"), "ses_A2"]);
  });

  it("an operator's tab knows its own person (the session says user, the page operator)", async () => {
    vi.stubGlobal("BroadcastChannel", undefined);
    const b = browser(() => json({ rows: [] }));
    b.signIn("O");
    const [one, two] = [await open(), await open()];
    await act(() => one.session.signedIn(b.signIn("O")));
    await act(() => expect(two.api.api("/v1/platform/tenants")).resolves.toEqual({ rows: [] }));
    expect(two.session.state).toEqual(signedInAs("O"));
  });

  it("the same person in another role starts over: the pages of the first role do not stay", async () => {
    vi.stubGlobal("BroadcastChannel", undefined);
    const b = browser(() => json({}));
    b.signIn("A");
    const tab = await open();
    const info = b.signIn("A");
    b.info = () => ({ ...info, actor: { ...info.actor, role: "viewer" } });
    let settled = false;
    void tab.api.api("/v1/admin/assistants").finally(() => (settled = true));
    await settle();
    expect(settled).toBe(false);
    expect(b.paths().filter((p) => p === "GET /auth/console-session")).toHaveLength(2);
  });
});

describe("a sign-in shown while someone signs in in another tab", () => {
  const asked = (b: { paths: () => string[] }) => b.paths().filter((p) => p === "GET /auth/console-session").length;

  it("stays, and asks nothing, while a password is being typed in it; once it no longer is, it goes on when it is looked at", async () => {
    const b = browser();
    const tab = await open();
    let typing = true;
    tab.session.hold(() => typing);
    const before = asked(b);
    b.signIn("B");
    await said("in");
    await lookedAt();
    expect([tab.session.state, asked(b)]).toEqual([{ status: "signed-out", ended: false }, before]);
    typing = false;
    await lookedAt();
    expect(tab.session.state).toEqual(signedInAs("B"));
  });

  it("stays when the typing began while the server was asked who it is", async () => {
    const b = browser();
    const tab = await open();
    const server = globalThis.fetch;
    let typing = false;
    tab.session.hold(() => typing);
    vi.stubGlobal("fetch", async (path: string, init?: RequestInit) => {
      const answer = await server(path, init);
      if (path === "/auth/console-session") typing = true;
      return answer;
    });
    b.signIn("B");
    await said("in");
    expect(tab.session.state).toEqual({ status: "signed-out", ended: false });
    expect(b.paths()).not.toContain("GET /v1/admin/me");
    vi.stubGlobal("fetch", server);
    typing = false;
    await lookedAt();
    expect(tab.session.state).toEqual(signedInAs("B"));
  });

  it("stays when the typing began once the server had said that someone is there, and it was asked who", async () => {
    const b = browser();
    const tab = await open();
    let typing = false;
    tab.session.hold(() => typing);
    const arrives = onItsWay("/v1/admin/me");
    b.signIn("B");
    await said("in");
    typing = true;
    await arrives();
    expect(tab.session.state).toEqual({ status: "signed-out", ended: false });
    typing = false;
    await lookedAt();
    expect(tab.session.state).toEqual(signedInAs("B"));
  });

  it("asks nothing when it is looked at and nobody signed in elsewhere, unless the browser had kept the page as it was left", async () => {
    const b = browser();
    const tab = await open();
    const before = asked(b);
    await lookedAt();
    expect(asked(b)).toBe(before);
    b.signIn("A");
    await act(async () => void window.dispatchEvent(Object.assign(new Event("pageshow"), { persisted: true })));
    await settle();
    expect(tab.session.state).toEqual(signedInAs("A"));
  });
});

describe("covered pages", () => {
  const MINUTE = 60_000;
  const COVERED = { ...signedInAs("A"), expired: true };
  const OVER = { status: "signed-out", ended: true };
  const pass = async (minutes: number) => {
    await act(async () => void vi.advanceTimersByTime(minutes * MINUTE));
    await settle();
  };
  /** A tab with typed text, covered by `how`; the server's idle limit is `idle`. */
  async function covered(how: "out" | "in" | "itself", idle: number) {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "Date"] });
    const b = browser();
    const info = b.info;
    b.info = (c) => ({ ...info(c), idleMinutes: idle });
    const { id } = b.signIn("A");
    const tab = await open(undefined, true);
    if (how === "in") b.signIn("B");
    else if (how === "out") b.cookie = null;
    else {
      b.over.add(id);
      await act(() => expect(tab.api.api("/v1/admin/assistants")).rejects.toMatchObject({ status: 401 }));
    }
    if (how !== "itself") await said(how);
    expect(tab.session.state).toEqual(COVERED);
    return { b, tab };
  }

  it.each([
    ["a sign-out", "out", 30, 30],
    ["someone else's sign-in", "in", 30, 30],
    ["a sign-out, where no session ends by being idle", "out", 0, 60],
  ] as const)("by %s in another tab wait as long as an idle session, then nothing of them stays", async (_, how, idle, minutes) => {
    const { b, tab } = await covered(how, idle);
    expect(tab.session.keptUntil).toBe(Date.now() + minutes * MINUTE);
    await pass(minutes - 1);
    expect(tab.session.state).toEqual(COVERED);
    b.cookie = null;
    await pass(1.5);
    expect([tab.session.state, tab.session.keptUntil]).toEqual([OVER, null]);
  });

  it("are gone at once when the computer wakes up after that time, before anyone reads them", async () => {
    const { tab } = await covered("out", 30);
    vi.setSystemTime(Date.now() + 8 * 60 * MINUTE);
    expect(tab.session.state).toEqual(COVERED);
    await act(async () => void document.dispatchEvent(new Event("visibilitychange")));
    await settle();
    expect(tab.session.state).toEqual(OVER);
  });

  it("wait five minutes more for a password being typed over them, and no longer", async () => {
    const { tab } = await covered("out", 30);
    tab.session.hold(() => true);
    await pass(34);
    expect(tab.session.state).toEqual(COVERED);
    await pass(1.5);
    expect(tab.session.state).toEqual(OVER);
  });

  it("of a session that ended by itself wait on: nobody left this browser, and nothing typed is lost overnight", async () => {
    const { b, tab } = await covered("itself", 30);
    await pass(10 * 60);
    expect([tab.session.state, tab.session.keptUntil]).toEqual([COVERED, null]);
    // Until somebody else signs in in this browser: a while from then.
    b.signIn("B");
    await said("in");
    expect(tab.session.keptUntil).toBe(Date.now() + 30 * MINUTE);
    await pass(31);
    expect(tab.session.state).toEqual(signedInAs("B"));
  });

  it("go on as they were once the same person signs in, with no end any more", async () => {
    const { b, tab } = await covered("out", 30);
    await act(() => tab.session.signedIn(b.signIn("A")));
    expect([tab.session.state, tab.session.keptUntil]).toEqual([signedInAs("A"), null]);
    await pass(45);
    expect(tab.session.state).toEqual(signedInAs("A"));
  });

  it.each([
    ["the sign-out", "out"],
    ["somebody else's sign-in", "in"],
    ["the end of the session", "itself"],
  ] as const)("save no file of the last person: one on its way is stopped by %s, also when its answer was whole", async (_, how) => {
    const clicked = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => undefined);
    const b = browser((path) => (path === "/v1/admin/export" ? new Response("theirs") : null));
    const { id } = b.signIn("A");
    const tab = await open(undefined, true);
    const arrives = onItsWay("/v1/admin/export");
    const saved = tab.api.download("/v1/admin/export", "export.csv").then(() => "saved", () => "stopped");
    await settle();
    if (how === "in") b.signIn("B");
    else if (how === "out") b.cookie = null;
    else b.over.add(id);
    if (how === "itself") await act(() => expect(tab.api.api("/v1/admin/assistants")).rejects.toMatchObject({ status: 401 }));
    else await said(how);
    expect(tab.session.state).toEqual(COVERED);
    await arrives();
    expect([await saved, clicked.mock.calls.length]).toEqual(["stopped", 0]);
  });

  it("stay covered when the same person signs in and out at once elsewhere: what the server said before the sign-out opens nothing", async () => {
    const { b, tab } = await covered("out", 30);
    b.signIn("A");
    const arrives = onItsWay("/v1/admin/me");
    await said("in");
    b.cookie = null;
    await said("out");
    await arrives();
    expect([tab.session.state, tab.session.keptUntil !== null]).toEqual([COVERED, true]);
    await lookedAt();
    expect(tab.session.state).toEqual(COVERED);
  });

  it("give way, at their end, to whoever signed in in this browser meanwhile", async () => {
    const { tab } = await covered("in", 30);
    await pass(31);
    expect(tab.session.state).toEqual(signedInAs("B"));
  });

  it("save no file of the last person: the request itself is stopped too", async () => {
    let signal: AbortSignal | null | undefined;
    const b = browser((path, _who, init) => {
      if (path !== "/v1/admin/export") return null;
      signal = init?.signal;
      return new Promise((_, refuse) => signal!.addEventListener("abort", () => refuse(signal!.reason)));
    });
    b.signIn("A");
    const tab = await open(undefined, true);
    const saved = tab.api.download("/v1/admin/export", "export.csv").then(() => "saved", () => "stopped");
    b.cookie = null;
    await said("out");
    expect(tab.session.state).toEqual(COVERED);
    expect(signal?.aborted).toBe(true);
    expect(await saved).toBe("stopped");
  });
});

describe("a session that ends", () => {
  it("is noticed when the tab is looked at again, back from the browser's page cache, and while it only lies open", async () => {
    const ways: [string, () => void][] = [
      ["looked at again", () => document.dispatchEvent(new Event("visibilitychange"))],
      ["looked at again beside another window", () => window.dispatchEvent(new Event("focus"))],
      ["restored", () => window.dispatchEvent(Object.assign(new Event("pageshow"), { persisted: true }))],
      ["lying open", () => vi.advanceTimersByTime(4 * 60_000)],
    ];
    for (const [how, happens] of ways) {
      vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
      const b = browser();
      const { id } = b.signIn("A");
      const tab = await open();
      const asked = () => b.paths().filter((p) => p === "POST /v1/admin/session/keep-alive").length;
      await act(async () => happens());
      await settle();
      expect([how, asked()]).toEqual([how, 1]);
      expect(tab.session.state).toEqual(signedInAs("A"));
      b.over.add(id);
      await act(async () => happens());
      await settle();
      expect([how, tab.session.state]).toEqual([how, { ...signedInAs("A"), expired: true }]);
      // Over: it asks no more.
      const before = asked();
      await act(async () => happens());
      expect(asked()).toBe(before);
      tab.close();
      vi.useRealTimers();
    }
  });

  it.each(["<h1>Authentication required</h1>", '{"error":"denied"}'])("is the server's word: with %s and 401 in the place of an answer the pages stay, and nobody is asked to sign in", async (body) => {
    const b = browser(() => json({ rows: [] }));
    const { id } = b.signIn("A");
    const tab = await open();
    const front = inFrontOf(401, undefined, body);
    await act(() => expect(tab.api.api("/v1/admin/sources")).rejects.toMatchObject({ status: 401 }));
    await lookedAt();
    expect([tab.session.state, tab.api.sessionId()]).toEqual([signedInAs("A"), id]);
    front.gone();
    await act(() => expect(tab.api.api("/v1/admin/sources")).resolves.toEqual({ rows: [] }));
    b.over.add(id);
    await lookedAt();
    expect(tab.session.state).toEqual({ ...signedInAs("A"), expired: true });
  });

  it("is not a mistyped code: setting up the authenticator app with a wrong one leaves the person signed in", async () => {
    const b = browser((path) => (path === "/v1/admin/me/totp/confirm" ? refusal(401, "code_wrong") : path === "/v1/admin/me/totp" ? refusal(401, "code_used") : null));
    b.signIn("A");
    const tab = await open();
    for (const path of ["/v1/admin/me/totp/confirm", "/v1/admin/me/totp"]) {
      await act(() => expect(tab.api.api(path, { method: "POST", body: { code: "000000" } })).rejects.toMatchObject({ status: 401 }));
      expect(tab.session.state).toEqual(signedInAs("A"));
    }
  });

  it("a refusal for the session of before ends nothing: the request goes once more, on the one this tab is on now", async () => {
    vi.stubGlobal("BroadcastChannel", undefined);
    let release!: () => void;
    const held = new Promise<void>((r) => (release = r));
    let first = true;
    const b = browser(async () => {
      if (!first) return json({ ok: true });
      first = false;
      await held;
      return refusal(401, "session_ended");
    });
    b.signIn("A");
    const tab = await open();
    const slow = tab.api.api("/v1/admin/slow");
    b.signIn("A");
    await act(() => tab.api.api("/v1/admin/me"));
    release();
    await act(() => expect(slow).resolves.toEqual({ ok: true }));
    expect(tab.session.state).toEqual(signedInAs("A"));
  });
});

describe("signing out", () => {
  it("that did not reach the server: a tab opened next ends that session instead of opening the console on it", async () => {
    const b = browser();
    const { id } = b.signIn("A");
    const first = await open();
    b.offline = true;
    await act(() => first.session.signOut());
    first.close();
    b.offline = false;
    const next = await open();
    expect(next.session.state).toEqual({ status: "signed-out", ended: false });
    // Asked by the page itself: a late answer leaves the cookie of whoever signed in meanwhile alone.
    expect([b.over.has(id), b.calls.at(-1)?.path, b.calls.at(-1)?.session, b.calls.at(-1)?.headers[KEEP]]).toEqual([true, "/v1/admin/logout", id, "1"]);
    next.close();
    // Someone who signs in after that is not taken for them.
    b.signIn("B");
    expect((await open()).session.state).toEqual(signedInAs("B"));
    expect(localStorage.length).toBe(0);
  });

  it("whose end the server refuses for now: the next tab says so, and tries again", async () => {
    const b = browser();
    b.signIn("A");
    const server = globalThis.fetch;
    let busy = true;
    vi.stubGlobal("fetch", (path: string, init?: RequestInit) => (busy && path === "/v1/admin/logout" ? Promise.resolve(json({}, 503)) : server(path, init)));
    const first = await open();
    await act(() => first.session.signOut());
    first.close();
    const next = await open();
    expect(next.session.state).toEqual({ status: "loading", failed: "sign-out" });
    busy = false;
    await act(() => next.session.retry());
    expect(next.session.state).toEqual({ status: "signed-out", ended: false });
    expect(b.over.has(b.cookie!.id)).toBe(true);
  });

  it.each(["200", "401", "403", "404", "409", "401 and JSON"])("a page with %s in the place of its answer is no sign-out: this tab and the next say so, the others are told nothing, until the server says it", async (status) => {
    const b = browser();
    const { id } = b.signIn("A");
    const server = globalThis.fetch;
    let inFront = true;
    vi.stubGlobal("fetch", (path: string, init?: RequestInit) =>
      inFront && path === "/v1/admin/logout" ? Promise.resolve(new Response(status.includes("JSON") ? '{"error":"denied"}' : "<h1>Not here</h1>", { status: parseInt(status) })) : server(path, init),
    );
    const other = await open();
    const tab = await open();
    await act(() => tab.session.signOut());
    await settle();
    expect(tab.session.state).toEqual({ status: "loading", failed: "sign-out" });
    expect(other.session.state).toEqual(signedInAs("A"));
    tab.close();
    const next = await open();
    expect([next.session.state, b.cookie?.id]).toEqual([{ status: "loading", failed: "sign-out" }, id]);
    inFront = false;
    await act(() => next.session.retry());
    await settle();
    for (const t of [next, other]) expect(t.session.state).toEqual({ status: "signed-out", ended: false });
    expect([b.over.has(id), localStorage.length]).toEqual([true, 0]);
  });

  it("that reached the server and whose answer was lost: the tab opened next learns that it is over, and tells the others", async () => {
    const b = browser();
    b.signIn("A");
    const other = await open();
    const tab = await open();
    const server = globalThis.fetch;
    vi.stubGlobal("fetch", async (path: string, init?: RequestInit) => {
      const answer = await server(path, init);
      if (path === "/v1/admin/logout") throw new TypeError("Failed to fetch");
      return answer;
    });
    await act(() => tab.session.signOut());
    await settle();
    expect([b.cookie, tab.session.state, other.session.state]).toEqual([null, { status: "loading", failed: "sign-out" }, signedInAs("A")]);
    tab.close();
    const next = await open();
    await settle();
    for (const t of [next, other]) expect(t.session.state).toEqual({ status: "signed-out", ended: false });
    expect(localStorage.length).toBe(0);
  });

  it("of a sign-in left without a connection is asked again until the server answers", async () => {
    const b = browser();
    const { id } = b.signIn("A");
    const { endSession } = await import("../src/session/api");
    b.offline = true;
    endSession(id);
    await settle();
    expect(b.cookie).not.toBeNull();
    b.offline = false;
    window.dispatchEvent(new Event("online"));
    await settle();
    // Ended, and the cookie left alone: a late answer that cleared it would sign out whoever signed in meanwhile.
    expect([b.over.has(id), b.cookie?.id, localStorage.length]).toEqual([true, id, 0]);
    expect(b.calls.map((c) => c.headers[KEEP])).toEqual(["1", "1"]);
    const asked = b.calls.length;
    window.dispatchEvent(new Event("online"));
    await settle();
    expect(b.calls.length).toBe(asked);
  });

  it("asked late, by the tab opened next: the tabs still open on that session hear of it; one that is no longer the browser's ends nothing", async () => {
    const b = browser();
    const { id } = b.signIn("A");
    const other = await open();
    localStorage.setItem(LEFT, JSON.stringify([id]));
    const next = await open();
    await settle();
    expect(b.over.has(id)).toBe(true);
    for (const tab of [other, next]) expect(tab.session.state).toEqual({ status: "signed-out", ended: false });
    other.close();
    next.close();

    // Someone signed in between the question and the sign-out: 409, and nobody is signed out.
    const heard = vi.fn();
    const bus = new BroadcastChannel(CHANNEL);
    bus.onmessage = heard;
    const mine = b.signIn("A").id;
    localStorage.setItem(LEFT, JSON.stringify([mine]));
    const server = globalThis.fetch;
    vi.stubGlobal("fetch", (path: string, init?: RequestInit) => {
      if (path === "/v1/admin/logout") b.signIn("B");
      return server(path, init);
    });
    await open();
    await settle();
    bus.close();
    expect([heard.mock.calls.length, b.cookie!.who, b.over.has(b.cookie!.id)]).toEqual([0, "B", false]);
  });

  it("that does not reach the server says so, shows nothing of the person, and tries again", async () => {
    const b = browser();
    b.signIn("A");
    const [one, two] = [await open(), await open()];
    b.offline = true;
    await act(() => one.session.signOut());
    expect(one.session.state).toEqual({ status: "loading", failed: "sign-out" });
    await settle();
    // Nothing was ended, so the other tab was told nothing.
    expect(two.session.state).toEqual(signedInAs("A"));
    b.offline = false;
    await act(() => one.session.retry());
    await settle();
    expect(b.cookie).toBeNull();
    for (const tab of [one, two]) expect(tab.session.state).toEqual({ status: "signed-out", ended: false });
  });

  it("that did not reach the server, and the session ended in another tab since: the page no longer says that this browser is signed in", async () => {
    const b = browser();
    b.signIn("A");
    const tab = await open();
    b.offline = true;
    await act(() => tab.session.signOut());
    expect(tab.session.state).toEqual({ status: "loading", failed: "sign-out" });
    b.offline = false;
    b.cookie = null;
    await said("out");
    expect(tab.session.state).toEqual({ status: "signed-out", ended: false });
  });

  it("in another tab while this one was opening: it opens nothing", async () => {
    const b = browser();
    b.signIn("A");
    const arrives = onItsWay("/v1/admin/me");
    const tab = await open();
    expect(tab.session.state).toEqual({ status: "loading" });
    b.cookie = null;
    await said("out");
    await arrives();
    expect(tab.session.state).toEqual({ status: "signed-out", ended: false });
  });

  it("of a session already over is a sign-out all the same", async () => {
    const b = browser();
    const { id } = b.signIn("A");
    const tab = await open();
    b.over.add(id);
    await act(() => tab.session.signOut());
    expect(tab.session.state).toEqual({ status: "signed-out", ended: false });
  });
});

describe("a tab inside a customer's console", () => {
  /** The operator signed in on this browser, and the tab opened for the customer. */
  async function inside(idleMinutes = 60) {
    const b = browser(() => json({ rows: [] }));
    const info = b.info;
    b.info = (c) => ({ ...info(c), idleMinutes });
    const { id } = b.signIn("O");
    b.support = { of: id };
    const tab = await open(() => location.pathname === "/console/assistenza");
    await act(() => tab.session.enterSupport(SUPPORT));
    await settle();
    return { b, tab };
  }
  const at = (path: string) => history.replaceState(null, "", path);
  afterEach(() => at("/console/"));

  it("is on the support session alone, and still is after a reload; the name is in this tab's storage only", async () => {
    at("/console/assistenza");
    const { b, tab } = await inside();
    expect(tab.session.state).toEqual({ status: "signed-in", me: INSIDE });
    // Beside it, the public id of the operator's session it was entered from: neither is a credential.
    expect([sessionStorage.getItem(KEPT), sessionStorage.getItem(KEPT_FROM), sessionStorage.length, localStorage.length, location.href.includes("sps_")]).toEqual([SUPPORT, b.cookie!.id, 2, 0, false]);
    tab.close();
    at("/console/");
    const before = b.calls.length;
    const again = await open();
    expect(again.session.state).toEqual({ status: "signed-in", me: INSIDE });
    await act(() => again.api.api("/v1/admin/sources"));
    // Every call names the support session: none is made as the operator.
    expect(b.calls.slice(before).filter((c) => c.path.startsWith("/v1/")).map((c) => c.session)).toEqual([SUPPORT, SUPPORT]);
  });

  it("is not kept alive: it ends without use, as the customer was told", async () => {
    at("/console/assistenza");
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    const { b } = await inside();
    vi.advanceTimersByTime(60 * 60_000);
    document.dispatchEvent(new Event("visibilitychange"));
    await settle();
    expect(b.paths()).not.toContain("POST /v1/admin/session/keep-alive");
  });

  it("ended from elsewhere: it says so, now and after a reload, and never turns into the operator's own console", async () => {
    at("/console/assistenza");
    const { b, tab } = await inside();
    b.support = null;
    await act(() => expect(tab.api.api("/v1/admin/sources")).rejects.toMatchObject({ status: 401 }));
    await settle();
    expect(tab.session.state).toEqual({ status: "signed-out", ended: true, support: true });
    expect([sessionStorage.getItem(KEPT), sessionStorage.getItem(KEPT_FROM)]).toEqual([null, null]);
    // Closed while the tab was away: the reload finds it over.
    tab.close();
    at("/console/");
    sessionStorage.setItem(KEPT, SUPPORT);
    sessionStorage.setItem(KEPT_FROM, b.cookie!.id);
    const again = await open();
    expect(again.session.state).toEqual({ status: "signed-out", ended: true, support: true });
    await said("in");
    expect(again.session.state).toEqual({ status: "signed-out", ended: true, support: true });
    expect(b.cookie!.who).toBe("O");
  });

  it.each([["the operator signs out", "out", null, { withOwn: true }], ["someone else signs in", "in", "B", { replaced: true }]] as const)("ends as %s in another tab, with nothing of the customer left and no file saved, and knows when it was a new sign-in", async (_how, word, who, why) => {
    at("/console/assistenza");
    const { b, tab } = await inside();
    const clicked = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => undefined);
    const arrives = onItsWay("/v1/admin/export");
    const saved = tab.api.download("/v1/admin/export", "export.csv").then(() => "saved", () => "stopped");
    await settle();
    if (who) b.signIn(who);
    else b.cookie = null;
    await said(word);
    expect(tab.session.state).toEqual({ status: "signed-out", ended: true, support: true, ...why });
    expect(tab.api.sessionId()).toBeNull();
    await arrives();
    expect([await saved, clicked.mock.calls.length]).toEqual(["stopped", 0]);
  });

  it("opens nothing for an operator who signed out in another tab while it was opening", async () => {
    at("/console/assistenza");
    const { b, tab } = await inside();
    tab.close();
    at("/console/");
    const arrives = onItsWay("/v1/admin/me");
    const again = await open();
    b.cookie = null;
    await said("out");
    await arrives();
    expect(again.session.state).toEqual({ status: "signed-out", ended: true, support: true, withOwn: true });
  });

  it("goes on when the same operator signs in again in another tab, with what is typed, also after a reload", async () => {
    at("/console/assistenza");
    const { b, tab } = await inside();
    b.signIn("O");
    await said("in");
    expect([tab.session.state, tab.api.sessionId()]).toEqual([{ status: "signed-in", me: INSIDE }, SUPPORT]);
    await act(() => expect(tab.api.api("/v1/admin/sources", { method: "POST", body: {} })).resolves.toEqual({ rows: [] }));
    expect(sessionStorage.getItem(KEPT_FROM)).toBe(b.cookie!.id);
    // Without an answer it stays as it is: its next request tells.
    b.offline = true;
    await said("in");
    b.offline = false;
    expect(tab.session.state).toEqual({ status: "signed-in", me: INSIDE });
    tab.close();
    at("/console/");
    expect((await open()).session.state).toEqual({ status: "signed-in", me: INSIDE });
  });

  /** The operator is signing in again in another tab: the session before is over, the new one's cookie not here yet. */
  const between = (b: ReturnType<typeof browser>) => void b.over.add(b.cookie!.id);
  const COVERED = { status: "signed-in", me: INSIDE, expired: true };

  it("asks once more when its request falls between the operator's two sign-ins, and goes on", async () => {
    at("/console/assistenza");
    const { b, tab } = await inside();
    between(b);
    const server = globalThis.fetch;
    let sent = 0;
    vi.stubGlobal("fetch", async (path: string, init?: RequestInit) => {
      const answer = await server(path, init);
      // The cookie arrives after the first refusal.
      if (path === "/v1/admin/sources" && ++sent === 1) b.support = { of: b.signIn("O").id };
      return answer;
    });
    await act(() => expect(tab.api.api("/v1/admin/sources", { method: "POST", body: {} })).resolves.toEqual({ rows: [] }));
    expect([sent, tab.session.state]).toEqual([2, { status: "signed-in", me: INSIDE }]);
  });

  it("is covered while the operator's sign-in takes longer, and goes on with it, with no end of its own any more", async () => {
    at("/console/assistenza");
    const { b, tab } = await inside();
    between(b);
    await act(() => expect(tab.api.api("/v1/admin/sources")).rejects.toMatchObject({ status: 401 }));
    await settle();
    expect([tab.session.state, tab.session.keptUntil !== null, sessionStorage.getItem(KEPT)]).toEqual([COVERED, true, SUPPORT]);
    b.support = { of: b.signIn("O").id };
    await said("in");
    expect([tab.session.state, tab.session.keptUntil, tab.api.sessionId(), sessionStorage.getItem(KEPT_FROM)]).toEqual([{ status: "signed-in", me: INSIDE }, null, SUPPORT, b.cookie!.id]);
  });

  it("covered because the operator's session expired or was ended elsewhere, it waits as long as every covered page, then nothing of it stays", async () => {
    at("/console/assistenza");
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "Date"] });
    const { b, tab: entered } = await inside(30);
    // Also once the page is loaded again.
    entered.close();
    at("/console/");
    const tab = await open();
    between(b);
    await act(() => expect(tab.api.api("/v1/admin/sources")).rejects.toMatchObject({ status: 401 }));
    await settle();
    expect([tab.session.state, tab.session.keptUntil]).toEqual([COVERED, Date.now() + 30 * 60_000]);
    const pass = async (minutes: number) => {
      await act(async () => void vi.advanceTimersByTime(minutes * 60_000));
      await settle();
    };
    await pass(29);
    expect(tab.session.state).toEqual(COVERED);
    await pass(1.5);
    expect([tab.session.state, tab.session.keptUntil, sessionStorage.length]).toEqual([{ status: "signed-out", ended: true, support: true, withOwn: true }, null, 0]);
  });

  it("covered so, it is over once someone else is signed in, or the operator signs out", async () => {
    at("/console/assistenza");
    for (const [word, who, why] of [["in", "B", { replaced: true }], ["out", null, { withOwn: true }]] as const) {
      const { b, tab } = await inside();
      between(b);
      await act(() => expect(tab.api.api("/v1/admin/sources")).rejects.toMatchObject({ status: 401 }));
      await settle();
      if (who) b.signIn(who);
      await said(word);
      expect([word, tab.session.state, sessionStorage.length]).toEqual([word, { status: "signed-out", ended: true, support: true, ...why }, 0]);
      tab.close();
    }
  });

  it("knows that a new sign-in replaced the operator's also when no tab said so (one made in the classic console), at once and after a reload", async () => {
    at("/console/assistenza");
    const { b, tab } = await inside();
    const from = b.cookie!.id;
    b.signIn("B");
    await act(() => expect(tab.api.api("/v1/admin/sources")).rejects.toMatchObject({ status: 401 }));
    await settle();
    expect(tab.session.state).toEqual({ status: "signed-out", ended: true, support: true, replaced: true });
    tab.close();
    at("/console/");
    for (const [kept, why] of [[from, { replaced: true }], [b.cookie!.id, {}], [null, {}]] as const) {
      sessionStorage.setItem(KEPT, SUPPORT);
      if (kept) sessionStorage.setItem(KEPT_FROM, kept);
      const again = await open();
      expect(again.session.state).toEqual({ status: "signed-out", ended: true, support: true, ...why });
      expect(sessionStorage.length).toBe(0);
      again.close();
    }
    // Nobody signed in since: the operator's own sign-in is over.
    sessionStorage.setItem(KEPT, SUPPORT);
    sessionStorage.setItem(KEPT_FROM, from);
    b.cookie = null;
    expect((await open()).session.state).toEqual({ status: "signed-out", ended: true, support: true, withOwn: true });
  });

  it.each([401, 403])("goes on after a page with %s in the place of an answer: asked something, loaded again, or waiting for the operator who signs in again", async (status) => {
    at("/console/assistenza");
    const { b, tab: first } = await inside();
    const asked = inFrontOf(status);
    await act(() => expect(first.api.api("/v1/admin/sources")).rejects.toMatchObject({ status }));
    await settle();
    expect([first.session.state, sessionStorage.getItem(KEPT)]).toEqual([{ status: "signed-in", me: INSIDE }, SUPPORT]);
    first.close();
    at("/console/");
    const tab = await open();
    expect([tab.session.state, sessionStorage.getItem(KEPT)]).toEqual([{ status: "loading", failed: "open" }, SUPPORT]);
    asked.gone();
    await act(() => tab.session.retry());
    expect(tab.session.state).toEqual({ status: "signed-in", me: INSIDE });

    between(b);
    await act(() => expect(tab.api.api("/v1/admin/sources")).rejects.toMatchObject({ status: 401 }));
    await settle();
    expect(tab.session.state).toEqual(COVERED);
    b.support = { of: b.signIn("O").id };
    const again = inFrontOf(status, "/v1/admin/me");
    await said("in");
    expect([tab.session.state, sessionStorage.getItem(KEPT)]).toEqual([COVERED, SUPPORT]);
    again.gone();
    await said("in");
    expect(tab.session.state).toEqual({ status: "signed-in", me: INSIDE });
  });

  it("a page with 200 in the place of who is there now: a customer's page that is over says so all the same, and one that is not goes on", async () => {
    at("/console/assistenza");
    const { b, tab } = await inside();
    const me = inFrontOf(200, "/v1/admin/me");
    b.signIn("O");
    await said("in");
    expect(tab.session.state).toEqual({ status: "signed-in", me: INSIDE });
    tab.close();
    at("/console/");
    // Loaded again meanwhile: nobody's pages are opened.
    const again = await open();
    expect(again.session.state).toEqual({ status: "loading", failed: "open" });
    again.close();
    me.gone();
    b.support = null;
    inFrontOf(200, "/auth/console-session");
    expect((await open()).session.state).toEqual({ status: "signed-out", ended: true, support: true });
  });

  it("reloaded once it is over, a sign-in in another tab while it asks why does not open that person's console in it", async () => {
    const b = browser();
    const from = b.signIn("O").id;
    b.signIn("O");
    sessionStorage.setItem(KEPT, SUPPORT);
    sessionStorage.setItem(KEPT_FROM, from);
    const server = globalThis.fetch;
    let told = false;
    vi.stubGlobal("fetch", async (path: string, init?: RequestInit) => {
      if (path === "/auth/console-session" && !told) {
        told = true;
        const bus = new BroadcastChannel(CHANNEL);
        bus.postMessage("in");
        await new Promise((r) => setTimeout(r, 10));
        bus.close();
      }
      return server(path, init);
    });
    const tab = await open();
    await settle();
    expect(tab.session.state).toEqual({ status: "signed-out", ended: true, support: true, replaced: true });
    expect(b.calls.map((c) => [c.path, c.session])).toEqual([["/v1/admin/me", SUPPORT], ["/auth/console-session", undefined]]);
  });

  it("is left alone when it is left: the operator's other tabs stay signed in", async () => {
    at("/console/assistenza");
    const { b, tab } = await inside();
    at("/console/");
    const heard = vi.fn();
    const bus = new BroadcastChannel(CHANNEL);
    bus.onmessage = heard;
    await act(() => tab.session.signOut());
    await settle();
    bus.close();
    expect(tab.session.state).toEqual({ status: "signed-out", ended: false, support: true });
    expect(b.calls.at(-1)).toMatchObject({ path: "/v1/admin/logout", session: SUPPORT });
    expect([heard.mock.calls.length, b.cookie!.who, sessionStorage.getItem(KEPT)]).toEqual([0, "O", null]);
  });

  it("goes nowhere on a name that is not one, or that the server refuses", async () => {
    at("/console/assistenza");
    const b = browser();
    b.signIn("O");
    const tab = await open(() => true);
    for (const name of ["ses_O1", "", "sps_short", `${SUPPORT}x`, SUPPORT]) await act(() => expect(tab.session.enterSupport(name)).rejects.toBeInstanceOf(Error));
    expect(tab.session.state).toEqual({ status: "signed-out", ended: false });
    expect(b.calls.map((c) => c.session)).toEqual([SUPPORT]);
    expect(sessionStorage.getItem(KEPT)).toBeNull();
    // Something else under the key (another page's, a hand's): not a name, so the browser's own session is opened.
    at("/console/");
    sessionStorage.setItem(KEPT, "ga_cc_something");
    expect((await open()).session.state).toEqual(signedInAs("O"));
  });
});
