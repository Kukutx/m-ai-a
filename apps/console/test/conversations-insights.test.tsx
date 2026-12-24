// @vitest-environment happy-dom
// Conversations and Insights after their look review: the export covers the period chosen in its window, which starts
// at the list's; both pages choose their period in a select like their other filters; a figure at 0 or without data
// has no ring; how «Resolved» is counted waits behind its «?»; a suggested article shows its first two points, the rest
// behind «Show all». A request for a person says how it stands, a reply or a rating that was corrected says when, to
// everyone who reads it, and an answer is saved with what it is written for. When the person's sites change, a dialog with a
// visitor's words closes, and a conversation not read again yet says nothing of itself. The layout at each width is measured in a
// browser: e2e/console-next-filters.spec.js, e2e/console-next-insights.spec.js.
import { readFileSync } from "node:fs";
import { join } from "node:path";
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
const can = vi.hoisted(() => vi.fn((_perm: string) => true));
/** The person's sites, null for every one; who draws by them. */
const sites = vi.hoisted(() => ({ now: null as string[] | null, drawn: new Set<() => void>() }));
vi.mock("../src/session/api", async (original) => ({ ...(await original<typeof import("../src/session/api")>()), api, download }));
vi.mock("../src/session/session", () => ({
  useSession: () => {
    const widgetScope = React.useSyncExternalStore(
      (f) => (sites.drawn.add(f), () => void sites.drawn.delete(f)),
      () => sites.now,
    );
    return { state: { status: "signed-in", me: { tenantId: "t1", type: "user", id: "u1", permissions: [], widgetScope } }, can };
  },
  useSessionIfAny: () => null,
  useQueryKey: () => (...parts: unknown[]) => ["t1", "u1", ...parts],
}));
const { ConversationsPage } = await import("../src/pages/conversations/ConversationsPage");
const { InsightsPage } = await import("../src/pages/insights/InsightsPage");

const otherSites = (now: string[]) =>
  act(async () => {
    sites.now = now;
    for (const draw of sites.drawn) draw();
  });

/** What the page shown last keeps of its answers. */
let kept: QueryClient;
/** `ui` inside the console's router at `path`, in Italian; the router, for the address. */
function show(ui: React.ReactNode, path: string) {
  const root = createRootRoute({ component: () => <Outlet /> });
  const page = createRoute({ getParentRoute: () => root, path: "$pageId", component: () => <>{ui}</>, validateSearch: pageSearch });
  const router = createRouter({ routeTree: root.addChildren([page]), basepath: "/console", history: createMemoryHistory({ initialEntries: [path] }) });
  const client = (kept = new QueryClient({ defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } } }));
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
/** The conversations listed, and what each one's messages answer. */
let listed: Record<string, unknown>[];
let thread: Record<string, unknown>;
/** The colleagues' notes on it; an Error: the server refuses them. */
let beside: Record<string, unknown>[] | Error;
/** What the server answers to a verified answer's save, and what each save sent. */
let saves: Record<string, unknown>;
let sent: Record<string, unknown>[];
/** The verified answers of the one answers source. */
let answers: Record<string, unknown>[];
const conversation = (over: Record<string, unknown>) => ({ id: "c1", assistantId: "a1", widgetId: "w1", subjectId: "anon:7f3a", subjectKind: "anonymous", title: "Orari dello sportello?", messageCount: 2, createdAt: "2026-12-20T10:00:00Z", updatedAt: "2026-12-20T10:00:00Z", ...over });
beforeEach(() => {
  sites.now = null;
  quoted = {};
  listed = [];
  thread = { items: [] };
  beside = [];
  saves = {};
  sent = [];
  answers = [];
  can.mockReset().mockImplementation(() => true);
  api.mockReset();
  download.mockReset().mockResolvedValue(undefined);
  reports = [report({})];
  api.mockImplementation((path: unknown, opts: { method?: string; body?: Record<string, unknown> } = {}) => {
    if (typeof path !== "string") return Promise.resolve({});
    if (/^\/v1\/admin\/conversations\/[^/]+\/messages/.test(path)) return Promise.resolve({ nextCursor: null, ...thread });
    if (/^\/v1\/admin\/conversations\/[^/]+\/notes$/.test(path)) return beside instanceof Error ? Promise.reject(beside) : Promise.resolve(beside);
    if (/^\/v1\/admin\/conversations\/[^/]+\/runs/.test(path)) return Promise.resolve({ items: [] });
    if (path.startsWith("/v1/admin/conversations")) return Promise.resolve({ items: listed, nextCursor: null });
    if (path === "/v1/admin/sources") return Promise.resolve([{ id: "s1", name: "Risposte verificate", type: "answers" }]);
    if (path === "/v1/admin/sources/s1/answers") {
      if (opts.method !== "PUT") return Promise.resolve(answers);
      sent.push(opts.body!);
      return Promise.resolve(saves);
    }
    if (path === "/v1/admin/assistants/a2/sources") return Promise.resolve({ id: "a2", name: "Anagrafe", sourceIds: ["s1"] });
    if (path === "/v1/admin/evals") return Promise.resolve({ items: [] });
    if (path === "/v1/admin/widgets") return Promise.resolve([{ id: "w1", name: "Sito del Comune" }, { id: "w2", name: "Sito della scuola" }]);
    if (path === "/v1/admin/assistants") return Promise.resolve([{ id: "a1", name: "Sportello", sourceIds: ["s1"] }, { id: "a2", name: "Anagrafe", sourceIds: [] }]);
    if (path === "/v1/admin/insights/topics") return Promise.resolve({ items: reports });
    if (path.startsWith("/v1/admin/insights")) return Promise.resolve({ ...insights, ...quoted });
    return Promise.resolve({});
  });
});
afterEach(cleanup);

