// @vitest-environment happy-dom
// What is on the screen stays when reading it again fails (the network back before the server, a proxy's 502), with what
// is being written in it: a page or a dialog says the error only when it has nothing to show. The server's own word that
// a thing is not there or not theirs still takes it away (live/keep.ts, `queryCache`).
import * as React from "react";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Outlet, RouterProvider, createMemoryHistory, createRootRoute, createRoute, createRouter } from "@tanstack/react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PLATFORM_ROLE_PERMISSIONS } from "@m-ai-a/protocol";
import { I18nProvider } from "@m-ai-a/ui/i18n";
import { TooltipProvider } from "@m-ai-a/ui/components/tooltip";
import { CATALOGS } from "../src/i18n";

const api = vi.hoisted(() => vi.fn());
const me = vi.hoisted(() => ({ tenantId: "t1", type: "user", id: "u1", role: "admin", brand: { name: null, logo: null, page: null } }));
vi.mock("../src/session/api", async (original) => ({ ...(await original<typeof import("../src/session/api")>()), api }));
vi.mock("../src/session/session", async (original) => ({
  ...(await original<typeof import("../src/session/session")>()),
  useSession: () => ({ state: { status: "signed-in", me }, can: () => true }),
  useSessionIfAny: () => null,
  useQueryKey: () => (...parts: unknown[]) => ["t1", "u1", ...parts],
}));
const { ApiError } = await import("../src/session/api");
const { queryCache } = await import("../src/live/keep");
const { KnowledgePage } = await import("../src/pages/knowledge/KnowledgePage");
const { WidgetsPage } = await import("../src/pages/widgets/WidgetsPage");
const { UsagePage } = await import("../src/pages/usage/UsagePage");
const { SettingsPage } = await import("../src/pages/settings/SettingsPage");
const { VerifyAnswerDialog } = await import("../src/pages/knowledge/answers/VerifyAnswerDialog");
const { AddToTestSetDialog, AddSuggestionDialog } = await import("../src/pages/insights/dialogs");
const { Topics } = await import("../src/pages/insights/Topics");
const { CustomersPage } = await import("../src/platform/CustomersPage");
const { CustomerPage } = await import("../src/platform/CustomerPage");
const { GrantsList } = await import("../src/platform/GrantsPage");
const { LogList } = await import("../src/platform/LogPage");
const { OperatorsPage } = await import("../src/platform/OperatorsPage");
const { Recoveries } = await import("../src/platform/lifecycle");
const { PlatformSettingsPage } = await import("../src/platform/SettingsPage");
const { SignInPolicyFacts, SignInFloorFacts } = await import("../src/platform/SignInPolicy");
const { PlatformProvider } = await import("../src/platform/platformSession");

const NOW = "2026-12-01T09:00:00.000Z";
const CUSTOMER = {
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
};
const GRANT = { id: "g1", tenantId: "ten_1", tenantName: "Example Org", requestedAt: NOW, requestExpiresAt: NOW, operator: { name: "First operator" }, scope: "read", sites: null, hours: 2, reason: "A ticket", ticket: null, status: "ended", expiresAt: null, endedBy: null };
const ENTRY = { id: "e1", at: NOW, action: "tenant.create", actor: { type: "user", name: "First operator" }, tenant: null, status: 201 };
const VENDOR = {
  vendor: { legalName: "Example Vendor", address: null, privacyContact: null, securityContact: null, supportPeriodMonths: null, hostingProvider: null, hostingCountry: null },
  hostingInEu: false,
  updatedAt: null,
  updatedBy: null,
  countries: [],
};
const USAGE = { runs: 1_234, failedRuns: 0, inputTokens: 10, outputTokens: 5, feedbackUp: 0, feedbackDown: 0, p50FirstTokenMs: null, p95FirstTokenMs: null };
const REPORT = {
  current: { extractiveNoModel: 0, extractiveBudget: 0, helperFailovers: 0 },
  daily: [],
  deployments: [],
  budgets: [],
  storage: { attachmentBytes: 0, attachmentCap: null, sources: 0, documents: 0, chunks: 0 },
  cost: null,
  alerts: [],
};
const POLICY = { preset: "standard", adminGraceDays: 0, graceDays: 7, sessionHours: 12, idleMinutes: 30 };

/** What the server answers, by the path (without its query). */
let server: Record<string, () => Promise<unknown>>;
const says = (answer: unknown) => () => Promise.resolve(answer);
const down = () => Promise.reject(new ApiError(502, "request_failed", undefined, undefined, "bad gateway"));
const slow = () => new Promise(() => {});
const refuses = (status: number) => () => Promise.reject(new ApiError(status, "refused", undefined, undefined, "no"));

