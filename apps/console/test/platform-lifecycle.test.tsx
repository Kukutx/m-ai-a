// @vitest-environment happy-dom
// A customer's lifecycle in the provider console: the steps each state and role offer, what suspending, scheduling a
// deletion and the daily ceiling send to the platform API, and a refusal said in plain words.
import * as React from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { RouterProvider, createMemoryHistory, createRootRoute, createRouter } from "@tanstack/react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { PlatformPermission } from "@m-ai-a/protocol";
import { I18nProvider } from "@m-ai-a/ui/i18n";
import { CATALOGS } from "../src/i18n";
import type { Customer } from "../src/platform/health";

const api = vi.hoisted(() => vi.fn());
const perms = vi.hoisted(() => ({ list: [] as string[] }));
vi.mock("../src/session/api", async (original) => ({ ...(await original<typeof import("../src/session/api")>()), api }));
vi.mock("../src/session/session", () => ({
  useSession: () => ({ state: { status: "signed-in", me: { tenantId: "t0", type: "user", id: "op1" } }, can: () => true }),
  useSessionIfAny: () => null,
  useQueryKey: () => (...parts: unknown[]) => ["t0", "op1", ...parts],
}));
vi.mock("../src/platform/platformSession", () => ({
  usePlatformCan: () => (p: PlatformPermission) => perms.list.includes(p),
}));
const { ApiError } = await import("../src/session/api");
const { CeilingDialog, DeleteDialog, LifecycleSection, Recoveries, StartRecoveryDialog, SuspendDialog, UndeleteDialog } = await import("../src/platform/lifecycle");
const { EnterDialog } = await import("../src/platform/management");
const { forgetUsedCodes } = await import("../src/shell/codes");

afterEach(() => {
  cleanup();
  forgetUsedCodes();
  api.mockReset();
  perms.list = [];
});

const NOW = "2026-12-01T09:00:00.000Z";
function customer(over: Partial<Customer> = {}): Customer {
  return {
    id: "ten_1",
    name: "Example Org",
    externalId: null,
    status: "active",
    metadata: {},
    createdAt: NOW,
    updatedAt: NOW,
    suspendedAt: null,
    usage: { conversations: 0, inputTokens: 0, outputTokens: 0 },
    suspensionReason: null,
    deletion: null,
    dailyTokenCeiling: null,
    management: "status_only",
    ...over,
  };
}
const suspended = (over: Partial<Customer> = {}) =>
  customer({ status: "suspended", suspendedAt: NOW, suspensionReason: { category: "contract_ended", text: "Ticket 12" }, ...over });

function show(node: React.ReactNode) {
  const root = createRootRoute({ component: () => <>{node}</> });
  const router = createRouter({ routeTree: root, basepath: "/console", history: createMemoryHistory({ initialEntries: ["/console/platform"] }) });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  render(
    <I18nProvider initial="en" catalogs={CATALOGS}>
      <QueryClientProvider client={client}>
        <RouterProvider router={router} />
      </QueryClientProvider>
    </I18nProvider>,
  );
}

const type = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const button = (name: string) => screen.getByRole("button", { name }) as HTMLButtonElement;
const stepNames = () =>
  screen
    .queryAllByRole("button")
    .map((b) => b.textContent)
    .filter((n) => n && ["Suspend", "Reactivate", "Schedule deletion", "Cancel the deletion"].includes(n));

describe("the steps a customer's state offers", () => {
  it("offers suspending an active customer, only to a role that may change customers", async () => {
    perms.list = ["platform:tenants.write", "platform:tenants.delete"];
    show(<LifecycleSection customer={customer()} />);
    await screen.findAllByText("State");
    expect(stepNames()).toEqual(["Suspend"]);
    cleanup();
    perms.list = ["platform:tenants.read"];
    show(<LifecycleSection customer={customer()} />);
    await screen.findAllByText("State");
    expect(stepNames()).toEqual([]);
  });

  it("offers reactivating a suspended customer, and its deletion only to a role that may delete", async () => {
    perms.list = ["platform:tenants.write", "platform:tenants.delete"];
    show(<LifecycleSection customer={suspended()} />);
    await screen.findAllByText("State");
    expect(stepNames()).toEqual(["Reactivate", "Schedule deletion"]);
    expect(screen.getByText("Contract ended — Ticket 12")).toBeTruthy();
    cleanup();
    perms.list = ["platform:tenants.write"];
    show(<LifecycleSection customer={suspended()} />);
    await screen.findAllByText("State");
    expect(stepNames()).toEqual(["Reactivate"]);
  });

  it("offers only cancelling a scheduled deletion, never reactivating past it", async () => {
    perms.list = ["platform:tenants.write", "platform:tenants.delete"];
    const deletion = { scheduledFor: "2026-12-08T09:00:00.000Z", requestedAt: NOW, requestedBy: "ops@example.test", reason: "Contract ended" };
    show(<LifecycleSection customer={suspended({ deletion })} />);
    await screen.findAllByText("State");
    expect(stepNames()).toEqual(["Cancel the deletion"]);
  });

  it("asks before cancelling a deletion, with «Close» to leave it as it is: «Cancel» would say either", async () => {
    const deletion = { scheduledFor: "2026-12-08T09:00:00.000Z", requestedAt: NOW, requestedBy: "ops@example.test", reason: "Contract ended" };
    const foot = async () => [...(await screen.findByRole("dialog")).querySelectorAll("[data-slot=dialog-footer] button")].map((b) => b.textContent);
    show(<UndeleteDialog customer={suspended({ deletion })} onClose={() => {}} />);
    expect(await foot()).toEqual(["Close", "Cancel the deletion"]);
    cleanup();
    show(<SuspendDialog customer={customer()} onClose={() => {}} />);
    expect(await foot()).toEqual(["Cancel", "Suspend"]);
  });
});

