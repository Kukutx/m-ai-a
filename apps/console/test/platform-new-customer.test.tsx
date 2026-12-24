// @vitest-environment happy-dom
// «New customer» in the provider console: what the dialog sends, once however often it is clicked, how a refusal is said
// at its field, the link shown only when the e-mail did not leave, and the invitation's state on the customer's page.
import * as React from "react";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { focusManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { RouterProvider, createMemoryHistory, createRootRoute, createRoute, createRouter } from "@tanstack/react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { OwnerInvitation, PlatformPermission, TenantHealth } from "@m-ai-a/protocol";
import { I18nProvider } from "@m-ai-a/ui/i18n";
import { CATALOGS } from "../src/i18n";
import { type Customer, signals } from "../src/platform/health";

const api = vi.hoisted(() => vi.fn());
const perms = vi.hoisted(() => ({ list: ["platform:tenants.write"] as string[] }));
vi.mock("../src/session/api", async (original) => ({ ...(await original<typeof import("../src/session/api")>()), api }));
vi.mock("../src/session/session", () => ({
  useSession: () => ({ state: { status: "signed-in", me: { tenantId: "t0", type: "user", id: "op1" } }, can: () => true }),
  useSessionIfAny: () => null,
  useQueryKey: () => (...parts: unknown[]) => ["t0", "op1", ...parts],
}));
vi.mock("../src/platform/platformSession", () => ({ usePlatformCan: () => (p: PlatformPermission) => perms.list.includes(p) }));
const { ApiError } = await import("../src/session/api");
const { NewCustomerButton, OwnerInvitationNotice } = await import("../src/platform/NewCustomer");
const { CustomersPage } = await import("../src/platform/CustomersPage");
const { CustomerPage } = await import("../src/platform/CustomerPage");
const { forgetUsedCodes } = await import("../src/shell/codes");

afterEach(() => {
  cleanup();
  forgetUsedCodes();
  api.mockReset();
  perms.list = ["platform:tenants.write"];
});

const UNTIL = "2026-12-04T09:00:00.000Z";
const customer = (over: Partial<Customer> = {}): Customer => ({
  id: "ten_1", name: "Example Org", externalId: null, status: "active", metadata: {}, createdAt: UNTIL, updatedAt: UNTIL, suspendedAt: null,
  usage: { conversations: 0, inputTokens: 0, outputTokens: 0 }, suspensionReason: null, deletion: null, dailyTokenCeiling: null, management: "status_only", ...over,
});
const invitation = (over: Partial<OwnerInvitation> = {}): OwnerInvitation => ({
  status: "pending", expiresAt: UNTIL, sentAt: "2026-12-01T09:00:00.000Z", sending: false, sendFailed: false, language: "it", email: "robin@body.example", name: "Robin Sample", ...over,
});

function show(node: React.ReactNode, at = "/console/platform") {
  const root = createRootRoute();
  const list = createRoute({ getParentRoute: () => root, path: "/platform", component: () => <>{node}</> });
  const page = createRoute({ getParentRoute: () => root, path: "/platform/customers/$tenantId/$tab", component: () => (at === "/console/platform" ? <p>customer page</p> : <>{node}</>) });
  const router = createRouter({ routeTree: root.addChildren([list, page]), basepath: "/console", history: createMemoryHistory({ initialEntries: [at] }) });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  render(
    <I18nProvider initial="en" catalogs={CATALOGS}>
      <QueryClientProvider client={client}>
        <RouterProvider router={router} />
      </QueryClientProvider>
    </I18nProvider>,
  );
  return router;
}
const type = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const button = (name: string) => screen.getByRole("button", { name }) as HTMLButtonElement;
const posts = () => api.mock.calls.filter(([, o]) => o?.method === "POST");
const refusal = (reason: string) => new ApiError(409, "conflict", reason, { reason }, "refused");

async function filled() {
  const router = show(<NewCustomerButton />);
  fireEvent.click(await screen.findByRole("button", { name: "New customer" }));
  type("Organisation's name", "New Body");
  fireEvent.click(screen.getByRole("radio", { name: "Public administration" }));
  type("First owner's name", "Robin Sample");
  type("First owner's e-mail", "robin@body.example");
  type("Code from your authenticator app", "123456");
  return router;
}
const answer = (over: object = {}) => ({ tenant: customer({ id: "ten_new", name: "New Body" }), sameName: false, repeated: false, invitation: { email: "robin@body.example", expiresAt: UNTIL, sent: true, ...over } });

describe("creating a customer", () => {
  it("is offered only to a role that may create one", async () => {
    perms.list = ["platform:tenants.read"];
    show(
      <>
        <p>list</p>
        <NewCustomerButton />
      </>,
    );
    await screen.findByText("list");
    expect(screen.queryByRole("button", { name: "New customer" })).toBeNull();
  });

  it("sends what was entered, status only unless chosen, and opens the customer's page", async () => {
    api.mockImplementation(async (path: string) => (path.includes("?") ? { items: [] } : answer()));
    const router = await filled();
    expect((screen.getByRole("radio", { name: "Status only" }) as HTMLButtonElement).getAttribute("aria-checked")).toBe("true");
    fireEvent.click(button("Create and invite"));
    await waitFor(() => expect(router.state.location.pathname).toMatch(/\/platform\/customers\/ten_new\/overview$/));
    const [path, options] = posts()[0]!;
    expect(path).toBe("/v1/platform/tenants");
    expect(options.headers).toEqual({ "x-m-ai-a-code": "123456" });
    expect(options.body).toEqual({
      name: "New Body", sector: "public", management: "status_only", owner: { email: "robin@body.example", name: "Robin Sample", language: "en" },
      requestKey: expect.stringMatching(/^[0-9a-f]{32}$/),
    });
  });

  it("cannot be sent without the kind of organisation, and only once while it is on its way", async () => {
    let arrive!: (v: unknown) => void;
    api.mockImplementation((path: string) => (path.includes("?") ? Promise.resolve({ items: [] }) : new Promise((r) => (arrive = r))));
    show(<NewCustomerButton />);
    fireEvent.click(await screen.findByRole("button", { name: "New customer" }));
    type("Organisation's name", "New Body");
    type("First owner's name", "Robin Sample");
    type("First owner's e-mail", "robin@body.example");
    type("Code from your authenticator app", "123456");
    expect(button("Create and invite").disabled).toBe(true);
    fireEvent.click(screen.getByRole("radio", { name: "Company or other organisation" }));
    const send = button("Create and invite");
    fireEvent.click(send);
    fireEvent.click(send);
    await waitFor(() => expect(send.disabled).toBe(true));
    expect(posts()).toHaveLength(1);
    // Not closed under it: Escape and Cancel wait for the answer.
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    expect(screen.getByRole("dialog")).toBeTruthy();
    expect(button("Cancel").disabled).toBe(true);
    await act(async () => arrive(answer()));
  });

  it("keeps its key when it is tried again, so the server recognises the request", async () => {
    let n = 0;
    api.mockImplementation(async (path: string) => {
      if (path.includes("?")) return { items: [] };
      if (++n === 1) throw new ApiError(0, "unreachable", undefined, undefined, "no answer");
      return answer();
    });
    await filled();
    fireEvent.click(button("Create and invite"));
    await screen.findByText(/cannot be reached/);
    fireEvent.click(button("Create and invite"));
    await waitFor(() => expect(posts()).toHaveLength(2));
    expect(posts()[0]![1].body.requestKey).toBe(posts()[1]![1].body.requestKey);
  });

  it("says a refusal at its field, until the value changes", async () => {
    api.mockImplementation(async (path: string) => {
      if (path.includes("?")) return { items: [] };
      throw refusal("address_is_operator");
    });
    await filled();
    fireEvent.click(button("Create and invite"));
    await screen.findByText("This address belongs to one of your operators: use another one for the customer.");
    const field = screen.getByLabelText("First owner's e-mail");
    expect(field.getAttribute("aria-invalid")).toBe("true");
    expect(document.activeElement).toBe(field);
    type("First owner's e-mail", "other@body.example");
    expect(screen.queryByText(/belongs to one of your operators/)).toBeNull();
  });

  it("says at its field that the identifier is in use", async () => {
    api.mockImplementation(async (path: string) => {
      if (path.includes("?")) return { items: [] };
      throw refusal("external_id_taken");
    });
    await filled();
    type("Your identifier (optional)", "CRM-0042");
    fireEvent.click(button("Create and invite"));
    await screen.findByText("Another customer has this identifier.");
    expect(document.activeElement).toBe(screen.getByLabelText("Your identifier (optional)"));
  });

  it("says in words that the same request already made another customer", async () => {
    api.mockImplementation(async (path: string) => {
      if (path.includes("?")) return { items: [] };
      throw refusal("request_key_used");
    });
    await filled();
    fireEvent.click(button("Create and invite"));
    await screen.findByText(/This customer was created a moment ago/);
  });

  it("warns about a customer with the same name, and lets it go on", async () => {
    api.mockImplementation(async (path: string) => (path.includes("?") ? { items: [customer({ name: "new body" })] } : answer()));
    await filled();
    await screen.findByText(/already have a customer with this name/);
    expect(button("Create and invite").disabled).toBe(false);
  });

  it("does not take a name that only holds this one for the same", async () => {
    api.mockImplementation(async (path: string) => (path.includes("?") ? { items: [customer({ name: "New Body north" })] } : answer()));
    await filled();
    await waitFor(() => expect(api.mock.calls.some(([path]) => String(path).includes("q=New+Body"))).toBe(true));
    await act(async () => {});
    expect(screen.queryByText(/already have a customer with this name/)).toBeNull();
  });

  it("shows the link once when the e-mail did not leave, before the customer's page", async () => {
    const url = "https://console.example.org/admin/#/set-password?token=abc";
    api.mockImplementation(async (path: string) => (path.includes("?") ? { items: [] } : answer({ sent: false, url })));
    const router = await filled();
    fireEvent.click(button("Create and invite"));
    expect(((await screen.findByLabelText("Link to set the password")) as HTMLInputElement).value).toBe(url);
    expect(router.state.location.pathname).toMatch(/\/platform$/);
    fireEvent.click(button("Go to the customer"));
    await waitFor(() => expect(router.state.location.pathname).toMatch(/ten_new/));
  });

  it("asks before dropping what was typed", async () => {
    api.mockResolvedValue({ items: [] });
    await filled();
    fireEvent.click(button("Cancel"));
    await screen.findByRole("button", { name: "Keep editing" });
    expect(screen.getByLabelText("Organisation's name")).toBeTruthy();
  });
});

describe("the invitation on the customer's page", () => {
  it("says whom it went to and offers to send it again or correct it", async () => {
    show(<OwnerInvitationNotice customer={customer({ ownerInvitation: invitation() })} />);
    await screen.findByText(/Invitation sent to Robin Sample \(robin@body\.example\)/);
    expect(button("Send again")).toBeTruthy();
    expect(button("Correct the address")).toBeTruthy();
  });

  it("is not there once it was accepted, and gives a role that may not invite no button and no address", async () => {
    perms.list = ["platform:tenants.read"];
    const { email: _, name: __, ...without } = invitation({ status: "expired" });
    show(
      <>
        <p>page</p>
        <OwnerInvitationNotice customer={customer()} />
        <OwnerInvitationNotice customer={customer({ ownerInvitation: without })} />
      </>,
    );
    await screen.findByText(/Nobody accepted the invitation for the first owner/);
    expect(screen.queryAllByRole("button")).toHaveLength(0);
  });

  it("sends a corrected address only once something changed", async () => {
    api.mockResolvedValue({ email: "kim@body.example", expiresAt: UNTIL, sent: true });
    show(<OwnerInvitationNotice customer={customer({ ownerInvitation: invitation() })} />);
    fireEvent.click(await screen.findByRole("button", { name: "Correct the address" }));
    type("Code from your authenticator app", "123456");
    expect(button("Send").disabled).toBe(true);
    type("First owner's e-mail", "kim@body.example");
    fireEvent.click(button("Send"));
    await waitFor(() => expect(posts()).toHaveLength(1));
    expect(posts()[0]![0]).toBe("/v1/platform/tenants/ten_1/owner-invitation");
    expect(posts()[0]![1].body).toEqual({ email: "kim@body.example", name: "Robin Sample", language: "it" });
  });

  it("shows the new link where the server sends no e-mail", async () => {
    const url = "https://console.example.org/admin/#/set-password?token=def";
    api.mockResolvedValue({ email: "robin@body.example", expiresAt: UNTIL, sent: false, url });
    show(<OwnerInvitationNotice customer={customer({ ownerInvitation: invitation({ sentAt: null }) })} />);
    await screen.findByText(/^This server sends no e-mail/);
    fireEvent.click(button("New link"));
    type("Code from your authenticator app", "123456");
    fireEvent.click(button("Send"));
    expect(((await screen.findByLabelText("Link to set the password")) as HTMLInputElement).value).toBe(url);
    expect(screen.getByRole("dialog")).toBeTruthy();
  });

  it("says that the e-mail is on its way while it is, not that the server sends none", async () => {
    show(<OwnerInvitationNotice customer={customer({ ownerInvitation: invitation({ sentAt: null, sending: true }) })} />);
    await screen.findByText(/^The invitation for Robin Sample .* is being sent/);
    expect(screen.queryByText(/sends no e-mail/)).toBeNull();
    expect(button("Send again")).toBeTruthy();
  });

  it.each([
    ["suspended", {}],
    ["to be deleted", { deletion: { scheduledFor: UNTIL, requestedAt: UNTIL, requestedBy: "Operator", reason: "" } }],
  ])("tells no day and offers nothing for a customer %s: its link does not work now", async (_, over) => {
    show(<OwnerInvitationNotice customer={customer({ status: "suspended", suspendedAt: UNTIL, ...over, ownerInvitation: invitation() })} />);
    await screen.findByText(/^The invitation for Robin Sample .* does not work while the customer is suspended/);
    expect(document.body.textContent).not.toMatch(/2026/);
    expect(screen.queryAllByRole("button")).toHaveLength(0);
  });

  it.each([
    ["no_invitation", /accepted in the meantime: there is nothing left to send/],
    ["organization_in_use", /Somebody else can already enter this customer's console/],
  ])("ends with the invitation: what was typed is asked about no more (%s)", async (reason, words) => {
    api.mockRejectedValue(refusal(reason));
    show(<OwnerInvitationNotice customer={customer({ ownerInvitation: invitation() })} />);
    fireEvent.click(await screen.findByRole("button", { name: "Correct the address" }));
    type("First owner's e-mail", "kim@body.example");
    type("Code from your authenticator app", "123456");
    fireEvent.click(button("Send"));
    await screen.findByText(words);
    expect(screen.queryByLabelText("First owner's e-mail")).toBeNull();
    fireEvent.click(screen.getAllByRole("button", { name: "Close" })[0]!);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(screen.queryByRole("button", { name: "Keep editing" })).toBeNull();
  });
});

describe("a customer whose first owner has not come in", () => {
  const open = (ownerInvitation: TenantHealth["ownerInvitation"]) =>
    customer({
      ownerInvitation: invitation(ownerInvitation === "expired" ? { status: "expired" } : {}),
      health: {
        lastConversationAt: null, lastSignInAt: null, people: { active: 1, owners: 1, ownersWithoutSecondFactor: 0 }, ownerInvitation,
        sites: { total: 0, paused: 0, notReady: 0, blockingSteps: 0 }, tokensToday: 0, budgetUsedToday: null, sitesOverBudget: 0, failingSources: { count: 0, since: null }, handoffsWaiting: 0, computedAt: UNTIL,
      },
    });
  /** The list says the invitation's state with the health only. */
  const listed = ({ ownerInvitation: _, ...c }: Customer) => c;
  const answers = (c: Customer) => api.mockImplementation(async (path: string) => (path === "/v1/platform/tenants/ten_1" ? c : { items: [listed(c)], nextCursor: null }));

  it("reads «waiting» in the list, not «all in order»", async () => {
    answers(open("pending"));
    show(<CustomersPage />);
    await screen.findAllByText("Example Org");
    expect(screen.getAllByText("Waiting for the first owner").length).toBeGreaterThan(0);
    expect(screen.queryAllByText(/^All in order/)).toEqual([]);
  });

  it.each(["pending", "not_sent", "expired"] as const)("is «being activated», never «active»: %s", async (state) => {
    answers(open(state));
    show(<CustomersPage />);
    await screen.findAllByText("Example Org");
    // The badge, not the filter's choices.
    const badge = { ignore: "option" };
    expect(screen.getAllByText("Being activated", badge).length).toBeGreaterThan(0);
    expect(screen.queryAllByText("Active", badge)).toEqual([]);
    cleanup();
    show(<CustomerPage />, "/console/platform/customers/ten_1/overview");
    await screen.findByText("Being activated");
    expect(screen.queryAllByText("Active")).toEqual([]);
  });

  it("reads «suspended» or «deletion» first, and «active» once the owner is in", async () => {
    answers({ ...open("pending"), status: "suspended", suspendedAt: UNTIL });
    show(<CustomerPage />, "/console/platform/customers/ten_1/overview");
    await screen.findByText("Suspended");
    expect(screen.queryAllByText("Being activated")).toEqual([]);
    cleanup();
    answers({ ...open(null), ownerInvitation: undefined });
    show(<CustomerPage />, "/console/platform/customers/ten_1/overview");
    await screen.findByText("Active");
    expect(screen.queryAllByText("Being activated")).toEqual([]);
  });

  it.each([
    ["activating", "status=active&ownerInvitation=open"],
    ["active", "status=active&ownerInvitation=none"],
    ["suspended", "status=suspended"],
  ])("the state filter asks the server for what the badge says: %s", async (state, query) => {
    api.mockResolvedValue({ items: [], nextCursor: null });
    show(<CustomersPage />, `/console/platform?status=${state}`);
    await screen.findByText("No customer matches");
    const asked = new URLSearchParams(String(api.mock.calls[0]![0]).split("?")[1]);
    expect(new URLSearchParams([...asked].filter(([k]) => k === "status" || k === "ownerInvitation")).toString()).toBe(query);
  });

  /** The person leaves the window and comes back to it. */
  const comeBack = async () => {
    await act(async () => focusManager.setFocused(false));
    await act(async () => focusManager.setFocused(true));
  };
  afterEach(() => focusManager.setFocused(undefined));

  it("is read again when the person comes back to the page; a window opened there stays, and closes without asking", async () => {
    answers(open("pending"));
    show(<CustomerPage />, "/console/platform/customers/ten_1/overview");
    fireEvent.click(await screen.findByRole("button", { name: "Correct the address" }));
    type("First owner's e-mail", "kim@body.example");
    // The owner came in meanwhile.
    answers({ ...open(null), ownerInvitation: undefined });
    await comeBack();
    await waitFor(() => expect(screen.queryByText("Waiting for the first owner")).toBeNull());
    expect((screen.getByLabelText("First owner's e-mail") as HTMLInputElement).value).toBe("kim@body.example");
    fireEvent.click(button("Cancel"));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(screen.queryByRole("button", { name: "Keep editing" })).toBeNull();
  });

  it("stays on the page when it cannot be read again, and says that a customer is gone", async () => {
    answers(open("pending"));
    show(<CustomerPage />, "/console/platform/customers/ten_1/overview");
    await screen.findByText("Waiting for the first owner");
    api.mockRejectedValue(new ApiError(0, "unreachable", undefined, undefined, "no answer"));
    await comeBack();
    // The refusal has reached the page.
    await act(() => new Promise((done) => setTimeout(done, 50)));
    expect(screen.getByText("Waiting for the first owner")).toBeTruthy();
    expect(screen.queryByText("The customer could not be loaded")).toBeNull();
    api.mockRejectedValue(new ApiError(404, "not_found", undefined, undefined, "no such customer"));
    await comeBack();
    await screen.findByText("Customer not found");
  });

  it("says it once on its own page, in the notice with what to do", async () => {
    answers(open("expired"));
    show(<CustomerPage />, "/console/platform/customers/ten_1/overview");
    await screen.findByText("The first owner's invitation expired");
    await screen.findByText("Conversations, last 30 days");
    expect(screen.queryByText("First owner's invitation expired")).toBeNull();
    expect(screen.queryAllByText(/^All in order/)).toEqual([]);
  });

  it("does not send a new link in place of one that was handed over without saying so", async () => {
    show(<OwnerInvitationNotice customer={customer({ ownerInvitation: invitation({ sentAt: null, sendFailed: true }) })} />);
    await screen.findByText(/If its link was shown and handed over, it works until .*; otherwise send it again/);
  });
});

describe("the invitation among what needs a look", () => {
  const words = { t: (s: string) => s, plural: (_: number, one: string) => one } as never;
  const health = (ownerInvitation: TenantHealth["ownerInvitation"]): TenantHealth => ({
    lastConversationAt: null, lastSignInAt: null, people: { active: 1, owners: 1, ownersWithoutSecondFactor: 0 }, ownerInvitation,
    sites: { total: 0, paused: 0, notReady: 0, blockingSteps: 0 }, tokensToday: 0, budgetUsedToday: null, sitesOverBudget: 0, failingSources: { count: 0, since: null }, handoffsWaiting: 0, computedAt: UNTIL,
  });
  it("is there when it expired or was not sent, not while it waits", () => {
    expect(signals(words, health("expired")).map((s) => s.text)).toEqual(["First owner's invitation expired"]);
    expect(signals(words, health("not_sent")).map((s) => s.text)).toEqual(["First owner's invitation not sent"]);
    for (const none of ["pending", null, undefined] as const) expect(signals(words, health(none))).toEqual([]);
  });
});
