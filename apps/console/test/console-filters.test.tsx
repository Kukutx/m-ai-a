// @vitest-environment happy-dom
// The review of the form pattern on Conversations, readiness and Insights (1.0.55): on a narrow page the filters fold
// under an icon button beside the search, which says how many are on in its name and on a counter, and is filled while
// open; each folded filter has its name above it; «Clear filters» is in sight under the filters, not folded with them.
// A readiness confirmation's title quotes the item in Italian. The suggestion dialog says where the question goes
// first and speaks of a language only when there is one to choose; the test set's phrases are the answer's. The
// layout at each width is measured in a browser: e2e/console-next-filters.spec.js.
import * as React from "react";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Outlet, RouterProvider, createMemoryHistory, createRootRoute, createRoute, createRouter } from "@tanstack/react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AdminDefaults, ReadinessItem, WidgetReadiness } from "@m-ai-a/protocol";
import { I18nProvider, type Lang } from "@m-ai-a/ui/i18n";
import { CATALOGS } from "../src/i18n";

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

/** `ui` inside the console's router at `path`, in `lang`, with the installation's languages known. */
function show(ui: React.ReactNode, path: string, lang: Lang = "en") {
  const root = createRootRoute({ component: () => <Outlet /> });
  const page = createRoute({ getParentRoute: () => root, path: "$pageId", component: () => <>{ui}</> });
  const router = createRouter({ routeTree: root.addChildren([page]), basepath: "/console", history: createMemoryHistory({ initialEntries: [path] }) });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } } });
  client.setQueryData(["t1", "u1", "defaults"], installation);
  return render(
    <I18nProvider initial={lang} catalogs={CATALOGS}>
      <QueryClientProvider client={client}>
        <RouterProvider router={router} />
      </QueryClientProvider>
    </I18nProvider>,
  );
}

describe("Conversations: the folded filters", () => {
  beforeEach(() => {
    api.mockImplementation((path: unknown) => {
      if (typeof path !== "string") return Promise.resolve({});
      if (path.startsWith("/v1/admin/conversations")) return Promise.resolve({ items: [], nextCursor: null });
      if (path === "/v1/admin/widgets") return Promise.resolve([{ id: "w1", name: "Town website" }, { id: "w2", name: "School website" }]);
      if (path === "/v1/admin/assistants") return Promise.resolve([{ id: "a1", name: "Front desk" }, { id: "a2", name: "Registry office" }]);
      return Promise.resolve({});
    });
  });

  it("folds them under an icon button named «Filtri (n)», with the count on a counter, filled while open", async () => {
    show(<ConversationsPage />, "/console/conversations?site=w2", "it");
    const button = await screen.findByRole("button", { name: "Filtri (1)" });
    // Icon only: no word beside the icon takes the search's room; the counter says how many are on.
    expect(button.querySelector("svg")).toBeTruthy();
    expect(button.textContent).toBe("1");
    expect(button.querySelector('[data-slot="badge"]')?.textContent).toBe("1");
    expect(button.getAttribute("aria-expanded")).toBe("false");
    expect(button.getAttribute("data-variant")).toBe("outline");
    await act(async () => void fireEvent.click(button));
    expect(button.getAttribute("aria-expanded")).toBe("true");
    // Open: filled, as a toggle that is on.
    expect(button.getAttribute("data-variant")).toBe("default");
    await act(async () => void fireEvent.click(button));
    expect(button.getAttribute("data-variant")).toBe("outline");
  });

  it("has no counter when none is on, and its name says «Filtri» alone", async () => {
    show(<ConversationsPage />, "/console/conversations", "it");
    const button = await screen.findByRole("button", { name: "Filtri" });
    expect(button.textContent).toBe("");
    expect(button.querySelector('[data-slot="badge"]')).toBeNull();
  });

  it("names each folded filter with a label above it, for screen readers only in the toolbar's row", async () => {
    show(<ConversationsPage />, "/console/conversations", "it");
    const button = await screen.findByRole("button", { name: "Filtri" });
    const fold = document.getElementById(button.getAttribute("aria-controls")!)!;
    await waitFor(() => expect(within(fold).getByRole("combobox", { name: "Sito" })).toBeTruthy());
    for (const name of ["Sito", "Assistente", "Ultima attività"]) {
      const select = within(fold).getByRole("combobox", { name });
      // Named by a label element (not an aria-label), shown above it in the folded panel.
      expect(select.getAttribute("aria-label")).toBeNull();
      const label = fold.querySelector<HTMLLabelElement>(`label[for="${select.id}"]`)!;
      expect(label.textContent).toBe(name);
      expect(label.className.split(/\s+/)).not.toContain("sr-only");
      expect(label.className).toContain("@lg/filters:sr-only");
    }
  });

  it("keeps «Clear filters» in sight under the filters, not folded with them", async () => {
    show(<ConversationsPage />, "/console/conversations?site=w2", "it");
    const button = await screen.findByRole("button", { name: "Filtri (1)" });
    const fold = document.getElementById(button.getAttribute("aria-controls")!)!;
    const clear = await screen.findByRole("button", { name: "Azzera filtri" });
    expect(fold.contains(clear)).toBe(false);
    // On the status line, as GitHub's issue list says it, and as a link-style action whose text starts at the fields'
    // edge (no padding of its own).
    expect(clear.closest("div")!.querySelector('[role="status"]')).toBeTruthy();
    expect(clear.getAttribute("data-size")).toBe("inline");
  });
});