/** The mark that says when a reply was corrected: its date is an element of its own. */
const marked = (words: string) => (_: string, el: Element | null) => el?.getAttribute("data-slot") === "written-mark" && Boolean(el.textContent?.startsWith(words));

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

describe("Conversations: how many are shown", () => {
  const today = async () => fireEvent.change(await screen.findByRole("combobox", { name: "Ultima attività" }), { target: { value: "1" } });

  it("counts those of the period among those loaded, and not «0 su 0» when none was loaded", async () => {
    listed = [conversation({ updatedAt: "2020-01-01T00:00:00Z" })];
    show(<ConversationsPage />, "/console/conversations");
    await screen.findAllByRole("button", { name: "Orari dello sportello?" });
    await today();
    expect(await screen.findByText("0 conversazioni su 1")).toBeTruthy();
    cleanup();
    listed = [];
    show(<ConversationsPage />, "/console/conversations");
    await screen.findByText("Ancora nessuna conversazione.");
    await today();
    expect(screen.getByRole("button", { name: "Azzera filtri" })).toBeTruthy();
    expect(screen.queryByText(/su 0/)).toBeNull();
  });
});

describe("Conversations: a request for a person", () => {
  const asked = { handoffRequestedAt: "2026-12-20T10:00:00Z" };
  const cell = async () => (await screen.findAllByRole("button", { name: "Orari dello sportello?" }))[0]!;

  it("says in the list that it was closed, or who handles it, in no warning colour", async () => {
    listed = [conversation({ ...asked, handoffEnded: "resolved", handoffResolvedAt: "2026-12-20T10:30:00Z", handoffResolvedBy: "Maria" })];
    show(<ConversationsPage />, "/console/conversations");
    const badge = () => [...document.querySelectorAll<HTMLElement>('[data-slot="badge"]')].map((b) => [b.textContent, b.dataset["variant"]]);
    await cell();
    expect(new Set(badge().map(String))).toEqual(new Set(["Richiesta risolta,success"]));
    cleanup();
    listed = [conversation({ ...asked, mode: "human", assignee: { id: "u1", name: "Maria" } })];
    show(<ConversationsPage />, "/console/conversations");
    await cell();
    expect(new Set(badge().map(String))).toEqual(new Set(["In carico a Maria,neutral"]));
  });

  it("opens an open one in the Inbox from the conversation, and says when a closed one was, and by whom", async () => {
    listed = [conversation({ ...asked, mode: "assistant", waitingSince: "2026-12-20T10:00:00Z" })];
    show(<ConversationsPage />, "/console/conversations");
    await act(async () => void fireEvent.click(await cell()));
    let dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByRole("link", { name: /^Apri nelle richieste/ }).getAttribute("href")).toBe("/admin/#/inbox?tab=waiting&c=c1");
    cleanup();
    listed = [conversation({ ...asked, handoffEnded: "resolved", handoffResolvedAt: "2026-12-20T10:30:00Z", handoffResolvedBy: "Maria" })];
    show(<ConversationsPage />, "/console/conversations");
    await act(async () => void fireEvent.click(await cell()));
    dialog = await screen.findByRole("dialog");
    expect(dialog.textContent).toMatch(/Richiesta di un operatore: Risolta da Maria: 20\/12\/2026/);
    expect(within(dialog).queryByRole("link", { name: /^Apri nelle richieste/ })).toBeNull();
  });

  it("has a cut title whole on hover", async () => {
    const title = "Vorrei sapere come si rinnova la carta d'identità ".repeat(4).trim();
    listed = [conversation({ title })];
    show(<ConversationsPage />, "/console/conversations");
    expect((await screen.findAllByRole("button", { name: title }))[0]!.title).toBe(title);
  });
});

