// @vitest-environment happy-dom
// What a page waits for is waited for once: a read that failed and is asked again, by a press, by itself or for another
// period, takes away nothing that is on the screen. Another person's or customer's pages are drawn afresh and wait anew.
// What the first drawing waits for, and that nothing moves then: e2e/console-next-room.spec.js.
import * as React from "react";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Outlet, RouterProvider, createMemoryHistory, createRootRoute, createRoute, createRouter } from "@tanstack/react-router";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { I18nProvider } from "@m-ai-a/ui/i18n";
import { CATALOGS } from "../src/i18n";

const api = vi.hoisted(() => vi.fn());
const me = vi.hoisted(() => ({ tenantId: "t1", type: "user", id: "u1", role: "admin" }));
vi.mock("../src/session/api", async (original) => ({ ...(await original<typeof import("../src/session/api")>()), api }));
vi.mock("../src/session/session", async (original) => ({
  pagesOf: (await original<typeof import("../src/session/session")>()).pagesOf,
  useSession: () => ({ state: { status: "signed-in", me }, can: () => true }),
  useSessionIfAny: () => null,
  useQueryKey: () => (...parts: unknown[]) => [me.tenantId, me.id, ...parts],
}));
const { pagesOf } = await import("../src/session/session");
const { UsagePage } = await import("../src/pages/usage/UsagePage");
const { OverviewPage } = await import("../src/pages/overview/OverviewPage");
const { ConversationsPage } = await import("../src/pages/conversations/ConversationsPage");

const says = (answer: unknown) => () => Promise.resolve(answer);
const down = () => Promise.reject(new Error("down"));
const slow = () => new Promise(() => {});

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
const PERIOD = { conversations: 1_234, engaged: 0, resolved: 0, questions: 0, unanswered: 0, handoffs: 0, feedbackUp: 0, feedbackDown: 0 };
const OVERVIEW = {
  current: PERIOD,
  previous: PERIOD,
  daily: [{ date: "2026-12-01", conversations: 0, resolved: 0, handoffs: 0 }],
  // A source that failed: what the health report says of it is a line of «Needs attention».
  attention: { waitingHandoffs: 0, knowledgeGaps: 0, downvoted: 0, failedAnswers: 0, failedSources: [{ id: "src_1", name: "Old site", error: null }], failedMcpServers: [] },
};
const ROW = { id: "conv_c", title: "Opening hours", widgetId: "w1", subjectId: "anon:x", subjectKind: "anonymous", messageCount: 2, mode: "assistant", handoffRequestedAt: null, handoffEnded: null, updatedAt: "2026-12-01T10:00:00Z" };

/** What the server answers, by the path after /v1/admin/. */
let server: Record<string, () => Promise<unknown>>;
const pathOf = (path: unknown) => String(path).split("?")[0]!.replace("/v1/admin/", "");
beforeEach(() => {
  me.tenantId = "t1";
  server = {
    usage: says(USAGE),
    capacity: says(REPORT),
    overview: says(OVERVIEW),
    readiness: says({ items: [] }),
    "mcp-servers": says([]),
    setup: says({ steps: [], inUse: true, quickSetup: false, examples: null }),
    models: says([{ alias: "standard", deployments: [] }]),
    sources: says([]),
    assistants: says([{ id: "a1", name: "Front desk" }]),
    widgets: says([{ id: "w1", name: "Town website" }]),
    conversations: says({ items: [ROW], nextCursor: null }),
  };
  api.mockReset().mockImplementation((path: unknown) => (server[pathOf(path)] ?? slow)());
});
afterEach(cleanup);

/** The page for whoever is signed in, as main.tsx draws it. */
function open(ui: React.ReactNode, id: string) {
  const root = createRootRoute({ component: () => <Outlet /> });
  const page = createRoute({ getParentRoute: () => root, path: "$pageId", component: () => <>{ui}</> });
  const router = createRouter({ routeTree: root.addChildren([page]), basepath: "/console", history: createMemoryHistory({ initialEntries: [`/console/${id}`] }) });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, retryDelay: 1, refetchOnWindowFocus: false } } });
  const drawn = () => (
    <I18nProvider initial="en" catalogs={CATALOGS}>
      <QueryClientProvider client={client}>
        <RouterProvider key={pagesOf(me as never)} router={router} />
      </QueryClientProvider>
    </I18nProvider>
  );
  const { rerender } = render(drawn());
  return { client, again: () => rerender(drawn()) };
}

const tryAgain = () => screen.queryByRole("button", { name: "Try again" });
/** Asks `read` again, now slow, with the button under what could not be loaded; done once its place says it is read. */
async function askAgain(read: string) {
  const button = await screen.findByRole("button", { name: "Try again" });
  server[read] = slow;
  fireEvent.click(button);
  await waitFor(() => expect(tryAgain()).toBeNull());
}

