// @vitest-environment happy-dom
// Recovery codes are shown only once, when the authenticator app is set up (at the sign-in, or by an operator who has to
// set it up first): nothing that happens beside it
// (someone signing in or out in another tab, a connection that comes and goes) takes them away before they are saved.
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, describe, expect, it, vi } from "vitest";
import { hasUnsavedChanges } from "@m-ai-a/ui/components/unsaved-changes";
import { I18nProvider } from "@m-ai-a/ui/i18n";
import { CATALOGS } from "../src/i18n";
import { ThemeProvider } from "../src/prefs";
import { runOn } from "../src/session/api";
import { SecondFactorSetup } from "../src/platform/SecondFactorSetup";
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

/** The console as main.tsx puts it together: the sign-in until someone is signed in, then their pages; an operator's: the app's set-up. */
function Console() {
  const { state } = useSession();
  if (state.status === "loading") return null;
  if (state.status === "signed-out") return <SignIn ended={state.ended} />;
  return (
    <>
      {state.expired ? <p>Sign in again</p> : null}
      {state.me.type === "operator" ? <SecondFactorSetup me={state.me} letIn={false} onLetIn={() => undefined} onDone={async () => undefined} /> : <h1>{state.me.name}</h1>}
    </>
  );
}
const open = (client = new QueryClient({ defaultOptions: { queries: { retry: false } } })) =>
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

/** Anna signs in and has just set the app up: her codes are on the page, and the session is in the browser's cookie. */
async function atTheCodes() {
  const b = browser((path) => {
    if (path === "/auth/methods") return json({ password: { enabled: true, forgotPassword: true }, sso: { enabled: false, tenantRequired: false }, keyFirst: false });
    if (path === "/auth/password") return json({ next: "done", session: b.signIn("A"), recoveryCodes: CODES });
    return null;
  });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  open(client);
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

describe("the recovery codes of an operator who sets the app up first", () => {
  it("stay under a sign-in while someone else signs in in another tab", async () => {
    const b = browser((path) => {
      if (path === "/v1/admin/me/security") return json({ password: true, localPasswords: true, sso: false, totp: null, secondFactors: [], passkeys: [], recoveryCodesLeft: 0, sessions: [] });
      if (path === "/v1/admin/me/totp") return json({ secret: "ABCD EFGH", uri: "otpauth://totp/x", qrSvg: "data:image/svg+xml,%3Csvg/%3E" });
      if (path === "/v1/admin/me/totp/confirm") return json({ recoveryCodes: CODES });
      return null;
    });
    b.signIn("O");
    open();
    fireEvent.change(await screen.findByLabelText("Password"), { target: { value: "a quiet bookshelf in the corner" } });
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    fireEvent.change(await screen.findByLabelText("Enter the 6-digit code it shows"), { target: { value: "123456" } });
    fireEvent.click(screen.getByRole("button", { name: "Confirm" }));
    await screen.findByRole("heading", { level: 1, name: "Recovery codes" });
    b.signIn("B");
    await said("in");
    expect(screen.getByText("Sign in again")).toBeTruthy();
    expect(shown()).toEqual(CODES);
    // And when they sign out there: no one saves them for the person who left the page.
    b.cookie = null;
    await said("out");
    expect(screen.getByText("Sign in again")).toBeTruthy();
    expect(shown()).toEqual(CODES);
  });
});

describe("a password being typed at the sign-in", () => {
  it("is not cut short by someone who signs in in another tab; with nothing typed the page goes on with them", async () => {
    const b = browser((path) => (path === "/auth/methods" ? json({ password: { enabled: true, forgotPassword: true }, sso: { enabled: false, tenantRequired: false }, keyFirst: false }) : null));
    open();
    const password = await screen.findByLabelText<HTMLInputElement>("Password");
    // Filled in by the browser or a password manager: nobody typed it.
    fireEvent.change(password, { target: { value: "filled in" } });
    const type = (value: string) => {
      fireEvent(password, new InputEvent("beforeinput", { bubbles: true, cancelable: true }));
      fireEvent.change(password, { target: { value } });
    };
    type("a quiet book");
    b.signIn("B");
    await said("in");
    expect([screen.getByLabelText("Password"), password.value]).toEqual([password, "a quiet book"]);
    type("");
    await said("in");
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe(ME.B.name);
  });

  it("an address alone does not keep the page from going on", async () => {
    const b = browser((path) => (path === "/auth/methods" ? json({ password: { enabled: true, forgotPassword: true }, sso: { enabled: false, tenantRequired: false }, keyFirst: false }) : null));
    open();
    const email = await screen.findByLabelText<HTMLInputElement>("E-mail");
    fireEvent(email, new InputEvent("beforeinput", { bubbles: true, cancelable: true }));
    fireEvent.change(email, { target: { value: "anna@a.example" } });
    b.signIn("B");
    await said("in");
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe(ME.B.name);
  });

  it("filled in by itself does not keep the page from going on", async () => {
    const b = browser((path) => (path === "/auth/methods" ? json({ password: { enabled: true, forgotPassword: true }, sso: { enabled: false, tenantRequired: false }, keyFirst: false }) : null));
    open();
    fireEvent.change(await screen.findByLabelText("Password"), { target: { value: "filled in" } });
    b.signIn("B");
    await said("in");
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe(ME.B.name);
  });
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
    // The page hears of it a turn later.
    await settle();
    expect(shown()).toEqual(CODES);
  });

  it("stay when the server cannot be asked who this is: the page says why, and Continue goes on once it can", async () => {
    const { b } = await atTheCodes();
    b.offline = true;
    await goOn();
    expect(screen.getByRole("alert").textContent).not.toBe("");
    expect(shown()).toEqual(CODES);
    const button = screen.getByRole<HTMLButtonElement>("button", { name: "Continue" });
    expect([button.disabled, document.activeElement]).toEqual([false, button]);
    b.offline = false;
    fireEvent.click(button);
    await settle();
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe(ME.A.name);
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