describe("readiness: the confirmation's title", () => {
  const readiness = {
    widgetId: "w1",
    widgetName: "Front desk",
    assistantId: "a1",
    assistantName: "Assistant",
    ready: false,
    open: { blocking: 1, advice: 0 },
    checkedAt: "2026-12-15T10:00:00Z",
    items: [
      {
        id: "model",
        severity: "blocking",
        state: "todo",
        manual: false,
        confirmable: true,
        tags: [],
        reason: "quotes_only",
        params: { alias: "support" },
        fix: { page: "models", id: null },
        confirmation: null,
        fingerprint: "fp-1",
        revision: 0,
      } as unknown as ReadinessItem,
    ],
  } as WidgetReadiness;

  it("quotes the item in Italian, with no colon before a capital", async () => {
    show(<ReadinessList readiness={readiness} />, "/console/overview", "it");
    fireEvent.click(await screen.findByRole("button", { name: "Conferma che è voluto…" }));
    expect(await screen.findByRole("dialog", { name: "Conferma «Un modello di IA risponde»" })).toBeTruthy();
  });
});

describe("Insights: the dialogs' words", () => {
  const assistants = [
    { id: "a1", name: "Front desk", mainLanguage: "it", suggestions: [], texts: {} },
    { id: "a2", name: "Registry office", mainLanguage: "it", suggestions: [], texts: { en: { suggestions: [] } } },
  ];

  it("says where a suggested question goes first, and speaks of the language chosen only when there is a choice", async () => {
    api.mockResolvedValue(assistants);
    show(<AddSuggestionDialog question="Can I renew my identity card online?" assistant="a1" onClose={() => {}} />, "/console/insights", "it");
    const dialog = await screen.findByRole("dialog", { name: "Aggiungi alle domande suggerite" });
    await within(dialog).findByRole("combobox", { name: "Assistente" });
    const description = () => dialog.querySelector('[data-slot="dialog-description"]')!.textContent;
    expect(description()).toBe("La domanda compare nella schermata iniziale della chat.");
    // What saving masks, under the field where it is read while writing; «email» whole, never broken at a hyphen.
    expect(document.getElementById(within(dialog).getByRole("textbox", { name: "Domanda suggerita" }).getAttribute("aria-describedby")!.split(" ")[0])!.textContent).toMatch(
      /^I dati personali, come indirizzi email e numeri di telefono, vengono mascherati al salvataggio\. /,
    );
    expect(within(dialog).getByText("Ancora nessuna domanda suggerita.")).toBeTruthy();
    expect(dialog.textContent).not.toMatch(/questa lingua/);
    fireEvent.change(within(dialog).getByRole("combobox", { name: "Assistente" }), { target: { value: "a2" } });
    await within(dialog).findByRole("combobox", { name: "Lingua" });
    expect(description()).toBe("La domanda compare nella schermata iniziale della chat, nella lingua scelta.");
    expect(within(dialog).getByText("Ancora nessuna domanda suggerita in questa lingua.")).toBeTruthy();
  });

  it("names the phrases a test case checks as the answer's, in a short label with the explanation in the hint", async () => {
    api.mockResolvedValue({ items: [{ id: "s1", name: "Frequent questions", assistantId: "a1" }] });
    show(<AddToTestSetDialog question="When is the office open?" onClose={() => {}} />, "/console/insights", "it");
    const must = await screen.findByRole("textbox", { name: "Nella risposta (facoltativo)" });
    expect(document.getElementById(must.getAttribute("aria-describedby")!)!.textContent).toBe("Frasi attese, una per riga.");
  });
});
