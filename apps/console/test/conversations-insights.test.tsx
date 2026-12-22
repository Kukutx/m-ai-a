// @vitest-environment happy-dom
// Conversations and Insights after their look review: the export covers the period chosen in its window, which starts
// at the list's; both pages choose their period in a select like their other filters; a figure at 0 or without data
// has no ring; how «Resolved» is counted waits behind its «?»; a suggested article shows its first two points, the rest
// behind «Show all». The layout at each width is measured in a browser: e2e/console-next-filters.spec.js,
// e2e/console-next-insights.spec.js.
import * as React from "react";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Outlet, RouterProvider, createMemoryHistory, createRootRoute, createRoute, createRouter } from "@tanstack/react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Insights, TopicReport } from "@m-ai-a/protocol";
import { I18nProvider } from "@m-ai-a/ui/i18n";
import { CATALOGS } from "../src/i18n";
import { pageSearch } from "../src/period";

const api = vi.hoisted(() => vi.fn());
const download = vi.hoisted(() => vi.fn());
vi.mock("../src/session/api", async (original) => ({ ...(await original<typeof import("../src/session/api")>()), api, download }));
vi.mock("../src/session/session", () => ({
  useSession: () => ({ state: { status: "signed-in", me: { tenantId: "t1", type: "user", id: "u1" } }, can: () => true }),
  useSessionIfAny: () => null,
  useQueryKey: () => (...parts: unknown[]) => ["t1", "u1", ...parts],
}));
const { ConversationsPage } = await import("../src/pages/conversations/ConversationsPage");
const { InsightsPage } = await import("../src/pages/insights/InsightsPage");

/** `ui` inside the console's router at `path`, in Italian; the router, for the address. */
function show(ui: React.ReactNode, path: string) {
  const root = createRootRoute({ component: () => <Outlet /> });
  const page = createRoute({ getParentRoute: () => root, path: "$pageId", component: () => <>{ui}</>, validateSearch: pageSearch });
  const router = createRouter({ routeTree: root.addChildren([page]), basepath: "/console", history: createMemoryHistory({ initialEntries: [path] }) });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } } });
  render(
    <I18nProvider initial="it" catalogs={CATALOGS}>
      <QueryClientProvider client={client}>
        <RouterProvider router={router} />
      </QueryClientProvider>
    </I18nProvider>,
  );
  return router;
}

const insights = {
  days: 30,
  conversations: 4,
  questions: 4,
  unanswered: 4,
  handoffs: 0,
  satisfaction: null,
  feedbackUp: 0,
  feedbackDown: 0,
  resolution: { engaged: 4, resolved: 3, rate: 0.75, handedOff: 0, downvoted: 0, noKnowledge: 1 },
  knowledgeGaps: [],
  topQuestions: [],
  downvoted: [],
  tools: [],
  guardrails: [],
} as unknown as Insights;

const points = ["Orari di apertura", "Documenti da portare", "Costi", "Tempi di rilascio"];
const topic = (name: string, outline: string[]) => ({ name, questions: 3, conversations: 3, unanswered: 1, downvoted: 0, handoffs: 0, problemRate: 0.3, examples: [], relatedDocuments: [], suggestion: { action: "create", title: `Guida: ${name}`, outline } });
const report = (over: Partial<TopicReport>) =>
  ({
    id: "r1",
    assistantId: null,
    days: 30,
    from: "2026-11-22T00:00:00Z",
    to: "2026-12-22T00:00:00Z",
    status: "completed",
    trigger: "manual",
    method: "model",
    questionCount: 6,
    topics: [topic("Carta d'identità", points), topic("Parcheggi", points.slice(0, 2))],
    summary: null,
    error: null,
    ...over,
  }) as unknown as TopicReport;

