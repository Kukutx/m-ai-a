// @vitest-environment happy-dom
// An operator's way through the console (router.tsx, platform/PlatformLayout.tsx, SecondFactorSetup.tsx): every address
// leads to the provider's pages, never to those of the provider's own organisation; without an authenticator app the
// set-up comes first and goes on to the customers; the card at the foot names the person and their platform role.
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider, focusManager, onlineManager } from "@tanstack/react-query";
import { RouterProvider, createMemoryHistory, createRouter } from "@tanstack/react-router";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { PLATFORM_ROLE_PERMISSIONS, type PlatformRole } from "@m-ai-a/protocol";
import { I18nProvider } from "@m-ai-a/ui/i18n";
import { TooltipProvider } from "@m-ai-a/ui/components/tooltip";
import { CATALOGS } from "../src/i18n";
import { ThemeProvider } from "../src/prefs";

const api = vi.hoisted(() => vi.fn());
const signOut = vi.hoisted(() => vi.fn(async () => undefined));
vi.mock("../src/session/api", async (original) => ({ ...(await original<typeof import("../src/session/api")>()), api }));
const ME = {
  type: "operator", id: "usr_op", name: "Example Operator", email: "operator@example.org", role: "viewer", permissions: ["users:read", "audit:read", "settings:read"],
  tenantId: "ten_platform", tenantName: "Example Provider", brand: { name: null, logo: null, page: null },
};
vi.mock("../src/session/session", async (original) => ({
  ...(await original<typeof import("../src/session/session")>()),
  useSession: () => ({ state: { status: "signed-in", me: ME }, signOut, can: (p: string | null) => p === null || ME.permissions.includes(p) }),
  useSessionIfAny: () => null,
  useQueryKey: () => (...parts: unknown[]) => ["ten_platform", "operator:usr_op", ...parts],
}));
const { ApiError } = await import("../src/session/api");
const { router: app } = await import("../src/router");
const { queryCache } = await import("../src/live/keep");
// The area's files load when an operator opens it; read once here, so no test waits for them.
beforeAll(async () => {
  await Promise.all([import("../src/platform/PlatformLayout"), import("../src/platform/CustomersPage"), import("../src/platform/OperatorsPage")]);
}, 60_000);

const refusal = (status: number, reason?: string, details = {}) => new ApiError(status, "refused", reason, reason ? { reason, ...details } : undefined, "no");
const platformMe = (role: PlatformRole) => ({ kind: "operator", id: "usr_op", name: "operator@example.org", email: "operator@example.org", role, permissions: PLATFORM_ROLE_PERMISSIONS[role], organization: { id: "ten_platform", name: "Example Provider" } });
const SECURITY = { password: true, localPasswords: true, sso: false, totp: null, secondFactors: [], passkeys: [], recoveryCodesLeft: 0, sessions: [] };
const SETUP = { secret: "ABCD EFGH", uri: "otpauth://totp/x", qrSvg: "data:image/svg+xml,%3Csvg/%3E" };

/** The server, by "METHOD path" (without the query): an answer, or an error to throw. */
let server: Record<string, unknown>;
const sent: { call: string; body: unknown }[] = [];
beforeEach(() => {
  sent.length = 0;
  server = {
    "GET /v1/platform/me": platformMe("operations"),
    "GET /v1/platform/tenants": { items: [], nextCursor: null },
    "GET /v1/platform/operators": { items: [] },
    "GET /auth/brand": { name: null, subtitle: null, accentColor: null, supportContact: null, logoUrl: null, language: "en" },
    "GET /v1/admin/me/security": SECURITY,
  };
  api.mockImplementation(async (path: string, opts: { method?: string; body?: unknown } = {}) => {
    const call = `${opts.method ?? "GET"} ${path.split("?")[0]}`;
    if (opts.method) sent.push({ call, body: opts.body });
    const answer = server[call];
    const value = typeof answer === "function" ? (answer as (body: unknown) => unknown)(opts.body) : answer;
    if (value === undefined) throw refusal(404);
    if (value instanceof Error) throw value;
    return value;
  });
});
afterEach(() => {
  cleanup();
  api.mockReset();
  signOut.mockClear();
});

