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
import { SupportEnded } from "../src/platform/SupportEnded";
import { ThemeProvider } from "../src/prefs";
import { api, runOn } from "../src/session/api";
import { SessionProvider, useSession } from "../src/session/session";
import { AppShell } from "../src/shell/AppShell";
import { PageHeading } from "../src/shell/PageHeading";
import { SignInAgain } from "../src/signin/SignInAgain";
import { browser, INSIDE, json, ME, SUPPORT } from "./browser";

const settle = () => act(async () => await new Promise((r) => setTimeout(r, 30)));
let session: ReturnType<typeof useSession>;

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  runOn(null);
  document.documentElement.removeAttribute("style");
  sessionStorage.clear();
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

it("a customer's console, while its operator is signing in again: the tab and the screen name no customer", async () => {
  const b = browser();
  const server = globalThis.fetch;
  vi.stubGlobal("fetch", async (path: string, init?: RequestInit) => {
    const answer = await server(path, init);
    return path === "/v1/admin/me" && answer.ok ? json({ ...INSIDE, brand: { name: "Organization A", accentColor: "#b3261e" } }) : answer;
  });
  const { id } = b.signIn("O");
  b.support = { of: id };
  const router = createRouter({ routeTree: createRootRoute({ component: () => <AppShell><PageHeading title="Overview" /></AppShell> }), history: createMemoryHistory({ initialEntries: ["/"] }) });
  function Console() {
    session = useSession();
    if (session.state.status === "signed-out" && session.state.support) return <SupportEnded />;
    if (session.state.status !== "signed-in") return null;
    return (
      <>
        <RouterProvider router={router as never} />
        {session.state.expired ? <SupportEnded /> : null}
      </>
    );
  }
  render(
    <I18nProvider initial="en" catalogs={CATALOGS}>
      <ThemeProvider>
        <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
          <TooltipProvider>
            <SessionProvider ownWay={() => true}>
              <Console />
            </SessionProvider>
          </TooltipProvider>
        </QueryClientProvider>
      </ThemeProvider>
    </I18nProvider>,
  );
  await settle();
  await act(() => session.enterSupport(SUPPORT));
  await settle();
  const before = [document.title, document.documentElement.getAttribute("style")];
  expect(before[0]).toBe("Overview · Organization A");
  // Signing in again: the cookie of before is over, the next one not here yet.
  b.over.add(id);
  await act(() => api("/v1/admin/sources").catch(() => undefined));
  await settle();
  expect(session.state).toMatchObject({ status: "signed-in", expired: true });
  expect(document.title).toBe("The support session has ended");
  expect(document.documentElement.getAttribute("style")).not.toBe(before[1]);
  const cover = screen.getByRole("dialog");
  // Until when what is under it waits: nobody knows yet whether the operator is signing in again.
  expect(session.keptUntil).not.toBeNull();
  expect(cover.textContent).toMatch(/Otherwise it is cleared at \d{1,2}:\d{2}/);
  // The whole screen, not a card on a veil.
  expect(cover.className).toContain("inset-0");
  for (const other of document.body.children) if (!other.contains(cover) && !other.hasAttribute("data-radix-focus-guard")) expect(other.hasAttribute("data-covered")).toBe(true);
  b.support = { of: b.signIn("O").id };
  const bus = new BroadcastChannel("m-ai-a-console-session");
  bus.postMessage("in");
  await settle();
  bus.close();
  expect([document.title, document.documentElement.getAttribute("style")]).toEqual(before);

  // The operator signs out: why it is over, and what to do first.
  b.cookie = null;
  const out = new BroadcastChannel("m-ai-a-console-session");
  out.postMessage("out");
  await settle();
  out.close();
  expect(screen.getByRole("dialog").textContent).toMatch(/It ended with the sign-in it was opened from.*sign in to the console again/);
});
