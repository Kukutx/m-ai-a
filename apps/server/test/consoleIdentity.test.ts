/**
 * The classic console keeps nothing of whoever was signed in before (static/admin/lib/session.js): once that changes
 * (signed out, signed in as someone else, another person's session in the browser's cookie), its requests still on their
 * way are cancelled and never answer, so nothing is drawn with them for the next one; the keep-alive tells the page when
 * its session ended or became someone else's. The browser modules run on a small stand-in for the browser, in English;
 * e2e/console-identity.spec.js and e2e/console-cookie.spec.js check the same in a real one.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

type Answer = { status: number; body?: unknown };
type Sent = { url: string; init: RequestInit & { headers?: Record<string, string> }; answer: (a: Answer) => void };
type Info = { id: string; tenantId: string; actor: { type: string; id: string } };

/** The requests the page sent, each answered when the test says. */
let sent: Sent[] = [];
let reloads = 0;
let lookAgain: () => void = () => {};

/** The browser modules (plain JavaScript, no types). */
let session: any;
let ui: any;

const response = ({ status, body }: Answer) => ({
  ok: status >= 200 && status < 300,
  status,
  headers: new Map<string, string>(),
  json: async () => {
    if (body === undefined) throw new SyntaxError("no body");
    return body;
  },
});

const PENDING = "still waiting";
/** What a promise came to within a moment: its value, its error, or PENDING. */
const outcome = (p: Promise<unknown>) =>
  Promise.race([p.then((value) => ({ value }), (error) => ({ error })), new Promise((r) => setTimeout(r, 30, PENDING))]);
const tick = () => new Promise((r) => setTimeout(r, 0));
const last = () => sent.at(-1)!;

const A: Info = { id: "ses_a", tenantId: "ten_1", actor: { type: "user", id: "usr_a" } };
const changed = (session: Info) => ({ status: 409, body: { error: { code: "conflict", details: { reason: "session_changed", session } } } });

beforeAll(async () => {
  const g = globalThis as Record<string, unknown>;
  const storage = () => {
    const m = new Map<string, string>();
    return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, String(v)), removeItem: (k: string) => void m.delete(k) };
  };
  g.localStorage = storage();
  (g.localStorage as { setItem: (k: string, v: string) => void }).setItem("m-ai-a-admin-lang", "en");
  g.sessionStorage = storage();
  Object.defineProperty(globalThis, "navigator", { value: { languages: ["en"], language: "en" }, configurable: true });
  g.document = { documentElement: {}, visibilityState: "visible", getElementById: () => null, querySelector: () => null, querySelectorAll: () => [], addEventListener() {} };
  g.window = { addEventListener: (type: string, fn: () => void) => type === "focus" && (lookAgain = fn) };
  g.location = { hash: "", pathname: "/admin/", reload: () => void reloads++ };
  g.fetch = (url: string, init: Sent["init"] = {}) =>
    new Promise((resolve, reject) => {
      init.signal?.addEventListener("abort", () => reject(new DOMException("cancelled", "AbortError")));
      sent.push({ url: String(url), init, answer: (a) => resolve(response(a)) });
    });
  // @ts-expect-error plain browser module without types
  session = await import("../static/admin/lib/session.js");
  // @ts-expect-error plain browser module without types
  ui = await import("../static/admin/lib/ui.js");
});

beforeEach(() => {
  sent = [];
  reloads = 0;
  sessionStorage.removeItem("m-ai-a-admin-loaded-for");
  session.useSession(null);
  session.onLookedAtWithoutSession(() => {});
  session.onSessionGone(() => {});
  session.onSessionSwitch(null);
  ui.onConfirmRequired(null);
  ui.onSessionEnd(() => false);
});

afterAll(() => session.useSession(null));

