/**
 * What the classic console takes for the end of the browser's session (static/admin/lib/session.js): the server's own word
 * and nothing else, whatever stands in front of it and answers in its place; and which session it ends, and no other. The
 * module runs on a small stand-in for the browser; e2e/console-cookie.spec.js sees the pages in a real one.
 */
import { readFileSync } from "node:fs";
import { CONSOLE_KEEP_COOKIE_HEADER } from "@m-ai-a/protocol";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const MINE = "ses_mine";
const OTHER = { id: "ses_other", tenantId: "ten_a", actor: { type: "user", id: "usr_b", role: "editor" }, idleMinutes: 60 };
const json = (status: number, body: object) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const refusal = (status: number, details: object = {}) => json(status, { error: { code: "x", message: "x", details } });
/** What a front says to a program while the server does not answer: an Apache whose application is off gives it with 404. */
const front = (status: number) => new Response(readFileSync(new URL("../../../deploy/unavailable/unavailable.json", import.meta.url)), { status, headers: { "content-type": "application/json" } });
const page = (status: number) => new Response("<h1>Not here</h1>", { status, headers: { "content-type": "text/html" } });

let session: any;
let sent: { path: string; headers: Record<string, string> }[];
let answers: Record<string, () => Response>;

beforeEach(async () => {
  const kept = new Map<string, string>();
  vi.stubGlobal("sessionStorage", { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => kept.set(k, v), removeItem: (k: string) => kept.delete(k) });
  vi.stubGlobal("window", new EventTarget());
  vi.stubGlobal("document", Object.assign(new EventTarget(), { visibilityState: "visible" }));
  sent = [];
  answers = {};
  vi.stubGlobal("fetch", async (path: string, init?: { headers?: Record<string, string> }) => {
    sent.push({ path, headers: init?.headers ?? {} });
    const answer = answers[path];
    if (!answer) throw new TypeError("no answer");
    return answer();
  });
  vi.resetModules();
  session = await import(new URL("../static/admin/lib/session.js", import.meta.url).href);
  session.useSession(null);
});
afterEach(() => vi.unstubAllGlobals());

const SAYS_NOTHING = [
  ...[200, 401, 403, 404, 409, 429, 502, 503].map((status) => [`a page with ${status}`, () => page(status)] as const),
  ...[401, 404, 503, 508].map((status) => [`a front's JSON with ${status}`, () => front(status)] as const),
  ["a JSON answer with 200", () => json(200, { ok: true })],
  ["another program's JSON with 401", () => json(401, { error: "denied" })],
  ["its own 403", () => refusal(403, { reason: "origin" })],
  ["its own 404", () => refusal(404)],
  ["a 409 that names nobody", () => refusal(409)],
  ["a 409 that names the same session", () => refusal(409, { session: { ...OTHER, id: MINE } })],
  ["its own 503", () => refusal(503)],
  ["no answer", () => { throw new TypeError("no answer"); }],
] as const;

describe("ending the browser's session", () => {
  it.each([["204", () => new Response(null, { status: 204 })], ["401, over already", () => refusal(401, { reason: "session_ended" })]] as const)("%s: it is over", async (_, answer) => {
    answers["/v1/admin/logout"] = answer;
    expect(await session.endBrowserSession(MINE)).toEqual({ over: true });
  });

  it.each(SAYS_NOTHING)("%s in the place of the answer: it is not over", async (_, answer) => {
    answers["/v1/admin/logout"] = answer;
    await expect(session.endBrowserSession(MINE)).rejects.toThrow();
  });

  it("another session in the browser by now is named, and nothing more is sent: it is left alone", async () => {
    answers["/v1/admin/logout"] = () => refusal(409, { reason: "session_changed", session: OTHER });
    expect(await session.endBrowserSession(MINE)).toEqual({ now: OTHER });
    expect(sent.map((s) => [s.path, s.headers["x-m-ai-a-session"]])).toEqual([["/v1/admin/logout", MINE]]);
  });

  it("asked by itself, it leaves the cookie alone; asked by the person, the server clears it", async () => {
    answers["/v1/admin/logout"] = () => new Response(null, { status: 204 });
    await session.endBrowserSession(MINE, true);
    await session.endBrowserSession(MINE);
    expect(sent.map((s) => s.headers[CONSOLE_KEEP_COOKIE_HEADER])).toEqual(["1", undefined]);
  });

  it("the tab keeps which session it ran on, not whose; what a server before 1.0.59 left there names none", () => {
    expect(session.ranOn()).toBeNull();
    session.useSession({ ...OTHER, id: MINE });
    expect([session.ranOn(), sessionStorage.getItem("m-ai-a-admin-cookie")]).toEqual([MINE, MINE]);
    session.useSession(null);
    sessionStorage.setItem("m-ai-a-admin-cookie", "1");
    expect(session.ranOn()).toBe("");
  });
});

describe("the tab at work, looked at again", () => {
  /** What the keep-alive makes of this answer: how many times the session was said to be over. */
  const lookedAt = async (answer: () => Response) => {
    answers["/v1/admin/session/keep-alive"] = answer;
    const gone = vi.fn();
    session.onSessionGone(gone);
    session.watchLooks();
    session.useSession({ ...OTHER, id: MINE });
    window.dispatchEvent(new Event("focus"));
    await vi.waitFor(() => expect(sent.map((s) => s.path)).toContain("/v1/admin/session/keep-alive"));
    await new Promise((r) => setTimeout(r, 20));
    session.useSession(null);
    return gone.mock.calls.length;
  };
  it("the server's 401: its session is over", async () => {
    expect(await lookedAt(() => refusal(401, { reason: "session_ended" }))).toBe(1);
  });
  it.each(SAYS_NOTHING)("%s in the place of the answer: it is not over", async (_, answer) => {
    expect(await lookedAt(answer)).toBe(0);
  });
});

describe("who the browser's session is", () => {
  beforeEach(() => void (answers["/auth/methods"] = () => json(200, { consolePreview: true })));

  it.each(SAYS_NOTHING.filter(([what]) => !/^its own 40|^a 409/.test(what)))("%s in the place of the answer: the server has not said that there is none", async (_, answer) => {
    answers["/auth/console-session"] = answer;
    await expect(session.askSession((path: string, init: object) => fetch(path, init))).rejects.toThrow();
  });

  it("it is there, there is none, or the server refuses to say (two cookies of the name)", async () => {
    const asked = (answer: Response) => {
      answers["/auth/console-session"] = () => answer;
      return session.askSession((path: string, init: object) => fetch(path, init));
    };
    expect(await asked(json(200, { session: OTHER }))).toEqual(OTHER);
    expect(await asked(json(200, { session: null }))).toBeNull();
    expect(await asked(refusal(400, { reason: "cookie_ambiguous" }))).toBeNull();
  });
});
