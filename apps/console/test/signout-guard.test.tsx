// @vitest-environment happy-dom
// Signing out from the account menu drops what a page's form holds: it asks first when something is not saved, and
// "Keep editing" keeps the text; a page with nothing typed signs out at once. And the shell's landmarks: one main, the
// page's content, where "Skip to content" lands.
import * as React from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { RouterProvider, createMemoryHistory, createRootRoute, createRouter } from "@tanstack/react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Me } from "@m-ai-a/protocol";
import { I18nProvider } from "@m-ai-a/ui/i18n";
import { CATALOGS } from "../src/i18n";
import { ThemeProvider } from "../src/prefs";

const signOut = vi.hoisted(() => vi.fn(async () => {}));
const me = {
  type: "user",
  id: "u1",
  name: "Ada Rossi",
  email: "ada@example.org",
  role: "admin",
  permissions: ["analytics:read", "config:read"],
  tenantId: "t1",
  brand: { name: null, logo: null, accent: null, supportContact: null },
} as unknown as Me;
vi.mock("../src/session/session", () => ({
  useSession: () => ({ state: { status: "signed-in", me }, can: () => true, signOut }),
  useSessionIfAny: () => null,
  useQueryKey: () => (...parts: unknown[]) => ["t1", "u1", ...parts],
}));
const { AppShell } = await import("../src/shell/AppShell");
const { useUnsavedGuard } = await import("../src/shell/unsaved");

afterEach(() => {
  cleanup();
  signOut.mockClear();
});

function Form() {
  const [text, setText] = React.useState("");
  const guard = useUnsavedGuard(text !== "");
  return (
    <label>
      Greeting
      <input value={text} onChange={(e) => setText(e.target.value)} />
      {guard.prompt}
    </label>
  );
}

function show() {
  const root = createRootRoute({
    component: () => (
      <AppShell>
        <Form />
      </AppShell>
    ),
  });
  const router = createRouter({ routeTree: root, basepath: "/console", history: createMemoryHistory({ initialEntries: ["/console/"] }) });
  render(
    <I18nProvider initial="en" catalogs={CATALOGS}>
      <ThemeProvider>
        <QueryClientProvider client={new QueryClient()}>
          <RouterProvider router={router} />
        </QueryClientProvider>
      </ThemeProvider>
    </I18nProvider>,
  );
}

async function chooseSignOut() {
  const account = (await screen.findAllByRole("button")).find((b) => b.textContent?.includes("Ada Rossi"))!;
  fireEvent.keyDown(account, { key: "Enter" });
  fireEvent.click(await screen.findByRole("menuitem", { name: "Sign out" }));
}

const prompt = () => screen.queryByText("You have changes that are not saved. Leave without saving them?");

describe("signing out with a form open", () => {
  it("asks first when something is not saved, and Keep editing keeps the text", async () => {
    show();
    fireEvent.change(await screen.findByLabelText("Greeting"), { target: { value: "Welcome" } });
    await chooseSignOut();
    expect(await screen.findByText("You have changes that are not saved. Leave without saving them?")).toBeTruthy();
    expect(signOut).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Keep editing" }));
    await waitFor(() => expect(prompt()).toBeNull());
    expect(signOut).not.toHaveBeenCalled();
    expect((screen.getByLabelText("Greeting") as HTMLInputElement).value).toBe("Welcome");

    await chooseSignOut();
    fireEvent.click(await screen.findByRole("button", { name: "Leave without saving" }));
    await waitFor(() => expect(signOut).toHaveBeenCalledTimes(1));
  });

  it("signs out at once when nothing was typed", async () => {
    show();
    await screen.findByLabelText("Greeting");
    await chooseSignOut();
    await waitFor(() => expect(signOut).toHaveBeenCalledTimes(1));
    expect(prompt()).toBeNull();
  });
});

describe("the shell's landmarks", () => {
  it("has one main, the page's content, where Skip to content lands; the phone's bar is outside it", async () => {
    show();
    await screen.findByLabelText("Greeting");
    const mains = screen.getAllByRole("main");
    expect(mains).toHaveLength(1);
    expect(mains[0]!.id).toBe("main");
    expect(mains[0]!.contains(screen.getByLabelText("Greeting"))).toBe(true);
    expect(screen.getByRole("link", { name: "Skip to content" }).getAttribute("href")).toBe("#main");
    expect(mains[0]!.contains(screen.getByRole("button", { name: "Open the menu" }))).toBe(false);
  });
});
