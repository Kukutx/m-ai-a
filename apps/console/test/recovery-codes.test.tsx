// @vitest-environment happy-dom
// Recovery codes are shown only once, at the sign-in that sets the authenticator app up: nothing that happens beside it
// (someone signing in or out in another tab, a connection that comes and goes) takes them away before they are saved.
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, describe, expect, it, vi } from "vitest";
import { hasUnsavedChanges } from "@m-ai-a/ui/components/unsaved-changes";
import { I18nProvider } from "@m-ai-a/ui/i18n";
import { CATALOGS } from "../src/i18n";
import { ThemeProvider } from "../src/prefs";
import { runOn } from "../src/session/api";
import { SessionProvider, useSession } from "../src/session/session";
import { SignIn } from "../src/signin/SignIn";
import { browser, json, ME } from "./browser";

const CODES = ["aaaa-bbbb-cccc", "dddd-eeee-ffff"];
const settle = () => act(async () => await new Promise((r) => setTimeout(r, 20)));
async function said(what: "in" | "out") {
  const bus = new BroadcastChannel("m-ai-a-console-session");
  bus.postMessage(what);
  await settle();
  bus.close();
}

/** The console as main.tsx puts it together: the sign-in until someone is signed in, then their pages. */
function Console() {
  const { state } = useSession();
  if (state.status === "loading") return null;
  return state.status === "signed-in" ? <h1>{state.me.name}</h1> : <SignIn ended={state.ended} />;
}

/** Anna signs in and has just set the app up: her codes are on the page, and the session is in the browser's cookie. */
async function atTheCodes() {
  const b = browser((path) => {
    if (path === "/auth/methods") return json({ password: { enabled: true, forgotPassword: true }, sso: { enabled: false, tenantRequired: false }, keyFirst: false });
    if (path === "/auth/password") return json({ next: "done", session: b.signIn("A"), recoveryCodes: CODES });
    return null;
  });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <I18nProvider initial="en" catalogs={CATALOGS}>
      <ThemeProvider>
        <QueryClientProvider client={client}>
          <SessionProvider>
            <Console />
          </SessionProvider>
        </QueryClientProvider>
      </ThemeProvider>
    </I18nProvider>,
  );
  fireEvent.change(await screen.findByLabelText("E-mail"), { target: { value: ME.A.email } });
  fireEvent.change(screen.getByLabelText("Password"), { target: { value: "a quiet bookshelf in the corner" } });
  fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
  await screen.findByRole("heading", { level: 1, name: "Recovery codes" });
  return { b, client };
}
const shown = () => screen.queryAllByRole("listitem").map((li) => li.textContent);
const goOn = async () => {
  fireEvent.click(screen.getByLabelText("I have saved them"));
  fireEvent.click(screen.getByRole("button", { name: "Continue" }));
  await settle();
};

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  runOn(null);
  sessionStorage.clear();
});

describe("the recovery codes of a sign-in", () => {
  it("stay while someone signs in in another tab; once saved, the console is of whoever is signed in now", async () => {
    for (const who of ["A", "B"] as const) {
      const { b } = await atTheCodes();
      b.signIn(who);
      await said("in");
      expect(shown()).toEqual(CODES);
      await goOn();
      expect(screen.getByRole("heading", { level: 1 }).textContent).toBe(ME[who].name);
      cleanup();
    }
  });

  it("stay while someone signs out in another tab; once saved, the sign-in starts again", async () => {
    const { b } = await atTheCodes();
    b.cookie = null;
    await said("out");
    expect(shown()).toEqual(CODES);
    await goOn();
    expect(await screen.findByLabelText("Password")).toBeTruthy();
    // It listens to the other tabs again.
    b.signIn("B");
    await said("in");
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe(ME.B.name);
  });

  it("stay when the ways to sign in, asked again as the connection comes back, get no answer", async () => {
    const { b, client } = await atTheCodes();
    b.offline = true;
    await act(() => client.refetchQueries({ queryKey: ["auth", "methods"] }));
    expect(client.getQueryState(["auth", "methods"])?.status).toBe("error");
    expect(shown()).toEqual(CODES);
  });

  it("count as something not saved until they are said to be saved, and lead to the console then", async () => {
    await atTheCodes();
    expect(hasUnsavedChanges()).toBe(true);
    fireEvent.click(screen.getByLabelText("I have saved them"));
    expect(hasUnsavedChanges()).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    await settle();
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe(ME.A.name);
  });
});