let reports: TopicReport[];
let quoted: Record<string, unknown>;
beforeEach(() => {
  quoted = {};
  api.mockReset();
  download.mockReset().mockResolvedValue(undefined);
  reports = [report({})];
  api.mockImplementation((path: unknown) => {
    if (typeof path !== "string") return Promise.resolve({});
    if (path.startsWith("/v1/admin/conversations")) return Promise.resolve({ items: [], nextCursor: null });
    if (path === "/v1/admin/widgets") return Promise.resolve([{ id: "w1", name: "Sito del Comune" }, { id: "w2", name: "Sito della scuola" }]);
    if (path === "/v1/admin/assistants") return Promise.resolve([{ id: "a1", name: "Sportello" }, { id: "a2", name: "Anagrafe" }]);
    if (path === "/v1/admin/insights/topics") return Promise.resolve({ items: reports });
    if (path.startsWith("/v1/admin/insights")) return Promise.resolve({ ...insights, ...quoted });
    return Promise.resolve({});
  });
});
afterEach(cleanup);

describe("Conversations: the export", () => {
  const open = async () => {
    await act(async () => void fireEvent.click(await screen.findByRole("button", { name: "Esporta" })));
    return screen.findByRole("dialog", { name: "Esporta" });
  };
  const period = (dialog: HTMLElement) => within(dialog).getByRole("combobox", { name: "Periodo" }) as HTMLSelectElement;
  const exported = async (dialog: HTMLElement) => {
    download.mockClear();
    await act(async () => void fireEvent.click(within(dialog).getByRole("button", { name: "Scarica" })));
    return new URL(String(download.mock.calls[0]![0]), "http://x").searchParams.get("days");
  };

  it("starts at the list's period and covers the one chosen, saying it takes every site and assistant", async () => {
    show(<ConversationsPage />, "/console/conversations");
    const list = (await screen.findByRole("combobox", { name: "Ultima attività" })) as HTMLSelectElement;
    fireEvent.change(list, { target: { value: "7" } });
    let dialog = await open();
    expect(period(dialog).selectedOptions[0]!.textContent).toBe("Ultimi 7 giorni");
    expect(dialog.querySelector('[data-slot="dialog-description"]')!.textContent).toBe(
      "Il file comprende tutti i siti e gli assistenti che puoi vedere, anche quando l'elenco è filtrato per sito, assistente o ricerca.",
    );
    expect(await exported(dialog)).toBe("7");
    // Another period for the file alone; opened again, it starts at the list's once more.
    dialog = await open();
    fireEvent.change(period(dialog), { target: { value: "365" } });
    expect(await exported(dialog)).toBe("365");
    expect(list.value).toBe("7");
    // «Today» counts since midnight: the last 24 hours hold it whole.
    fireEvent.change(list, { target: { value: "1" } });
    dialog = await open();
    expect(period(dialog).selectedOptions[0]!.textContent).toBe("Ultime 24 ore");
    expect(await exported(dialog)).toBe("1");
  });

  it("starts at 30 days when the list has no period", async () => {
    show(<ConversationsPage />, "/console/conversations");
    const dialog = await open();
    expect(period(dialog).value).toBe("30");
    expect(await exported(dialog)).toBe("30");
  });
});

describe("Insights: the period", () => {
  it("is a select like the site and the assistant, in sight on a phone too, and goes into the address", async () => {
    const router = show(<InsightsPage />, "/console/insights?days=7");
    const period = (await screen.findByRole("combobox", { name: "Periodo" })) as HTMLSelectElement;
    expect([...period.options].map((o) => o.textContent)).toEqual(["Ultimi 7 giorni", "Ultimi 30 giorni", "Ultimi 90 giorni"]);
    expect(period.value).toBe("7");
    expect(screen.queryByRole("radio")).toBeNull();
    // Not folded under the phone's filter button, which holds the site and the assistant.
    const button = screen.getByRole("button", { name: "Filtri" });
    const fold = document.getElementById(button.getAttribute("aria-controls")!)!;
    expect(fold.contains(period)).toBe(false);
    const site = await within(fold).findByRole("combobox", { name: "Sito" });
    // One width for the three: the same classes, whatever they hold.
    const sizes = (el: HTMLElement) => el.closest('[data-slot="native-select-wrapper"]')!.className.split(/\s+/).filter((c) => c.startsWith("@")).sort();
    expect(sizes(period)).toEqual(sizes(site));
    await act(async () => void fireEvent.change(period, { target: { value: "90" } }));
    await waitFor(() => expect(router.state.location.search).toEqual({ days: 90 }));
    expect(api.mock.calls.some(([path]) => path === "/v1/admin/insights?days=90")).toBe(true);
    // Another filter keeps the period.
    await act(async () => void fireEvent.change(site, { target: { value: "w2" } }));
    await waitFor(() => expect(router.state.location.search).toEqual({ days: 90, site: "w2" }));
  });

  it("shows a filter that is on though its site is gone, so the page never says «all» while it is filtered", async () => {
    const router = show(<InsightsPage />, "/console/insights?site=w9");
    const site = (await screen.findByRole("combobox", { name: "Sito" })) as HTMLSelectElement;
    expect(site.selectedOptions[0]!.textContent).toBe("w9");
    await act(async () => void fireEvent.click(screen.getByRole("button", { name: "Rimuovi il filtro «Sito: w9»" })));
    await waitFor(() => expect(router.state.location.search).not.toHaveProperty("site"));
    // Off, it is no choice any more.
    expect([...site.options].map((o) => o.textContent)).toEqual(["Tutti i siti", "Sito del Comune", "Sito della scuola"]);
  });
});

