// @vitest-environment happy-dom
/**
 * Classic console: a 404 that comes from what stands in front of a server that is off (deploy/unavailable, a host's own
 * page) is not the server's: nothing is taken for deleted or missing. The console's own requests run on happy-dom, in
 * English, with the network stubbed.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

let ui: { api: (method: string, path: string) => Promise<unknown>; deleteItem: (path: string) => Promise<unknown>; errorText: (err: unknown) => string };
let recoveryCard: () => HTMLElement;
beforeAll(async () => {
  localStorage.setItem("m-ai-a-admin-lang", "en");
  ui = (await import("../static/admin/lib/ui.js")) as never;
  ({ recoveryCard } = (await import("../static/admin/views/recoveryAccess.js")) as never);
});
afterEach(() => {
  vi.unstubAllGlobals();
  document.body.replaceChildren();
});

const OFF = readFileSync(join(import.meta.dirname, "../../../deploy/unavailable/unavailable.json"), "utf8");
const GONE = JSON.stringify({ error: { code: "not_found", message: "not found" } });
const answers = (body: string) => vi.stubGlobal("fetch", vi.fn(async () => new Response(body, { status: 404, headers: { "content-type": body.startsWith("{") ? "application/json" : "text/html" } })));

describe("classic console: a 404 for a server that is off", () => {
  it.each([
    ["JSON", OFF, "The server is busy. Try again in a moment."],
    ["a page", "<h1>404 Not Found</h1>", "error 502"],
  ])("deletes nothing, with %s", async (_, body, words) => {
    answers(body);
    const failed = await ui.deleteItem("/saved-replies/rpl_1").then(() => null, (err: unknown) => err);
    expect(failed).toMatchObject({ status: 502 });
    expect(ui.errorText(failed)).toContain(words);
    // Pages that take a 404 for «deleted meanwhile» look at the status alone (views/replies.js, views/inbox.js).
    await expect(ui.api("PUT", "/saved-replies/order")).rejects.toMatchObject({ status: 502 });
  });

  it("the server's own 404 says that the item is gone, as asked", async () => {
    answers(GONE);
    expect(await ui.deleteItem("/saved-replies/rpl_1")).toBeNull();
    await expect(ui.api("PUT", "/saved-replies/order")).rejects.toMatchObject({ status: 404, code: "not_found" });
  });

  it("a card is left out where the server has no such thing, not while the server is off", async () => {
    answers(OFF);
    const kept = recoveryCard();
    document.body.append(kept);
    await vi.waitFor(() => expect(kept.hidden).toBe(false));
    expect(kept.isConnected).toBe(true);
    answers(GONE);
    const card = recoveryCard();
    document.body.append(card);
    await vi.waitFor(() => expect(card.isConnected).toBe(false));
  });
});
