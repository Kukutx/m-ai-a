// @vitest-environment happy-dom
// The review of the form pattern on Conversations, readiness and Insights (1.0.55): on a narrow page the filters fold
// under an icon button beside the search, which says how many are on in its name and on a counter, and is on its
// accent tone while open; each folded filter has its name above it; folded, the filters on are chips that take them
// off; the period alone keeps its own width; «Clear filters» is in sight under the filters, not folded with them.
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
import { CHECK_TITLES, describeItem } from "../src/readiness/readinessText";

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

describe("Conversations: every one loaded was deleted, with more to load", () => {
  const next = (answer: () => Promise<unknown>) =>
    api.mockImplementation((path: unknown) => {
      if (path === "/v1/admin/widgets" || path === "/v1/admin/assistants") return Promise.resolve([]);
      if (typeof path !== "string" || !path.startsWith("/v1/admin/conversations")) return Promise.resolve({});
      // The pages kept once their rows left (forgetConversation) are as this first one.
      return path.includes("cursor=") ? answer() : Promise.resolve({ items: [], nextCursor: "2.conv_b" });
    });
  const asked = () => api.mock.calls.filter(([path]) => String(path).includes("cursor=")).map(([path]) => new URLSearchParams(String(path).split("?")[1]).get("cursor"));

  it("reads the next page at once", async () => {
    next(() => Promise.resolve({ items: [{ id: "conv_c", title: "Opening hours", widgetId: "w1", subjectId: "anon:x", subjectKind: "anonymous", messageCount: 2, mode: "assistant", handoffRequestedAt: null, handoffEnded: null, updatedAt: "2026-12-01T10:00:00Z" }], nextCursor: null }));
    show(<ConversationsPage />, "/console/conversations");
    expect(await screen.findAllByText("Opening hours")).not.toHaveLength(0);
    expect(asked()).toEqual(["2.conv_b"]);
    expect(screen.queryByText("No conversations yet.")).toBeNull();
    expect(screen.queryByRole("button", { name: "Load more" })).toBeNull();
  });

  it("says when it cannot, asks no more by itself, and does not say there are none", async () => {
    next(() => Promise.reject(new Error("down")));
    show(<ConversationsPage />, "/console/conversations");
    await screen.findByRole("button", { name: "Load more" });
    await act(() => new Promise((ok) => setTimeout(ok, 50)));
    expect(asked()).toHaveLength(1);
    expect(screen.queryByText("No conversations yet.")).toBeNull();
  });
});

