// @vitest-environment happy-dom
// The API client's request body: JSON as before, a FormData (files) as is, so the browser writes its multipart
// Content-Type with the boundary.
import { afterEach, describe, expect, it, vi } from "vitest";
import { api } from "../src/session/api";

afterEach(() => vi.restoreAllMocks());

function sent() {
  const calls: { headers: Record<string, string>; body: unknown }[] = [];
  vi.spyOn(globalThis, "fetch").mockImplementation(async (_input, init) => {
    calls.push({ headers: init?.headers as Record<string, string>, body: init?.body });
    return new Response(JSON.stringify({ ok: true }), { status: 200, headers: { "Content-Type": "application/json" } });
  });
  return calls;
}

describe("request body", () => {
  it("sends a FormData as is, with no Content-Type of its own", async () => {
    const calls = sent();
    const form = new FormData();
    form.append("file", new Blob(["question,answer\n"], { type: "text/csv" }), "answers.csv");
    await api("/v1/admin/sources/src_1/files", { method: "POST", body: form });
    expect(calls[0]!.body).toBe(form);
    expect(Object.keys(calls[0]!.headers).map((h) => h.toLowerCase())).not.toContain("content-type");
  });

  it("sends any other body as JSON, as before", async () => {
    const calls = sent();
    await api("/v1/admin/sources", { method: "POST", body: { name: "Help", type: "manual" } });
    expect(calls[0]!.body).toBe(JSON.stringify({ name: "Help", type: "manual" }));
    expect(calls[0]!.headers["Content-Type"]).toBe("application/json");
  });

  it("sends a call's own headers, never in place of the console's own", async () => {
    const calls = sent();
    await api("/v1/platform/tenants/ten_1/management", { method: "PUT", body: { management: "managed" }, headers: { "x-m-ai-a-code": "123456", "X-M-AI-A-Console": "0", Accept: "text/plain" } });
    expect(calls[0]!.headers["x-m-ai-a-code"]).toBe("123456");
    expect(calls[0]!.headers["X-M-AI-A-Console"]).toBe("1");
    expect(calls[0]!.headers.Accept).not.toBe("text/plain");
  });

  it("sends no body and no Content-Type without one", async () => {
    const calls = sent();
    await api("/v1/admin/sources");
    expect(calls[0]!.body).toBeUndefined();
    expect(calls[0]!.headers["Content-Type"]).toBeUndefined();
  });
});

describe("answers", () => {
  it("what was asked for and cannot be read (a page in its place, an answer cut off) is a failure; what was sent may have been done", async () => {
    for (const body of ["<h1>One moment</h1>", '{"items":[']) {
      vi.spyOn(globalThis, "fetch").mockImplementation(async () => new Response(body, { status: 200 }));
      await expect(api("/v1/admin/overview")).rejects.toMatchObject({ status: 200, code: "unknown" });
      await expect(api("/v1/admin/sources", { method: "POST", body: {} })).resolves.toBeNull();
    }
  });

  it("returns the body of a 202 (what was started), and nothing for a 204", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(new Response(JSON.stringify({ id: "src_1", status: "queued" }), { status: 202, headers: { "Content-Type": "application/json" } }));
    await expect(api("/v1/admin/sources/src_1/sync", { method: "POST" })).resolves.toEqual({ id: "src_1", status: "queued" });
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(new Response(null, { status: 202 }));
    await expect(api("/auth/forgot-password", { method: "POST", body: { email: "a@example.org" } })).resolves.toBeNull();
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(new Response(null, { status: 204 }));
    await expect(api("/v1/admin/sources/src_1", { method: "DELETE" })).resolves.toBeUndefined();
  });

  it("names a failed connection and a gateway's own error by what happened", async () => {
    vi.spyOn(globalThis, "fetch").mockRejectedValueOnce(new TypeError("Failed to fetch"));
    await expect(api("/v1/admin/sources")).rejects.toMatchObject({ status: 0, code: "unreachable" });
    for (const [status, code] of [[502, "unreachable"], [503, "busy"], [508, "busy"], [504, "timeout"], [500, "unknown"]] as const) {
      vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(new Response("<html>gateway</html>", { status, headers: { "Content-Type": "text/html" } }));
      await expect(api("/v1/admin/sources"), String(status)).rejects.toMatchObject({ status, code });
    }
    // The server's own error keeps its code, whatever the status.
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(new Response(JSON.stringify({ error: { code: "busy", message: "busy" } }), { status: 503, headers: { "Content-Type": "application/json" } }));
    await expect(api("/v1/admin/sources")).rejects.toMatchObject({ status: 503, code: "busy" });
  });
});
