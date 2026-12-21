// @vitest-environment happy-dom
// Assistants: the editor has its own address (a bookmark, a link from the readiness check with its category, Back);
// the list says what each assistant answers from and lets only an Owner delete one, after a question that says what
// goes with it; the lists typed one per line are checked before a save, as the API checks them.
import * as React from "react";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { RouterProvider, createMemoryHistory, createRootRoute, createRouter, type RouterHistory } from "@tanstack/react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Assistant } from "@m-ai-a/protocol";
import { I18nProvider } from "@m-ai-a/ui/i18n";
import { CATALOGS } from "../src/i18n";
import { assistantSearch, openedIn } from "../src/pages/assistants/address";
import { badDomains, LIST_RULES, listProblem, withPublicAdministration } from "../src/pages/assistants/assistantForm";

const role = vi.hoisted(() => ({ value: "owner" as string, write: true }));
const api = vi.hoisted(() => vi.fn());
vi.mock("../src/session/api", async (orig) => ({ ...(await orig<typeof import("../src/session/api")>()), api }));
vi.mock("../src/session/session", async (orig) => {
  const state = () => ({ status: "signed-in", me: { role: role.value, tenantId: "tenant", type: "user", id: "me", brand: { name: null, logo: null } } });
  return {
    ...(await orig<typeof import("../src/session/session")>()),
    useSession: () => ({ state: state(), can: (p: string) => p !== "config:write" || role.write }),
    useSessionIfAny: () => ({ state: state() }),
    useQueryKey: () => (...parts: unknown[]) => ["tenant", "me", ...parts],
  };
});
// The editor reads a dozen lists: the list's tests only need to know it was opened, and for which assistant.
vi.mock("../src/pages/assistants/AssistantEditor", () => ({
  AssistantEditor: ({ assistantId, section }: { assistantId: string | null; section: string | null }) => (
    <p>
      editor {assistantId ?? "new"} {section ?? "-"}
    </p>
  ),
}));
const { AssistantsPage } = await import("../src/pages/assistants/AssistantsPage");

const assistant = (id: string, name: string, extra: Partial<Assistant> = {}) =>
  ({ id, name, version: 3, modelAlias: "standard", sourceIds: ["src_1"], groundedOnly: true, updatedAt: "2026-12-20T10:00:00Z", ...extra }) as Assistant;

beforeEach(() => {
  role.value = "owner";
  role.write = true;
  api.mockReset();
  api.mockImplementation(async (path: string, init?: { method?: string }) => {
    if (path === "/v1/admin/assistants" && !init?.method) return [assistant("ast_1", "Help desk"), assistant("ast_2", "Front office", { groundedOnly: false, sourceIds: [] })];
    if (path === "/v1/admin/sources") return [{ id: "src_1", name: "Website" }];
    if (init?.method === "DELETE") return null;
    throw new Error(path);
  });
});
afterEach(cleanup);

function show(at = "/assistants"): RouterHistory {
  const history = createMemoryHistory({ initialEntries: [at] });
  const root = createRootRoute({ component: () => <AssistantsPage /> });
  const router = createRouter({ routeTree: root, history });
  render(
    <I18nProvider initial="en" catalogs={CATALOGS}>
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <RouterProvider router={router} />
      </QueryClientProvider>
    </I18nProvider>,
  );
  return history;
}

describe("the editor's address", () => {
  it("opens a saved assistant, a new one, or the list, with the category to show first", () => {
    expect(openedIn({ open: "ast_1", section: "handoff" })).toEqual({ id: "ast_1", section: "handoff" });
    expect(openedIn({ open: "new" })).toEqual({ id: null, section: null });
    // A category the editor does not have opens it on its first one.
    expect(openedIn({ open: "ast_1", section: "nowhere" })).toEqual({ id: "ast_1", section: null });
    expect(openedIn({})).toBeNull();
    expect(openedIn({ open: "  " })).toBeNull();
    expect(assistantSearch({ id: null, section: "texts" })).toEqual({ open: "new", section: "texts" });
    expect(assistantSearch({ id: "ast_1", section: null })).toEqual({ open: "ast_1" });
    expect(assistantSearch(null)).toEqual({});
  });

  it("draws the editor for the address it is opened at", async () => {
    show("/assistants?open=ast_1&section=handoff");
    expect(await screen.findByText("editor ast_1 handoff")).toBeTruthy();
    cleanup();
    show("/assistants?open=new");
    expect(await screen.findByText("editor new -")).toBeTruthy();
  });
});