describe("Conversations: the names of the sites come after the list", () => {
  let name: (widgets: unknown) => void;
  const rows = () => screen.queryAllByText("Opening hours");
  beforeEach(() => {
    api.mockImplementation((path: unknown) => {
      if (path === "/v1/admin/widgets") return new Promise((ok) => void (name = ok));
      if (path === "/v1/admin/assistants") return Promise.resolve([]);
      if (typeof path !== "string" || !path.startsWith("/v1/admin/conversations")) return Promise.resolve({});
      return Promise.resolve({ items: [{ id: "conv_c", title: "Opening hours", widgetId: "w1", subjectId: "anon:x", subjectKind: "anonymous", messageCount: 2, mode: "assistant", handoffRequestedAt: null, handoffEnded: null, updatedAt: "2026-12-01T10:00:00Z" }], nextCursor: null });
    });
    show(<ConversationsPage />, "/console/conversations");
  });

  it("draws the rows with them, so no column changes its width afterwards", async () => {
    await waitFor(() => expect(name).toBeTruthy());
    await act(() => new Promise((ok) => setTimeout(ok, 50)));
    expect(rows()).toHaveLength(0);
    await act(async () => name([{ id: "w1", name: "Town website" }]));
    await waitFor(() => expect(rows()).not.toHaveLength(0));
    expect(screen.getAllByText("Town website")).not.toHaveLength(0);
  });

  it("does not wait for them long", async () => {
    await waitFor(() => expect(rows()).not.toHaveLength(0), { timeout: 3_000 });
  });
});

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

  it("folds them under an icon button named «Filtri (n)», with the count on a counter, its open state on the outline's", async () => {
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
    // Open: the same outline button on its accent tone (aria-expanded), flat, not the filled main action's look.
    expect(button.getAttribute("data-variant")).toBe("outline");
    expect(button.className).toContain("aria-expanded:bg-accent");
    await act(async () => void fireEvent.click(button));
    expect(button.getAttribute("aria-expanded")).toBe("false");
  });

  it("keeps the place of a filter whose names could not be read, and says so; one that is on can still be taken off", async () => {
    const answers = api.getMockImplementation()!;
    api.mockImplementation((path: unknown) => (path === "/v1/admin/widgets" || path === "/v1/admin/assistants" ? Promise.reject(new Error("down")) : (answers(path) as Promise<unknown>)));
    show(<ConversationsPage />, "/console/conversations?assistant=a9", "it");
    const site = (await screen.findByRole("combobox", { name: "Sito" })) as HTMLSelectElement;
    expect([...site.options].map((o) => o.textContent)).toEqual(["Siti non disponibili"]);
    expect(site.disabled).toBe(true);
    const assistant = screen.getByRole("combobox", { name: "Assistente" }) as HTMLSelectElement;
    expect([assistant.disabled, assistant.value, assistant.options.length]).toEqual([false, "a9", 2]);
    // One filter on, not two: a place kept is none.
    expect(screen.getByRole("button", { name: "Filtri (1)" })).toBeTruthy();
  });

  it("says the filters on as chips under the search while folded, each taking its filter off", async () => {
    show(<ConversationsPage />, "/console/conversations?site=w2&assistant=a1", "it");
    const button = await screen.findByRole("button", { name: "Filtri (2)" });
    const list = await screen.findByRole("list", { name: "Filtri attivi" });
    const site = await within(list).findByRole("button", { name: "Rimuovi il filtro «Sito: School website»" });
    expect(within(list).getByRole("button", { name: "Rimuovi il filtro «Assistente: Front desk»" })).toBeTruthy();
    // The name holds the words in sight (WCAG 2.5.3), and only a phone's toolbar shows them.
    expect(site.textContent).toBe("Sito: School website");
    expect(list.className).toContain("@lg/filters:hidden");
    // Open, the fields say it: no chips.
    await act(async () => void fireEvent.click(button));
    expect(screen.queryByRole("list", { name: "Filtri attivi" })).toBeNull();
    await act(async () => void fireEvent.click(button));
    // A chip takes its filter off; the focus goes to the filter button, not to the page's start.
    api.mockClear();
    await act(async () => void fireEvent.click(within(screen.getByRole("list", { name: "Filtri attivi" })).getByRole("button", { name: /Sito/ })));
    await waitFor(() => expect(screen.getByRole("button", { name: "Filtri (1)" })).toBeTruthy());
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Filtri (1)" }));
    expect(within(screen.getByRole("list", { name: "Filtri attivi" })).queryByRole("button", { name: /Sito/ })).toBeNull();
    await waitFor(() => expect(api.mock.calls.some(([path]) => String(path).startsWith("/v1/admin/conversations") && !String(path).includes("widgetId"))).toBe(true));
  });

  it("opens them in a panel that a press elsewhere, Escape or leaving it closes, with «Azzera filtri» once one is on", async () => {
    show(<ConversationsPage />, "/console/conversations?site=w2", "it");
    const button = await screen.findByRole("button", { name: "Filtri (1)" });
    const panel = document.getElementById(button.getAttribute("aria-controls")!)!;
    // Over what is under it, never a row that pushes it.
    expect(panel.className.split(/\s+/)).toEqual(expect.arrayContaining(["absolute", "hidden"]));
    const isOpen = () => button.getAttribute("aria-expanded") === "true";
    const press = (at: Element) => act(async () => void (fireEvent.pointerDown(at), fireEvent.click(at, { detail: 1 })));
    await press(button);
    expect(isOpen()).toBe(true);
    // The chips keep their place behind it, out of reach.
    expect(document.querySelector("ul[inert]")).toBeTruthy();
    await press(panel);
    expect(isOpen()).toBe(true);
    await press(document.body);
    expect(isOpen()).toBe(false);
    // With the keyboard: its first field, and back to the button.
    await act(async () => void fireEvent.click(button));
    expect(document.activeElement).toBe(panel.querySelector("select"));
    await act(async () => void fireEvent.keyDown(document.activeElement!, { key: "Escape" }));
    expect(isOpen()).toBe(false);
    expect(document.activeElement).toBe(button);
    await press(button);
    await press(within(panel).getByRole("button", { name: "Azzera filtri" }));
    await waitFor(() => expect(button.getAttribute("aria-label")).toBe("Filtri"));
    expect(isOpen()).toBe(true);
    expect(panel.contains(document.activeElement)).toBe(true);
    expect(within(panel).queryByRole("button", { name: "Azzera filtri" })).toBeNull();
  });

  it("gives the period alone its own width beside the search, sharing a row only with a site or an assistant", async () => {
    api.mockImplementation((path: unknown) => {
      if (typeof path !== "string") return Promise.resolve({});
      if (path.startsWith("/v1/admin/conversations")) return Promise.resolve({ items: [], nextCursor: null });
      if (path === "/v1/admin/widgets") return Promise.resolve([{ id: "w1", name: "Town website" }]);
      if (path === "/v1/admin/assistants") return Promise.resolve([{ id: "a1", name: "Front desk" }]);
      return Promise.resolve({});
    });
    show(<ConversationsPage />, "/console/conversations", "it");
    const button = await screen.findByRole("button", { name: "Filtri" });
    const fold = document.getElementById(button.getAttribute("aria-controls")!)!;
    const wrapper = () => within(fold).getByRole("combobox", { name: "Ultima attività" }).closest('[data-slot="native-select-wrapper"]')!;
    // The site's and the assistant's places go once they are read.
    await waitFor(() => expect(wrapper().className).toContain("@lg/filters:w-56"));
    expect(within(fold).queryByRole("combobox", { name: "Sito" })).toBeNull();
    const period = wrapper();
    // No share of a row: no grow, no zero basis; from middle width it is one of the toolbar's own items, beside the search.
    expect(period.className.split(/\s+/)).not.toContain("@lg/filters:grow");
    expect(period.className).not.toContain("@lg/filters:basis-0");
    expect(fold.className).toContain("@lg/filters:contents");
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
    // On a touch screen a finger's target (the token's), its line's height given back (measured: the filters' e2e).
    expect(clear.className).toContain("pointer-coarse:min-h-(--target-touch)");
    expect(clear.className).toContain("pointer-coarse:-my-3");
  });
});