describe("Conversations: one deleted", () => {
  /** «Elimina» on the one conversation listed, confirmed; the request goes through the console's own, and `answer` comes back. */
  const remove = async (answer: Response) => {
    const real = await vi.importActual<typeof import("../src/session/api")>("../src/session/api");
    const others = api.getMockImplementation()!;
    api.mockImplementation((path: string, opts?: Parameters<typeof real.api>[1]) => (opts?.method === "DELETE" ? real.api(path, opts) : others(path, opts)));
    vi.stubGlobal("fetch", vi.fn(async () => answer));
    listed = [conversation({})];
    show(<ConversationsPage />, "/console/conversations");
    fireEvent.keyDown((await screen.findAllByRole("button", { name: "Altre azioni per Orari dello sportello?" }))[0]!, { key: "Enter" });
    await act(async () => void fireEvent.click(await screen.findByRole("menuitem", { name: "Elimina" })));
    const dialog = await screen.findByRole("dialog");
    await act(async () => void fireEvent.click(within(dialog).getByRole("button", { name: "Elimina" })));
    expect(fetch).toHaveBeenCalledWith("/v1/admin/conversations/c1", expect.objectContaining({ method: "DELETE" }));
  };
  afterEach(() => void vi.unstubAllGlobals());

  it.each([
    ["JSON", readFileSync(join(import.meta.dirname, "../../../deploy/unavailable/unavailable.json"), "utf8"), "Il server è occupato. Riprova tra un momento."],
    ["a page", "<h1>404 Not Found</h1>", "Il server non è raggiungibile. Controlla la connessione e riprova."],
  ])("is still there when a front says 404 for a server that is off, with %s", async (_, body, words) => {
    await remove(new Response(body, { status: 404 }));
    expect((await screen.findByRole("alert")).textContent).toContain(words);
    expect(screen.queryByText("Conversazione eliminata.")).toBeNull();
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Annulla" }));
    expect((await screen.findAllByRole("button", { name: "Orari dello sportello?" })).length).toBeGreaterThan(0);
  });

  it("is gone when the server says that it has it no more", async () => {
    await remove(new Response(JSON.stringify({ error: { code: "not_found", message: "conversation not found" } }), { status: 404 }));
    await screen.findByText("Conversazione eliminata.");
    expect(screen.queryByRole("button", { name: "Orari dello sportello?" })).toBeNull();
  });
});

