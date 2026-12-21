// @vitest-environment happy-dom
// Rule 9 in the action form: a new action asks the visitor before each call when its method can change data, and the
// choice follows the method until the person picks one; writing without asking is said while it is chosen, and the
// choice is always sent. And the MCP tools' review: each tool is approved with the person's choice of asking, a tool
// the server changed meanwhile is not approved, and who cannot approve is told why.
import * as React from "react";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Outlet, RouterProvider, createMemoryHistory, createRootRoute, createRouter } from "@tanstack/react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Action, McpServer, McpToolReview, McpToolStatus } from "@m-ai-a/protocol";
import { I18nProvider } from "@m-ai-a/ui/i18n";
import { CATALOGS } from "../src/i18n";

const api = vi.hoisted(() => vi.fn());
vi.mock("../src/session/api", async (orig) => ({ ...(await orig<typeof import("../src/session/api")>()), api }));
vi.mock("../src/session/session", () => ({
  useSession: () => ({ can: () => true }),
  useQueryKey: () => (...parts: unknown[]) => ["tenant", "me", ...parts],
}));
const { ActionDialog } = await import("../src/pages/actions/ActionDialog");
const { McpToolsDialog } = await import("../src/pages/mcp/McpToolsDialog");
const { ApiError } = await import("../src/session/api");

beforeEach(() => {
  api.mockReset();
});
afterEach(cleanup);

function show(ui: React.ReactNode) {
  const root = createRootRoute({ component: () => <>{ui}<Outlet /></> });
  const router = createRouter({ routeTree: root, history: createMemoryHistory({ initialEntries: ["/"] }) });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <I18nProvider initial="en" catalogs={CATALOGS}>
      <QueryClientProvider client={client}>
        <RouterProvider router={router} />
      </QueryClientProvider>
    </I18nProvider>,
  );
}

const radio = (name: string) => screen.getByRole("radio", { name });
const method = () => screen.getByRole("combobox", { name: "Method" }) as HTMLSelectElement;
const pickMethod = (m: string) => fireEvent.change(method(), { target: { value: m } });
const FOLLOWS = "Follows the method until you choose: asks first when the method can change data.";
const UNASKED = /will run without the visitor's OK/;

describe("whether a new action asks the visitor", () => {
  it("asks for POST, and follows the method until the person picks", async () => {
    show(<ActionDialog action={null} write onClose={() => {}} onCloseAutoFocus={() => {}} />);
    await screen.findByRole("dialog");
    expect(method().value).toBe("POST");
    expect(radio("Ask the visitor before each call").getAttribute("aria-checked")).toBe("true");
    expect(screen.getByText(FOLLOWS)).toBeTruthy();

    pickMethod("GET");
    expect(radio("Call without asking").getAttribute("aria-checked")).toBe("true");
    // Said where the choice is, and to screen readers.
    expect(screen.getAllByText("Now runs without asking: GET only reads.")).toHaveLength(2);
    expect(screen.queryByText(UNASKED)).toBeNull();

    pickMethod("DELETE");
    expect(radio("Ask the visitor before each call").getAttribute("aria-checked")).toBe("true");
    expect(screen.getAllByText("Now asks the visitor first: DELETE can change data.")).toHaveLength(2);
  });

  it("keeps the person's pick, warns while a writing action runs unasked, and sends the choice", async () => {
    api.mockResolvedValue({});
    const closed = vi.fn();
    show(<ActionDialog action={null} write onClose={closed} onCloseAutoFocus={() => {}} />);
    await screen.findByRole("dialog");
    fireEvent.click(radio("Call without asking"));
    expect(screen.getByText(UNASKED).textContent).toContain("POST");
    expect(screen.queryByText(FOLLOWS)).toBeNull();

    pickMethod("GET");
    pickMethod("PUT");
    expect(radio("Call without asking").getAttribute("aria-checked")).toBe("true");
    expect(screen.getByText(UNASKED).textContent).toContain("PUT");

    fireEvent.change(screen.getByRole("textbox", { name: "Label" }), { target: { value: "Book an appointment" } });
    fireEvent.change(screen.getByRole("textbox", { name: "When to use it" }), { target: { value: "When the visitor wants an appointment." } });
    fireEvent.change(screen.getByRole("textbox", { name: "Address (URL)" }), { target: { value: "https://api.example.org/bookings" } });
    fireEvent.submit(document.getElementById("action-form")!);
    await waitFor(() => expect(closed).toHaveBeenCalled());
    const [path, opts] = api.mock.calls[0]!;
    expect(path).toBe("/v1/admin/actions");
    expect(opts.method).toBe("POST");
    expect(opts.body).toMatchObject({ name: "book_an_appointment", method: "PUT", confirm: false });
  });
});

describe("whether a saved action asks the visitor", () => {
  const saved = {
    id: "act_1",
    name: "order_status",
    title: "Order status",
    description: "Looks up an order.",
    parameters: { type: "object", properties: {} },
    method: "GET",
    url: "https://api.example.org/orders/{orderId}",
    headerNames: [],
    confirm: false,
    requireUser: false,
    timeoutMs: 10_000,
    enabled: true,
    revision: 3,
  } as unknown as Action;

  it("keeps the saved choice, and asks first once a GET becomes a method that writes", async () => {
    api.mockResolvedValue(saved);
    show(<ActionDialog action={saved} write onClose={() => {}} onCloseAutoFocus={() => {}} />);
    await screen.findByRole("dialog");
    expect(radio("Call without asking").getAttribute("aria-checked")).toBe("true");
    expect(screen.queryByText(FOLLOWS)).toBeNull();
    pickMethod("POST");
    expect(radio("Ask the visitor before each call").getAttribute("aria-checked")).toBe("true");
    fireEvent.submit(document.getElementById("action-form")!);
    await waitFor(() => expect(api).toHaveBeenCalled());
    const [path, opts] = api.mock.calls[0]!;
    expect(path).toBe("/v1/admin/actions/act_1");
    expect(opts).toMatchObject({ method: "PATCH", body: { method: "POST", confirm: true, revision: 3 } });
  });

  it("is shown, not changed, with a role that only reads", async () => {
    show(<ActionDialog action={saved} write={false} onClose={() => {}} onCloseAutoFocus={() => {}} />);
    await screen.findByRole("dialog");
    expect(screen.getByText("Your role can look at actions, not change them.")).toBeTruthy();
    expect(method().closest("fieldset")!.disabled).toBe(true);
    expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
  });
});

