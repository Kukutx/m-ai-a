// @vitest-environment happy-dom
/**
 * The visitor's identity in the browser (1.0.55): a visitor of before keeps their state when the server names them by a
 * tag of their id; a session refused in one tab does not drop the one other tabs keep; too many requests says when to
 * try again; the event stream reads every line end and closes the body when it stops early.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError, Client, parseSse, retryLeft } from "../src/client.js";
import { errorText, retryWhen } from "../src/format.js";
import en from "../src/i18n/en.js";
import it_ from "../src/i18n/it.js";
import zh from "../src/i18n/zh.js";

class MemoryStorage implements Storage {
  private items = new Map<string, string>();
  get length() {
    return this.items.size;
  }
  key(i: number) {
    return [...this.items.keys()][i] ?? null;
  }
  getItem(k: string) {
    return this.items.get(k) ?? null;
  }
  setItem(k: string, v: string) {
    this.items.set(k, String(v));
  }
  removeItem(k: string) {
    this.items.delete(k);
  }
  clear() {
    this.items.clear();
  }
}

beforeEach(() => {
  vi.stubGlobal("localStorage", new MemoryStorage());
  vi.stubGlobal("sessionStorage", new MemoryStorage());
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

const KEY = (name: string) => `m-ai-a:wgt_1:${name}`;
const hour = () => new Date(Date.now() + 3600_000).toISOString();
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
/** A tag as servers from 1.0.55 make it (any 32 hex digits do here). */
const tagOf = (id: string) => `anon:${[...id].map((c) => c.charCodeAt(0).toString(16)).join("").padEnd(32, "0").slice(0, 32)}`;

/** The server: sessions named as servers `before` 1.0.55 named them (`anon:<id>`) or by a tag; tokens numbered. */
function server(o: { before: boolean }) {
  let n = 0;
  const f = vi.fn(async (url: string, init?: RequestInit) => {
    const path = new URL(url).pathname;
    if (path.endsWith("/config")) return json({ widgetId: "wgt_1", theme: {}, features: {}, access: "anyone" });
    if (path === "/v1/sessions") {
      const b = JSON.parse(String(init!.body)) as { anonymousId: string };
      return json({ token: `tok_${++n}`, expiresAt: hour(), subject: { id: o.before ? `anon:${b.anonymousId}` : tagOf(b.anonymousId), kind: "anonymous", name: null } }, 201);
    }
    return json({ items: [] });
  });
  vi.stubGlobal("fetch", f);
  return { sessions: () => f.mock.calls.filter(([u]) => String(u).endsWith("/v1/sessions")).map(([, i]) => JSON.parse(String(i!.body)) as Record<string, string>) };
}
async function page() {
  const c = new Client("https://a.example", "wgt_1", "it");
  const identity = vi.fn();
  c.onIdentity = identity;
  await c.config();
  await c.canStart();
  return { c, identity };
}
const work = (c: Client) => {
  c.set("conversation", "conv_1");
  c.set("notices", JSON.stringify({ conv_1: [{ a: null, t: "Maria joined the conversation" }] }));
  c.set("lang", "en");
};
const kept = () => Object.fromEntries(["conversation", "notices", "lang"].map((k) => [k, localStorage.getItem(KEY(k))]));

describe("a visitor of before 1.0.55, after the upgrade", () => {
  it("keeps their conversation: their session starts again once, named by the tag, and the next page uses it", async () => {
    server({ before: true });
    work((await page()).c);
    const anon = localStorage.getItem(KEY("anon"));
    const before = kept();
    const now = server({ before: false });
    const upgraded = await page();
    // The session kept from before names them by the id itself: started again, with the same id.
    expect(now.sessions()).toEqual([expect.objectContaining({ anonymousId: anon })]);
    expect(upgraded.identity).not.toHaveBeenCalled();
    expect(kept()).toEqual(before);
    expect(JSON.parse(localStorage.getItem(KEY("session"))!).subject.id).toBe(tagOf(anon!));
    // From now on as any visitor: the kept session is used, everything stays.
    const next = await page();
    expect(now.sessions()).toHaveLength(1);
    expect(next.identity).not.toHaveBeenCalled();
    expect(kept()).toEqual(before);
    expect(localStorage.getItem(KEY("anon"))).toBe(anon);
  });

  it("another visitor's state is still not theirs", async () => {
    server({ before: true });
    work((await page()).c);
    // Someone else's id here now (the state was kept for the one before).
    localStorage.setItem(KEY("anon"), "Zz9_yY8-xX7wW6vV5uU4tT3s");
    localStorage.removeItem(KEY("session"));
    server({ before: false });
    const other = await page();
    expect(other.identity).toHaveBeenCalledOnce();
    expect(kept()).toEqual({ conversation: null, notices: null, lang: null });
  });
});

