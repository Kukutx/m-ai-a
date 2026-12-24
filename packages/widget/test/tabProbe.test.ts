import { afterEach, describe, expect, it, vi } from "vitest";
import { PROBE_MS, tabProbe } from "../src/tab-probe.js";

// Other tabs of this browser answering whether they have a conversation open on screen (1.0.50, resumeGate).
const open: { close(): void }[] = [];
const probe = (...a: Parameters<typeof tabProbe>) => {
  const p = tabProbe(...a);
  open.push(p);
  return p;
};
const channel = (name: string) => {
  const c = new BroadcastChannel(name);
  open.push(c);
  return c;
};
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
afterEach(() => {
  for (const c of open.splice(0)) c.close();
  vi.unstubAllGlobals();
});

describe("tabProbe (1.0.50)", () => {
  it("true only when another tab of the same widget has that conversation open on screen", async () => {
    const asker = probe("m-ai-a:wgt_1:tabs", () => null);
    let shown: string | null = "conv_1";
    probe("m-ai-a:wgt_1:tabs", () => shown);
    expect(await asker.shownElsewhere("conv_1")).toBe(true);
    expect(await asker.shownElsewhere("conv_2")).toBe(false);
    // Its panel closed, or the conversation held behind the question there.
    shown = null;
    expect(await asker.shownElsewhere("conv_1")).toBe(false);
  });

  it("another widget's tab never counts, also with the same conversation id", async () => {
    const asker = probe("m-ai-a:wgt_1:tabs", () => null);
    probe("m-ai-a:wgt_2:tabs", () => "conv_1");
    expect(await asker.shownElsewhere("conv_1")).toBe(false);
  });

  it("an answer that names another conversation or another request does not count", async () => {
    const asker = probe("m-ai-a:wgt_1:tabs", () => null);
    const other = channel("m-ai-a:wgt_1:tabs");
    other.onmessage = (e: MessageEvent) => {
      other.postMessage({ a: "conv_9", r: e.data.r });
      other.postMessage({ a: e.data.q, r: "not-yours" });
    };
    expect(await asker.shownElsewhere("conv_1")).toBe(false);
  });

  it("sends only the conversation id and a random request id", async () => {
    const seen: Record<string, unknown>[] = [];
    channel("m-ai-a:wgt_1:tabs").onmessage = (e: MessageEvent) => void seen.push(e.data);
    const asker = probe("m-ai-a:wgt_1:tabs", () => null);
    probe("m-ai-a:wgt_1:tabs", () => "conv_1");
    expect(await asker.shownElsewhere("conv_1")).toBe(true);
    await wait(20);
    expect(seen.length).toBe(2);
    for (const m of seen) {
      expect(Object.keys(m).every((k) => ["q", "a", "r"].includes(k))).toBe(true);
      expect(m.q ?? m.a).toBe("conv_1");
      expect(typeof m.r).toBe("string");
    }
  });

  it("a tab that asks for a person says so to the others with the conversation id alone; it hears nothing itself (1.0.56)", async () => {
    const seen: unknown[] = [];
    channel("m-ai-a:wgt_1:tabs").onmessage = (e: MessageEvent) => void seen.push(e.data);
    const heard = { here: vi.fn(), there: vi.fn(), widget: vi.fn() };
    const here = probe("m-ai-a:wgt_1:tabs", () => null, heard.here);
    probe("m-ai-a:wgt_1:tabs", () => null, heard.there);
    probe("m-ai-a:wgt_2:tabs", () => null, heard.widget);
    here.asks("conv_1");
    here.asks(null);
    await wait(20);
    expect(seen).toEqual([{ p: "conv_1" }, { p: null }]);
    expect(heard.there.mock.calls).toEqual([["conv_1"]]);
    expect(heard.here).not.toHaveBeenCalled();
    expect(heard.widget).not.toHaveBeenCalled();
  });

  it("no answer in time: false, within PROBE_MS (at most 200 ms); a late answer does not count", async () => {
    expect(PROBE_MS).toBeLessThanOrEqual(200);
    const asker = probe("m-ai-a:wgt_1:tabs", () => null);
    expect(await asker.shownElsewhere("conv_1")).toBe(false);
    const late = channel("m-ai-a:wgt_1:tabs");
    late.onmessage = (e: MessageEvent) => setTimeout(() => late.postMessage({ a: e.data.q, r: e.data.r }), PROBE_MS + 100);
    expect(await asker.shownElsewhere("conv_1")).toBe(false);
    await wait(PROBE_MS + 150);
  });

  it("no BroadcastChannel, one that cannot be made, or one that fails to send: false, at once", async () => {
    vi.stubGlobal("BroadcastChannel", undefined);
    expect(await probe("m-ai-a:wgt_1:tabs", () => "conv_1").shownElsewhere("conv_1")).toBe(false);
    vi.stubGlobal(
      "BroadcastChannel",
      class {
        constructor() {
          throw new Error("blocked");
        }
      },
    );
    expect(await probe("m-ai-a:wgt_1:tabs", () => "conv_1").shownElsewhere("conv_1")).toBe(false);
    vi.stubGlobal(
      "BroadcastChannel",
      class {
        addEventListener() {}
        postMessage() {
          throw new Error("closed");
        }
        close() {}
      },
    );
    const start = Date.now();
    expect(await probe("m-ai-a:wgt_1:tabs", () => "conv_1").shownElsewhere("conv_1")).toBe(false);
    expect(Date.now() - start).toBeLessThan(PROBE_MS);
  });

  it("a question taken in another tab: heard for the conversation on screen here, and by nothing else (1.0.59)", async () => {
    const added = vi.fn();
    const asked = vi.fn();
    let shown: string | null = "conv_1";
    probe("m-ai-a:wgt_1:tabs", () => shown, asked, added);
    const other = probe("m-ai-a:wgt_1:tabs", () => null);
    other.adds("conv_2");
    other.adds(null);
    await wait(50);
    expect(added).not.toHaveBeenCalled();
    other.adds("conv_1");
    await vi.waitFor(() => expect(added).toHaveBeenCalledOnce());
    shown = null;
    other.adds("conv_1");
    other.adds(null);
    await wait(50);
    expect(added).toHaveBeenCalledOnce();
    expect(asked).not.toHaveBeenCalled();
  });

  it("closed: it no longer answers", async () => {
    const asker = probe("m-ai-a:wgt_1:tabs", () => null);
    probe("m-ai-a:wgt_1:tabs", () => "conv_1").close();
    expect(await asker.shownElsewhere("conv_1")).toBe(false);
  });
});