const server = { id: "mcp_1", name: "helpdesk", title: "Helpdesk", url: "https://mcp.example.org/mcp", confirm: true, allowedTools: null, tools: [] } as unknown as McpServer;
const def = (name: string, title: string | null, extra: Record<string, unknown> = {}) => ({ name, title, description: `${name} text`, inputSchema: { type: "object", properties: {} }, readOnly: false, annotations: {}, digest: `sha256:${name}`, ...extra });
const status = (s: Partial<McpToolStatus> & Pick<McpToolStatus, "name" | "state">): McpToolStatus => ({ current: null, approved: null, changes: [], allowed: true, inUse: false, ...s }) as McpToolStatus;
const review = (over: Partial<McpToolReview> = {}): McpToolReview =>
  ({
    canApprove: true,
    approveBlocked: null,
    maxPerApproval: 50,
    tools: [
      status({ name: "find_ticket", state: "new", current: def("find_ticket", "Find a ticket", { readOnly: true, annotations: { readOnlyHint: true } }) as never }),
      status({ name: "open_ticket", state: "new", current: def("open_ticket", null) as never }),
    ],
    ...over,
  }) as McpToolReview;

function showTools() {
  show(<McpToolsDialog server={server} onClose={() => {}} onCloseAutoFocus={() => {}} editServer={null} />);
}
const row = (title: string) => screen.findByRole("listitem", { name: title });

describe("approving an MCP server's tools", () => {
  it("asks the visitor by default, also for a tool the server calls read-only; one unticked is approved to run unasked", async () => {
    const approvals: unknown[] = [];
    api.mockImplementation(async (path: string, opts: { method?: string; body?: unknown } = {}) => {
      if (path.endsWith("/tools")) return review();
      if (path.endsWith("/approve")) {
        approvals.push(opts.body);
        const approved = { ...def("find_ticket", "Find a ticket"), confirm: false, approvedAt: "2026-12-17T10:00:00Z", approvedBy: "admin@example.org" };
        return review({ tools: [status({ name: "find_ticket", state: "approved", inUse: true, current: def("find_ticket", "Find a ticket", { confirm: false }) as never, approved: approved as never })] });
      }
      if (path === "/v1/admin/mcp-servers") return [];
      throw new Error(`unexpected ${path}`);
    });
    showTools();
    const find = await row("Find a ticket");
    expect(within(find).getByText(/only reads data/)).toBeTruthy();
    const ask = within(find).getByRole("checkbox", { name: "Ask the visitor before each call" });
    expect(ask.getAttribute("aria-checked")).toBe("true");
    // A tool without a title of its own: visitors see the server's label and the tool's name.
    expect(await row("Helpdesk: open ticket")).toBeTruthy();

    fireEvent.click(ask);
    expect(ask.getAttribute("aria-checked")).toBe("false");
    fireEvent.click(within(find).getByRole("button", { name: "Approve find_ticket" }));
    await waitFor(() => expect(approvals).toEqual([{ tools: [{ name: "find_ticket", digest: "sha256:find_ticket", confirm: false }] }]));
    expect(await screen.findByText("Approved: Find a ticket.")).toBeTruthy();
    // The focus stays on the tool just approved: its button is now Save.
    await waitFor(() => expect(document.activeElement?.getAttribute("aria-label")).toBe("Save find_ticket"));
    expect(screen.getByText(/Runs without asking the visitor\./)).toBeTruthy();
  });

  it("approves nothing the server changed meanwhile, and shows the tools again as they are", async () => {
    let reads = 0;
    api.mockImplementation(async (path: string) => {
      if (path.endsWith("/tools")) return ++reads === 1 ? review() : review({ tools: [status({ name: "find_ticket", state: "new", current: def("find_ticket", "Find tickets", { digest: "sha256:other" }) as never })] });
      if (path.endsWith("/approve")) throw new ApiError(409, "conflict", "changed", { tools: ["find_ticket"] }, "changed");
      throw new Error(`unexpected ${path}`);
    });
    showTools();
    fireEvent.click(await screen.findByRole("button", { name: "Approve all 2 waiting" }));
    fireEvent.click(screen.getByRole("button", { name: "Approve all" }));
    expect((await screen.findByRole("alert")).textContent).toBe("The server changed these tools while you were reading: nothing was approved. Check them again below.");
    expect(await row("Find tickets")).toBeTruthy();
    expect(reads).toBe(2);
  });

  it("tells an admin key why it cannot approve, and offers no button", async () => {
    api.mockResolvedValue(review({ canApprove: false, approveBlocked: "person_only" }));
    showTools();
    expect(await screen.findByText(/Only a person signed in to the console as Owner or Admin can approve tools/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: /^Approve/ })).toBeNull();
    expect(screen.queryByRole("checkbox")).toBeNull();
  });
});