beforeEach(() => {
  server = {
    "/v1/admin/sources": says([{ id: "src_1", name: "Office answers", type: "answers", url: null, status: "idle", documentCount: 0, lastSyncedAt: null, access: ["public"], maxPages: 1 }]),
    "/v1/admin/sources/src_1/answers": says([]),
    "/v1/admin/assistants": says([{ id: "a1", name: "Front desk", sourceIds: [], suggestions: [], texts: {}, mainLanguage: "en" }]),
    "/v1/admin/evals": says({ items: [{ id: "s1", name: "Desk questions", assistantId: "a1" }] }),
    "/v1/admin/defaults": says({}),
    "/v1/admin/widgets": says([{ id: "w1", name: "Town website", assistantId: "a1", allowedOrigins: [], access: "anonymous", paused: false }]),
    "/v1/admin/usage": says(USAGE),
    "/v1/admin/capacity": says(REPORT),
    "/v1/admin/settings": says({ retentionDays: 30, dailyTokenBudget: null, weeklyDigest: false, brand: { name: "Desk console", subtitle: null, logo: null } }),
    "/v1/admin/settings/vendor": says(VENDOR),
    "/v1/admin/keys": says([]),
    "/v1/admin/setup": says({ steps: [], inUse: true, quickSetup: false, examples: null }),
    "/v1/admin/insights/topics": says({ items: [] }),
    "/v1/platform/tenants": says({ items: [CUSTOMER], nextCursor: null }),
    "/v1/platform/tenants/ten_1": says(CUSTOMER),
    "/v1/platform/support-grants": says({ items: [GRANT], nextCursor: null }),
    "/v1/platform/log": says({ items: [ENTRY], nextCursor: null }),
    "/v1/platform/operators": says({ items: [{ id: "op1", name: "First operator", email: "operator@example.org", role: "viewer", secondFactors: [] }] }),
    "/v1/platform/tenants/ten_1/recoveries": says({ items: [] }),
    "/v1/platform/vendor": says(VENDOR),
    "/v1/platform/keys": says({ items: [{ id: "k1", name: "Nightly script", prefix: "pk_abc", role: "viewer", revokedAt: null, expiresAt: "2030-01-01T00:00:00Z", lastUsedAt: null }] }),
    "/v1/platform/tenants/ten_1/sign-in-policy": says({ policy: POLICY, chosen: true, withoutSecondFactor: 0 }),
    "/v1/platform/sign-in-policy/floor": says({ floor: POLICY }),
  };
  api.mockReset().mockImplementation((path: unknown) => (server[String(path).split("?")[0]!] ?? slow)());
});
afterEach(cleanup);

let client: QueryClient;
function show(ui: React.ReactNode, at = "page") {
  const root = createRootRoute({ component: () => <Outlet /> });
  const routes = ["$pageId", "$pageId/$tenantId/$tab"].map((path) => createRoute({ getParentRoute: () => root, path, component: () => <>{ui}</> }));
  const router = createRouter({ routeTree: root.addChildren(routes), basepath: "/console", history: createMemoryHistory({ initialEntries: [`/console/${at}`] }) });
  client = new QueryClient({ queryCache: queryCache(), defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false }, mutations: { retry: false } } });
  const platform = { kind: "operator", id: "op1", name: "Operator", email: "operator@example.org", role: "platform_owner", permissions: PLATFORM_ROLE_PERMISSIONS.platform_owner, organization: { id: "t0", name: "Provider" } };
  render(
    <I18nProvider initial="en" catalogs={CATALOGS}>
      <QueryClientProvider client={client}>
        <TooltipProvider>
          <PlatformProvider value={platform as never}>
            <RouterProvider router={router} />
          </PlatformProvider>
        </TooltipProvider>
      </QueryClientProvider>
    </I18nProvider>,
  );
}

/** Everything read is read again, as when the network is back; the pages are told in a timer of their own. */
const readAgain = () =>
  act(async () => {
    await client.refetchQueries();
    await new Promise((told) => setTimeout(told));
  });
/** The queries that failed on that reading. */
const failed = () => client.getQueryCache().getAll().filter((q) => q.state.status === "error").length;
const seen = (text: string) => screen.queryAllByText(text, { exact: false }).length > 0;
const press = (name: string) => act(async () => void fireEvent.click(screen.getByRole("button", { name })));