describe("the list", () => {
  it("says what each assistant answers from and opens the editor at its address", async () => {
    const history = show();
    const table = await screen.findByRole("table", { name: "Assistants" });
    const row = within(table).getByText("Help desk").closest("tr")!;
    expect(within(row).getByText("Sources only")).toBeTruthy();
    expect(within(row).getByText("Website")).toBeTruthy();
    const other = within(table).getByText("Front office").closest("tr")!;
    expect(within(other).getByText("Sources + general")).toBeTruthy();
    expect(within(other).getByText("None")).toBeTruthy();

    fireEvent.click(within(row).getByRole("button", { name: "Edit Help desk" }));
    await screen.findByText("editor ast_1 -");
    expect(history.location.search).toContain("open=ast_1");
  });

  it("finds assistants by name or knowledge source", async () => {
    show();
    await screen.findByRole("table", { name: "Assistants" });
    fireEvent.change(screen.getByRole("searchbox", { name: "Search assistants" }), { target: { value: "website" } });
    const table = screen.getByRole("table", { name: "Assistants" });
    expect(within(table).queryByText("Front office")).toBeNull();
    expect(within(table).getByText("Help desk")).toBeTruthy();
  });

  it("lets only an Owner delete, after a question that says what goes with it", async () => {
    role.value = "admin";
    show();
    await screen.findByRole("table", { name: "Assistants" });
    expect(screen.queryByRole("button", { name: "More actions for Help desk" })).toBeNull();
    expect(screen.getByText("Only an Owner can delete an assistant: its widgets and all their conversations are deleted with it.")).toBeTruthy();
    cleanup();

    role.value = "owner";
    show();
    const table = await screen.findByRole("table", { name: "Assistants" });
    const more = within(table).getByRole("button", { name: "More actions for Help desk" });
    fireEvent.pointerDown(more, { button: 0, ctrlKey: false });
    fireEvent.click(await screen.findByRole("menuitem", { name: "Delete" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText(/Its widgets \(the chat disappears from every site that uses them\), all their conversations/)).toBeTruthy();
    expect(api).not.toHaveBeenCalledWith("/v1/admin/assistants/ast_1", expect.objectContaining({ method: "DELETE" }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(api).toHaveBeenCalledWith("/v1/admin/assistants/ast_1", { method: "DELETE" }));
  });

  it("shows a role that only reads View, and no New assistant", async () => {
    role.value = "viewer";
    role.write = false;
    show();
    const table = await screen.findByRole("table", { name: "Assistants" });
    expect(within(table).getByRole("button", { name: "View Help desk" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "New assistant" })).toBeNull();
    expect(screen.queryByText(/Only an Owner can delete/)).toBeNull();
  });
});

describe("lists typed one per line, checked as the API checks them", () => {
  it("counts lines and their length, without empty lines", () => {
    const six = ["a", "b", "c", "d", "e", "f"].join("\n");
    expect(listProblem(`${six}\n\n`, LIST_RULES.suggestions!)).toBeNull();
    expect(listProblem(`${six}\ng`, LIST_RULES.suggestions!)).toEqual({ kind: "many", over: 1 });
    expect(listProblem(`ok\n${"x".repeat(121)}`, LIST_RULES.suggestions!)).toEqual({ kind: "long", line: 2 });
    expect(listProblem("ab", LIST_RULES["guardrails.blockedTopics"]!)).toEqual({ kind: "short", line: 1 });
  });

  it("names the official websites that are not a web address", () => {
    expect(badDomains("https://www.example.org/page\nexample.org\nnot a site\nlocalhost")).toEqual([3, 4]);
  });

  it("adds the public administration list after the sites written, once each", () => {
    const once = withPublicAdministration("example.org");
    expect(once.split("\n")[0]).toBe("example.org");
    expect(withPublicAdministration(once)).toBe(once);
  });
});
