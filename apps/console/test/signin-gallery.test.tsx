// @vitest-environment happy-dom
// The sign-in gallery (/console/gallery/sign-in) tries the installation's page from the address, nothing saved: its
// title, sentence and service line show in the language the gallery is in.
import { cleanup, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { RouterProvider, createMemoryHistory, createRootRoute, createRouter } from "@tanstack/react-router";
import { afterEach, expect, it, vi } from "vitest";
import { I18nProvider } from "@m-ai-a/ui/i18n";
import { CATALOGS } from "../src/i18n";
import { ThemeProvider } from "../src/prefs";

const api = vi.hoisted(() => vi.fn(() => new Promise(() => {})));
vi.mock("../src/session/api", async (original) => ({ ...(await original<typeof import("../src/session/api")>()), api }));
vi.mock("../src/session/session", async (original) => {
  const signedIn = { status: "signed-in", me: { role: "owner", tenantId: "t1", type: "user", id: "u1", brand: { name: null, subtitle: null, logo: null, accentColor: null, supportContact: null } } };
  return { ...(await original<typeof import("../src/session/session")>()), useSession: () => ({ state: signedIn, can: () => true }), useSessionIfAny: () => ({ state: signedIn }) };
});
const { SignInGallery } = await import("../src/gallery/SignInGallery");

afterEach(cleanup);

it("shows the title, sentence and service line given in the address, in the gallery's language", async () => {
  const shown = (lang: "it" | "en") => {
    const root = createRootRoute({ component: () => <SignInGallery /> });
    const search = "?title=Benvenuti&text=Accedi+per+configurare&serviceText=Un+servizio+di+Esempio";
    const router = createRouter({ routeTree: root, history: createMemoryHistory({ initialEntries: [`/${search}`] }) });
    render(
      <I18nProvider initial={lang} catalogs={CATALOGS}>
        <ThemeProvider>
          <QueryClientProvider client={new QueryClient()}>
            <RouterProvider router={router} />
          </QueryClientProvider>
        </ThemeProvider>
      </I18nProvider>,
    );
  };
  shown("it");
  expect(await screen.findByText("Benvenuti")).toBeTruthy();
  expect(screen.getByText("Accedi per configurare")).toBeTruthy();
  expect(screen.getByText("Un servizio di Esempio")).toBeTruthy();
  cleanup();
  shown("en");
  expect(await screen.findByText("Benvenuti")).toBeTruthy();
  expect(screen.getByText("Un servizio di Esempio")).toBeTruthy();
});