it("draws the way to cancel a recovery as a button with an edge, so it starts where the words above it do", async () => {
  api.mockResolvedValue({
    items: [
      { id: "rec_1", tenantId: "ten_1", status: "waiting", email: "owner@example.org", newAddress: false, writtenRequest: null, reason: "No owner can sign in", ticket: "T-1", requestedBy: "op1", requestedAt: NOW, approvedBy: null, approvedAt: null, sendAfter: NOW, sentAt: null, cancelledBy: null, cancelledAt: null },
    ],
  });
  show(<Recoveries customer={customer()} />);
  expect((await screen.findByRole("button", { name: "Cancel the recovery" })).dataset.variant).toBe("outline");
});

describe("words written in a step's window", () => {
  const leaving = () => {
    const e = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(e);
    return e.defaultPrevented;
  };
  const windows: [name: string, dialog: (onClose: () => void) => React.ReactNode, field: string, words: string][] = [
    ["a suspension's note", (onClose) => <SuspendDialog customer={customer()} onClose={onClose} />, "Note", "Ticket 12"],
    ["a deletion's reason", (onClose) => <DeleteDialog customer={suspended()} onClose={onClose} />, "Reason", "Contract ended"],
    ["a recovery's address", (onClose) => <StartRecoveryDialog customer={customer()} onClose={onClose} />, "E-mail address", "owner@example.org"],
    ["a recovery's reason", (onClose) => <StartRecoveryDialog customer={customer()} onClose={onClose} />, "Reason", "No owner can sign in"],
    ["a recovery's ticket", (onClose) => <StartRecoveryDialog customer={customer()} onClose={onClose} />, "Ticket", "T-1"],
    ["the reason for entering", (onClose) => <EnterDialog customer={customer({ management: "managed" })} onClose={onClose} />, "Why", "The owner asked for help with the menu"],
    ["a daily ceiling", (onClose) => <CeilingDialog customer={customer({ dailyTokenCeiling: 50000 })} onClose={onClose} />, "Tokens a day", "60000"],
  ];
  it("a reason given and then emptied is nothing to lose", async () => {
    const closed = vi.fn();
    show(<EnterDialog customer={customer({ management: "managed" })} onClose={closed} />);
    await screen.findByLabelText("Why");
    type("Why", "");
    fireEvent.click(button("Cancel"));
    expect(closed).toHaveBeenCalledTimes(1);
  });

  it("where a new address's written request is kept is one of them", async () => {
    const closed = vi.fn();
    show(<StartRecoveryDialog customer={customer()} onClose={closed} />);
    fireEvent.click(await screen.findByRole("checkbox"));
    type("Where the written request is kept", "Prot. 12");
    fireEvent.click(button("Cancel"));
    expect(await screen.findByRole("button", { name: "Keep editing" })).toBeTruthy();
    expect(closed).not.toHaveBeenCalled();
  });

  it.each(windows)("%s is dropped only after a question: Esc, Cancel, a reload", async (_, dialog, field, words) => {
    const closed = vi.fn();
    show(dialog(closed));
    const box = (await screen.findByLabelText(field)) as HTMLInputElement;
    expect(leaving()).toBe(false);
    type(field, words);
    expect(leaving()).toBe(true);

    fireEvent.keyDown(box, { key: "Escape" });
    fireEvent.click(await screen.findByRole("button", { name: "Keep editing" }));
    await waitFor(() => expect(screen.queryByRole("button", { name: "Keep editing" })).toBeNull());
    expect(closed).not.toHaveBeenCalled();
    expect((screen.getByLabelText(field) as HTMLInputElement).value).toBe(words);

    fireEvent.click(button("Cancel"));
    fireEvent.click(await screen.findByRole("button", { name: "Leave without saving" }));
    expect(closed).toHaveBeenCalledTimes(1);
  });

  it.each(windows)("%s: nothing written, the window closes at once", async (_, dialog, field) => {
    const closed = vi.fn();
    show(dialog(closed));
    await screen.findByLabelText(field);
    fireEvent.click(button("Cancel"));
    expect(closed).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("button", { name: "Keep editing" })).toBeNull();
  });
});

