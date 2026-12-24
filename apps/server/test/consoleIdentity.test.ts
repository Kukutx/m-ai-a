/**
 * The classic console keeps nothing of whoever was signed in before (static/admin/lib/session.js): once that changes
 * (signed out, signed in as someone else), its requests still on their way are cancelled and never answer, so nothing is
 * drawn with them for the next one. With another person's session in the browser's cookie the page is loaded again for
 * them, and what whoever stays on it had sent is refused. The keep-alive tells the page when its session ended or became
 * someone else's; a sign-in moved into the cookie is told to the new console's tabs. The browser modules run on a small stand-in for the browser, in English;
 * e2e/console-identity.spec.js and e2e/console-cookie.spec.js check the same in a real one.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

type Answer = { status: number; body?: unknown };
type Sent = { url: string; init: RequestInit & { headers?: Record<string, string> }; answer: (a: Answer) => void };
type Info = { id: string; tenantId: string; actor: { type: string; id: string } };

/** The requests the page sent, each answered when the test says. */
let sent: Sent[] = [];
let reloads = 0;
let lookAgain: () => void = () => {};
/** Something is typed: the browser asks before the page is left, and the person stays. */
let typed = false;
let leaving: { fn: (e: unknown) => void; once: boolean }[] = [];
/** What this page told the other tabs, by channel. */
let told: string[] = [];
/** The channels this page listens on. */
let hears: { onmessage?: (e: { data: unknown }) => void }[] = [];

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
/** The page is still here well after the browser's question. */
const later = () => new Promise((r) => setTimeout(r, 1200));
const last = () => sent.at(-1)!;