describe("Insights: the figures", () => {
  const tile = async (name: RegExp) => {
    const figures = await screen.findByRole("region", { name: "I dati del periodo" });
    return [...figures.querySelectorAll<HTMLElement>('[data-slot="card"]')].find((c) => name.test(c.textContent ?? ""))!;
  };

  it("draws a ring only for a share above 0: an empty one reads as a radio button", async () => {
    show(<InsightsPage />, "/console/insights");
    expect((await tile(/^Risolte/)).querySelector('[data-slot="progress-ring"]')).toBeTruthy();
    // 0 of 4 answered from the knowledge; nobody rated.
    expect((await tile(/^Risposte basate/)).querySelector('[data-slot="progress-ring"]')).toBeNull();
    expect((await tile(/^Soddisfazione/)).querySelector('[data-slot="progress-ring"]')).toBeNull();
  });

  it("says how «Risolte» is counted behind its «?», once, without repeating the figure", async () => {
    show(<InsightsPage />, "/console/insights");
    const card = await tile(/^Risolte/);
    const help = within(card).getByRole("button", { name: "Maggiori informazioni su Risolte dall'assistente" });
    const text = document.getElementById(help.getAttribute("aria-controls")!)!;
    expect(help.getAttribute("aria-expanded")).toBe("false");
    expect(text.hidden).toBe(true);
    fireEvent.click(help);
    expect(help.getAttribute("aria-expanded")).toBe("true");
    expect(text.hidden).toBe(false);
    expect(text.textContent).toBe("Risolta: l'ultima domanda ha avuto risposta, nessuno ha chiesto un operatore e nessuna risposta è stata valutata non utile.");
    expect(document.body.textContent!.match(/3 su 4/g)).toHaveLength(1);
  });
});

