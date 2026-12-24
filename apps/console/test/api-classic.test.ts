// @vitest-environment happy-dom
// CONSOLE_PREVIEW=platform: a person this console is not for (the server answers 403 console_platform_only) has a
// session left from before ended and goes to the classic console; nothing else sends anyone there.
import { afterEach, describe, expect, it, vi } from "vitest";
import { api, ApiError, CLASSIC_CONSOLE, CLASSIC_SIGN_IN, leave, runOn, sessionId } from "../src/session/api";

const realLeave = leave.to;
afterEach(() => {
  vi.restoreAllMocks();
  leave.to = realLeave;
  runOn(null);
});

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
const refused = (reason: string) => json(403, { error: { code: "forbidden", message: "no", details: { reason } } });

function server(first: Response) {
  const calls: { path: string; method: string; headers: Record<string, string>; keepalive?: boolean }[] = [];
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    calls.push({ path: String(input), method: init?.method ?? "GET", headers: init?.headers as Record<string, string>, keepalive: init?.keepalive });
    return calls.length === 1 ? first : new Response(null, { status: 204 });
  });
  return calls;
}

describe("a console for the provider's staff only", () => {
  it("ends a customer's session found on this browser and goes to the classic console", async () => {
    const calls = server(refused("console_platform_only"));
    const to = vi.fn();
    leave.to = to;
    let settled = false;
    void api("/v1/admin/me", { session: "ses_customer" }).then(
      () => (settled = true),
      () => (settled = true),
    );
    // To its sign-in page, with a fixed word that has it say where one is (lib/auth.js there).
    await vi.waitFor(() => expect(to).toHaveBeenCalledWith(CLASSIC_SIGN_IN));
    expect(CLASSIC_SIGN_IN).toBe("/admin/#/sign-in-here");
    expect(CLASSIC_CONSOLE).toBe("/admin/");
    await vi.waitFor(() => expect(calls).toHaveLength(2));
    expect(calls[1]).toMatchObject({ path: "/v1/admin/logout", method: "POST", keepalive: true });
    expect(calls[1]!.headers["X-M-AI-A-Session"]).toBe("ses_customer");
    expect(calls[1]!.headers["X-M-AI-A-Console"]).toBe("1");
    // Nothing is drawn for that person: the call never settles while the page leaves.
    await new Promise((r) => setTimeout(r, 20));
    expect(settled).toBe(false);
  });

  it("forgets this tab's session refused that way", async () => {
    server(refused("console_platform_only"));
    leave.to = vi.fn();
    runOn("ses_customer");
    void api("/v1/admin/assistants");
    await vi.waitFor(() => expect(leave.to).toHaveBeenCalled());
    expect(sessionId()).toBeNull();
  });

  it("sends a customer who signs in here to the classic console: no session was made, so none is ended", async () => {
    const calls = server(refused("console_platform_only"));
    const to = vi.fn();
    leave.to = to;
    void api("/auth/password", { method: "POST", body: { email: "someone@example.org", password: "x" } });
    await vi.waitFor(() => expect(to).toHaveBeenCalledWith(CLASSIC_SIGN_IN));
    // The address holds that word only, never what was typed.
    expect(to.mock.calls).toEqual([["/admin/#/sign-in-here"]]);
    expect(calls).toHaveLength(1);
  });

  it("sends nobody away for any other refusal", async () => {
    server(refused("permission"));
    const to = vi.fn();
    leave.to = to;
    await expect(api("/v1/admin/me", { session: "ses_operator" })).rejects.toBeInstanceOf(ApiError);
    expect(to).not.toHaveBeenCalled();
  });
});
