// @vitest-environment happy-dom
// What the provider's support access is offered inside a customer's console: a table of who is in it and what is there.
// It saves no file, starts no analysis, asks no test search, confirms nothing for the customer, changes no source with
// stored headers, and no sentence sends it to a page it does not open. Its permissions are all given here: the rules
// hold whatever its scope. The menu's and the links' rules: links.test.tsx; in a browser: e2e/console-next-second-look.spec.js.
import * as React from "react";
import { cleanup, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Outlet, RouterProvider, createMemoryHistory, createRootRoute, createRoute, createRouter } from "@tanstack/react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AdminConversation, KnowledgeSource, ReadinessItem, WidgetReadiness } from "@m-ai-a/protocol";
import { I18nProvider } from "@m-ai-a/ui/i18n";
import { CATALOGS } from "../src/i18n";

const api = vi.hoisted(() => vi.fn());
const me = vi.hoisted(() => ({ tenantId: "t1", type: "user", id: "u1" }));
vi.mock("../src/session/api", async (original) => ({ ...(await original<typeof import("../src/session/api")>()), api }));
vi.mock("../src/session/session", () => ({
  useSession: () => ({ state: { status: "signed-in", me }, can: () => true }),
  useSessionIfAny: () => null,
  useQueryKey: () => (...parts: unknown[]) => ["t1", me.type, ...parts],
}));
const { UsagePage } = await import("../src/pages/usage/UsagePage");
const { KnowledgePage } = await import("../src/pages/knowledge/KnowledgePage");
const { SourceDialog } = await import("../src/pages/knowledge/SourceDialog");
const { AnswersDialog } = await import("../src/pages/knowledge/answers/AnswersDialog");
const { Topics } = await import("../src/pages/insights/Topics");
const { AddSuggestionDialog, AddToTestSetDialog } = await import("../src/pages/insights/dialogs");
const { Transcript } = await import("../src/pages/conversations/Transcript");
const { SetupCard } = await import("../src/pages/overview/SetupCard");
const { ReadinessList } = await import("../src/readiness/ReadinessList");
const { WidgetsPage } = await import("../src/pages/widgets/WidgetsPage");
const { pagesToPrefetch } = await import("../src/pages/PageLoader");

/** What the server answers, by path; anything else stays unanswered. */
let answers: Record<string, unknown> = {};
beforeEach(() => {
  answers = {};
  api.mockReset().mockImplementation((path: string) => (path in answers ? Promise.resolve(answers[path]) : new Promise(() => {})));
});
afterEach(() => {
  cleanup();
  me.type = "user";
});

const noop = () => {};
function show(ui: React.ReactNode) {
  const root = createRootRoute({ component: () => <Outlet /> });
  const page = createRoute({ getParentRoute: () => root, path: "$pageId", component: () => <>{ui}</> });
  const router = createRouter({ routeTree: root.addChildren([page]), basepath: "/console", history: createMemoryHistory({ initialEntries: ["/console/overview"] }) });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } } });
  render(
    <I18nProvider initial="en" catalogs={CATALOGS}>
      <QueryClientProvider client={client}>
        <RouterProvider router={router} />
      </QueryClientProvider>
    </I18nProvider>,
  );
}

const at = "2026-12-20T10:00:00Z";
const source = { id: "src_1", name: "Front desk answers", type: "answers", documentCount: 1 } as unknown as KnowledgeSource;
const readiness = (over: object) =>
  ({
    widgetId: "w1",
    widgetName: "Website",
    assistantId: "a1",
    assistantName: "Assistant",
    ready: false,
    open: { blocking: 1, advice: 0 },
    checkedAt: at,
    items: [{ id: "privacy_review", severity: "blocking", manual: true, confirmable: false, tags: [], reason: null, params: {}, fix: null, fingerprint: "fp-1", revision: 1, ...over } as unknown as ReadinessItem],
  }) as WidgetReadiness;
const confirmed = { state: "confirmed", confirmation: { by: "Ada", at, note: null, outdated: true } };
const widget = { id: "w1", name: "Website", assistantId: "a1", allowedOrigins: [], paused: false };
const facts = { models: [], sources: [], assistants: [], widgets: [], usage30: { runs: 0 } } as unknown as React.ComponentProps<typeof SetupCard>["facts"];
const waiting = { id: "c1", title: "A permit", subjectId: "anon:1", subjectKind: "anonymous", mode: "ai", waitingSince: at, createdAt: at, updatedAt: at } as unknown as AdminConversation;

