// @vitest-environment happy-dom
// Getting started: the steps as the server read them, and the installation's examples removed as the list shown, or
// not at all.
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Outlet, RouterProvider, createMemoryHistory, createRootRoute, createRouter } from "@tanstack/react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SETUP_STEPS, type SetupExamples, type SetupState } from "@m-ai-a/protocol";
import { I18nProvider } from "@m-ai-a/ui/i18n";
import { CATALOGS } from "../src/i18n";

const api = vi.hoisted(() => vi.fn());
const may = vi.hoisted(() => ({ not: [] as string[] }));
vi.mock("../src/session/api", async (orig) => ({ ...(await orig<typeof import("../src/session/api")>()), api }));
vi.mock("../src/session/session", () => ({
  useSession: () => ({ can: (perm: string) => !may.not.includes(perm), state: { status: "signed-in", me: { type: "user" } } }),
  useQueryKey: () => (...parts: unknown[]) => ["tenant", "me", ...parts],
}));
const { SetupCard } = await import("../src/pages/overview/SetupCard");
const { ApiError } = await import("../src/session/api");

const examples = (over: Partial<SetupExamples> = {}): SetupExamples => ({
  revision: "r1",
  remove: [
    { kind: "source", id: "src_1", name: "Getting started (demo)" },
    { kind: "assistant", id: "ast_1", name: "Demo assistant" },
    { kind: "widget", id: "wgt_1", name: "Demo widget" },
  ],
  conversations: 0,
  stay: [],
  offered: true,
  ...over,
});
const state = (done: readonly string[], over: Partial<SetupState> = {}): SetupState => ({
  steps: SETUP_STEPS.map((id) => ({ id, done: done.includes(id) })),
  quickSetup: true,
  examples: null,
  ...over,
});
/** The server: GET /setup answers `now.setup`, a removal what `remove` says; the calls that change something, in order. */
function serve(setup: SetupState, remove: (revision: string) => unknown = () => ({ removed: [] })) {
  const now = { setup };
  const sent: string[] = [];
  api.mockImplementation(async (path: string, init?: { method?: string }) => {
    if (init?.method) sent.push(`${init.method} ${path}`);
    if (path === "/v1/admin/setup") return now.setup;
    if (init?.method === "DELETE") return remove(new URL(path, "http://x").searchParams.get("revision")!);
    return null;
  });
  return { now, sent };
}
const changed = () => new ApiError(409, "conflict", "changed", { reason: "changed" }, "changed");