/** The console's routes at `path`, in a router of its own. */
let router: typeof app;
let client: QueryClient;
async function open(path: string) {
  router = createRouter({ ...app.options, history: createMemoryHistory({ initialEntries: [path] }) }) as typeof app;
  client = new QueryClient({ queryCache: queryCache(), defaultOptions: { queries: { retry: false } } });
  await act(async () => {
    render(
      <I18nProvider initial="en" catalogs={CATALOGS}>
        <ThemeProvider>
          <QueryClientProvider client={client}>
            <TooltipProvider>
              <RouterProvider router={router} />
            </TooltipProvider>
          </QueryClientProvider>
        </ThemeProvider>
      </I18nProvider>,
    );
  });
}
/** Reads `key` again and waits until the page knows: it is told in a timer of its own, after the answer. */
const readAgain = (...key: string[]) =>
  act(async () => {
    await client.invalidateQueries({ queryKey: ["ten_platform", "operator:usr_op", "platform", ...key] });
    await new Promise((told) => setTimeout(told));
  });
const at = () => router.history.location.pathname.replace(/\/$/, "");
const heading = (name: string) => screen.findByRole("heading", { level: 1, name });

describe("where an operator's addresses lead", () => {
  it.each([
    ["/console/", "operations", "/console/platform", "Customers"],
    ["/console/overview", "operations", "/console/platform", "Customers"],
    ["/console/team", "operations", "/console/platform/operators", "Operators"],
    // A page this platform role may not open: the customers, not a refusal.
    ["/console/log", "viewer", "/console/platform", "Customers"],
  ] as const)("%s, as %s, leads to %s", async (from, role, to, title) => {
    server["GET /v1/platform/me"] = platformMe(role);
    await open(from);
    await heading(title);
    expect(at()).toBe(to);
    // The provider's menu, not the organisation's own pages.
    expect(screen.getByRole("link", { name: "Customers" })).toBeTruthy();
    expect(screen.queryByRole("link", { name: "Activity log" })).toBeNull();
  });

  it("My account stays a page of this console that leads to the classic one, and the menu goes on from it", async () => {
    await open("/console/account");
    await heading("My account");
    expect(at()).toBe("/console/account");
    fireEvent.click(screen.getByRole("link", { name: "Operators" }));
    await heading("Operators");
    expect(at()).toBe("/console/platform/operators");
  });

  it("an address that is nowhere says so in the provider's frame", async () => {
    await open("/console/no/such/page");
    await screen.findByText("Page not found");
    expect(screen.getByRole("link", { name: "Customers" })).toBeTruthy();
    // Where a newer console is said (UpdateNotice; update.test.tsx): in the frame, so the page never moves for it.
    expect(document.querySelectorAll("[data-slot=update]")).toHaveLength(1);
    expect(document.querySelectorAll("main#main [data-slot=update]")).toHaveLength(0);
  });

  it("with the platform API off, says it and leads to the classic console instead of a dead end", async () => {
    delete server["GET /v1/platform/me"];
    await open("/console/");
    await screen.findByText("The provider console is not open to you here");
    expect(screen.getByRole("link", { name: "Open the classic console" }).getAttribute("href")).toBe("/admin/");
    expect(screen.getByRole("button", { name: /Example Operator/ })).toBeTruthy();
  });
});

describe("the card at the foot of the menu", () => {
  it("names the person and their platform role, not the address and the organisation's role", async () => {
    await open("/console/platform");
    const card = await screen.findByRole("button", { name: /Example Operator/ });
    expect(card.textContent).toContain("Operations");
    expect(card.textContent).not.toContain("Viewer");
    expect(card.textContent).not.toContain("operator@example.org");
  });

  it("opens My account in the classic console, in a new tab", async () => {
    await open("/console/platform");
    fireEvent.keyDown(await screen.findByRole("button", { name: /Example Operator/ }), { key: "Enter" });
    const link = await screen.findByRole("menuitem", { name: "My account", description: "Opens in the classic console, which may ask you to sign in again." });
    expect([link.getAttribute("href"), link.getAttribute("target")]).toEqual(["/admin/#/account", "_blank"]);
  });
});