describe("a request of whoever is signed in", () => {
  it("is cancelled once that changes, and never answers", async () => {
    const asked = session.requestAs("/v1/admin/conversations", {}, (r: { json: () => unknown }) => r.json());
    const signal = sent[0]!.init.signal!;
    expect(signal.aborted).toBe(false);
    session.changeIdentity();
    expect(signal.aborted).toBe(true);
    sent[0]!.answer({ status: 200, body: { items: ["of the one before"] } });
    expect(await outcome(asked)).toBe(PENDING);
  });

  it("an answer that came before the change but is read after it is dropped too", async () => {
    let read: (v: unknown) => void = () => {};
    const asked = session.requestAs("/v1/admin/conversations", {}, () => new Promise((r) => (read = r)));
    sent[0]!.answer({ status: 200 });
    await tick();
    session.changeIdentity();
    read({ items: ["of the one before"] });
    expect(await outcome(asked)).toBe(PENDING);
  });

  it("one sent after the change answers as usual, and each module forgets once per change", async () => {
    let forgot = 0;
    session.onIdentityChange(() => forgot++);
    session.changeIdentity();
    expect(forgot).toBe(1);
    const asked = session.requestAs("/v1/admin/me", {}, (r: { json: () => unknown }) => r.json());
    sent[0]!.answer({ status: 200, body: { id: "usr_b" } });
    expect(await outcome(asked)).toMatchObject({ value: { data: { id: "usr_b" } } });
  });

  it("the same person whose role or sites changed: each module forgets, and their request on its way still answers", async () => {
    let forgot = 0;
    session.onIdentityChange(() => forgot++);
    const asked = session.requestAs("/v1/admin/sources", { method: "POST" }, (r: { json: () => unknown }) => r.json());
    session.forgetKept();
    expect(forgot).toBe(1);
    expect(sent[0]!.init.signal!.aborted).toBe(false);
    sent[0]!.answer({ status: 201, body: { id: "src_saved" } });
    expect(await outcome(asked)).toMatchObject({ value: { data: { id: "src_saved" } } });
  });
});

describe("api() on the browser's console session", () => {
  it("a call asked to be confirmed while the person signs out ends nothing: no error shows on the next page", async () => {
    session.useSession(A);
    ui.onConfirmRequired(async () => {
      session.changeIdentity();
      return false;
    });
    const call = ui.api("POST", "/keys", { name: "made" });
    last().answer({ status: 403, body: { error: { code: "forbidden", details: { reason: "confirm_required", action: "keys.create", methods: ["key"] } } } });
    expect(await outcome(call)).toBe(PENDING);
  });

  it("a confirmation refused by the same person is the call's error", async () => {
    session.useSession(A);
    ui.onConfirmRequired(async () => false);
    const call = ui.api("POST", "/keys", { name: "made" });
    last().answer({ status: 403, body: { error: { code: "forbidden", details: { reason: "confirm_required", action: "keys.create", methods: ["key"] } } } });
    expect(await outcome(call)).toMatchObject({ error: { status: 403 } });
  });

  it("someone else's session in the cookie: the page forgets, then loads afresh, and the call never answers", async () => {
    let forgot = 0;
    session.onIdentityChange(() => forgot++);
    session.useSession(A);
    const call = ui.api("GET", "/assistants");
    expect(last().init.headers).toMatchObject({ "x-m-ai-a-session": "ses_a" });
    last().answer(changed({ id: "ses_b", tenantId: "ten_1", actor: { type: "user", id: "usr_b" } }));
    expect(await outcome(call)).toBe(PENDING);
    expect([forgot, reloads]).toEqual([1, 1]);
  });

  it("someone else's session the page was loaded again for already: no second time, and the call is refused as after an ended session", async () => {
    const B = { id: "ses_b", tenantId: "ten_1", actor: { type: "user", id: "usr_b" } };
    const told: unknown[] = [];
    ui.onSessionEnd((_key: string | null, sentOn: string | null) => {
      told.push(sentOn);
      return true;
    });
    session.useSession(A);
    void ui.api("GET", "/assistants");
    last().answer(changed(B));
    await tick();
    expect(reloads).toBe(1);
    // The person chose to stay, or the page that was loaded again still is not theirs.
    const write = ui.api("POST", "/sources", { name: "typed by the one before" });
    expect(last().init.headers).toMatchObject({ "x-m-ai-a-session": "ses_a" });
    last().answer(changed(B));
    expect(await outcome(write)).toMatchObject({ error: { status: 401, code: "session_ended" } });
    const file = ui.requestFile("/conversations/export", (r: { json: () => unknown }) => r.json());
    last().answer(changed(B));
    expect(await outcome(file)).toMatchObject({ value: { res: { ok: false, status: 401 } } });
    expect([reloads, told]).toEqual([1, ["ses_a", "ses_a"]]);
    // Yet another session is another person's sign-in: once for that one.
    void ui.api("GET", "/assistants");
    last().answer(changed({ ...B, id: "ses_b2" }));
    await tick();
    expect(reloads).toBe(2);
  });

  it("another session found by a request sent before this tab lost its own reloads nothing", async () => {
    session.useSession(A);
    const calls = [ui.api("GET", "/assistants"), ui.requestFile("/conversations/export", (r: { json: () => unknown }) => r.json())];
    session.useSession(null);
    for (const s of sent) s.answer(changed({ ...A, id: "ses_a2" }));
    expect(await outcome(calls[0]!)).toMatchObject({ error: { status: 401, code: "session_ended" } });
    expect(await outcome(calls[1]!)).toMatchObject({ value: { res: { ok: false, status: 401 } } });
    expect(reloads).toBe(0);
  });

  it("the same person signed in again elsewhere: the call is sent again on the new session", async () => {
    session.useSession(A);
    const call = ui.api("GET", "/assistants");
    last().answer(changed({ ...A, id: "ses_a2" }));
    await tick();
    expect(last().init.headers).toMatchObject({ "x-m-ai-a-session": "ses_a2" });
    last().answer({ status: 200, body: [] });
    expect(await outcome(call)).toEqual({ value: [] });
    expect(reloads).toBe(0);
  });

  it("the same person on a new session: the page is told once, to ask who they are now (their sites may have changed)", async () => {
    let told = 0;
    session.onSessionSwitch(() => told++);
    session.useSession(A);
    const calls = [ui.api("GET", "/assistants"), ui.api("GET", "/widgets")];
    for (const s of sent.slice()) s.answer(changed({ ...A, id: "ses_a2" }));
    await tick();
    expect(told).toBe(1);
    expect(session.cookieSession().id).toBe("ses_a2");
    for (const s of sent.slice(2)) s.answer({ status: 200, body: [] });
    expect(await Promise.all(calls)).toEqual([[], []]);
  });

  it("the same person in another role (lowered meanwhile): the page forgets, then loads afresh, and the call never answers", async () => {
    let forgot = 0;
    session.onIdentityChange(() => forgot++);
    session.useSession({ ...A, actor: { ...A.actor, role: "admin" } });
    const call = ui.api("GET", "/assistants");
    last().answer(changed({ ...A, id: "ses_a2", actor: { ...A.actor, role: "agent" } }));
    expect(await outcome(call)).toBe(PENDING);
    expect([forgot, reloads]).toEqual([1, 1]);
  });
});