const A: Info = { id: "ses_a", tenantId: "ten_1", actor: { type: "user", id: "usr_a" } };
const B: Info = { id: "ses_b", tenantId: "ten_1", actor: { type: "user", id: "usr_b" } };
/** Someone else's session that this page was loaded again for before. */
const KNOWN: Info = { ...B, id: "ses_b_known" };
const loadedForKnown = () => sessionStorage.setItem("m-ai-a-admin-loaded-for", KNOWN.id);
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
  g.window = {
    addEventListener: (type: string, fn: () => void, options?: { once?: boolean }) => {
      if (type === "focus") lookAgain = fn;
      if (type === "beforeunload") leaving.push({ fn, once: options?.once === true });
    },
  };
  g.location = {
    hash: "",
    pathname: "/admin/",
    reload: () => {
      reloads++;
      const e = { defaultPrevented: typed, preventDefault: () => void (e.defaultPrevented = true) };
      const asked = leaving;
      leaving = leaving.filter((l) => !l.once);
      for (const l of asked) l.fn(e);
    },
  };
  g.BroadcastChannel = class {
    onmessage?: (e: { data: unknown }) => void;
    constructor(readonly name: string) {
      hears.push(this);
    }
    postMessage = (data: unknown) => void told.push(`${this.name}: ${String(data)}`);
    close = () => void (hears = hears.filter((c) => c !== this));
  };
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
  typed = false;
  told = [];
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
    await later();
    expect(await outcome(call)).toBe(PENDING);
    expect([forgot, reloads]).toEqual([1, 1]);
  });

  it("someone else's session while something is typed: for whoever stays, all that found it is refused, after one question", async () => {
    let gone = 0;
    const ended: unknown[] = [];
    session.onSessionGone(() => gone++);
    ui.onSessionEnd((_key: string | null, sentOn: string | null) => {
      ended.push(sentOn);
      session.useSession(null);
      return true;
    });
    session.useSession(A);
    typed = true;
    const save = ui.api("POST", "/sources", { name: "typed" });
    const list = ui.api("GET", "/assistants");
    const file = ui.requestFile("/conversations/export", (r: { json: () => unknown }) => r.json());
    lookAgain();
    for (const p of [save, list, file]) p.catch(() => {});
    for (const s of sent.slice()) s.answer(changed(B));
    expect(await Promise.all([outcome(save), outcome(list), outcome(file)])).toEqual([PENDING, PENDING, PENDING]);
    await later();
    const refused = (await outcome(save)) as { error: unknown };
    expect(refused).toMatchObject({ error: { status: 401, code: "session_ended" } });
    expect(ui.errorText(refused.error)).toBe("Nothing was saved: someone else is signed in to this browser now. Sign in again, then try again.");
    const read = (await outcome(list)) as { error: unknown };
    expect(ui.errorText(read.error)).toBe("Your session ended or the key was revoked: sign in again, then try again.");
    expect(await outcome(file)).toMatchObject({ error: { status: 401, code: "session_ended" } });
    expect([reloads, sent.length, gone, ended]).toEqual([1, 4, 0, ["ses_a", "ses_a", "ses_a"]]);
  });

  it("someone else's session while something is typed: a save sent before still answers as the server did it", async () => {
    session.useSession(A);
    typed = true;
    const before = ui.api("POST", "/sources", { name: "sent before" });
    const after = ui.api("POST", "/sources", { name: "sent after" });
    after.catch(() => {});
    sent[1]!.answer(changed(B));
    await tick();
    expect([reloads, sent[0]!.init.signal!.aborted]).toEqual([1, false]);
    sent[0]!.answer({ status: 201, body: { id: "src_saved" } });
    expect(await outcome(before)).toEqual({ value: { id: "src_saved" } });
    await later();
    expect(await outcome(after)).toMatchObject({ error: { code: "session_ended" } });
  });

  it("someone else's session while something is typed, then signed out: the save never answers on the next page", async () => {
    session.useSession(A);
    typed = true;
    const save = ui.api("POST", "/sources", { name: "typed" });
    const file = ui.requestFile("/conversations/export", (r: { json: () => unknown }) => r.json());
    for (const s of sent.slice()) s.answer(changed(B));
    await tick();
    session.changeIdentity();
    await later();
    expect([await outcome(save), await outcome(file)]).toEqual([PENDING, PENDING]);
  });

  it("someone else's session the page was loaded again for already: no second time, and the call is refused as after an ended session", async () => {
    const told: unknown[] = [];
    ui.onSessionEnd((_key: string | null, sentOn: string | null) => {
      told.push(sentOn);
      return true;
    });
    session.useSession(A);
    // The page that was loaded again for them still is not theirs.
    loadedForKnown();
    const write = ui.api("POST", "/sources", { name: "typed by the one before" });
    expect(last().init.headers).toMatchObject({ "x-m-ai-a-session": "ses_a" });
    last().answer(changed(KNOWN));
    expect(await outcome(write)).toMatchObject({ error: { status: 401, code: "session_ended" } });
    const file = ui.requestFile("/conversations/export", (r: { json: () => unknown }) => r.json());
    last().answer(changed(KNOWN));
    expect(await outcome(file)).toMatchObject({ error: { status: 401, code: "session_ended" } });
    expect([reloads, told]).toEqual([0, ["ses_a", "ses_a"]]);
    // Yet another session is another person's sign-in: once for that one.
    void ui.api("GET", "/assistants");
    last().answer(changed({ ...B, id: "ses_b2" }));
    await tick();
    expect(reloads).toBe(1);
  });

  it("another session found by a request sent before this tab lost its own reloads nothing", async () => {
    session.useSession(A);
    const calls = [ui.api("GET", "/assistants"), ui.requestFile("/conversations/export", (r: { json: () => unknown }) => r.json())];
    for (const c of calls) c.catch(() => {});
    session.useSession(null);
    for (const s of sent) s.answer(changed({ ...A, id: "ses_a2" }));
    expect(await outcome(calls[0]!)).toMatchObject({ error: { status: 401, code: "session_ended" } });
    expect(await outcome(calls[1]!)).toMatchObject({ error: { status: 401, code: "session_ended" } });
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

  it("the same person in another role, with something typed: a save refused after Stay does not speak of someone else", async () => {
    session.useSession({ ...A, actor: { ...A.actor, role: "admin" } });
    typed = true;
    const save = ui.api("POST", "/sources", { name: "typed" });
    save.catch(() => {});
    last().answer(changed({ ...A, id: "ses_a2", actor: { ...A.actor, role: "agent" } }));
    await later();
    const refused = (await outcome(save)) as { error: unknown };
    expect(ui.errorText(refused.error)).toBe("Your session ended or the key was revoked: sign in again, then try again.");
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
    // The exports the page makes itself, and a visitor's file, the same way.
    const own = ui.requestFile("/conversations/export?days=30", read, true);
    last().answer({ status: 401, body: { error: { code: "unauthorized", message: "refused" } } });
    expect(await outcome(own)).toMatchObject({ error: { status: 401, code: "session_ended" } });
    expect(told).toEqual(["ses_a", "ses_a2", "ses_a2"]);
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

  it("asks at once when somebody signs out in another tab, and nothing when they sign in or this tab runs on no session", async () => {
    const word = (data: string) => hears.forEach((c) => c.onmessage?.({ data }));
    let gone = 0;
    session.onSessionGone(() => gone++);
    session.useSession(A);
    word("in");
    expect(keepAlive()).toHaveLength(0);
    word("out");
    expect(keepAlive()).toHaveLength(1);
    // Another session's: this one goes on.
    keepAlive()[0]!.answer({ status: 204 });
    await tick();
    await tick();
    expect(gone).toBe(0);
    word("out");
    keepAlive()[1]!.answer({ status: 401, body: { error: { code: "unauthorized", details: { reason: "session_ended" } } } });
    await tick();
    await tick();
    expect(gone).toBe(1);
    session.useSession(null);
    word("out");
    expect(keepAlive()).toHaveLength(2);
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
    loadedForKnown();
    lookAgain();
    keepAlive()[0]!.answer(changed(KNOWN));
    await tick();
    await tick();
    expect([reloads, gone]).toEqual([0, 1]);
  });

  it("finds someone else's session while something is typed: the page is told once the person stayed, and asked again meanwhile", async () => {
    let gone = 0;
    session.onSessionGone(() => (gone++, session.useSession(null)));
    session.useSession(A);
    typed = true;
    for (let i = 0; i < 2; i++) {
      lookAgain();
      expect(keepAlive()).toHaveLength(i + 1);
      keepAlive()[i]!.answer(changed(B));
      await tick();
      await tick();
    }
    expect([reloads, gone]).toEqual([1, 0]);
    await later();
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
    keepAlive()[0]!.answer({ status: 401, body: { error: { code: "unauthorized", details: { reason: "session_ended" } } } });
    await tick();
    expect(gone).toBe(0);
    lookAgain();
    expect(keepAlive()).toHaveLength(2);
  });

  it("is not sent when the tab runs on its own credential", () => {
    lookAgain();
    expect(keepAlive()).toHaveLength(0);
  });

  it("a refused code of an authenticator app is its own error, not the end of the session; nor is a page with 401 in the place of the answer; any other 401 is", async () => {
    const ended: unknown[] = [];
    ui.onSessionEnd((key: unknown) => (ended.push(key), true));
    for (const reason of ["code_wrong", "code_used"]) {
      const p = ui.api("POST", "/me/totp/confirm", { code: "123456" });
      last().answer({ status: 401, body: { error: { code: "unauthorized", message: "the code is wrong", details: { reason } } } });
      const { error } = (await outcome(p)) as { error: { status: number; details: { reason: string } } };
      expect([error.status, error.details.reason]).toEqual([401, reason]);
    }
    for (const body of [undefined, { error: "denied" }]) {
      const p = ui.api("GET", "/me");
      last().answer({ status: 401, body });
      expect(((await outcome(p)) as { error: { status: number; code?: string } }).error).toMatchObject({ status: 401, code: undefined });
    }
    expect(ended).toEqual([]);
    for (const body of [{ error: { code: "unauthorized", details: { reason: "session_ended" } } }, { error: { code: "unauthorized", message: "missing or invalid credentials" } }]) {
      const p = ui.api("GET", "/me");
      last().answer({ status: 401, body });
      expect(((await outcome(p)) as { error: { code: string } }).error.code).toBe("session_ended");
    }
    expect(ended).toHaveLength(2);
  });

  it("a page's refresh waits while this tab is signed out under it, and goes on once signed in again", async () => {
    // @ts-expect-error plain browser module without types
    const nav = await import("../static/admin/lib/nav.js");
    let ran = 0;
    const KEY = "m-ai-a-admin-key";
    sessionStorage.removeItem(KEY);
    nav.refreshLater(() => ran++, 20);
    await new Promise((r) => setTimeout(r, 150));
    expect(ran).toBe(0);
    sessionStorage.setItem(KEY, "ga_cs_again");
    await new Promise((r) => setTimeout(r, 100));
    sessionStorage.removeItem(KEY);
    expect(ran).toBe(1);
    // Opening a page still cancels one that waits.
    nav.refreshLater(() => ran++, 20);
    await new Promise((r) => setTimeout(r, 60));
    nav.cancelRefresh();
    sessionStorage.setItem(KEY, "ga_cs_again");
    await new Promise((r) => setTimeout(r, 100));
    sessionStorage.removeItem(KEY);
    expect(ran).toBe(1);
  });
});

describe("a tab without its sign-in that looks for the browser's session", () => {
  /** The module as a page just loaded has it: what the server serves is asked once per page. */
  const loaded = async () => {
    vi.resetModules();
    // @ts-expect-error plain browser module without types
    return (await import("../static/admin/lib/session.js")) as { browserSession: () => Promise<Info | null> };
  };

  it("asks nothing and finds none where the new console is off, or served to the provider's staff alone", async () => {
    const found = (await loaded()).browserSession();
    last().answer({ status: 200, body: { password: { enabled: true } } });
    expect(await outcome(found)).toEqual({ value: null });
    expect(sent.map((s) => s.url)).toEqual(["/auth/methods"]);
  });

  it("asks the server each time where the new console is served to everyone", async () => {
    const page = await loaded();
    const found = page.browserSession();
    last().answer({ status: 200, body: { consolePreview: true } });
    await tick();
    last().answer({ status: 200, body: { session: A } });
    expect(await outcome(found)).toEqual({ value: A });
    const afterSignOut = page.browserSession();
    await tick();
    last().answer({ status: 200, body: { session: null } });
    expect(await outcome(afterSignOut)).toEqual({ value: null });
    expect(sent.map((s) => s.url)).toEqual(["/auth/methods", "/auth/console-session", "/auth/console-session"]);
  });
});

describe("a sign-in moved into the browser's cookie", () => {
  it("is told to the new console's tabs, once it is there", async () => {
    const refused = session.handOver("ga_cs_refused");
    last().answer({ status: 409, body: { error: { code: "conflict" } } });
    expect(await refused).toMatchObject({ ok: false, status: 409 });
    expect(told).toEqual([]);
    const moved = session.handOver("ga_cs_moved");
    expect(told).toEqual([]);
    last().answer({ status: 200, body: { session: A } });
    expect(await moved).toMatchObject({ ok: true });
    expect(told).toEqual(["m-ai-a-console-session: in"]);
  });
});
