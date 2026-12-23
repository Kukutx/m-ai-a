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
  useQueryKey: () => (...parts: unknown[]) => ["t0", "op1", ...parts],
}));
vi.mock("../src/platform/platformSession", () => ({
  usePlatformCan: () => (p: PlatformPermission) => perms.list.includes(p),
}));
const { ApiError } = await import("../src/session/api");
const { CeilingDialog, DeleteDialog, LifecycleSection, SuspendDialog } = await import("../src/platform/lifecycle");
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
