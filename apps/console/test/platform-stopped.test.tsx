// @vitest-environment happy-dom
// A customer that is suspended, or about to be deleted, never reads «All in order»: its state stands there instead.
import * as React from "react";
import { cleanup, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { RouterProvider, createMemoryHistory, createRootRoute, createRoute, createRouter } from "@tanstack/react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { TenantHealth } from "@m-ai-a/protocol";
import { I18nProvider } from "@m-ai-a/ui/i18n";
import { CATALOGS } from "../src/i18n";
import type { Customer } from "../src/platform/health";
import type { CustomersSearch } from "../src/platform/search";

const api = vi.hoisted(() => vi.fn());
vi.mock("../src/session/api", async (original) => ({ ...(await original<typeof import("../src/session/api")>()), api }));
vi.mock("../src/session/session", () => ({
  useSession: () => ({ state: { status: "signed-in", me: { tenantId: "t0", type: "user", id: "op1" } }, can: () => true }),
  useSessionIfAny: () => null,
  useQueryKey: () => (...parts: unknown[]) => ["t0", "op1", ...parts],
}));
vi.mock("../src/platform/platformSession", () => ({ usePlatformCan: () => () => false }));
const { CustomersPage } = await import("../src/platform/CustomersPage");
const { CustomerPage } = await import("../src/platform/CustomerPage");

afterEach(() => {
  cleanup();
  api.mockReset();
});

const NOW = "2026-12-01T09:00:00.000Z";
const health: TenantHealth = {
  lastConversationAt: null, lastSignInAt: null, people: { active: 1, owners: 1, ownersWithoutSecondFactor: 0 },
  sites: { total: 1, paused: 0, notReady: 0, blockingSteps: 0 }, tokensToday: 0, budgetUsedToday: null, sitesOverBudget: 0, failingSources: { count: 0, since: null }, handoffsWaiting: 0, computedAt: NOW,
};
const customer = (over: Partial<Customer> = {}): Customer => ({
  id: "ten_1", name: "Example Org", externalId: null, status: "active", metadata: {}, createdAt: NOW, updatedAt: NOW, suspendedAt: null,
  usage: { conversations: 0, inputTokens: 0, outputTokens: 0 }, suspensionReason: null, deletion: null, dailyTokenCeiling: null, management: "status_only", health, ...over,
});
const suspended = (over: Partial<Customer> = {}) =>
  customer({ status: "suspended", suspendedAt: NOW, suspensionReason: { category: "contract_ended", text: "Ticket 12" }, ...over });
const deletion = { scheduledFor: "2026-12-31T09:00:00.000Z", requestedAt: NOW } as Customer["deletion"];

/** The list, in one of its two views, or the customer's own page; the server knows this one customer. */
function show(c: Customer, page: "customer" | CustomersSearch["view"]) {
  api.mockImplementation(async (path: string) => (path.startsWith("/v1/platform/tenants?") ? { items: [c], nextCursor: null } : path === "/v1/platform/tenants/ten_1" ? c : { items: [], nextCursor: null }));
  const root = createRootRoute();
  const router = createRouter({
    routeTree: root.addChildren([
      createRoute({ getParentRoute: () => root, path: "/platform", component: CustomersPage }),
      createRoute({ getParentRoute: () => root, path: "/platform/customers/$tenantId/$tab", component: CustomerPage }),
    ]),
    basepath: "/console",
    history: createMemoryHistory({ initialEntries: [page === "customer" ? "/console/platform/customers/ten_1/overview" : `/console/platform?view=${page}`] }),
  });
  render(
    <I18nProvider initial="en" catalogs={CATALOGS}>
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <RouterProvider router={router} />
      </QueryClientProvider>
    </I18nProvider>,
  );
}
const inOrder = () => screen.queryAllByText(/^All in order/);

describe("a customer that is not working", () => {
  for (const view of ["board", "list"] as const) {
    it(`is not «all in order» in the ${view} view: suspended says its sites do not answer`, async () => {
      show(suspended(), view);
      await screen.findAllByText("Example Org");
      expect(screen.getAllByText("Suspended: its sites do not answer").length).toBeGreaterThan(0);
      expect(inOrder()).toEqual([]);
    });
    it(`says the day it will be deleted in the ${view} view`, async () => {
      show(suspended({ deletion }), view);
      await screen.findAllByText("Example Org");
      expect(screen.getAllByText(/^Deletion on .*31/).length).toBeGreaterThan(0);
      expect(inOrder()).toEqual([]);
    });
  }

  it("is not «all in order» on its own page either, and an active one is", async () => {
    show(suspended(), "customer");
    await screen.findByRole("heading", { name: "Example Org", level: 1 });
    expect(inOrder()).toEqual([]);
    cleanup();
    show(customer(), "customer");
    await screen.findByText(/^All in order/);
  });

  it("while an active one is, in the list", async () => {
    show(customer(), "board");
    await screen.findAllByText(/^All in order/);
    expect(screen.queryByText(/do not answer/)).toBeNull();
  });
});
