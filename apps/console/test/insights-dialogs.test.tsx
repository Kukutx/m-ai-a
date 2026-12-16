// @vitest-environment happy-dom
// Insights' "Add to a test set": with no test set yet, it links to Quality tests; a set made there, in another tab or
// window, is in the dialog on the way back, though the console reads nothing again on focus.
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
  useQueryKey: () => (...parts: unknown[]) => ["t1", "u1", ...parts],
}));
const { AddToTestSetDialog } = await import("../src/pages/insights/dialogs");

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