/** `there`: what both see, waited for first; `offered`: the customer's own people only; `said`: the provider's support access only. */
const TABLE: { name: string; ui: () => React.ReactNode; server?: Record<string, unknown>; there: RegExp; offered: [string, RegExp][]; said?: string }[] = [
  { name: "the usage as a file", ui: () => <UsagePage />, there: /^Usage$/, offered: [["button", /^Export$/]] },
  {
    name: "a test search",
    ui: () => <KnowledgePage />,
    server: { "/v1/admin/sources": [], "/v1/admin/assistants": [{ id: "a1", name: "Assistant" }] },
    there: /^No knowledge yet$/,
    offered: [["button", /^Test search$/]],
  },
  {
    name: "the verified answers as a file",
    ui: () => <AnswersDialog source={source} onClose={noop} onCloseAutoFocus={noop} />,
    server: { "/v1/admin/sources/src_1/answers": [{ id: "va_1", question: "When is the office open?", answer: "Monday to Friday.", updatedAt: at, updatedBy: null, questionFromVisitor: false }] },
    there: /^Monday to Friday\.$/,
    offered: [["button", /^Export CSV$/]],
  },
  { name: "an analysis of the topics", ui: () => <Topics days={7} />, server: { "/v1/admin/insights/topics": { items: [] } }, there: /^No analysis yet\.$/, offered: [["button", /^Analyze the last 7 days$/]] },
  { name: "the quick setup", ui: () => <SetupCard facts={facts} />, there: /^Getting started/, offered: [["link", /^Quick setup/]], said: "For the customer's own people: Add your site to a widget" },
  { name: "the way to the first questions", ui: () => <SetupCard facts={facts} />, there: /^Getting started/, offered: [], said: "Open the customer's site and ask something." },
  { name: "a confirmation", ui: () => <ReadinessList readiness={readiness({ state: "todo", confirmation: null })} />, there: /blocking item is open/, offered: [["button", /^Confirm…$/]] },
  {
    name: "a confirmation given again, or withdrawn",
    ui: () => <ReadinessList readiness={readiness(confirmed)} />,
    there: /blocking item is open/,
    offered: [["button", /^Update the confirmation…$/], ["button", /^Withdraw$/]],
  },
  { name: "the first widget", ui: () => <WidgetsPage />, server: { "/v1/admin/widgets": [] }, there: /^No widgets yet$/, offered: [["link", /classic console/]], said: "The customer's own people see to it." },
  { name: "a widget's change", ui: () => <WidgetsPage />, server: { "/v1/admin/widgets": [widget] }, there: /^Every visitor$/, offered: [["link", /classic console/]] },
  {
    name: "a test set",
    ui: () => <AddToTestSetDialog question="When?" onClose={noop} />,
    server: { "/v1/admin/evals": { items: [] } },
    there: /There is no test set yet\./,
    offered: [["link", /Quality tests/]],
    said: "The customer's own people see to it.",
  },
  {
    name: "an assistant",
    ui: () => <AddSuggestionDialog question="When?" onClose={noop} />,
    server: { "/v1/admin/assistants": [] },
    there: /There is no assistant yet\./,
    offered: [["link", /in Assistants/]],
    said: "The customer's own people see to it.",
  },
  { name: "the Inbox", ui: () => <Transcript conversation={waiting} sources={{ widgets: [], assistants: [], loading: false, failed: { widgets: false, assistants: false }, siteName: new Map(), assistantName: new Map() }} onClose={noop} />, there: /^A permit$/, offered: [["link", /in the Inbox/]] },
  {
    name: "a source with stored headers",
    ui: () => <SourceDialog source={null} onClose={noop} onCreated={noop} onCloseAutoFocus={noop} />,
    there: /^Type$/,
    offered: [],
    said: "Support access does not add or change API sources and feeds: they can hold an address's credentials.",
  },
];

describe("what is offered", () => {
  for (const { name, ui, server = {}, there, offered, said } of TABLE) {
    it(`${name}: to the customer's own people`, async () => {
      answers = server;
      show(ui());
      await screen.findAllByText(there);
      for (const [role, words] of offered) expect((await screen.findAllByRole(role, { name: words })).length, String(words)).toBeGreaterThan(0);
      if (said) expect(document.body.textContent).not.toContain(said);
    });

    it(`${name}: not to the provider's support access`, async () => {
      me.type = "support";
      answers = server;
      show(ui());
      await screen.findAllByText(there);
      for (const [role, words] of offered) expect(screen.queryAllByRole(role, { name: words }), String(words)).toHaveLength(0);
      if (said) expect(document.body.textContent).toContain(said);
      // No words of the classic console, nor of a link that is not there.
      expect(document.body.textContent).not.toMatch(/classic console|Create one in|Open in the Inbox|only Owners and Admins/);
    });
  }

  it("a source with stored headers is a choice of the customer's own people alone", async () => {
    const choice = async () => {
      show(<SourceDialog source={null} onClose={noop} onCreated={noop} onCloseAutoFocus={noop} />);
      const type = (await screen.findByRole("combobox", { name: "Type" })) as HTMLSelectElement;
      return [...type.options].filter((o) => o.disabled).map((o) => o.value);
    };
    expect(await choice()).toEqual([]);
    cleanup();
    me.type = "support";
    expect(await choice()).toEqual(["api", "suggestions"]);
  });

  it("the pages fetched ahead are those it opens", () => {
    const own = pagesToPrefetch(() => true, false);
    expect(own).toContain("settings");
    expect(pagesToPrefetch(() => true, true)).toEqual(own.filter((id) => id !== "settings"));
  });
});