describe("Conversations: the two «Clear filters»", () => {
  beforeEach(() => {
    api.mockImplementation((path: unknown) => Promise.resolve(typeof path === "string" && path.startsWith("/v1/admin/conversations") ? { items: [], nextCursor: null } : []));
  });
  for (const where of ["the line's", "the panel's"])
    it(`${where} takes off every filter and the search; behind the open panel the line's is out of reach`, async () => {
      show(<ConversationsPage />, "/console/conversations?site=w2&q=permit", "it");
      const button = await screen.findByRole("button", { name: "Filtri (1)" });
      const line = await screen.findByRole("button", { name: "Azzera filtri" });
      expect(line.hasAttribute("inert")).toBe(false);
      if (where === "the panel's") {
        await act(async () => void fireEvent.click(button));
        expect(line.hasAttribute("inert")).toBe(true);
        const panel = document.getElementById(button.getAttribute("aria-controls")!)!;
        await act(async () => void fireEvent.click(within(panel).getByRole("button", { name: "Azzera filtri" })));
      } else await act(async () => void fireEvent.click(line));
      await waitFor(() => expect(screen.getByRole("button", { name: "Filtri" })).toBeTruthy());
      expect((screen.getByRole("searchbox") as HTMLInputElement).value).toBe("");
      expect(screen.queryByRole("button", { name: "Azzera filtri" })).toBeNull();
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

  const item = (over: Record<string, unknown>) => ({ ...readiness.items[0], ...over }) as unknown as ReadinessItem;
  const opened = async (items: ReadinessItem[], button: string) => {
    show(<ReadinessList readiness={{ ...readiness, items }} />, "/console/overview", "it");
    fireEvent.click(await screen.findByRole("button", { name: button }));
    const dialog = await screen.findByRole("dialog");
    return { title: within(dialog).getByRole("heading").textContent, text: dialog.querySelector('[data-slot="dialog-description"]')!.textContent };
  };

  it("asks the classic console's question and says what visitors get, never the row's «connect a model» again", async () => {
    const { title, text } = await opened([readiness.items[0]!], "Conferma che è voluto…");
    expect(title).toBe("Confermi le risposte solo con citazioni?");
    expect(text).toBe("I visitatori ricevono solo citazioni dalla base di conoscenza: nessun modello di IA scrive le risposte.");
  });

  it("names the safeguards left off, and the notice to read before confirming", async () => {
    const off = await opened([item({ id: "safeguards", reason: "off", params: { missing: ["moderation", "redactPii"] }, fix: { page: "assistants", id: "a1" } })], "Conferma che è voluto…");
    expect(off.title).toBe("Confermi le protezioni disattivate?");
    expect(off.text).toBe("I visitatori parlano con questo assistente senza queste protezioni: rifiuto delle richieste dannose e oscuramento dei dati personali.");
  });

  it("keeps «Conferma: <titolo>» and the row's words for an item only a person decides", async () => {
    const manual = item({ id: "privacy_review", manual: true, confirmable: false, reason: null, params: {}, fix: null });
    const { title, text } = await opened([manual], "Conferma…");
    expect(title).toBe("Conferma: Verifica del responsabile della protezione dei dati (DPO)");
    expect(text).toMatch(/^Annota qui chi ha verificato l'informativa privacy/);
  });
});

describe("readiness: the titles and the model type", () => {
  const words = { t: (k: string, ...a: unknown[]) => k.replace(/\{(\d)\}/g, (_, i) => String(a[Number(i)])), plural: () => "", lang: "en" } as never;
  it("names each check so it reads right beside «To do» and «Done»", () => {
    expect(CHECK_TITLES.model).toBe("AI model");
    expect(CHECK_TITLES.quality_tests).toBe("Quality tests");
    expect(CHECK_TITLES.security_contact).toBe("Security contact");
  });
  it("names the type only when it is not the one every assistant starts with, by the name people see", () => {
    const quotes = (alias: string) => describeItem(words, null, { id: "model", reason: "quotes_only", state: "todo", params: { alias } });
    expect(quotes("standard")).toMatch(/^No AI model answers: /);
    expect(quotes("support")).toMatch(/^No AI model answers for the type "support": /);
    expect(quotes("fast")).toMatch(/^No AI model answers for the type "Fast": /);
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
    const hint = dialog.querySelector(`[id="${within(dialog).getByRole("textbox", { name: "Domanda suggerita" }).id}-hint"]`);
    expect(hint?.textContent).toBe("E-mail e numeri di telefono vengono mascherati al salvataggio.");
    expect(within(dialog).getByRole("status").textContent).toBe("Sono parole di un visitatore: riscrivile come le direbbe il tuo team.");
    expect(within(dialog).getByText("Ancora nessuna domanda suggerita.")).toBeTruthy();
    expect(dialog.textContent).not.toMatch(/questa lingua/);
    fireEvent.change(within(dialog).getByRole("combobox", { name: "Assistente" }), { target: { value: "a2" } });
    await within(dialog).findByRole("combobox", { name: "Lingua" });
    expect(description()).toBe("La domanda compare nella schermata iniziale della chat, nella lingua scelta.");
    expect(within(dialog).getByText("Ancora nessuna domanda suggerita in questa lingua.")).toBeTruthy();
  });

  it("names the phrases a test case checks as the answer's, the hint only how to write them", async () => {
    api.mockResolvedValue({ items: [{ id: "s1", name: "Frequent questions", assistantId: "a1" }] });
    show(<AddToTestSetDialog question="When is the office open?" onClose={() => {}} />, "/console/insights", "it");
    const must = await screen.findByRole("textbox", { name: "Frasi attese nella risposta (facoltative)" });
    expect(document.getElementById(must.getAttribute("aria-describedby")!)!.textContent).toBe("Una frase per riga.");
  });
});
