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