/** Each page, a word of what it shows, and what its reading says when there is nothing to show. */
const PAGES: [string, () => React.ReactNode, string, string, string[]?][] = [
  ["Knowledge", () => <KnowledgePage />, "Office answers", "The knowledge sources could not be loaded"],
  ["Widgets", () => <WidgetsPage />, "Town website", "The widgets could not be loaded"],
  ["Usage, the figures", () => <UsagePage />, "1,234", "The usage could not be loaded"],
  ["Usage, the health report", () => <UsagePage />, "Attachments stored", "The health report could not be loaded."],
  ["Settings", () => <SettingsPage />, "Desk console", "The settings could not be loaded"],
  ["Topics", () => <Topics days={7} />, "No analysis yet.", "The topics could not be loaded"],
  ["Customers", () => <CustomersPage />, "Example Org", "The customers could not be loaded"],
  ["a customer", () => <CustomerPage />, "Example Org", "The customer could not be loaded", ["x/ten_1/overview"]],
  ["Support access", () => <GrantsList />, "First operator", "The support access could not be loaded"],
  ["the platform log", () => <LogList />, "First operator", "The log could not be loaded"],
  ["Operators", () => <OperatorsPage />, "First operator", "The operators could not be loaded"],
  ["recoveries", () => <Recoveries customer={CUSTOMER as never} />, "No recovery of access so far.", "The recoveries could not be loaded"],
  ["vendor details", () => <PlatformSettingsPage />, "Example Vendor", "The vendor details could not be loaded"],
  ["platform keys", () => <PlatformSettingsPage />, "Nightly script", "The platform keys could not be loaded"],
  ["a customer's sign-in rules", () => <SignInPolicyFacts tenantId="ten_1" />, "Rule", "The sign-in rules could not be loaded"],
  ["the sign-in floor", () => <SignInFloorFacts />, "Owners and admins", "The sign-in rules could not be loaded"],
];

describe("reading a page again fails", () => {
  it.each(PAGES)("%s stays", async (_name, page, word, title, at) => {
    show(page(), at?.[0]);
    await waitFor(() => expect(seen(word)).toBe(true));
    // All of it is read before the server goes.
    await waitFor(() => expect(client.isFetching()).toBe(0));
    for (const path of Object.keys(server)) server[path] = down;
    await readAgain();
    expect(failed()).toBeGreaterThan(0);
    expect(seen(title)).toBe(false);
    expect(seen(word)).toBe(true);
  });

  it.each(PAGES)("%s still says so when there is nothing to show", async (_name, page, _word, title, at) => {
    for (const path of Object.keys(server)) server[path] = down;
    show(page(), at?.[0]);
    expect((await screen.findAllByText(title)).length).toBeGreaterThan(0);
  });

  it("Settings says so at once, also while what is left to set up is still on its way", async () => {
    for (const path of Object.keys(server)) server[path] = down;
    server["/v1/admin/setup"] = slow;
    show(<SettingsPage />);
    expect((await screen.findAllByText("The settings could not be loaded")).length).toBeGreaterThan(0);
  });
});

describe("the server's own word takes it away", () => {
  it.each([403, 404])("a %i for what was on the screen, and no later failure brings it back", async (status) => {
    show(<WidgetsPage />);
    await screen.findAllByText("Town website");
    server["/v1/admin/widgets"] = refuses(status);
    await readAgain();
    expect(seen("The widgets could not be loaded")).toBe(true);
    expect(seen("Town website")).toBe(false);
    server["/v1/admin/widgets"] = down;
    await readAgain();
    expect(seen("Town website")).toBe(false);
  });

  it("a page in its place, with the same number, takes nothing", async () => {
    show(<CustomerPage />, "x/ten_1/overview");
    await screen.findAllByText("Example Org");
    server["/v1/platform/tenants/ten_1"] = () => Promise.reject(new ApiError(404, "unknown", undefined, undefined, "a proxy"));
    await readAgain();
    expect(seen("Example Org")).toBe(true);
    expect(seen("Customer not found")).toBe(false);
  });

  it("a customer deleted meanwhile says so", async () => {
    show(<CustomerPage />, "x/ten_1/overview");
    await screen.findAllByText("Example Org");
    server["/v1/platform/tenants/ten_1"] = refuses(404);
    await readAgain();
    expect(seen("Customer not found")).toBe(true);
    expect(seen("Example Org")).toBe(false);
  });

  it.each<[string, () => React.ReactNode, string, string, string]>([
    ["support access turned off", () => <GrantsList />, "/v1/platform/support-grants", "First operator", "Support access is off on this installation"],
    ["a server without sign-in rules", () => <SignInFloorFacts />, "/v1/platform/sign-in-policy/floor", "Owners and admins", "This server does not have sign-in rules per customer yet."],
    ["a server without platform keys", () => <PlatformSettingsPage />, "/v1/platform/keys", "Nightly script", "This server has no platform keys yet."],
  ])("%s keeps its own words", async (_what, page, path, word, words) => {
    show(page());
    await screen.findAllByText(word);
    await waitFor(() => expect(client.isFetching()).toBe(0));
    server[path] = refuses(404);
    await readAgain();
    expect(seen(words)).toBe(true);
  });
});