describe("Conversations: a team that answers", () => {
  const message = (id: string, role: string, content: string, createdAt: string) => ({ id, role, content, status: "complete", author: null, citations: [], attachments: [], feedback: null, createdAt });
  const open = async () => {
    listed = [conversation({ requestNumber: 128, handoffRequestedAt: "2026-12-20T10:01:00Z", waitingSince: "2026-12-20T10:01:00Z", mode: "assistant" })];
    show(<ConversationsPage />, "/console/conversations");
    await act(async () => void fireEvent.click((await screen.findAllByRole("button", { name: "Orari dello sportello?" }))[0]!));
    await screen.findByText("Grazie.");
    return screen.getByRole("dialog");
  };
  beforeEach(() => void (thread = { items: [message("m1", "user", "Orari?", "2026-12-20T10:00:00Z"), message("m2", "user", "Grazie.", "2026-12-20T10:05:00Z")] }));

  it("shows the request's number in the list and in the conversation, and the colleagues' notes among the messages, named as such", async () => {
    beside = [{ id: "n1", author: { id: "u2", name: "Marco Rinaldi" }, content: "Aspetta la circolare, chiama [phone].", mentions: [{ id: "u3", name: "Sara Conti" }], deletable: false, createdAt: "2026-12-20T10:02:00Z" }];
    const dialog = await open();
    expect(screen.getAllByText("n. 128").length).toBeGreaterThan(0);
    expect(dialog.querySelector('[data-slot="dialog-description"]')!.textContent).toContain("n. 128 · ");
    const items = [...dialog.querySelectorAll('ol[aria-label="Messaggi"] > li')].map((li) => li.textContent);
    expect(items).toHaveLength(3);
    expect(items[1]).toContain("Nota interna · Marco Rinaldi");
    expect(items[1]).toContain("Aspetta la circolare, chiama [numero di telefono oscurato].");
    expect(items[1]).toContain("Per Sara Conti");
    expect(items[2]).toContain("Grazie.");
  });

  it("shows the messages also where the notes are refused", async () => {
    beside = new Error("refused");
    expect((await open()).querySelectorAll('ol[aria-label="Messaggi"] > li')).toHaveLength(2);
  });
});

