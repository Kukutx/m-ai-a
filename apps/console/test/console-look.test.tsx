// @vitest-environment happy-dom
// Settings, Console look (1.0.52): with no name or logo of the organization's own, the defaults it shows are what the
// console shows, the installation's mark (its sign-in page's logo and name), else the product's name and no logo.
// The category is an editor now: the defaults are what an empty field says it falls back to.
import { cleanup, render, screen, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { RouterProvider, createMemoryHistory, createRootRoute, createRouter } from "@tanstack/react-router";
import { afterEach, expect, it, vi } from "vitest";
import { I18nProvider } from "@m-ai-a/ui/i18n";
import { CATALOGS } from "../src/i18n";
import { ThemeProvider } from "../src/prefs";

const MARK = "/immagini/marchio.png";
const signInPage = vi.hoisted(() => ({ page: null as unknown }));
const api = vi.hoisted(() =>
  vi.fn(async (path: string) => {
    if (path === "/v1/admin/settings")
      return { retentionDays: 30, dailyTokenBudget: null, weeklyDigest: false, brand: { name: null, subtitle: null, logo: null, accentColor: null, supportContact: null } };
    if (path === "/v1/admin/settings/sign-in-page") return { page: signInPage.page, editable: true, updatedAt: null, updatedBy: null };
    if (path === "/v1/admin/settings/vendor")
      return {
        vendor: { legalName: null, address: null, privacyContact: null, securityContact: null, supportPeriodMonths: null, hostingProvider: null, hostingCountry: null },
        editable: true,
        hostingInEu: null,
        updatedAt: null,
        updatedBy: null,
        countries: [],
      };
    if (path === "/v1/admin/settings/console-theme") return { name: "m-ai-a", themes: ["m-ai-a"], editable: true, updatedAt: null, updatedBy: null };
    if (path === "/v1/admin/keys") return [];
    throw new Error(path);
  }),
);
vi.mock("../src/session/api", async (original) => ({ ...(await original<typeof import("../src/session/api")>()), api }));
vi.mock("../src/session/session", async (original) => {
  const state = () => ({ status: "signed-in", me: { role: "owner", tenantId: "t1", type: "user", id: "u1", brand: { name: null, logo: null } } });
  return {
    ...(await original<typeof import("../src/session/session")>()),
    useSession: () => ({ state: state(), can: () => true }),
    useSessionIfAny: () => ({ state: state() }),
    useQueryKey: () => (...parts: unknown[]) => ["t1", "u1", ...parts],
  };
});
const { SettingsPage } = await import("../src/pages/settings/SettingsPage");

afterEach(cleanup);

const PAGE: Record<"title" | "text" | "logo" | "logoName" | "mascot" | "background" | "serviceText", string | null> = { title: null, text: null, logo: null, logoName: null, mascot: null, background: null, serviceText: null };

/** The Console look category, opened from its address, once its form is drawn. */
async function consoleLook(page: Partial<typeof PAGE>) {
  signInPage.page = { ...PAGE, ...page };
  const root = createRootRoute({ component: () => <SettingsPage /> });
  const router = createRouter({ routeTree: root, history: createMemoryHistory({ initialEntries: ["/settings#look"] }) });
  render(
    <I18nProvider initial="en" catalogs={CATALOGS}>
      <ThemeProvider>
        <QueryClientProvider client={new QueryClient()}>
          <RouterProvider router={router} />
        </QueryClientProvider>
      </ThemeProvider>
    </I18nProvider>,
  );
  const name = await screen.findByRole("textbox", { name: "Name (optional)" });
  return { name, logo: within(screen.getByRole("group", { name: "Logo or icon" })) };
}

it("shows the installation's mark as the default name and logo, else the product's name and none", async () => {
  let look = await consoleLook({ logo: MARK, logoName: "Marchio" });
  expect(look.name.getAttribute("placeholder")).toBe("Marchio");
  expect(screen.getByText("Empty: Marchio.")).toBeTruthy();
  expect(look.logo.getByAltText("The sign-in page's logo").getAttribute("src")).toBe(MARK);
  expect(look.logo.getByText(/Without one: the logo of the sign-in page\./)).toBeTruthy();
  cleanup();

  look = await consoleLook({ logo: null, logoName: null });
  expect(look.name.getAttribute("placeholder")).toBe("M-AI-A");
  expect(screen.getByText("Empty: M-AI-A.")).toBeTruthy();
  expect(look.logo.queryByRole("img")).toBeNull();
  // No icon of the product's is promised: the console shows the name alone.
  expect(look.logo.getByText(/Without one: the name is shown alone\./)).toBeTruthy();
});

it("lists the categories as links that say which one is open, and opens the one in the address", async () => {
  await consoleLook({});
  const nav = screen.getByRole("navigation", { name: "Settings categories" });
  const current = within(nav)
    .getAllByRole("link")
    .filter((a) => a.getAttribute("aria-current") === "true");
  expect(current.map((a) => a.textContent)).toEqual(["Console look"]);
  expect(within(nav).getByRole("link", { name: "API keys" }).getAttribute("href")).toBe("#keys");
  // One category on screen: the others are drawn hidden.
  const shown = [...document.querySelectorAll<HTMLElement>("section[data-category]")].filter((s) => !s.hidden).map((s) => s.dataset.category);
  expect(shown).toEqual(["look"]);
  expect(screen.getByRole("heading", { level: 2, name: "Console look" })).toBeTruthy();
});