describe("asking again who is calling, with a page open", () => {
  it.each([["the server is busy", 503], ["the session ended, under the sign-in", 401]])("keeps the page when %s", async (_what, status) => {
    await open("/console/platform");
    const page = await heading("Customers");
    server["GET /v1/platform/me"] = refusal(status);
    await readAgain("me");
    expect(client.getQueryState(["ten_platform", "operator:usr_op", "platform", "me"])?.status).toBe("error");
    expect(page.isConnected).toBe(true);
  });

  it("keeps a customer's page, with what is open on it, until the customer is gone", async () => {
    const customer = { id: "ten_1", name: "Example Org", externalId: null, status: "active", metadata: {}, createdAt: "2026-12-01T09:00:00.000Z", updatedAt: "2026-12-01T09:00:00.000Z", suspendedAt: null, usage: { conversations: 0, inputTokens: 0, outputTokens: 0 }, suspensionReason: null, deletion: null, dailyTokenCeiling: null, management: "status_only" };
    server["GET /v1/platform/tenants/ten_1"] = customer;
    await open("/console/platform/customers/ten_1/settings");
    await heading("Example Org");
    server["GET /v1/platform/tenants/ten_1"] = refusal(503);
    await readAgain("customer", "ten_1");
    // By its name: the page of an error draws its own title in the same element.
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Example Org");
    server["GET /v1/platform/tenants/ten_1"] = refusal(404);
    await readAgain("customer", "ten_1");
    await heading("Customer not found");
  });

  it("says it could not be opened when nothing was ever read", async () => {
    server["GET /v1/platform/me"] = refusal(503);
    await open("/console/platform");
    expect(await screen.findByText("The provider console could not be opened")).toBeTruthy();
  });
});