describe("Conversations: a corrected reply", () => {
  const message = (id: string, role: string, content: string, over: Record<string, unknown> = {}) => ({ id, role, content, status: "complete", author: null, citations: [], attachments: [], feedback: null, createdAt: "2026-12-20T10:00:00Z", ...(role === "assistant" ? { runId: "r1" } : {}), ...over });
  const open = async () => {
    listed = [conversation({})];
    show(<ConversationsPage />, "/console/conversations");
    await act(async () => void fireEvent.click((await screen.findAllByRole("button", { name: "Orari dello sportello?" }))[0]!));
    await screen.findByText("Dalle 9 alle 12.");
    return within(screen.getByRole("dialog"));
  };

  it("says when it was corrected to everyone who reads the conversation, in place of the button", async () => {
    can.mockImplementation((perm) => perm !== "knowledge:write");
    thread = { items: [message("m1", "user", "Orari?"), message("m2", "assistant", "Dalle 9 alle 12.")], corrections: [{ messageId: "m2", sourceId: "s1", answerId: "v1", at: "2026-12-21T09:00:00Z" }] };
    let dialog = await open();
    expect(dialog.getByText(marked("Corretta il 21/12/2026"))).toBeTruthy();
    cleanup();
    can.mockImplementation(() => true);
    dialog = await open();
    expect(dialog.getByText(marked("Corretta il 21/12/2026"))).toBeTruthy();
    expect(dialog.queryByRole("button", { name: /^Correggi/ })).toBeNull();
    expect(dialog.getByRole("button", { name: "Vedi la risposta: Orari?" })).toBeTruthy();
  });

  it("is saved for that reply, whose assistant reads the answer: the reply then says it was corrected, with the focus", async () => {
    thread = { items: [message("m1", "user", "Orari?"), message("m2", "assistant", "Dalle 9 alle 12.")] };
    saves = { id: "v1", sourceId: "s1", question: "Orari?", answer: "Dalle 9.", revision: 1, documentId: "d1", updatedAt: "2026-12-22T09:00:00Z", origin: { linked: true, corrected: true } };
    const dialog = await open();
    // A click here does not move the focus, as it does in a browser.
    const correct = dialog.getByRole("button", { name: "Correggi questa risposta: Orari?" });
    correct.focus();
    await act(async () => void fireEvent.click(correct));
    fireEvent.change(await screen.findByLabelText("Risposta"), { target: { value: "Dalle 9." } });
    await act(async () => void fireEvent.submit(document.getElementById("verify-form")!));
    const said = await screen.findByText(/^Corretta il/);
    expect(said.textContent).toMatch(/^Corretta il 22\/12\/2026, \d{2}:\d{2}$/);
    await waitFor(() => expect(document.activeElement).toBe(said.closest("[data-done]")));
    expect(dialog.queryByRole("button", { name: /^Correggi/ })).toBeNull();
    expect(sent.at(-1)).toMatchObject({ question: "Orari?", answer: "Dalle 9.", fromVisitor: true, origin: { messageId: "m2" } });
  });

  it("goes when their sites changed and the conversation is not read again yet, with all that was said of it; read again, it is there", async () => {
    thread = { items: [message("m1", "user", "Orari?"), message("m2", "assistant", "Dalle 9 alle 12.")] };
    const dialog = await open();
    await act(async () => void fireEvent.click(dialog.getByRole("button", { name: "Correggi questa risposta: Orari?" })));
    await screen.findByLabelText("Risposta");
    // Still what was read: nothing goes before the new answer, or before the wait for it is over (session.tsx).
    await otherSites(["w2"]);
    expect(screen.getByLabelText("Risposta")).toBeTruthy();
    const server = api.getMockImplementation()!;
    let read!: () => void;
    api.mockImplementation((path: unknown, ...rest: unknown[]) => (/\/messages/.test(String(path)) ? new Promise((r) => (read = () => r(server(path, ...rest)))) : server(path, ...rest)));
    await act(async () => void kept.resetQueries({ queryKey: ["t1", "u1", "conversation", "c1", "messages"] }));
    await waitFor(() => expect(screen.queryByLabelText("Risposta")).toBeNull());
    const window_ = await screen.findByRole("dialog", { name: "Conversazione" });
    for (const word of ["Orari", "7f3a", "Sito del Comune"]) expect(window_.textContent).not.toContain(word);
    api.mockImplementation(server);
    await act(async () => read());
    expect(await screen.findByRole("dialog", { name: "Orari dello sportello?" })).toBeTruthy();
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
    expect(api.mock.calls.some(([path]) => /^\/v1\/admin\/insights\?days=90&tz=[^&]+$/.test(path as string))).toBe(true);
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
    // 4 of 4 without an answer; nobody rated.
    expect((await tile(/^Domande senza risposta/)).querySelector('[data-slot="progress-ring"]')?.getAttribute("data-tone")).toBe("attention");
    expect((await tile(/^Valutazioni positive/)).querySelector('[data-slot="progress-ring"]')).toBeNull();
  });

  it("says a few ratings as counts, with no percentage and no ring, and shares out ten of them", async () => {
    quoted = { satisfaction: 0.75, feedbackUp: 3, feedbackDown: 1 };
    show(<InsightsPage />, "/console/insights");
    const few = await tile(/^Valutazioni positive/);
    expect(few.querySelector('[data-slot="card-title"]')!.textContent).toBe("3 su 4");
    expect(few.textContent).toContain("non utili: 1");
    expect(few.textContent).not.toContain("%");
    expect(few.querySelector('[data-slot="progress-ring"]')).toBeNull();
    cleanup();
    quoted = { satisfaction: 0.8, feedbackUp: 8, feedbackDown: 2 };
    show(<InsightsPage />, "/console/insights");
    const enough = await tile(/^Valutazioni positive/);
    expect(enough.querySelector('[data-slot="card-title"]')!.textContent).toBe("80%");
    expect(enough.querySelector('[data-slot="progress-ring"]')).toBeTruthy();
  });

  it("shares out nothing when there were no conversations: no «0 su 0», no «— delle conversazioni», no «Utili: 0»", async () => {
    quoted = { conversations: 0, questions: 0, unanswered: 0, resolution: { engaged: 0, resolved: 0, rate: null, handedOff: 0, downvoted: 0, noKnowledge: 0 } };
    show(<InsightsPage />, "/console/insights");
    const figure = async (name: RegExp) => (await tile(name)).querySelector('[data-slot="card-title"]')!.parentElement!;
    for (const [name, value] of [[/^Risolte/, "—"], [/^Domande senza risposta/, "—"], [/^Passate a un operatore/, "0"], [/^Valutazioni positive/, "—"]] as const) {
      const box = await figure(name);
      expect(box.textContent).toBe(value);
      expect(box.parentElement!.querySelector("p:not([hidden])"), String(name)).toBeNull();
    }
  });

  it("says how «Risolte» is counted behind its «?», once, without repeating the figure", async () => {
    show(<InsightsPage />, "/console/insights");
    const card = await tile(/^Risolte/);
    const help = within(card).getByRole("button", { name: "Maggiori informazioni su Risolte dall'assistente" });
    expect(help.getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByRole("dialog")).toBeNull();
    fireEvent.click(help);
    expect(help.getAttribute("aria-expanded")).toBe("true");
    const words = screen.getByRole("dialog", { name: "Risolte dall'assistente" });
    expect(words.textContent).toBe("Risolta: l'ultima domanda ha avuto risposta, nessuno ha chiesto un operatore e nessuna risposta è stata valutata non utile.");
    // Over the page: the tile holds what it held.
    expect(card.contains(words)).toBe(false);
    expect(document.body.textContent!.match(/3 su 4/g)).toHaveLength(1);
    // The page beside them is still read.
    expect(card.closest("[aria-hidden]")).toBeNull();
    expect(screen.getByRole("heading", { name: "Analisi", level: 1 })).toBeTruthy();
    fireEvent.keyDown(words, { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
    // Nothing in them to press: Tab closes them too.
    fireEvent.click(help);
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Tab" });
    expect(screen.queryByRole("dialog")).toBeNull();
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

  const rated = (over: Record<string, unknown> = {}) => ({ conversationId: "c1", messageId: "m1", assistantId: "a2", question: "Orari?", answer: "Dalle 9.", comment: null, createdAt: at, ...over });

  it("says when a rating the server knows an answer was saved for was corrected, to everyone, and offers nothing more", async () => {
    quoted = { downvoted: [rated({ corrected: saved })] };
    show(<InsightsPage />, "/console/insights");
    expect(await screen.findByText(marked("Corretta il 20/12/2026"))).toBeTruthy();
    expect(screen.queryByRole("button", { name: /^Correggi/ })).toBeNull();
    cleanup();
    can.mockImplementation((perm) => perm !== "knowledge:write");
    show(<InsightsPage />, "/console/insights");
    expect(await screen.findByText(marked("Corretta il 20/12/2026"))).toBeTruthy();
  });

  it("opens the answer from «Vedi la risposta»; one deleted meanwhile is said where the link was", async () => {
    quoted = { downvoted: [rated({ corrected: saved })] };
    answers = [{ id: "v1", sourceId: "s1", question: "Orari?", answer: "Dalle 9 alle 12.", revision: 1, documentId: "d1", updatedAt: at }];
    show(<InsightsPage />, "/console/insights");
    const link = async () => screen.findByRole("button", { name: "Vedi la risposta: Orari?" });
    await act(async () => void fireEvent.click(await link()));
    const dialog = await screen.findByRole("dialog", { name: "Risposte verificate" });
    expect(await within(dialog).findByDisplayValue("Dalle 9 alle 12.")).toBeTruthy();
    cleanup();
    answers = [];
    show(<InsightsPage />, "/console/insights");
    await act(async () => void fireEvent.click(await link()));
    const words = "Nel frattempo questa risposta è stata eliminata.";
    expect(await within(await screen.findByRole("dialog", { name: "Risposte verificate" })).findByText(words)).toBeTruthy();
    await act(async () => void fireEvent.click(screen.getAllByRole("button", { name: "Chiudi" })[0]!));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(screen.queryByRole("button", { name: /^Vedi la risposta/ })).toBeNull();
    await waitFor(() => expect(document.activeElement).toBe(screen.getByText(words)));
    cleanup();
    // A role that cannot read the knowledge: the mark alone.
    can.mockImplementation((perm) => perm !== "config:read");
    show(<InsightsPage />, "/console/insights");
    expect(await screen.findByText(marked("Corretta il 20/12/2026"))).toBeTruthy();
    expect(screen.queryByRole("button", { name: /^Vedi la risposta/ })).toBeNull();
  });

  it("saves a gap's answer for that gap and the assistants it was asked in; where one will not read it, it says only that it is saved", async () => {
    quoted = { knowledgeGaps: [{ ...gap("Dove si paga la mensa?", 2), gapKey: "abc123", assistantIds: ["a1", "a2"] }], knowledgeGapsOpen: 1 };
    saves = { id: "v1", sourceId: "s1", question: "Dove si paga la mensa?", answer: "Online.", revision: 1, documentId: "d1", updatedAt: "2026-12-22T09:00:00Z", origin: { linked: true } };
    const write = async (untick: boolean) => {
      show(<InsightsPage />, "/console/insights");
      await act(async () => void fireEvent.click(await screen.findByRole("button", { name: "Scrivi la risposta: Dove si paga la mensa?" })));
      fireEvent.change(await screen.findByLabelText("Risposta"), { target: { value: "Online." } });
      if (untick) fireEvent.click(screen.getByRole("checkbox", { name: "Anagrafe" }));
      await act(async () => void fireEvent.submit(document.getElementById("verify-form")!));
    };
    await write(false);
    expect(await screen.findByRole("button", { name: /^Risposta scritta il 22\/12\/2026.*: Dove si paga la mensa\?$/ })).toBeTruthy();
    expect(sent.at(-1)).toMatchObject({ origin: { gapKey: "abc123" }, fromVisitor: true });
    cleanup();
    await write(true);
    expect(await screen.findByRole("button", { name: "Salvata come risposta verificata: Dove si paga la mensa?" })).toBeTruthy();
  });

  it("closes when the person's sites change: the visitor's words in it are not theirs to read any more", async () => {
    quoted = { downvoted: [rated()] };
    show(<InsightsPage />, "/console/insights");
    await act(async () => void fireEvent.click(await screen.findByRole("button", { name: "Correggi questa risposta: Orari?" })));
    expect(await screen.findByRole("dialog")).toBeTruthy();
    await otherSites(["w2"]);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("ticks the assistant that gave a rated reply, and saves the correction for that reply", async () => {
    quoted = { downvoted: [rated()] };
    saves = { id: "v1", sourceId: "s1", question: "Orari?", answer: "Dalle 9.", revision: 1, documentId: "d1", updatedAt: "2026-12-22T09:00:00Z", origin: { linked: true, corrected: true } };
    show(<InsightsPage />, "/console/insights");
    await act(async () => void fireEvent.click(await screen.findByRole("button", { name: "Correggi questa risposta: Orari?" })));
    expect((await screen.findByRole("checkbox", { name: "Anagrafe" })).getAttribute("aria-checked")).toBe("true");
    await act(async () => void fireEvent.submit(document.getElementById("verify-form")!));
    expect(await screen.findByRole("button", { name: /^Corretta il 22\/12\/2026.*: Orari\?$/ })).toBeTruthy();
    expect(sent.at(-1)).toMatchObject({ origin: { messageId: "m1" } });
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