describe("a file of the admin API (downloads, exports, attachments) on the browser's console session", () => {
  const read = (r: { json: () => unknown }) => r.json();

  it("the same person signed in again elsewhere: it is asked again on the new session", async () => {
    session.useSession(A);
    const file = ui.requestFile("/conversations/export?format=json", read);
    expect(last().url).toBe("/v1/admin/conversations/export?format=json");
    last().answer(changed({ ...A, id: "ses_a2" }));
    await tick();
    expect(sent).toHaveLength(2);
    expect(last().init.headers).toMatchObject({ "x-m-ai-a-session": "ses_a2" });
    last().answer({ status: 200, body: { items: [] } });
    expect(await outcome(file)).toMatchObject({ value: { res: { status: 200 }, data: { items: [] } } });
    expect(reloads).toBe(0);
  });

  it("someone else's session: the page forgets, then loads afresh, and the file never comes", async () => {
    session.useSession(A);
    const file = ui.requestFile("/conversations/export", read);
    last().answer(changed({ id: "ses_b", tenantId: "ten_1", actor: { type: "user", id: "usr_b" } }));
    expect(await outcome(file)).toBe(PENDING);
    expect([sent.length, reloads]).toEqual([1, 1]);
  });

  it("another refusal is the answer as it came, asked once", async () => {
    session.useSession(A);
    const file = ui.requestFile("/conversations/export", read);
    last().answer({ status: 403, body: { error: { code: "forbidden" } } });
    expect(await outcome(file)).toMatchObject({ value: { res: { status: 403 }, data: { error: { code: "forbidden" } } } });
    expect([sent.length, reloads]).toEqual([1, 0]);
  });

  it("a download refused late, sent on the session before the tab found the new one, ends nothing; one refused on the session in use ends it", async () => {
    const told: unknown[] = [];
    // As lib/auth.js decides: ended only when the refused request was sent on the session in use.
    ui.onSessionEnd((key: string | null, sentOn = session.cookieSession()?.id ?? null) => {
      told.push(sentOn);
      return !key && sentOn === (session.cookieSession()?.id ?? null);
    });
    session.useSession(A);
    const late = ui.downloadFile("/conversations/export", "export.json");
    session.useSession({ ...A, id: "ses_a2" });
    last().answer({ status: 401, body: { error: { code: "unauthorized", message: "refused" } } });
    expect(await outcome(late)).toMatchObject({ error: { status: 401, code: "unauthorized" } });

    const now = ui.downloadFile("/conversations/export", "export.json");
    last().answer({ status: 401, body: { error: { code: "unauthorized", message: "refused" } } });
    expect(await outcome(now)).toMatchObject({ error: { status: 401, code: "session_ended" } });
    expect(told).toEqual(["ses_a", "ses_a2"]);
    expect(reloads).toBe(0);
  });
});