describe("an operator without an authenticator app", () => {
  const confirmPassword = async (password: string) => {
    fireEvent.change(await screen.findByLabelText("Password"), { target: { value: password } });
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
  };
  beforeEach(() => {
    let app = false;
    server["GET /v1/platform/me"] = () => (app ? platformMe("operations") : refusal(403, "second_factor_required"));
    server["POST /v1/admin/me/totp"] = (body: { current: string }) => (body.current === "right" ? SETUP : refusal(403, "step_up"));
    server["POST /v1/admin/me/totp/confirm"] = (body: { code: string }) => {
      if (body.code !== "123456") return refusal(401, "code_wrong");
      app = true;
      return { recoveryCodes: ["aaaa-bbbb-cccc"] };
    };
  });

  it("sets it up here, keeps the recovery codes, and is at the customers", async () => {
    await open("/console/");
    await heading("Set up two-step verification");
    await confirmPassword("wrong");
    expect((await screen.findByRole("alert")).textContent).toContain("The password is wrong.");
    await confirmPassword("right");
    await heading("Authenticator app");
    expect(screen.getByText("ABCD EFGH")).toBeTruthy();

    const code = screen.getByLabelText("Enter the 6-digit code it shows");
    fireEvent.change(code, { target: { value: "000000" } });
    fireEvent.click(screen.getByRole("button", { name: "Confirm" }));
    expect((await screen.findByRole("alert")).textContent).toContain("The code is wrong.");
    fireEvent.change(code, { target: { value: "123456" } });
    fireEvent.click(screen.getByRole("button", { name: "Confirm" }));

    await heading("Recovery codes");
    expect(screen.getByText("aaaa-bbbb-cccc")).toBeTruthy();
    fireEvent.click(screen.getByLabelText("I have saved them"));
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    await heading("Customers");
    expect(at()).toBe("/console/platform");
    expect(sent.map((s) => s.call)).toEqual(["POST /v1/admin/me/totp", "POST /v1/admin/me/totp", "POST /v1/admin/me/totp/confirm", "POST /v1/admin/me/totp/confirm"]);
  });

  const asked = () => api.mock.calls.filter(([path]) => path === "/v1/platform/me").length;
  /** What makes the console ask again who is calling, while the set-up is open. */
  it.each<[string, () => void]>([
    ["the connection comes back", () => (onlineManager.setOnline(false), onlineManager.setOnline(true))],
    ["the window gets the focus back", () => (focusManager.setFocused(false), focusManager.setFocused(true))],
    ["something else asks for the same", () => void client.invalidateQueries()],
  ])("stays open, with its key and its codes, when %s", async (_what, again) => {
    // An answer takes its time, as over a network: the wait must not show either.
    const answer = server["GET /v1/platform/me"] as () => unknown;
    server["GET /v1/platform/me"] = () => new Promise((resolve, reject) => setTimeout(() => ((v) => (v instanceof Error ? reject(v) : resolve(v)))(answer()), 20));
    const askAgain = async (shown: string) => {
      const before = asked();
      const el = screen.getByText(shown);
      await act(async () => {
        again();
        await new Promise((r) => setTimeout(r, 5));
      });
      expect(asked(), "asked again").toBe(before + 1);
      expect(el.isConnected, `${shown}, while it asks`).toBe(true);
      await act(() => new Promise((r) => setTimeout(r, 60)));
      expect(el.isConnected, `${shown}, once answered`).toBe(true);
    };
    try {
      await open("/console/");
      await confirmPassword("right");
      await heading("Authenticator app");
      await askAgain("ABCD EFGH");
      fireEvent.change(screen.getByLabelText("Enter the 6-digit code it shows"), { target: { value: "123456" } });
      fireEvent.click(screen.getByRole("button", { name: "Confirm" }));
      await heading("Recovery codes");
      await askAgain("aaaa-bbbb-cccc");
      fireEvent.click(screen.getByLabelText("I have saved them"));
      fireEvent.click(screen.getByRole("button", { name: "Continue" }));
      await heading("Customers");
    } finally {
      focusManager.setFocused(undefined);
      onlineManager.setOnline(true);
    }
  });

  /** The app is set up in another tab: the server lets the person in, and takes a code where it took the password. */
  const setUpElsewhere = () => {
    server["GET /v1/platform/me"] = platformMe("operations");
    server["POST /v1/admin/me/totp"] = refusal(403, "step_up", { methods: ["totp"] });
    server["POST /v1/admin/me/totp/confirm"] = refusal(409, "setup_missing");
  };

  it("keeps the password being typed while what failed as it opened is asked again", async () => {
    server["GET /v1/platform/me"] = refusal(403, "second_factor_required");
    server["GET /v1/admin/me/security"] = new ApiError(502, "request_failed", undefined, undefined, "bad gateway");
    await open("/console/platform");
    const field = (await screen.findByLabelText("Password")) as HTMLInputElement;
    fireEvent.change(field, { target: { value: "half typed" } });
    server["GET /v1/admin/me/security"] = () => new Promise(() => {});
    await act(async () => {
      void client.refetchQueries({ queryKey: ["ten_platform", "operator:usr_op", "me", "security"] });
      await new Promise((told) => setTimeout(told, 20));
    });
    expect(screen.getByLabelText("Password")).toBe(field);
  });

  it("set up in another tab meanwhile: the right password is not called wrong, and the page goes on to the customers", async () => {
    await open("/console/");
    await heading("Set up two-step verification");
    setUpElsewhere();
    await confirmPassword("right");
    await heading("Customers");
    expect(screen.queryByText("The password is wrong.")).toBeNull();
  });

  it("set up in another tab meanwhile: looked at again, the page goes on by itself", async () => {
    await open("/console/");
    await screen.findByLabelText("Password");
    setUpElsewhere();
    await act(async () => void window.dispatchEvent(new Event("focus")));
    await heading("Customers");
    expect(sent).toEqual([]);
  });

  it("set up in another tab while the key is shown here: the key stays until a code of it is sent, then the page goes on", async () => {
    await open("/console/");
    await confirmPassword("right");
    await heading("Authenticator app");
    setUpElsewhere();
    await act(async () => void window.dispatchEvent(new Event("focus")));
    await act(() => new Promise((r) => setTimeout(r, 30)));
    expect(screen.getByText("ABCD EFGH")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Enter the 6-digit code it shows"), { target: { value: "123456" } });
    fireEvent.click(screen.getByRole("button", { name: "Confirm" }));
    await heading("Customers");
  });

  it("warns before the last code the account may try, then says that the account has to wait", async () => {
    let answer = refusal(401, "code_wrong", { checksLeft: 2 });
    server["POST /v1/admin/me/totp/confirm"] = () => answer;
    await open("/console/");
    await confirmPassword("right");
    await heading("Authenticator app");
    const tryCode = async (code: string) => {
      fireEvent.change(screen.getByLabelText("Enter the 6-digit code it shows"), { target: { value: code } });
      fireEvent.click(screen.getByRole("button", { name: "Confirm" }));
    };
    const said = (text: string) => waitFor(() => expect(screen.getByRole("alert").textContent).toBe(text));
    const wrong = "The code is wrong. Check that your phone's time is correct.";
    const wait = "Too many tries with your account in a short time. Wait a few minutes and try again.";
    await tryCode("000001");
    await said(wrong);
    answer = refusal(401, "code_wrong", { checksLeft: 1 });
    await tryCode("000002");
    await said(`Last try: if the next code is wrong too, you will have to wait a few minutes.${wrong}`);
    answer = refusal(401, "code_wrong", { checksLeft: 0 });
    await tryCode("000003");
    await said(`${wait}${wrong}`);
    answer = refusal(429, "code_limit");
    await tryCode("000004");
    await said(wait);
  });

  it("can go back to the sign-in, which signs out", async () => {
    await open("/console/platform");
    await heading("Set up two-step verification");
    fireEvent.click(await screen.findByRole("button", { name: "Back to sign-in" }));
    await waitFor(() => expect(signOut).toHaveBeenCalled());
  });

  it("with an account that has no password, says what to do instead of asking for one", async () => {
    server["GET /v1/admin/me/security"] = { ...SECURITY, password: false, sso: true };
    await open("/console/");
    await screen.findByText(/Ask a provider administrator for an account with a password/);
    expect(screen.queryByLabelText("Password")).toBeNull();
    expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
  });

  it("with only a passkey the server cannot confirm here, opens the classic console's My account", async () => {
    server["POST /v1/admin/me/totp"] = refusal(409, "confirm_unavailable");
    await open("/console/");
    await confirmPassword("right");
    const link = await screen.findByRole("link", { name: "My account" });
    expect([link.getAttribute("href"), link.getAttribute("target")]).toEqual(["/admin/#/account", "_blank"]);
    // Still refused: it starts again from the password.
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await screen.findByLabelText("Password");
  });
});

describe("what a customer needs", () => {
  it("is told apart by a shape too: something wrong, or only worth a look", async () => {
    server["GET /v1/platform/tenants"] = {
      nextCursor: null,
      items: [
        {
          id: "ten_1", name: "Example Town", externalId: null, metadata: {}, status: "active", management: "managed", deletion: null, suspensionReason: null, createdAt: "2026-01-01T00:00:00Z",
          usage: { conversations: 1, inputTokens: 1, outputTokens: 1 },
          health: {
            lastConversationAt: null, lastSignInAt: null, people: { active: 1, owners: 1, ownersWithoutSecondFactor: 0 }, sites: { total: 1, paused: 0, notReady: 1, blockingSteps: 1 },
            tokensToday: 0, budgetUsedToday: null, sitesOverBudget: 0, failingSources: { count: 0, since: null }, handoffsWaiting: 2, computedAt: "2026-12-17T10:00:00.000Z",
          },
        },
      ],
    };
    await open("/console/platform?view=board");
    const line = async (name: string) => (await screen.findAllByRole("link", { name }))[0]!.closest("li")!.querySelector("svg")!.innerHTML;
    expect(await line("1 site not ready")).not.toBe(await line("2 visitors waiting for a person"));
  });
});
