// @vitest-environment happy-dom
// A sign-in over the pages (their session ended) names the tab and brings its own colours; once the same person has signed
// in again there, the tab is the page's again: its title, its theme and its accent, as before.
import { act, cleanup, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { RouterProvider, createMemoryHistory, createRootRoute, createRouter } from "@tanstack/react-router";
import { afterEach, expect, it, vi } from "vitest";
import { TooltipProvider } from "@m-ai-a/ui/components/tooltip";
import { I18nProvider } from "@m-ai-a/ui/i18n";
import { CATALOGS } from "../src/i18n";
import { PlatformHeading } from "../src/platform/PlatformHeading";
import { ThemeProvider } from "../src/prefs";
import { api, runOn } from "../src/session/api";
import { SessionProvider, useSession } from "../src/session/session";
import { AppShell } from "../src/shell/AppShell";
import { PageHeading } from "../src/shell/PageHeading";
import { SignInAgain } from "../src/signin/SignInAgain";
import { browser, json, ME } from "./browser";

const settle = () => act(async () => await new Promise((r) => setTimeout(r, 30)));
let session: ReturnType<typeof useSession>;

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  runOn(null);
  document.documentElement.removeAttribute("style");
});

it.each([
  ["an organization's page", () => <AppShell><PageHeading title="Overview" /></AppShell>, "Overview"],
  ["a page of the provider's", () => <AppShell><PlatformHeading title="Customers" /></AppShell>, "Customers · Provider console"],
])("%s has its title and colours again after a sign-in over it", async (_what, Page, title) => {
  const b = browser((path) => {
    if (path === "/auth/methods") return json({ password: { enabled: true, forgotPassword: true }, sso: { enabled: false, tenantRequired: false }, keyFirst: false });
    if (path === "/auth/brand") return json({ name: null, subtitle: null, logo: null, logoUrl: null, accentColor: "#b3261e", supportContact: null, language: "en" });
    return null;
  });
  const { id } = b.signIn("A");
  const router = createRouter({ routeTree: createRootRoute({ component: Page }), history: createMemoryHistory({ initialEntries: ["/"] }) });
  function Console() {
    session = useSession();
    if (session.state.status !== "signed-in") return null;
    return (
      <>
        <RouterProvider router={router as never} />
        {session.state.expired ? <SignInAgain /> : null}
      </>
    );
  }
  render(
    <I18nProvider initial="en" catalogs={CATALOGS}>
      <ThemeProvider>
        <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
          <TooltipProvider>
            <SessionProvider>
              <Console />
            </SessionProvider>
          </TooltipProvider>
        </QueryClientProvider>
      </ThemeProvider>
    </I18nProvider>,
  );
  await settle();
  const look = () => [document.title, document.documentElement.getAttribute("style"), document.documentElement.getAttribute("data-theme")];
  const before = look();
  expect(before[0]).toContain(title);
  b.over.add(id);
  await act(() => api("/v1/admin/assistants").catch(() => undefined));
  await settle();
  await screen.findByLabelText("Password");
  await settle();
  expect(look()[0]).toMatch(/^Sign in/);
  expect(look()).not.toEqual(before);
  await act(() => session.signedIn(b.signIn("A")));
  await settle();
  expect(session.state).toEqual({ status: "signed-in", me: ME.A });
  expect(look()).toEqual(before);
});