describe("the keep-alive, when the tab is looked at again", () => {
  const keepAlive = () => sent.filter((s) => s.url === "/v1/admin/session/keep-alive");

  it("finds the session ended: the page is told", async () => {
    let gone = 0;
    session.onSessionGone(() => gone++);
    session.useSession(A);
    lookAgain();
    expect(keepAlive()).toHaveLength(1);
    expect(keepAlive()[0]!.init.headers).toMatchObject({ "x-m-ai-a-console": "1", "x-m-ai-a-session": "ses_a" });
    keepAlive()[0]!.answer({ status: 401, body: { error: { code: "unauthorized", details: { reason: "session_ended" } } } });
    await tick();
    await tick();
    expect(gone).toBe(1);
  });

  it("finds someone else's session: the page forgets and loads afresh; the same person's goes on with the new one", async () => {
    let forgot = 0;
    session.onIdentityChange(() => forgot++);
    session.useSession(A);
    lookAgain();
    keepAlive()[0]!.answer(changed({ id: "ses_b", tenantId: "ten_1", actor: { type: "user", id: "usr_b" } }));
    await tick();
    await tick();
    expect([forgot, reloads]).toEqual([1, 1]);

    session.useSession(A);
    lookAgain();
    keepAlive()[1]!.answer(changed({ ...A, id: "ses_a2" }));
    await tick();
    await tick();
    expect([reloads, session.cookieSession()?.id]).toEqual([1, "ses_a2"]);
  });

  it("finds someone else's session the page was loaded again for already: the page is told that its own ended", async () => {
    let gone = 0;
    session.onSessionGone(() => (gone++, session.useSession(null)));
    session.useSession(A);
    for (let i = 0; i < 2; i++) {
      lookAgain();
      keepAlive()[i]!.answer(changed({ id: "ses_b", tenantId: "ten_1", actor: { type: "user", id: "usr_b" } }));
      await tick();
      await tick();
    }
    expect([reloads, gone]).toEqual([1, 1]);
  });

  it("without a session the page is told to look for one: when looked at, and after a check that lost its own meanwhile", async () => {
    let looked = 0;
    session.onLookedAtWithoutSession(() => looked++);
    session.useSession(A);
    lookAgain();
    expect(looked).toBe(0);
    session.useSession(null);
    keepAlive()[0]!.answer(changed({ ...A, id: "ses_a2" }));
    await tick();
    await tick();
    expect(looked).toBe(1);
    lookAgain();
    expect([looked, keepAlive().length, reloads]).toEqual([2, 1, 0]);
  });

  it("one on its way when whoever is signed in changes does nothing, and does not hold up the next", async () => {
    let gone = 0;
    session.onSessionGone(() => gone++);
    session.useSession(A);
    lookAgain();
    session.changeIdentity();
    keepAlive()[0]!.answer({ status: 401, body: {} });
    await tick();
    expect(gone).toBe(0);
    lookAgain();
    expect(keepAlive()).toHaveLength(2);
  });

  it("is not sent when the tab runs on its own credential", () => {
    lookAgain();
    expect(keepAlive()).toHaveLength(0);
  });
});