describe("tabs share the kept session", () => {
  /** The server: refuses the tokens in `refused` (401), answers the rest; sessions numbered. */
  function serverRefusing(refused: Set<string>) {
    let n = 0;
    const f = vi.fn(async (url: string, init?: RequestInit) => {
      const path = new URL(url).pathname;
      if (path.endsWith("/config")) return json({ widgetId: "wgt_1", theme: {}, features: {}, access: "anyone" });
      if (path === "/v1/sessions") return json({ token: `tok_${++n}`, expiresAt: hour(), subject: { id: tagOf(`v${n}`), kind: "anonymous", name: null } }, 201);
      const token = new Headers(init?.headers).get("authorization")?.slice("Bearer ".length) ?? "";
      if (refused.has(token)) return json({ error: { code: "unauthorized", message: "invalid or expired session token" } }, 401);
      if (path.endsWith("/events")) {
        // Open until the page stops it, as a stream is.
        const body = new ReadableStream<Uint8Array>({
          start(c) {
            c.enqueue(new TextEncoder().encode(": keepalive\n\n"));
            init?.signal?.addEventListener("abort", () => c.error(new DOMException("aborted", "AbortError")));
          },
        });
        return new Response(body, { status: 200, headers: { "content-type": "text/event-stream" } });
      }
      return json({ items: [] });
    });
    vi.stubGlobal("fetch", f);
    return { f, sessions: () => f.mock.calls.filter(([u]) => String(u).endsWith("/v1/sessions")).length };
  }
  const stored = () => (JSON.parse(localStorage.getItem(KEY("session")) ?? "null") as { token: string } | null)?.token ?? null;
  /** Tab A holds tok_1; tab B started tok_2 meanwhile, which the browser keeps; then tok_1 is refused. */
  async function twoTabs() {
    const refused = new Set<string>();
    const s = serverRefusing(refused);
    const a = new Client("https://a.example", "wgt_1", "it");
    await a.config();
    await a.canStart();
    localStorage.removeItem(KEY("session")); // e.g. kept in another language, or past its time, when B loaded
    const b = new Client("https://a.example", "wgt_1", "it");
    await b.config();
    await b.canStart();
    expect(stored()).toBe("tok_2");
    refused.add("tok_1");
    return { a, b, s, refused };
  }

  it("a request refused in one tab drops that tab's session only; it goes on with the one the browser keeps", async () => {
    const { a, s } = await twoTabs();
    expect(await a.listConversations()).toEqual({ items: [] });
    expect(stored()).toBe("tok_2");
    expect(s.sessions()).toBe(2); // none more: tab A took the kept one
  });

  it("a stream refused in one tab: the same", async () => {
    for (const stream of ["run", "follow"] as const) {
      localStorage.clear();
      const { a, s } = await twoTabs();
      const abort = new AbortController();
      const events = stream === "run" ? a.streamRun("run_1", () => {}, abort.signal) : a.followConversation("conv_1", () => {}, abort.signal);
      await vi.waitFor(() => expect(s.f.mock.calls.filter(([u, i]) => String(u).includes("/events") && new Headers(i?.headers).get("authorization") === "Bearer tok_2").length).toBeGreaterThan(0), { timeout: 3000 });
      abort.abort();
      await events.catch(() => {});
      expect(stored(), stream).toBe("tok_2");
      expect(s.sessions(), stream).toBe(2);
    }
  });

  it("the kept session refused too: a new one, once", async () => {
    const { a, s, refused } = await twoTabs();
    refused.add("tok_2");
    expect(await a.listConversations()).toEqual({ items: [] });
    expect(s.sessions()).toBe(3);
    expect(stored()).toBe("tok_3");
  });

  it("the session the browser keeps refused: dropped there too, as before", async () => {
    const refused = new Set<string>();
    const s = serverRefusing(refused);
    const a = new Client("https://a.example", "wgt_1", "it");
    await a.config();
    await a.canStart();
    refused.add("tok_1");
    await a.listConversations();
    expect(stored()).toBe("tok_2");
    expect(s.sessions()).toBe(2);
  });
});