describe("what each step sends", () => {
  it("suspends with the reason picked, the note and the code", async () => {
    api.mockResolvedValue(suspended());
    const closed = vi.fn();
    show(<SuspendDialog customer={customer()} onClose={closed} />);
    fireEvent.click(await screen.findByRole("radio", { name: "Contract ended" }));
    type("Note", "  Ticket 12  ");
    expect(button("Suspend").disabled).toBe(true);
    type("Code from your authenticator app", "654321");
    fireEvent.click(button("Suspend"));
    await waitFor(() => expect(closed).toHaveBeenCalled());
    expect(api).toHaveBeenCalledWith("/v1/platform/tenants/ten_1", {
      method: "PATCH",
      body: { status: "suspended", suspensionReason: { category: "contract_ended", text: "Ticket 12" } },
      headers: { "x-m-ai-a-code": "654321" },
    });
  });

  it("schedules a deletion only with the exact name, a reason and the code, and sends the code in its header", async () => {
    api.mockResolvedValue(undefined);
    const closed = vi.fn();
    show(<DeleteDialog customer={suspended()} onClose={closed} />);
    await screen.findByText("Schedule the deletion of Example Org");
    const submit = button("Schedule deletion");
    expect(screen.getByText("The customer's name: Example Org")).toBeTruthy();
    type("Type the customer's name to confirm", "example org");
    type("Reason", "Contract ended");
    type("Code from your authenticator app", "123456");
    expect(submit.disabled).toBe(true);
    type("Type the customer's name to confirm", "Example Org ");
    expect(submit.disabled).toBe(true);
    type("Type the customer's name to confirm", "Example Org");
    expect(submit.disabled).toBe(false);
    fireEvent.click(submit);
    await waitFor(() => expect(closed).toHaveBeenCalled());
    expect(api).toHaveBeenCalledWith("/v1/platform/tenants/ten_1", {
      method: "DELETE",
      body: { confirmName: "Example Org", reason: "Contract ended" },
      headers: { "x-m-ai-a-code": "123456" },
    });
  });

  it("says a refusal in plain words and keeps the dialog open", async () => {
    api.mockRejectedValue(new ApiError(409, "conflict", "tenant_active", undefined, "suspend it first"));
    const closed = vi.fn();
    show(<DeleteDialog customer={suspended()} onClose={closed} />);
    await screen.findByText("Schedule the deletion of Example Org");
    type("Type the customer's name to confirm", "Example Org");
    type("Reason", "Contract ended");
    type("Code from your authenticator app", "123456");
    fireEvent.click(button("Schedule deletion"));
    expect(await screen.findByText("Suspend the customer before scheduling its deletion.")).toBeTruthy();
    expect(closed).not.toHaveBeenCalled();
  });

  it("sets the daily ceiling, and clears it back to each site's own budget", async () => {
    api.mockResolvedValue(customer({ dailyTokenCeiling: 50000 }));
    const closed = vi.fn();
    show(<CeilingDialog customer={customer()} onClose={closed} />);
    fireEvent.click(await screen.findByRole("radio", { name: "A ceiling for the whole organisation" }));
    const save = button("Save");
    expect(save.disabled).toBe(true);
    type("Tokens a day", "50.000");
    expect(save.disabled).toBe(false);
    expect(screen.getByText("50,000 tokens a day")).toBeTruthy();
    fireEvent.click(save);
    await waitFor(() => expect(closed).toHaveBeenCalled());
    expect(api).toHaveBeenLastCalledWith("/v1/platform/tenants/ten_1/token-ceiling", { method: "PUT", body: { dailyTokenCeiling: 50000 } });
    cleanup();
    show(<CeilingDialog customer={customer({ dailyTokenCeiling: 50000 })} onClose={closed} />);
    fireEvent.click(await screen.findByRole("radio", { name: "None: each site's own daily budget applies" }));
    fireEvent.click(button("Save"));
    await waitFor(() => expect(api).toHaveBeenLastCalledWith("/v1/platform/tenants/ten_1/token-ceiling", { method: "PUT", body: { dailyTokenCeiling: null } }));
  });
});
