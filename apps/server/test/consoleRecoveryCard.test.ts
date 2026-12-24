// @vitest-environment happy-dom
/**
 * Console (1.0.55): the card on Settings for a recovery of access the provider started. The e-mail to the owners sends
 * them here: an open recovery is listed with where it stands and a way to cancel it; one already sent or cancelled is
 * listed without. No card while there is none, nor where the route is not offered. The console's ui.js runs on
 * happy-dom, in English, with its calls to the server stubbed.
 */
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => vi.fn());
const confirmAction = vi.hoisted(() => vi.fn(async () => true));
vi.mock("../static/admin/lib/ui.js", async (original) => ({ ...(await original<Record<string, unknown>>()), api, confirmAction }));

let recoveryCard: () => HTMLElement;
let ApiError: new (status: number, body?: unknown) => Error;

beforeAll(async () => {
  localStorage.setItem("m-ai-a-admin-lang", "en");
  ({ recoveryCard } = await import("../static/admin/views/recoveryAccess.js"));
  ({ ApiError } = await import("../static/admin/lib/ui.js"));
});
beforeEach(() => {
  document.body.replaceChildren();
  api.mockReset();
  confirmAction.mockClear();
});

const recovery = (over: Record<string, unknown>) => ({
  id: "rec_1",
  tenantId: "ten_1",
  status: "waiting",
  email: "owner@example.test",
  newAddress: false,
  writtenRequest: null,
  reason: "No owner can sign in",
  ticket: "T-1",
  requestedBy: "ops@provider.test",
  requestedAt: "2026-12-01T09:00:00.000Z",
  approvedBy: null,
  approvedAt: null,
  sendAfter: "2026-12-02T09:00:00.000Z",
  sentAt: null,
  cancelledBy: null,
  cancelledAt: null,
  ...over,
});
const turn = () => new Promise((r) => setTimeout(r, 0));
async function shown() {
  const card = recoveryCard();
  document.body.append(card);
  await vi.waitFor(() => expect(api).toHaveBeenCalled());
  await turn();
  return card;
}
const buttons = (card: HTMLElement) => [...card.querySelectorAll("button")].map((b) => b.textContent);

describe("the recovery of access card", () => {
  it("lists an open recovery with a way to cancel it, and cancels it on the server", async () => {
    const open = recovery({});
    const sent = recovery({ id: "rec_0", status: "sent", sentAt: "2026-11-20T09:00:00.000Z", email: "old@example.test" });
    api.mockResolvedValueOnce({ items: [open, sent] });
    const card = await shown();
    expect(card.hidden).toBe(false);
    expect(card.querySelector("h2")?.textContent).toBe("Recovery of access");
    expect(card.textContent).toContain("owner@example.test");
    expect(card.textContent).toContain("Reason: No owner can sign in");
    // Only the open one can be cancelled.
    expect(buttons(card).filter((b) => b === "Cancel the recovery")).toHaveLength(1);

    api.mockResolvedValueOnce(recovery({ status: "cancelled", cancelledBy: "admin@example.test" }));
    api.mockResolvedValueOnce({ items: [recovery({ status: "cancelled", cancelledBy: "admin@example.test" }), sent] });
    card.querySelector<HTMLButtonElement>("tbody tr:first-child button")!.click();
    await vi.waitFor(() => expect(api).toHaveBeenCalledTimes(3));
    expect(confirmAction).toHaveBeenCalledTimes(1);
    // «Close» leaves it as it is: «Cancel» beside «Cancel the recovery» would say either.
    expect(confirmAction).toHaveBeenCalledWith(expect.anything(), "Cancel the recovery", { cancelLabel: "Close" });
    expect(api.mock.calls[0]).toEqual(["GET", "/settings/recoveries"]);
    expect(api.mock.calls[1]).toEqual(["POST", "/settings/recoveries/rec_1/cancel"]);
    await turn();
    expect(card.textContent).toContain("Cancelled by admin@example.test");
    expect(buttons(card)).not.toContain("Cancel the recovery");
  });

  it("cancels nothing when the question is answered no", async () => {
    api.mockResolvedValueOnce({ items: [recovery({ status: "awaiting_approval", newAddress: true, writtenRequest: "Protocol 7", sendAfter: null })] });
    const card = await shown();
    expect(card.textContent).toContain("Waiting for a second approval at the provider");
    expect(card.textContent).toContain("Written request: Protocol 7");
    confirmAction.mockResolvedValueOnce(false);
    card.querySelector<HTMLButtonElement>("tbody button")!.click();
    await turn();
    expect(api).toHaveBeenCalledTimes(1);
  });

  it("is not drawn while there is none, nor where the route is not offered", async () => {
    api.mockResolvedValueOnce({ items: [] });
    const none = await shown();
    expect(none.isConnected).toBe(false);
    api.mockRejectedValueOnce(new ApiError(403, { error: { code: "forbidden", message: "platform route" } }));
    const refused = await shown();
    expect(refused.isConnected).toBe(false);
  });
});
