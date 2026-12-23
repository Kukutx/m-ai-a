// @vitest-environment happy-dom
// Reading in the chat (1.0.58), its rules without a layout: earlier messages, what another tab added, and an answer's
// words drawn again in place. What moves on screen: e2e/widget-reading.spec.js.
import type { Message } from "@m-ai-a/protocol";
import { beforeEach, describe, expect, it } from "vitest";
import { ChatController, type ChatDeps, type ChatView } from "../src/chat/controller.js";
import type { Client } from "../src/client.js";
import { patch } from "../src/dom.js";
import { STRINGS } from "../src/i18n/index.js";

const NOW = "2026-12-23T10:00:00.000Z";
const msg = (n: number, role: Message["role"] = n % 2 ? "user" : "assistant"): Message => ({ id: `m${n}`, conversationId: "c1", role, content: `Text ${n}`, citations: [], status: "complete", feedback: null, createdAt: NOW });
const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => msg(from + i));

let stored: Message[];
let kept: Record<string, string>;
/** What a read waits for before it answers. */
let gate: Promise<unknown> | null;

/** A chat on conversation c1 with pages of 4 messages. */
async function chatOn() {
  const calls: [string, unknown[]][] = [];
  const view = new Proxy({}, { get: (_, k: string) => (...a: unknown[]) => void calls.push([k, a]) }) as ChatView;
  const client = {
    get: (k: string) => kept[k] ?? null,
    set: (k: string, v: string | null) => (v === null ? delete kept[k] : (kept[k] = v)),
    sweep: () => {},
    now: () => Date.parse(NOW),
    canStart: async () => true,
    getConversation: async (id: string) => ({ id, title: null, createdAt: NOW, updatedAt: NOW }),
    followConversation: () => new Promise(() => {}),
    listMessages: async (_id: string, cursor?: string) => {
      const items = stored.slice(0, cursor ? stored.findIndex((m) => m.id === cursor) : undefined);
      await gate;
      return { items: items.slice(-4), nextCursor: items.length > 4 ? items[items.length - 4]!.id : null };
    },
  } as unknown as Client;
  const ctx = { emit: () => {}, options: {}, tools: new Map() } as unknown as ChatDeps["ctx"];
  const chat = new ChatController({ client, ctx, env: { t: STRINGS.en }, ready: async () => {}, view }, {});
  await chat.load("c1");
  return { chat, ids: () => chat.messages.map((m) => m.id ?? m.content), told: (k: string) => calls.filter(([x]) => x === k).map(([, a]) => a) };
}

beforeEach(() => {
  stored = range(1, 10);
  kept = { conversation: "c1" };
  gate = null;
});

describe("earlier messages", () => {
  it("come page by page up to the first, one read at a time, with the notices kept for them in their place", async () => {
    kept.notices = JSON.stringify({ c1: [{ a: null, t: "At the start" }, { a: "m4", t: "After 4" }, { a: "m8", t: "After 8" }] });
    const { chat, ids, told } = await chatOn();
    expect(ids()).toEqual(["m7", "m8", "After 8", "m9", "m10"]);
    await Promise.all([chat.older(), chat.older()]);
    expect(ids()).toEqual(["m3", "m4", "After 4", "m5", "m6", "m7", "m8", "After 8", "m9", "m10"]);
    await chat.older();
    await chat.older();
    expect(ids()).toEqual(["At the start", "m1", "m2", "m3", "m4", "After 4", "m5", "m6", "m7", "m8", "After 8", "m9", "m10"]);
    expect(told("earlier")).toEqual([[5], [3]]);
  });

  it("read for a conversation left meanwhile go nowhere", async () => {
    const { chat, ids, told } = await chatOn();
    let give!: () => void;
    gate = new Promise<void>((r) => (give = r));
    const read = chat.older();
    chat.reset(false);
    give();
    await read;
    expect(ids()).toEqual([]);
    expect(told("earlier")).toEqual([]);
  });
});

describe("what another tab added", () => {
  it("comes once, at the end, as news that moves nothing, and is said once", async () => {
    const { chat, ids, told } = await chatOn();
    stored.push(msg(11), msg(12));
    await Promise.all([chat.catchUp(), chat.catchUp()]);
    await chat.catchUp();
    expect(ids().slice(-3)).toEqual(["m10", "m11", "m12"]);
    expect(told("added").map(([, news]) => news)).toEqual(["kept", "kept"]);
    expect(told("announce")).toEqual([["2 new messages"]]);
  });

  it("an answer stopped here before its id was known does not come a second time; the next question does", async () => {
    stored = range(1, 1);
    const { chat, ids } = await chatOn();
    chat.messages.push({ ...chat.messages[0]!, key: "x", id: null, role: "assistant", content: "Stopped", status: "cancelled" });
    stored.push(msg(2));
    await chat.catchUp();
    expect(ids()).toEqual(["m1", "Stopped"]);
    stored.push(msg(3), msg(4));
    await chat.catchUp();
    expect(ids()).toEqual(["m1", "Stopped", "m3", "m4"]);
  });

  it("an answer that was not there yet comes under its question", async () => {
    stored = range(1, 1);
    const { chat, ids } = await chatOn();
    stored.push(msg(2));
    await chat.catchUp();
    expect(ids()).toEqual(["m1", "m2"]);
  });

  it("waits while a question here is without the server's word", async () => {
    const { chat, ids } = await chatOn();
    chat.messages.push({ ...chat.messages[0]!, key: "x", id: null, role: "user", content: "On its way" });
    stored.push(msg(11), msg(12));
    await chat.catchUp();
    expect(ids().slice(-2)).toEqual(["m10", "On its way"]);
  });
});

describe("an answer's words drawn again", () => {
  const el = (html: string) => Object.assign(document.createElement("div"), { innerHTML: html });
  const cases: [string, string, string][] = [
    ["a text that grows", "<p>One</p><p>Tw</p>", "<p>One</p><p>Two words</p>"],
    ["a source number after the words", "<p>Open [1</p>", '<p>Open <button class="ga-cite">1</button></p>'],
    ["a paragraph that becomes a list", "<p>- a</p>", "<ul><li>a</li><li>b</li></ul>"],
    ["parts that go", "<p>One</p><p>Two</p><p>Three</p>", "<p>One</p>"],
    ["another address on the same words", '<p><a href="/a">Go</a></p>', '<p><a href="/b">Go</a></p>'],
  ];
  it.each(cases)("%s: reads as the new one", (_, before, now) => {
    const old = el(before);
    patch(old, el(now));
    expect(old.innerHTML).toBe(now);
  });

  it("what did not change stays the same node, and so does a text that grew", () => {
    const old = el("<p>One</p><p>Tw</p>");
    const [first, second] = [old.firstChild, old.lastChild!.firstChild];
    patch(old, el("<p>One</p><p>Two words</p><p>Three</p>"));
    expect(old.firstChild).toBe(first);
    expect(old.children[1]!.firstChild).toBe(second);
  });
});