describe("what is being written stays", () => {
  const answer = () => screen.getByLabelText("Answer") as HTMLTextAreaElement;

  it("in «Save as verified answer», when the sources cannot be read again", async () => {
    show(<VerifyAnswerDialog question="When is the desk open?" answer="From nine." onClose={() => {}} />);
    await waitFor(() => expect(answer()).toBeTruthy());
    fireEvent.change(answer(), { target: { value: "From nine to one." } });
    server["/v1/admin/sources"] = down;
    await readAgain();
    expect(failed()).toBe(1);
    expect(answer().value).toBe("From nine to one.");
    expect(seen("The knowledge sources could not be loaded")).toBe(false);
    expect((screen.getByRole("button", { name: "Save" }) as HTMLButtonElement).disabled).toBe(false);
  });

  it.each([
    ["the assistants", "/v1/admin/assistants"],
    ["a source's answers", "/v1/admin/sources/src_1/answers"],
  ])("in «Save as verified answer», while %s that failed are read again", async (_what, path) => {
    server[path] = down;
    show(<VerifyAnswerDialog question="When is the desk open?" answer="From nine." onClose={() => {}} />);
    await waitFor(() => expect(answer()).toBeTruthy());
    const field = answer();
    server[path] = slow;
    await act(async () => {
      void client.refetchQueries();
      await new Promise((told) => setTimeout(told, 20));
    });
    expect(client.getQueryCache().getAll().some((q) => q.state.fetchStatus === "fetching" && q.state.status === "pending")).toBe(true);
    // The same field: the form was not drawn anew.
    expect(answer()).toBe(field);
  });

  it.each<[string, () => React.ReactNode, string, string, string]>([
    ["«Add to a test set»", () => <AddToTestSetDialog question="Open on Sunday?" onClose={() => {}} />, "/v1/admin/evals", "Question", "The test sets could not be loaded"],
    ["«Add to suggested questions»", () => <AddSuggestionDialog question="Open on Sunday?" onClose={() => {}} />, "/v1/admin/assistants", "Suggested question", "The assistants could not be loaded"],
  ])("in %s", async (_name, dialog, path, label, title) => {
    show(dialog());
    const field = (await screen.findByLabelText(label)) as HTMLTextAreaElement;
    fireEvent.change(field, { target: { value: "Are you open on Sunday?" } });
    server[path] = down;
    await readAgain();
    expect(failed()).toBe(1);
    expect(seen(title)).toBe(false);
    expect((screen.getByLabelText(label) as HTMLTextAreaElement).value).toBe("Are you open on Sunday?");
  });

  it("in the vendor details' window", async () => {
    show(<PlatformSettingsPage />);
    await screen.findByText("Example Vendor");
    await press("Edit");
    fireEvent.change(screen.getByLabelText("Legal name"), { target: { value: "Example Vendor Ltd" } });
    server["/v1/platform/vendor"] = down;
    await readAgain();
    expect((screen.getByLabelText("Legal name") as HTMLInputElement).value).toBe("Example Vendor Ltd");
  });
});

describe("a page more that is refused", () => {
  it.each<[string, () => React.ReactNode, string, string, object, object, string]>([
    ["Customers", () => <CustomersPage />, "/v1/platform/tenants", "Example Org", CUSTOMER, { ...CUSTOMER, id: "ten_2", name: "Second Org" }, "Second Org"],
    ["Support access", () => <GrantsList />, "/v1/platform/support-grants", "First operator", GRANT, { ...GRANT, id: "g2", operator: { name: "Second operator" } }, "Second operator"],
    ["the platform log", () => <LogList />, "/v1/platform/log", "First operator", ENTRY, { ...ENTRY, id: "e2", actor: { type: "user", name: "Second operator" } }, "Second operator"],
  ])("%s: the rows stay, it says so by the button, and the button tries again", async (_name, page, path, word, first, second, next) => {
    let there = false;
    api.mockImplementation((asked: unknown) => {
      const [p, query] = String(asked).split("?");
      if (p !== path) return (server[p!] ?? slow)();
      if (!query?.includes("cursor=")) return Promise.resolve({ items: [first], nextCursor: "c1" });
      return there ? Promise.resolve({ items: [second], nextCursor: null }) : down();
    });
    show(page());
    await screen.findAllByText(word);
    await press("Show more");
    await waitFor(() => expect(screen.getByRole("alert")).toBeTruthy());
    expect(seen(word)).toBe(true);
    there = true;
    await press("Show more");
    await waitFor(() => expect(seen(next)).toBe(true));
    expect(screen.queryByRole("alert")).toBeNull();
  });
});
