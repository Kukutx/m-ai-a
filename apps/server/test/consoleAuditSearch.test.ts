// @vitest-environment happy-dom
/**
 * The Registro's search by name (1.0.55) reads a bounded part of the log per request, so a search that finds nothing
 * goes on by itself, saying so while it does, and stops after a set number of requests. Stopped with older entries
 * left, it says it searched the most recent ones and offers «Load more», not «No entries.». The API is a stand-in.
 */
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

// The menu's pages (and every view behind them) are not needed here: only whether a list may be read.
vi.mock("../static/admin/lib/auth.js", () => ({ allowed: () => true }));

let view: { auditLog: (main: HTMLElement) => Promise<void> };

beforeAll(async () => {
  localStorage.setItem("m-ai-a-admin-lang", "en");
  view = await import("../static/admin/views/audit.js");
});

afterEach(() => {
  vi.unstubAllGlobals();
  document.body.replaceChildren();
});

const entry = { id: "aud_1", at: "2026-12-01T10:00:00Z", action: "webhooks.update", actor: { type: "api_key", id: "k", name: "seed" }, target: { type: "webhooks", id: "whk_1" }, status: 200, changes: { name: "Ago" } };

/** Opens the Registro on a stand-in API and searches `text`; `pages(n)` answers the n-th search request. */
async function search(text: string, pages: (n: number) => { items: unknown[]; nextCursor: string | null }) {
  const searches: string[] = [];
  const seen: { busy: boolean; said: string }[] = [];
  const main = document.createElement("main");
  document.body.append(main);
  vi.stubGlobal("fetch", async (url: string) => {
    const u = new URL(url, "http://console.test");
    let body: unknown = { items: [], nextCursor: null };
    if (u.pathname === "/v1/admin/audit-log" && u.searchParams.has("q")) {
      searches.push(u.searchParams.get("cursor") ?? "");
      seen.push({ busy: main.querySelector(".card")?.getAttribute("aria-busy") === "true", said: main.querySelector('[role="status"]')?.textContent ?? "" });
      body = pages(searches.length);
    }
    return new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
  });
  await view.auditLog(main);
  const box = main.querySelector<HTMLInputElement>('input[type="search"]')!;
  box.value = text;
  box.dispatchEvent(new Event("input"));
  await vi.waitFor(() => expect(searches.length).toBeGreaterThan(0), { timeout: 5000 });
  await vi.waitFor(() => expect(main.querySelector(".card")?.getAttribute("aria-busy")).toBeNull(), { timeout: 5000 });
  const rows = [...main.querySelectorAll("tbody tr")].map((r) => r.textContent ?? "");
  const more = main.querySelector<HTMLButtonElement>(".card > button")!;
  return { searches, seen, rows, moreShown: !more.hidden, main };
}

describe("console: the audit log searched by name", () => {
  it("goes on by itself past reads that found nothing, saying so, until it finds an entry", async () => {
    const r = await search("ago", (n) => (n < 4 ? { items: [], nextCursor: `c${n}` } : { items: [entry], nextCursor: null }));
    expect(r.searches).toEqual(["", "c1", "c2", "c3"]);
    // Busy from the first request; «Searching…» from the second, as the search goes on.
    expect(r.seen.every((s) => s.busy)).toBe(true);
    expect(r.seen.slice(1).every((s) => s.said === "Searching…")).toBe(true);
    expect(r.rows).toHaveLength(1);
    expect(r.main.querySelector('[role="status"]')).toBeNull();
    expect(r.moreShown).toBe(false);
  });

  it("stops after a set number of requests and says only the most recent entries were searched, offering more", async () => {
    const r = await search("ago", (n) => ({ items: [], nextCursor: `c${n}` }));
    expect(r.searches).toHaveLength(20);
    expect(r.rows).toEqual(["Nothing found in the most recent entries. Load more to search further back."]);
    expect(r.moreShown).toBe(true);
  });

  it("says «No entries.» once the whole log was searched", async () => {
    const r = await search("ago", () => ({ items: [], nextCursor: null }));
    expect(r.rows).toEqual(["No entries."]);
    expect(r.moreShown).toBe(false);
  });
});
