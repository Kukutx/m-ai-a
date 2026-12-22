// @vitest-environment happy-dom
// The form pattern (docs/console-form-pattern.md) on Insights' dialogs, the readiness confirmation and the
// Conversations filters: every control's label in the pattern's head with «?» right after it, the values the page
// already knows chosen (the assistant Insights is filtered by), two fields to a row, one hint that says nothing the
// placeholder or the step already says, and on a narrow page the filters folded under «Filters». The layout at each
// width is measured in a browser: e2e/console-next-forms.spec.js.
import * as React from "react";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Outlet, RouterProvider, createMemoryHistory, createRootRoute, createRoute, createRouter } from "@tanstack/react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AdminDefaults, ReadinessItem, WidgetReadiness } from "@m-ai-a/protocol";
import { I18nProvider } from "@m-ai-a/ui/i18n";
import { CATALOGS } from "../src/i18n";
import { VISITOR_WORDS } from "../src/knowledge/answers";

const api = vi.hoisted(() => vi.fn());
vi.mock("../src/session/api", async (original) => ({ ...(await original<typeof import("../src/session/api")>()), api }));
vi.mock("../src/session/session", () => ({
  useSession: () => ({ state: { status: "signed-in", me: { tenantId: "t1", type: "user", id: "u1" } }, can: () => true }),
  useSessionIfAny: () => null,
  useQueryKey: () => (...parts: unknown[]) => ["t1", "u1", ...parts],
}));
const { AddSuggestionDialog, AddToTestSetDialog } = await import("../src/pages/insights/dialogs");
const { ReadinessList } = await import("../src/readiness/ReadinessList");
const { ConversationsPage } = await import("../src/pages/conversations/ConversationsPage");

beforeEach(() => api.mockReset());
afterEach(cleanup);

const installation = { language: "it", languages: [{ code: "it", name: "Italiano" }, { code: "en", name: "English" }] } as AdminDefaults;

/** `ui` inside the console's router at `path`, with the installation's languages known. */
function show(ui: React.ReactNode, path = "/console/insights") {
  const root = createRootRoute({ component: () => <Outlet /> });
  const page = createRoute({ getParentRoute: () => root, path: "$pageId", component: () => <>{ui}</> });
  const router = createRouter({ routeTree: root.addChildren([page]), basepath: "/console", history: createMemoryHistory({ initialEntries: [path] }) });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } } });
  client.setQueryData(["t1", "u1", "defaults"], installation);
  return render(
    <I18nProvider initial="en" catalogs={CATALOGS}>
      <QueryClientProvider client={client}>
        <RouterProvider router={router} />
      </QueryClientProvider>
    </I18nProvider>,
  );
}

/** Every visible control of a form whose label is not in the pattern's head (label line with its «?»). */
const offPattern = (root: HTMLElement) =>
  [...root.querySelectorAll<HTMLElement>("form input, form select, form textarea")].filter((c) => !c.closest('[data-slot="field"]')?.querySelector(':scope > [data-slot="field-head"] > label')).map((c) => c.id);

const described = (el: HTMLElement) =>
  (el.getAttribute("aria-describedby") ?? "")
    .split(/\s+/)
    .filter(Boolean)
    .map((id) => document.getElementById(id)?.textContent ?? "");

describe("Insights: adding a question to a test set", () => {
  const sets = { items: [{ id: "s1", name: "Frequent questions", assistantId: "a1" }, { id: "s2", name: "School services", assistantId: "a2" }] };

  it("chooses the test set of the assistant the page is filtered by, on the pattern", async () => {
    api.mockResolvedValue(sets);
    show(<AddToTestSetDialog question="When is the office open?" assistant="a2" onClose={() => {}} />);
    const dialog = await screen.findByRole("dialog", { name: "Add to a test set" });
    const set = (await within(dialog).findByRole("combobox", { name: "Test set" })) as HTMLSelectElement;
    expect(set.value).toBe("s2");
    expect(offPattern(dialog)).toEqual([]);
    // The label says what they are, optional; the hint only how to write them.
    const must = within(dialog).getByRole("textbox", { name: "Expected phrases in the answer (optional)" });
    expect(described(must)).toEqual(["One phrase per line."]);
  });

  it("chooses the first test set when the page is not filtered", async () => {
    api.mockResolvedValue(sets);
    show(<AddToTestSetDialog question="When is the office open?" onClose={() => {}} />);
    expect(((await screen.findByRole("combobox", { name: "Test set" })) as HTMLSelectElement).value).toBe("s1");
  });
});