describe("too many requests", () => {
  const limited = (headers: Record<string, string>) => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) =>
        new URL(url).pathname === "/v1/sessions"
          ? json({ token: "tok", expiresAt: hour(), subject: { id: tagOf("x"), kind: "anonymous", name: null } }, 201)
          : new Response(JSON.stringify({ error: { code: "rate_limited", message: "too many requests, slow down" } }), { status: 429, headers: { "content-type": "application/json", ...headers } }),
      ),
    );
    return new Client("https://a.example", "wgt_1", "it").createConversation().catch((e: unknown) => e as ApiError);
  };

  it("says when to try again, in the visitor's language, counting down; then the plain text", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-17T10:00:00Z"));
    const err = await limited({ "retry-after": "42" });
    expect(retryLeft(err)).toBe(42);
    expect(errorText(it_, err, "it")).toBe("Hai inviato troppi messaggi in poco tempo. Puoi riprovare tra 42 secondi.");
    expect(errorText(en, err, "en")).toBe("You're sending messages too quickly. You can try again in 42 seconds.");
    expect(errorText(zh, err, "zh")).toBe("发送太频繁了，请42秒钟后再试。");
    vi.setSystemTime(new Date("2026-12-17T10:00:41.200Z"));
    expect(errorText(it_, err, "it")).toBe("Hai inviato troppi messaggi in poco tempo. Puoi riprovare tra 1 secondo.");
    vi.setSystemTime(new Date("2026-12-17T10:00:42Z"));
    expect(retryLeft(err)).toBe(0);
    expect(errorText(it_, err, "it")).toBe(it_.errorRateLimited);
    // Without the language (callers not told yet) and without a wait: the plain text.
    expect(errorText(it_, await limited({ "retry-after": "42" }))).toBe(it_.errorRateLimited);
    expect(errorText(it_, await limited({}), "it")).toBe(it_.errorRateLimited);
  });

  it("a wait in minutes or hours reads so", async () => {
    expect(retryWhen("it", 99)).toBe("tra 99 secondi");
    expect(retryWhen("it", 150)).toBe("tra 3 minuti");
    expect(retryWhen("en", 3600)).toBe("in 60 minutes");
    expect(retryWhen("en", 86_400)).toBe("in 24 hours");
    expect((await limited({ "retry-after": "soon" })).retryAfter).toBeNull();
  });
});

describe("the event stream", () => {
  function streamOf(parts: string[], onCancel?: () => void, open = false): ReadableStream<Uint8Array> {
    const enc = new TextEncoder();
    return new ReadableStream({
      start(c) {
        for (const p of parts) c.enqueue(enc.encode(p));
        if (!open) c.close();
      },
      cancel() {
        onCancel?.();
      },
    });
  }
  const all = async (s: ReadableStream<Uint8Array>) => {
    const out = [];
    for await (const e of parseSse(s)) out.push(e);
    return out;
  };

  it("reads lines that end with a lone CR, also split across chunks, and CRLF split between two", async () => {
    expect(await all(streamOf(["id: 1\rdata: a\r\r", "data: b\r", "\rdata: c\r\n", "\r\n"]))).toEqual([
      { event: "message", data: "a", id: "1" },
      { event: "message", data: "b", id: "1" },
      { event: "message", data: "c", id: "1" },
    ]);
    // A CR last in a chunk and the LF first in the next are one line end, not two.
    expect(await all(streamOf(["data: a\r", "\ndata: b\r\n\r\n"]))).toEqual([{ event: "message", data: "a\nb", id: null }]);
    // At the end of the body a last CR still ends its line.
    expect(await all(streamOf(["data: a\r\r"]))).toEqual([{ event: "message", data: "a", id: null }]);
  });

  it("an event cut short at the end of the body is not dispatched (it may be half of one)", async () => {
    expect(await all(streamOf(['data: {"seq":1}\n\n', 'data: {"se']))).toEqual([{ event: "message", data: '{"seq":1}', id: null }]);
    expect(await all(streamOf(['data: {"seq":1}\n\n', 'data: {"seq":2}\n']))).toEqual([{ event: "message", data: '{"seq":1}', id: null }]);
  });

  it("stopping early cancels the body, so its connection closes", async () => {
    const cancelled = vi.fn();
    for await (const e of parseSse(streamOf(["data: a\n\n", "data: b\n\n"], cancelled, true))) {
      expect(e.data).toBe("a");
      break;
    }
    await vi.waitFor(() => expect(cancelled).toHaveBeenCalledOnce());
    // Read to its end: nothing to cancel.
    const untouched = vi.fn();
    await all(streamOf(["data: a\n\n"], untouched));
    expect(untouched).not.toHaveBeenCalled();
  });
});

describe("a rating with a comment", () => {
  it("sends what the visitor adds, trimmed and at most 2,000 characters; none when blank", async () => {
    const f = vi.fn(async (url: string) =>
      new URL(url).pathname === "/v1/sessions" ? json({ token: "tok", expiresAt: hour(), subject: { id: tagOf("x"), kind: "anonymous", name: null } }, 201) : new Response(null, { status: 204 }),
    );
    vi.stubGlobal("fetch", f);
    const c = new Client("https://a.example", "wgt_1", "it");
    await c.feedback("msg_1", "down", "  Mancavano gli orari  ");
    await c.feedback("msg_1", "down", "x".repeat(2100));
    await c.feedback("msg_1", "up", "   ");
    await c.feedback("msg_1", "up");
    const sent = f.mock.calls.filter(([u]) => String(u).endsWith("/feedback")).map(([, i]) => JSON.parse(String(i!.body)) as { rating: string; comment?: string });
    expect(sent).toEqual([{ rating: "down", comment: "Mancavano gli orari" }, { rating: "down", comment: "x".repeat(2000) }, { rating: "up" }, { rating: "up" }]);
  });
});
