// @vitest-environment happy-dom
// With the close question on (features.keepAsk, 1.0.55), each conversation is kept on its own: the client starts each
// new conversation under a new anonymous id, keeping the visitor's own choices; never while a request for a person is
// followed in the tab. The record of conversations asked about holds each one once, and nothing while the question is off.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Client } from "../src/client.js";

const KEY = (name: string) => `m-ai-a:wgt_1:${name}`;
const ASK = { storage: "session", keep: true, keepDays: 7, keepAsk: true };
const OLD = "2025-11-20T10:39:00.000Z";

let anonIds: (string | undefined)[] = [];
let n = 0;

function stub(features: object) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const path = new URL(url).pathname;
      const body = init?.body ? (JSON.parse(String(init.body)) as { anonymousId?: string }) : {};
      const json = (v: unknown) => new Response(JSON.stringify(v), { status: 200, headers: { "content-type": "application/json" } });
      if (path.endsWith("/config")) return json({ widgetId: "wgt_1", theme: {}, features });
      if (path === "/v1/sessions") {
        anonIds.push(body.anonymousId);
        return json({ token: `tok_${body.anonymousId}`, expiresAt: new Date(Date.now() + 3600_000).toISOString(), subject: { id: `anon:${body.anonymousId}`, kind: "anonymous", name: null } });
      }
      if (path === "/v1/conversations") return json({ id: `conv_${++n}`, title: null, createdAt: OLD, updatedAt: OLD });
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
  n = 0;
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("each conversation kept on its own (keepAsk)", () => {
  it("a new conversation starts under a new anonymous id; the language chosen and the privacy acknowledgement stay, the rest of the earlier id goes", async () => {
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
    expect(c.get("hidden")).toBeNull();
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

  it("the question off: one id for the tab, as before", async () => {
    const c = await client({ storage: "session", keep: true, keepDays: 7 });
    await c.createConversation();
    await c.createConversation();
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