describe("Insights: adding a question to the suggested ones", () => {
  const assistants = [
    { id: "a1", name: "Front desk", mainLanguage: "it", suggestions: ["Opening hours?"], texts: {} },
    { id: "a2", name: "Registry office", mainLanguage: "it", suggestions: [], texts: { en: { suggestions: [] } } },
  ];

  it("chooses the assistant the page is filtered by, with its language beside it in one row", async () => {
    api.mockResolvedValue(assistants);
    show(<AddSuggestionDialog question="Can I renew my identity card online?" assistant="a2" onClose={() => {}} />);
    const dialog = await screen.findByRole("dialog", { name: "Add to suggested questions" });
    const pick = (await within(dialog).findByRole("combobox", { name: "Assistant" })) as HTMLSelectElement;
    expect(pick.value).toBe("a2");
    const row = pick.closest('[data-slot="field-row"]')!;
    expect(row).toBeTruthy();
    expect(within(row as HTMLElement).getByRole("combobox", { name: "Language" })).toBeTruthy();
    expect(offPattern(dialog)).toEqual([]);
    // Under the field, read while writing: what saving masks; then, while the text is the visitor's, the warning every
    // window that takes their question has (VisitorWords). The description above says only where the question goes.
    const field = within(dialog).getByRole("textbox", { name: "Suggested question" });
    expect(described(field)).toContain("Email addresses and phone numbers are masked when saved.");
    const warning = within(dialog).getByRole("status");
    expect(warning.textContent).toBe(VISITOR_WORDS);
    expect(warning.previousElementSibling!.contains(field)).toBe(true);
    expect(dialog.querySelector('[data-slot="dialog-description"]')!.textContent).toBe("The question shows on the chat's start screen, in the language chosen.");
    fireEvent.change(field, { target: { value: "Can I renew my identity card on the website?" } });
    expect(described(field)).toContain("Email addresses and phone numbers are masked when saved.");
    expect(warning.textContent).toBe("");
  });

  it("gives the assistant the whole row when it has no other language", async () => {
    api.mockResolvedValue(assistants);
    show(<AddSuggestionDialog question="Can I renew my identity card online?" onClose={() => {}} />);
    const pick = (await screen.findByRole("combobox", { name: "Assistant" })) as HTMLSelectElement;
    expect(pick.value).toBe("a1");
    expect(screen.queryByRole("combobox", { name: "Language" })).toBeNull();
    expect(pick.closest('[data-slot="field-row"] > div')!.children).toHaveLength(1);
  });
});

describe("readiness: confirming an item", () => {
  const readiness: WidgetReadiness = {
    widgetId: "w1",
    widgetName: "Front desk",
    assistantId: "a1",
    assistantName: "Assistant",
    ready: false,
    open: { blocking: 1, advice: 0 },
    checkedAt: "2026-12-15T10:00:00Z",
    items: [
      {
        id: "privacy_review",
        severity: "blocking",
        state: "todo",
        manual: true,
        confirmable: false,
        tags: [],
        reason: null,
        params: {},
        fix: { page: "knowledge", id: null },
        confirmation: null,
        fingerprint: "fp-1",
        revision: 0,
      } as unknown as ReadinessItem,
    ],
  };

  it("asks for the note with one line on what to write, and says what is recorded in sight, read with «Confirm»", async () => {
    show(<ReadinessList readiness={readiness} />, "/console/overview");
    fireEvent.click(await screen.findByRole("button", { name: "Confirm…" }));
    const dialog = await screen.findByRole("dialog");
    const note = within(dialog).getByRole("textbox", { name: "Note (optional)" });
    expect(described(note)).toEqual(["Who decided, and on which document."]);
    expect(offPattern(dialog)).toEqual([]);
    // A consequence of «Confirm», never behind «?» (GOV.UK): no «?» at all, the line shown and read with the button.
    expect(within(dialog).queryByRole("button", { name: /^More about/ })).toBeNull();
    const recorded = within(dialog).getByText("Your name and today's date are recorded with the confirmation and shown in the list.");
    expect(recorded.closest("[hidden]")).toBeNull();
    // Not a second line of the note's hint: a note of its own, with its icon.
    const notice = recorded.closest('[role="note"]');
    expect(notice?.querySelector("svg")).toBeTruthy();
    expect(notice?.contains(note)).toBe(false);
    expect(described(within(dialog).getByRole("button", { name: "Confirm" }))).toEqual(["Your name and today's date are recorded with the confirmation and shown in the list."]);
  });
});

describe("Conversations: the filters", () => {
  beforeEach(() => {
    api.mockImplementation((path: unknown) => {
      if (typeof path !== "string") return Promise.resolve({});
      if (path.startsWith("/v1/admin/conversations")) return Promise.resolve({ items: [], nextCursor: null });
      if (path === "/v1/admin/widgets") return Promise.resolve([{ id: "w1", name: "Town website" }, { id: "w2", name: "School website" }]);
      if (path === "/v1/admin/assistants") return Promise.resolve([{ id: "a1", name: "Front desk" }, { id: "a2", name: "Registry office" }]);
      return Promise.resolve({});
    });
  });

  it("folds the site, the assistant and the period under «Filters» beside the search, which says how many are on", async () => {
    show(<ConversationsPage />, "/console/conversations?site=w2");
    const button = await screen.findByRole("button", { name: "Filters (1)" });
    const fold = document.getElementById(button.getAttribute("aria-controls")!)!;
    expect(button.getAttribute("aria-expanded")).toBe("false");
    // Folded on a narrow page only: wider, the container query shows the filters in the row and hides the button.
    expect(fold.className).toMatch(/(^|\s)hidden(\s|$)/);
    expect(fold.className).toContain("@lg/filters:contents");
    expect(button.className).toContain("@lg/filters:hidden");
    await waitFor(() => expect(within(fold).getByRole("combobox", { name: "Site" })).toBeTruthy());
    expect(within(fold).getByRole("combobox", { name: "Assistant" })).toBeTruthy();
    expect(within(fold).getByRole("combobox", { name: "Last activity" })).toBeTruthy();
    await act(async () => void fireEvent.click(button));
    expect(button.getAttribute("aria-expanded")).toBe("true");
    expect(fold.className).toMatch(/(^|\s)flex(\s|$)/);
    // The period counts too.
    fireEvent.change(within(fold).getByRole("combobox", { name: "Last activity" }), { target: { value: "7" } });
    expect(await screen.findByRole("button", { name: "Filters (2)" })).toBe(button);
  });

  it("says «Filters» alone when none is on", async () => {
    show(<ConversationsPage />, "/console/conversations");
    expect(await screen.findByRole("button", { name: "Filters" })).toBeTruthy();
  });
});
