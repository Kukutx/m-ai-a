// @vitest-environment happy-dom
// Insights' "Add to a test set": with no test set yet, it links to Quality tests; a set made there, in another tab or
// window, is in the dialog on the way back, though the console reads nothing again on focus. With "Write the answer" on
// the same row, each finds the test sets the other one read.
import * as React from "react";
import { cleanup, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { RouterProvider, createMemoryHistory, createRootRoute, createRouter } from "@tanstack/react-router";
import { act } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { I18nProvider } from "@m-ai-a/ui/i18n";
import { CATALOGS } from "../src/i18n";

const api = vi.hoisted(() => vi.fn());
vi.mock("../src/session/api", async (original) => ({ ...(await original<typeof import("../src/session/api")>()), api }));
vi.mock("../src/session/session", () => ({
  useSession: () => ({ state: { status: "signed-in", me: { tenantId: "t1", type: "user", id: "u1" } }, can: () => true }),
  useSessionIfAny: () => null,
  useQueryKey: () => (...parts: unknown[]) => ["t1", "u1", ...parts],
}));
const { AddToTestSetDialog } = await import("../src/pages/insights/dialogs");
const { VerifyAnswerDialog } = await import("../src/pages/knowledge/answers/VerifyAnswerDialog");

afterEach(() => {
  cleanup();
  api.mockReset();
});

function show() {
  const root = createRootRoute({ component: () => <AddToTestSetDialog question="When is the office open?" onClose={() => {}} /> });
  const router = createRouter({ routeTree: root, basepath: "/console", history: createMemoryHistory({ initialEntries: ["/console/insights"] }) });
  // As the console's own client: nothing is read again on focus (main.tsx).
  const client = new QueryClient({ defaultOptions: { queries: { refetchOnWindowFocus: false, retry: false } } });
  render(
    <I18nProvider initial="en" catalogs={CATALOGS}>
      <QueryClientProvider client={client}>
        <RouterProvider router={router} />
      </QueryClientProvider>
    </I18nProvider>,
  );
}

const madeElsewhere = () => api.mockResolvedValue({ items: [{ id: "s1", name: "Frequent questions" }] });

describe("adding a question to a test set", () => {
  it("shows a test set made in another window once this one has the focus again", async () => {
    api.mockResolvedValue({ items: [] });
    show();
    expect(await screen.findByText("There is no test set yet.", { exact: false })).toBeTruthy();
    madeElsewhere();
    await act(async () => void window.dispatchEvent(new Event("focus")));
    expect(await screen.findByRole("option", { name: "Frequent questions" })).toBeTruthy();
    expect(api).toHaveBeenCalledTimes(2);
  });

  it("shows one made in another tab once this tab is shown again", async () => {
    api.mockResolvedValue({ items: [] });
    show();
    expect(await screen.findByText("There is no test set yet.", { exact: false })).toBeTruthy();
    madeElsewhere();
    await act(async () => void document.dispatchEvent(new Event("visibilitychange")));
    expect(await screen.findByRole("option", { name: "Frequent questions" })).toBeTruthy();
  });
});

describe("a gap row's two dialogs, one after the other", () => {
  const QUESTION = "When is the office open?";
  /** One row of Insights with both dialogs, as the page opens them: one client, so one cache. */
  function row() {
    let pick: (which: "suite" | "verify" | null) => void = () => {};
    function Row() {
      const [which, setWhich] = React.useState<"suite" | "verify" | null>(null);
      pick = setWhich;
      if (which === "suite") return <AddToTestSetDialog question={QUESTION} onClose={() => setWhich(null)} />;
      if (which === "verify") return <VerifyAnswerDialog question={QUESTION} fromVisitor onClose={() => setWhich(null)} />;
      return <p>{QUESTION}</p>;
    }
    const root = createRootRoute({ component: Row });
    const router = createRouter({ routeTree: root, basepath: "/console", history: createMemoryHistory({ initialEntries: ["/console/insights"] }) });
    const client = new QueryClient({ defaultOptions: { queries: { refetchOnWindowFocus: false, retry: false } } });
    render(
      <I18nProvider initial="en" catalogs={CATALOGS}>
        <QueryClientProvider client={client}>
          <RouterProvider router={router} />
        </QueryClientProvider>
      </I18nProvider>,
    );
    return {
      // The router draws the row a moment later: a dialog opens once the row is there.
      open: async (which: "suite" | "verify") => {
        await screen.findByText(QUESTION);
        await act(async () => pick(which));
      },
      close: () => act(async () => pick(null)),
    };
  }
  // The second dialog reads the test sets again and that read never ends (a slow network): until it does, what it
  // shows is what the first dialog kept.
  function server() {
    let evals = 0;
    api.mockImplementation((path: string) => {
      if (path === "/v1/admin/evals") return evals++ === 0 ? Promise.resolve({ items: [{ id: "s1", name: "Frequent questions" }] }) : new Promise(() => {});
      if (path === "/v1/admin/sources" || path === "/v1/admin/assistants") return Promise.resolve([]);
      return Promise.reject(new Error(`not expected: ${path}`));
    });
  }

  it("Write the answer after Add to a test set offers the test set", async () => {
    server();
    const { open, close } = row();
    await open("suite");
    expect(await screen.findByRole("option", { name: "Frequent questions" })).toBeTruthy();
    await close();
    await open("verify");
    const also = await screen.findByLabelText("Also add to a test set");
    expect(Array.from((also as HTMLSelectElement).options, (o) => o.textContent)).toEqual(["No", "Frequent questions"]);
  });

  it("Add to a test set after Write the answer lists the test set", async () => {
    server();
    const { open, close } = row();
    await open("verify");
    expect(await screen.findByRole("option", { name: "Frequent questions" })).toBeTruthy();
    await close();
    await open("suite");
    expect(await screen.findByRole("option", { name: "Frequent questions" })).toBeTruthy();
    expect(screen.queryByText("There is no test set yet.", { exact: false })).toBeNull();
  });
});
