// @vitest-environment happy-dom
// Settings, Console look (1.0.52): with no name or logo of the organization's own, the defaults it shows are what the
// console shows, the installation's mark (its sign-in page's logo and name), else the product's name and no logo.
import { cleanup, render, screen, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { RouterProvider, createMemoryHistory, createRootRoute, createRouter } from "@tanstack/react-router";
import { afterEach, expect, it, vi } from "vitest";
import { I18nProvider } from "@m-ai-a/ui/i18n";
import { CATALOGS } from "../src/i18n";

const MARK = "/immagini/marchio.png";
const session = vi.hoisted(() => ({ page: null as unknown }));
const api = vi.hoisted(() =>
  vi.fn(async (path: string) => {
    if (path === "/v1/admin/settings")
      return { retentionDays: 30, dailyTokenBudget: null, weeklyDigest: false, brand: { name: null, subtitle: null, logo: null, accentColor: null, supportContact: null } };
    if (path === "/v1/admin/settings/vendor")
      return {
        vendor: { legalName: null, address: null, privacyContact: null, securityContact: null, supportPeriodMonths: null, hostingProvider: null, hostingCountry: null },
        editable: true,
        hostingInEu: null,
        updatedAt: null,
        updatedBy: null,
        countries: [],
      };
    if (path === "/v1/admin/keys") return [];
    throw new Error(path);
  }),
);
vi.mock("../src/session/api", async (original) => ({ ...(await original<typeof import("../src/session/api")>()), api }));
vi.mock("../src/session/session", async (original) => {
  const state = () => ({ status: "signed-in", me: { role: "owner", tenantId: "t1", type: "user", id: "u1", brand: { name: null, logo: null, page: session.page } } });
  return {
    ...(await original<typeof import("../src/session/session")>()),
    useSession: () => ({ state: state(), can: () => true }),
    useSessionIfAny: () => ({ state: state() }),
    useQueryKey: () => (...parts: unknown[]) => ["t1", "u1", ...parts],
  };
});
const { SettingsPage } = await import("../src/pages/settings/SettingsPage");

afterEach(cleanup);

/** The Console look card's facts, as read from the page. */
async function consoleLook(page: unknown) {
  session.page = page;
  const root = createRootRoute({ component: () => <SettingsPage /> });
  const router = createRouter({ routeTree: root, history: createMemoryHistory({ initialEntries: ["/settings"] }) });
  render(
    <I18nProvider initial="en" catalogs={CATALOGS}>
      <QueryClientProvider client={new QueryClient()}>
        <RouterProvider router={router} />
      </QueryClientProvider>
    </I18nProvider>,
  );
  await screen.findByRole("heading", { name: "Console look" });
  return within(document.querySelector<HTMLElement>('dl[aria-label="Console look"]')!);
}

it("shows the installation's mark as the default name and logo, else the product's name and none", async () => {
  let card = await consoleLook({ logo: MARK, logoName: "Marchio" });
  expect(card.getByText("Default (Marchio)")).toBeTruthy();
  expect(card.getByAltText("The sign-in page's logo").getAttribute("src")).toBe(MARK);
  cleanup();
  card = await consoleLook({ logo: null, logoName: null });
  expect(card.getByText("Default (M-AI-A)")).toBeTruthy();
  expect(card.getByText("None: the name is shown alone")).toBeTruthy();
  expect(card.queryByRole("img")).toBeNull();
  cleanup();
  // A console whose /me carries no page (an older server) shows the product's.
  card = await consoleLook(undefined);
  expect(card.getByText("Default (M-AI-A)")).toBeTruthy();
});