beforeEach(() => {
  api.mockReset();
  may.not = [];
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function show() {
  const root = createRootRoute({ component: () => <><SetupCard /><Outlet /></> });
  const router = createRouter({ routeTree: root, history: createMemoryHistory({ initialEntries: ["/"] }) });
  return render(
    <I18nProvider initial="en" catalogs={CATALOGS}>
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <RouterProvider router={router} />
      </QueryClientProvider>
    </I18nProvider>,
  );
}
const step = (id: string) => document.querySelector<HTMLElement>(`[data-step="${id}"]`)!;
const ask = async () => {
  fireEvent.click(await screen.findByRole("button", { name: "Delete the examples" }));
  const dialog = await screen.findByRole("dialog", { name: "Delete the examples?" });
  return { dialog, go: () => fireEvent.click(within(dialog).getByRole("button", { name: "Delete the examples" })) };
};

describe("getting started", () => {
  it("counts what the server read, with what is left of a step done", async () => {
    serve(state(["model", "website"]));
    show();
    expect(await screen.findByRole("heading", { name: "Getting started · 2 of 8 done" })).toBeTruthy();
    expect(within(step("website")).getByText("done")).toBeTruthy();
    expect(step("website").textContent).toContain("Address allowed. Now paste the code into the pages.");
    expect(within(step("model")).queryByRole("link")).toBeNull();
    expect(within(step("knowledge")).getByText("to do")).toBeTruthy();
    expect(screen.getByRole("link", { name: /^Quick setup/ })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Delete the examples" })).toBeNull();
  });

  it("says of a site allowed what its check has open, as the check says it, before the code goes into the pages", async () => {
    const steps = (left: number) => SETUP_STEPS.map((id) => (id === "website" ? { id, done: true, widgetId: "wgt_1", left } : { id, done: false }));
    const server = serve(state([], { steps: steps(4) }));
    show();
    await screen.findByRole("heading", { name: "Getting started · 1 of 8 done" });
    expect(step("website").textContent).toContain("Address allowed. Before publishing, 4 items are left.");
    expect(step("website").textContent).not.toContain("paste the code");
    cleanup();
    server.now.setup = state([], { steps: steps(1) });
    show();
    await screen.findByRole("heading", { name: "Getting started · 1 of 8 done" });
    expect(step("website").textContent).toContain("Address allowed. Before publishing, 1 item is left.");
  });

  it("offers Quick setup only while the server says so and to who may use it", async () => {
    serve(state([], { quickSetup: false }));
    const { unmount } = show();
    await screen.findByRole("heading", { name: "Getting started · 0 of 8 done" });
    expect(screen.queryByRole("link", { name: /^Quick setup/ })).toBeNull();
    unmount();
    may.not = ["config:write", "security:manage"];
    serve(state([]));
    show();
    await screen.findByRole("heading", { name: "Getting started · 0 of 8 done" });
    expect(screen.queryByRole("link", { name: /^Quick setup/ })).toBeNull();
    // The page of the people is not theirs to open: the step is said, without a link.
    expect(within(step("account")).queryByRole("link")).toBeNull();
    expect(step("account").textContent).toContain("Create your account");
  });

  it("goes away with every step done, but for examples still offered", async () => {
    serve(state(SETUP_STEPS));
    const { unmount } = show();
    await waitFor(() => expect(api).toHaveBeenCalled());
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.queryByRole("heading", { name: /Getting started|Examples/ })).toBeNull();
    expect(document.querySelector("[data-slot=card]")).toBeNull();
    unmount();
    serve(state(SETUP_STEPS, { examples: examples() }));
    show();
    expect(await screen.findByRole("heading", { name: "Examples" })).toBeTruthy();
    expect(document.querySelector("[data-step]")).toBeNull();
    expect(screen.getByText("Examples to try the product: 1 widget, 1 assistant, and 1 knowledge source.")).toBeTruthy();
  });

  it("keeps the examples when asked to, and does not offer again what they chose to keep", async () => {
    const server = serve(state([], { examples: examples() }));
    show();
    const keep = await screen.findByRole("button", { name: "Keep them" });
    server.now.setup = state([], { examples: examples({ offered: false }) });
    fireEvent.click(keep);
    await waitFor(() => expect(screen.queryByRole("button", { name: "Delete the examples" })).toBeNull());
    expect(server.sent).toEqual(["POST /v1/admin/examples/keep"]);
  });
});

describe("deleting the examples", () => {
  it("says everything that goes and what stays, and why, and deletes that list", async () => {
    const server = serve(
      state([], { examples: examples({ conversations: 2, stay: [{ kind: "widget", id: "wgt_9", name: "Shown site", reason: "confirmed" }, { kind: "assistant", id: "ast_9", name: "Its assistant", reason: "used" }] }) }),
    );
    show();
    const { dialog, go } = await ask();
    for (const text of ["Widgets (1)", "Demo widget", "Assistants (1)", "Demo assistant", "Knowledge sources (1)", "Getting started (demo)", "The 2 trial conversations on them go too.", "Shown site: a check before going live is confirmed on it", "Its assistant: something that stays uses it"])
      expect(within(dialog).getByText(text), text).toBeTruthy();
    expect(within(dialog).queryByText(/Test sets/)).toBeNull();
    // Enter does not delete: the focus is on the title.
    expect(document.activeElement?.textContent).toBe("Delete the examples?");
    server.now.setup = state([]);
    go();
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(server.sent).toEqual(["DELETE /v1/admin/examples?revision=r1"]);
    await waitFor(() => expect(screen.queryByRole("button", { name: "Delete the examples" })).toBeNull());
  });

  it("deletes nothing without a yes", async () => {
    const server = serve(state([], { examples: examples() }));
    show();
    const { dialog } = await ask();
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(server.sent).toEqual([]);
  });

  it("shows the list again when it changed meanwhile, and deletes only the one shown last", async () => {
    const server = serve(state([], { examples: examples() }), (revision) => {
      if (revision !== "r3") throw changed();
      return { removed: [] };
    });
    const intoView = vi.spyOn(Element.prototype, "scrollIntoView").mockImplementation(() => {});
    show();
    const { dialog, go } = await ask();
    server.now.setup = state([], { examples: examples({ revision: "r2", remove: examples().remove.slice(0, 1) }) });
    go();
    expect(await within(dialog).findByText("Something changed meanwhile, so nothing was deleted. This is the list now.")).toBeTruthy();
    expect(within(dialog).queryByText("Demo widget")).toBeNull();
    expect(server.sent).toEqual(["DELETE /v1/admin/examples?revision=r1"]);
    expect(document.activeElement?.textContent).toBe("Delete the examples?");
    expect(intoView).toHaveBeenCalledTimes(1);
    // Another list again: read from its beginning too.
    server.now.setup = state([], { examples: examples({ revision: "r3", remove: examples().remove.slice(1, 2) }) });
    go();
    expect(await within(dialog).findByText("Demo assistant")).toBeTruthy();
    expect(intoView).toHaveBeenCalledTimes(2);
    await waitFor(() => expect(within(dialog).getByRole("button", { name: "Delete the examples" }).hasAttribute("disabled")).toBe(false));
    go();
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(server.sent).toEqual(["r1", "r2", "r3"].map((r) => `DELETE /v1/admin/examples?revision=${r}`));
  });

  it("closes when nothing of the list is left to delete, and says any other refusal", async () => {
    let refusal: Error = new ApiError(500, "internal", undefined, undefined, "boom");
    const server = serve(state([], { examples: examples() }), () => {
      throw refusal;
    });
    show();
    const { dialog, go } = await ask();
    go();
    expect(await within(dialog).findByRole("alert")).toBeTruthy();
    refusal = changed();
    server.now.setup = state([]);
    go();
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });
});
