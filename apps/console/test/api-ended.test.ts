// @vitest-environment happy-dom
// Which refusals end the session: a 401 for the credential does; a 401 for a code the person typed (adding the
// authenticator app while signed in) does not, so a wrong digit never throws anyone out.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { api, bridgeSignIn, bridgeSignOut, bridgeSignedIn, onSessionEnded } from "../src/session/api";

const ended = vi.fn();
beforeEach(() => {
  ended.mockClear();
  onSessionEnded(ended);
  bridgeSignIn("ga_cs_someone");
});
afterEach(() => {
  vi.restoreAllMocks();
  onSessionEnded(null);
  bridgeSignOut();
});

const refuse = (reason?: string) =>
  vi.spyOn(globalThis, "fetch").mockResolvedValue(
    new Response(JSON.stringify({ error: { code: "unauthorized", message: "no", ...(reason ? { details: { reason } } : {}) } }), { status: 401, headers: { "Content-Type": "application/json" } }),
  );

it.each(["code_wrong", "code_used"])("a 401 %s keeps the session", async (reason) => {
  refuse(reason);
  await expect(api("/v1/admin/me/totp/confirm", { method: "POST", body: { code: "000000" } })).rejects.toMatchObject({ status: 401, reason });
  expect(ended).not.toHaveBeenCalled();
  expect(bridgeSignedIn()).toBe(true);
});

it.each([undefined, "session_ended"])("any other 401 ends it (%s)", async (reason) => {
  refuse(reason);
  await expect(api("/v1/admin/me")).rejects.toMatchObject({ status: 401 });
  expect(ended).toHaveBeenCalledTimes(1);
  expect(bridgeSignedIn()).toBe(false);
});