it("Usage: the figures stay while the health report is asked again", async () => {
  server.capacity = down;
  open(<UsagePage />, "usage");
  await askAgain("capacity");
  expect(screen.getByText("1,234")).toBeTruthy();
  // The report's own place, alone.
  expect(screen.getAllByRole("status", { name: "Loading" })).toHaveLength(1);
});

it("Usage: the figures stay when another period is chosen after a report that failed", async () => {
  server.capacity = down;
  open(<UsagePage />, "usage");
  await screen.findByRole("button", { name: "Try again" });
  server.capacity = slow;
  fireEvent.click(screen.getByRole("radio", { name: "7 days" }));
  await waitFor(() => expect(api.mock.calls.some(([path]) => String(path).startsWith("/v1/admin/capacity?days=7&"))).toBe(true));
  await waitFor(() => expect(tryAgain()).toBeNull());
  expect(screen.getByText("1,234")).toBeTruthy();
});

it("Usage: what the health report says stays while the figures are asked again", async () => {
  server.usage = down;
  open(<UsagePage />, "usage");
  await askAgain("usage");
  expect(screen.getByRole("heading", { name: "Daily token budget by widget" })).toBeTruthy();
  expect(screen.getAllByRole("status", { name: "Loading" })).toHaveLength(1);
});

it("Overview: the figures and the model types stay while the health report is asked again", async () => {
  server.capacity = down;
  open(<OverviewPage />, "overview");
  await askAgain("capacity");
  expect(screen.getByText("1,234")).toBeTruthy();
  expect(screen.getByRole("heading", { name: "Needs attention" })).toBeTruthy();
  expect(screen.getByText("Model types")).toBeTruthy();
  expect(screen.queryByRole("status", { name: "Loading" })).toBeNull();
});

it("Overview: the health report stays when it is read again and refused", async () => {
  const { client } = open(<OverviewPage />, "overview");
  await screen.findByRole("heading", { name: "Health and forecast" });
  await waitFor(() => expect(client.getQueryState(["t1", "u1", "capacity", 7])).toMatchObject({ status: "success", fetchStatus: "idle" }));
  const said = () => screen.getByRole("heading", { name: "Health and forecast" }).closest("section")!.textContent;
  const before = said();
  server.capacity = down;
  // As when the network is back before the server.
  await act(() => client.refetchQueries({ queryKey: ["t1", "u1", "capacity"] }));
  expect(client.getQueryState(["t1", "u1", "capacity", 7])).toMatchObject({ status: "error" });
  // The refusal is drawn only once the page hears of it.
  await act(async () => await new Promise((r) => setTimeout(r, 30)));
  expect(screen.queryByText("The health report could not be loaded.")).toBeNull();
  expect(said()).toBe(before);
});

it("Overview: the health report and the model types stay while the figures are asked again", async () => {
  server.overview = down;
  open(<OverviewPage />, "overview");
  await screen.findByText("Model types");
  await askAgain("overview");
  expect(screen.getByRole("status", { name: "Loading" })).toBeTruthy();
  expect(screen.getByRole("heading", { name: "Health and forecast" })).toBeTruthy();
  expect(screen.getByText("Model types")).toBeTruthy();
});

it("Conversations: a filter that could not be read keeps its place, and the rows stay, while its names are read again", async () => {
  server.widgets = down;
  const { client } = open(<ConversationsPage />, "conversations");
  const said = () => screen.queryAllByRole("combobox", { name: "Site" }).map((el) => el.textContent);
  await waitFor(() => expect(said()).toEqual(["Sites not loaded"]));
  await waitFor(() => expect(screen.queryAllByText("Opening hours")).not.toHaveLength(0));
  server.widgets = slow;
  // As once the network is back.
  void client.refetchQueries({ queryKey: ["t1", "u1", "widgets"] });
  await waitFor(() => expect(client.getQueryState(["t1", "u1", "widgets"])).toMatchObject({ status: "pending", fetchStatus: "fetching" }));
  await act(() => new Promise((ok) => setTimeout(ok, 50)));
  expect(said()).toEqual(["Sites not loaded"]);
  expect(screen.queryAllByText("Opening hours")).not.toHaveLength(0);
});

it("another customer's pages wait anew, with nothing of the last one's", async () => {
  const { again } = open(<UsagePage />, "usage");
  await screen.findByText("1,234");
  me.tenantId = "t2";
  server.usage = says({ ...USAGE, runs: 77 });
  server.capacity = slow;
  const asked = () => api.mock.calls.filter(([path]) => pathOf(path) === "usage").length;
  const before = asked();
  again();
  await waitFor(() => expect(asked()).toBeGreaterThan(before));
  await act(() => new Promise((ok) => setTimeout(ok, 50)));
  expect(screen.queryByText("1,234")).toBeNull();
  // Read, and held for the report as on the first day.
  expect(screen.queryByText("77")).toBeNull();
  expect(await screen.findByText("77", {}, { timeout: 3_000 })).toBeTruthy();
});