describe("Insights: the lists", () => {
  const at = "2026-12-20T10:00:00Z";
  const saved = { sourceId: "s1", answerId: "v1", at };
  const gap = (question: string, count: number, answered = false) => ({ question, count, lastAskedAt: at, ...(answered ? { answer: saved } : {}) });
  const gaps = async () => (await screen.findByRole("heading", { name: "Lacune nei contenuti" })).closest<HTMLElement>('[data-slot="card"]')!;

  it("folds the gaps an answer was saved for since under «Risolte», closed, and counts the open ones not listed", async () => {
    quoted = { knowledgeGaps: [gap("Quando apre la piscina?", 9, true), gap("Dove si paga la mensa?", 2), gap("Orari della biblioteca?", 1, true)], knowledgeGapsOpen: 13 };
    show(<InsightsPage />, "/console/insights");
    const card = within(await gaps());
    expect(card.getByRole("button", { name: "Scrivi la risposta: Dove si paga la mensa?" })).toBeTruthy();
    expect(card.queryByRole("button", { name: /Quando apre la piscina/ })).toBeNull();
    // 13 open, one of them listed.
    expect(card.getByText("Lacune ancora aperte, chieste meno spesso: 12.")).toBeTruthy();
    const fold = card.getByRole("button", { name: "Risolte (2)" });
    const list = document.getElementById(fold.getAttribute("aria-controls")!)!;
    expect(fold.getAttribute("aria-expanded")).toBe("false");
    expect(list.hidden).toBe(true);
    fireEvent.click(fold);
    expect(fold.getAttribute("aria-expanded")).toBe("true");
    expect(list.hidden).toBe(false);
    const rows = [...list.querySelectorAll("li")].map((li) => li.textContent!);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatch(/^Quando apre la piscina\?.*Risposta scritta il .*2026/);
    fireEvent.click(fold);
    expect(list.hidden).toBe(true);
  });

  it("says every gap has an answer only when none is open, listed or not", async () => {
    quoted = { knowledgeGaps: [gap("Quando apre la piscina?", 9, true)], knowledgeGapsOpen: 0 };
    show(<InsightsPage />, "/console/insights");
    expect(within(await gaps()).getByText("Tutte le lacune di questo periodo hanno una risposta.")).toBeTruthy();
    cleanup();
    quoted = { knowledgeGaps: [gap("Quando apre la piscina?", 9, true)], knowledgeGapsOpen: 4 };
    show(<InsightsPage />, "/console/insights");
    const card = within(await gaps());
    expect(card.getAllByText("Lacune ancora aperte, chieste meno spesso: 4.")).toHaveLength(1);
    expect(card.queryByText("Tutte le lacune di questo periodo hanno una risposta.")).toBeNull();
    cleanup();
    // A server before 1.0.55 says nothing of either.
    quoted = { knowledgeGaps: [] };
    show(<InsightsPage />, "/console/insights");
    const none = within(await gaps());
    expect(none.getByText("Nessuna lacuna in questo periodo.")).toBeTruthy();
    expect(none.queryByRole("button", { name: /^Risolte/ })).toBeNull();
  });

  it("offers nothing more on a rating the server knows an answer was saved for", async () => {
    quoted = { downvoted: [{ conversationId: "c1", messageId: "m1", question: "Orari?", answer: "Dalle 9.", comment: null, createdAt: at, corrected: saved }] };
    show(<InsightsPage />, "/console/insights");
    expect((await screen.findByRole("button", { name: "Salvata come risposta verificata: Orari?" })).getAttribute("aria-disabled")).toBe("true");
    expect(screen.queryByRole("button", { name: /^Correggi/ })).toBeNull();
  });
});

describe("Insights: the topics", () => {
  it("shows a suggested article's first two points, the rest on the same button, which keeps the focus", async () => {
    show(<InsightsPage />, "/console/insights");
    // Drawn twice, as a table and as blocks (one is hidden by the width): the table's.
    const table = await screen.findByRole("table", { name: "Argomenti" });
    const more = within(table).getByRole("button", { name: "Mostra tutto: Guida: Carta d'identità" });
    const list = document.getElementById(more.getAttribute("aria-controls")!)!;
    const shown = () => [...list.querySelectorAll("li")].map((li) => li.textContent);
    expect(more.textContent).toBe("Mostra tutto");
    expect(more.getAttribute("aria-expanded")).toBe("false");
    expect(shown()).toEqual(points.slice(0, 2));
    more.focus();
    fireEvent.click(more);
    expect(shown()).toEqual(points);
    const less = within(table).getByRole("button", { name: "Mostra meno: Guida: Carta d'identità" });
    expect(less).toBe(more);
    expect(document.activeElement).toBe(less);
    expect(less.getAttribute("aria-expanded")).toBe("true");
    fireEvent.click(less);
    expect(shown()).toEqual(points.slice(0, 2));
    // An article of two points has nothing more to show.
    expect(within(table).queryByRole("button", { name: /Parcheggi/ })).toBeNull();
  });

  it("shows the analysis of the period chosen, and says so when it is another period's", async () => {
    reports = [report({ id: "week", days: 7 }), report({ id: "month", days: 30, questionCount: 12 })];
    show(<InsightsPage />, "/console/insights?days=30");
    expect(await screen.findByText(/· 12 domande distinte ·/)).toBeTruthy();
    const other = /Questa analisi copre 7 giorni, non il periodo scelto\./;
    expect(screen.queryByText(other)).toBeNull();
    await act(async () => void fireEvent.change(screen.getByRole("combobox", { name: "Periodo" }), { target: { value: "90" } }));
    expect(await screen.findByText(other)).toBeTruthy();
    expect(screen.getByText(/· 6 domande distinte ·/)).toBeTruthy();
  });
});
