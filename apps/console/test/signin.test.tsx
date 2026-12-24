// @vitest-environment happy-dom
// The sign-in pieces that carry the most behaviour: the code field, the recovery codes shown once, the session
// module's headers, and where the support contact links.
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, describe, expect, it, vi } from "vitest";
import { I18nProvider } from "@m-ai-a/ui/i18n";
import { CATALOGS } from "../src/i18n";
import { ThemeProvider } from "../src/prefs";
import { CONSOLE_HEADER, SESSION_HEADER, api, runOn } from "../src/session/api";
import { CodeField } from "../src/signin/CodeField";
import { RecoveryCodesView } from "../src/signin/RecoveryCodes";
import { AccountChip, OtherWays, initials, passwordChecks } from "../src/signin/parts";
import { SetPasswordStep, SignInStep } from "../src/signin/screens";
import { inertOthers } from "../src/signin/SignInAgain";
import { SignIn } from "../src/signin/SignIn";
import { SessionProvider } from "../src/session/session";
import { useUnsavedChanges } from "@m-ai-a/ui/components/unsaved-changes";
import { localPath } from "../src/gallery/SignInGallery";
import type { AuthMethods } from "@m-ai-a/protocol";
import { supportHref } from "../src/shell/SupportLine";

const wrap = (ui: React.ReactNode) =>
  render(
    <I18nProvider initial="en" catalogs={CATALOGS}>
      <ThemeProvider>
        <QueryClientProvider client={new QueryClient()}>{ui}</QueryClientProvider>
      </ThemeProvider>
    </I18nProvider>,
  );

afterEach(() => {
  vi.restoreAllMocks();
  runOn(null);
});

describe("signing in again", () => {
  it("takes the rest of the document out of reach, live regions included, and gives back only what it took", () => {
    document.body.innerHTML = `<span data-radix-focus-guard tabindex="0"></span>
      <div id="root"><main><div id="under" role="dialog"><p aria-live="polite">Saved</p></div>
        <section id="layer"><div id="content"></div></section></main><nav id="menu"></nav></div>
      <div id="toasts" inert></div><div id="overlay"></div>`;
    const $ = (id: string) => document.getElementById(id)!;
    const inert = () => Array.from(document.querySelectorAll("[inert]"), (el) => el.id || el.tagName).sort();
    const covered = () => Array.from(document.querySelectorAll("[data-covered]"), (el) => el.id || el.tagName).sort();
    const giveBack = inertOthers($("content"));
    expect(inert()).toEqual(["menu", "overlay", "toasts", "under"]);
    // The same ones are on no sheet (app.css), also what was out of reach before.
    expect(covered()).toEqual(inert());
    expect($("content").closest("[inert], [data-covered]")).toBeNull();
    giveBack?.();
    expect(inert()).toEqual(["toasts"]);
    expect(covered()).toEqual([]);
    document.body.innerHTML = "";
  });

  it("over pages with typed text, says single sign-on loses it, and adds no step to the pages' history", async () => {
    vi.stubGlobal("fetch", vi.fn(() => Promise.resolve(new Response("{}", { status: 200 }))));
    const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity } } });
    const methods: AuthMethods = { password: { enabled: true, forgotPassword: true }, sso: { enabled: true, tenantRequired: false }, keyFirst: false, consolePreview: true };
    client.setQueryData(["auth", "methods"], methods);
    function Typed() {
      useUnsavedChanges(true);
      return null;
    }
    const signIn = (kept: boolean) =>
      render(
        <I18nProvider initial="en" catalogs={CATALOGS}>
          <ThemeProvider>
            <QueryClientProvider client={client}>
              <SessionProvider>
                <SignIn ended kept={kept} />
              </SessionProvider>
            </QueryClientProvider>
          </ThemeProvider>
        </I18nProvider>,
      );
    const typed = render(<Typed />);
    const over = signIn(true);
    const sso = await screen.findByRole("button", { name: "Sign in with single sign-on" });
    const note = document.getElementById(sso.getAttribute("aria-describedby") ?? "");
    expect(note?.textContent).toBe("Single sign-on reloads the page: what you typed is lost.");
    const steps = history.length;
    fireEvent.click(screen.getByRole("button", { name: "Forgot password?" }));
    expect(await screen.findByRole("heading", { level: 1, name: "Forgot password?" })).toBeTruthy();
    expect(history.length).toBe(steps);
    over.unmount();
    // On its own page, the sign-in has nothing to lose, and "Forgot password?" comes back with Back.
    typed.unmount();
    signIn(false);
    expect((await screen.findByRole("button", { name: "Sign in with single sign-on" })).hasAttribute("aria-describedby")).toBe(false);
    expect(screen.queryByText("Single sign-on reloads the page: what you typed is lost.")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Forgot password?" }));
    expect(history.length).toBe(steps + 1);
    cleanup();
  });

  it("takes what arrives later out of reach too, keeps the sign-in from being hidden, and stops when it closes", async () => {
    document.body.innerHTML = `<div id="root"></div><div id="layer"><div id="content"></div></div>`;
    const $ = (id: string) => document.getElementById(id)!;
    const add = (id: string, to: Element, attrs = "") => to.insertAdjacentHTML("beforeend", `<div id="${id}" ${attrs}></div>`);
    const settled = () => new Promise((done) => setTimeout(done, 0));
    const giveBack = inertOthers($("content"));
    // A menu opened over the page (a sheet in its own layer), a node beside the sign-in, Radix's focus guard.
    add("sheet", document.body);
    add("beside", $("layer"));
    add("guard", document.body, "data-radix-focus-guard");
    // The sheet's modal layer hides the rest from screen readers, the sign-in included.
    $("layer").setAttribute("aria-hidden", "true");
    await settled();
    expect($("sheet").hasAttribute("inert")).toBe(true);
    expect($("beside").hasAttribute("inert")).toBe(true);
    expect([$("sheet"), $("beside")].every((el) => el.hasAttribute("data-covered"))).toBe(true);
    expect($("guard").hasAttribute("inert")).toBe(false);
    expect($("layer").hasAttribute("aria-hidden")).toBe(false);
    expect($("content").closest("[inert]")).toBeNull();
    giveBack?.();
    expect(document.querySelectorAll("[inert]")).toHaveLength(0);
    add("after", document.body);
    await settled();
    expect($("after").hasAttribute("inert")).toBe(false);
    document.body.innerHTML = "";
  });
});

describe("code field", () => {
  it("sends six digits only with the button, from a paste with spaces too, and says when digits are missing", () => {
    const onSubmit = vi.fn();
    wrap(<CodeField kind="totp" busy={false} error={null} onSubmit={onSubmit} submitLabel="Verify" />);
    const input = screen.getByLabelText("Verification code");
    expect(input.getAttribute("autocomplete")).toBe("one-time-code");
    expect(input.getAttribute("inputmode")).toBe("numeric");
    fireEvent.change(input, { target: { value: "123 45" } });
    fireEvent.click(screen.getByRole("button", { name: "Verify" }));
    expect(onSubmit).not.toHaveBeenCalled();
    expect(screen.getByRole("alert").textContent).toContain("The code must have 6 digits.");
    expect(input.getAttribute("aria-invalid")).toBe("true");
    fireEvent.change(input, { target: { value: "123 456" } });
    expect(screen.queryByRole("alert")).toBeNull();
    expect(onSubmit).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Verify" }));
    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(onSubmit).toHaveBeenCalledWith("123456");
  });

  it("takes a recovery code as typed, with its dashes, on Verify", () => {
    const onSubmit = vi.fn();
    wrap(<CodeField kind="recovery" busy={false} error={null} onSubmit={onSubmit} submitLabel="Verify" />);
    const input = screen.getByLabelText("Recovery code");
    fireEvent.click(screen.getByRole("button", { name: "Verify" }));
    expect(onSubmit).not.toHaveBeenCalled();
    fireEvent.change(input, { target: { value: " abcd-efgh-ijkl " } });
    fireEvent.click(screen.getByRole("button", { name: "Verify" }));
    expect(onSubmit).toHaveBeenCalledWith("abcd-efgh-ijkl");
  });

  it("says a recovery code of the wrong shape instead of sending it (the server would count it as a try)", () => {
    const onSubmit = vi.fn();
    wrap(<CodeField kind="recovery" busy={false} error={null} onSubmit={onSubmit} submitLabel="Verify" />);
    const input = screen.getByLabelText("Recovery code");
    for (const wrong of ["abcd-efgh-ijk", "abcd-efgh-ijku", "abcd-efgh-ijkl-m"]) {
      fireEvent.change(input, { target: { value: wrong } });
      fireEvent.click(screen.getByRole("button", { name: "Verify" }));
      expect(onSubmit).not.toHaveBeenCalled();
      expect(screen.getByRole("alert").textContent).toContain("A recovery code has 12 letters and digits");
    }
    // Case, spaces and the letters read as digits do not matter, as on the server.
    fireEvent.change(input, { target: { value: "7kq4 m2xd 9prt" } });
    fireEvent.click(screen.getByRole("button", { name: "Verify" }));
    expect(onSubmit).toHaveBeenCalledWith("7kq4 m2xd 9prt");
  });

  it("names the error and marks the field", () => {
    wrap(<CodeField kind="totp" busy={false} error="The code is wrong." onSubmit={() => {}} submitLabel="Verify" />);
    expect(screen.getByLabelText("Verification code").getAttribute("aria-invalid")).toBe("true");
    expect(screen.getByRole("alert").textContent).toContain("The code is wrong.");
  });
});

describe("the account at the code step", () => {
  it("has the letters the classic console gives an address, and the address whole", () => {
    expect(["anna.rossi@example.org", "sara@example.org", "m_bianchi-verdi@example.org", ""].map(initials)).toEqual(["AR", "SE", "MB", "?"]);
    wrap(<AccountChip email="anna.rossi@example.org" onChange={() => undefined} />);
    // Longer than its line it goes on under itself: before the "@", or after a dot (shell/LongText.tsx).
    expect([...screen.getByText("anna.rossi@example.org").childNodes].map((n) => n.textContent).filter(Boolean)).toEqual(["anna.", "rossi", "@example.org"]);
    expect(screen.getByText("AR")).toBeTruthy();
  });
});

describe("recovery codes", () => {
  it("shows every code and goes on only once they are saved", async () => {
    const onDone = vi.fn(() => Promise.resolve());
    vi.stubGlobal("fetch", vi.fn(() => Promise.resolve(new Response("{}", { status: 200 }))));
    wrap(<RecoveryCodesView codes={["aaaa-bbbb-cccc", "dddd-eeee-ffff"]} onDone={onDone} />);
    expect(screen.getByRole("list", { name: "Recovery codes" }).querySelectorAll("li")).toHaveLength(2);
    const go = screen.getByRole("button", { name: "Continue" }) as HTMLButtonElement;
    expect(go.disabled).toBe(true);
    fireEvent.click(screen.getByRole("checkbox"));
    expect(go.disabled).toBe(false);
    await act(async () => go.click());
    expect(onDone).toHaveBeenCalledTimes(1);
  });
});

describe("new password rules", () => {
  const met = (password: string, again = password, organisation: string | null = "Comune di Prova") =>
    Object.fromEntries(passwordChecks(password, again, { email: "Mario.Rossi@example.com", organisation }).map((c) => [c.key, c.met]));

  it("counts 15 to 128 characters after NFKC, with no character classes", () => {
    expect(met("a".repeat(14)).length).toBe(false);
    expect(met("a".repeat(15)).length).toBe(true);
    expect(met("a".repeat(128)).length).toBe(true);
    expect(met("a".repeat(129)).length).toBe(false);
    // Fifteen letters, no digit or symbol: enough.
    expect(met("unafrasecheriesco").length).toBe(true);
  });

  it("refuses the address, its name part and the organisation's name, without case or separators", () => {
    expect(met("my mario.rossi@example.com pass").email).toBe(false);
    expect(met("long sentence with MarioRossi in it").email).toBe(false);
    expect(met("long sentence with comune-di-prova in it").org).toBe(false);
    expect(met("a long walk by the river").email).toBe(true);
    expect(met("a long walk by the river").org).toBe(true);
  });

  it("skips a name too short to mean anything, and the organisation when there is none", () => {
    expect(passwordChecks("a long walk by the river", "", { email: "abc@example.com", organisation: "ACI" }).map((c) => c.key)).toEqual(["length", "email", "same"]);
    expect(met("a long walk by the river", "a long walk by the river", null).org).toBeUndefined();
  });

  it("wants the two the same, and something typed", () => {
    expect(met("a long walk by the river", "a long walk by the rive").same).toBe(false);
    expect(met("", "").same).toBe(false);
    expect(met("a long walk by the river").same).toBe(true);
  });

  it("says each rule in words while it is typed, and does not send two different passwords", () => {
    const onSubmit = vi.fn();
    wrap(<SetPasswordStep purpose="reset" email="mario.rossi@example.com" organisation="Comune di Prova" onSubmit={onSubmit} onBack={() => {}} />);
    const rules = screen.getByRole("list", { name: "Password rules" });
    expect(rules.getAttribute("aria-live")).toBe("polite");
    fireEvent.change(screen.getByLabelText("New password"), { target: { value: "a long walk by the river" } });
    expect(rules.textContent).toContain("15 to 128 characters(met)");
    expect(rules.textContent).toContain("The two passwords are the same(not met yet)");
    fireEvent.change(screen.getByLabelText("Repeat the password"), { target: { value: "a long walk by the rive" } });
    fireEvent.click(screen.getByRole("button", { name: "Save the password" }));
    expect(onSubmit).not.toHaveBeenCalled();
    expect(screen.getByRole("alert").textContent).toContain("The two passwords are not the same.");
    fireEvent.change(screen.getByLabelText("Repeat the password"), { target: { value: "a long walk by the river" } });
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByRole("button", { name: "Show the repeated password" }).getAttribute("aria-pressed")).toBe("false");
    fireEvent.click(screen.getByRole("button", { name: "Save the password" }));
    expect(onSubmit).toHaveBeenCalledWith("a long walk by the river");
  });
});

describe("single sign-on, which opens the classic console", () => {
  const open = async (consolePreview: boolean, path: string) => {
    history.replaceState(null, "", path);
    vi.stubGlobal("fetch", vi.fn(async (url: string) => new Response(JSON.stringify(url === "/auth/methods" ? { password: { enabled: true, forgotPassword: true }, sso: { enabled: true, tenantRequired: false }, keyFirst: false, ...(consolePreview ? { consolePreview } : {}) } : {}), { status: 200 })));
    render(
      <I18nProvider initial="en" catalogs={CATALOGS}>
        <ThemeProvider>
          <QueryClientProvider client={new QueryClient()}>
            <SessionProvider>
              <SignIn />
            </SessionProvider>
          </QueryClientProvider>
        </ThemeProvider>
      </I18nProvider>,
    );
    await screen.findByLabelText("Password");
  };
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    history.replaceState(null, "", "/console/");
  });

  it.each([[false, "/console/"], [false, "/console/platform"], [true, "/console/platform/customers"]])("is no button where it leads round in a circle (served to everyone: %s, at %s): the page says so, with a way to that console", async (everyone, path) => {
    await open(everyone, path);
    expect(screen.queryByRole("button", { name: "Sign in with single sign-on" })).toBeNull();
    expect(screen.getByText(/^Single sign-on does not open the provider console/)).toBeTruthy();
    const link = screen.getByRole("link", { name: "Open the classic console" });
    // A tab of its own: over a page with typed text nothing is lost.
    expect([link.getAttribute("href"), link.getAttribute("target")]).toEqual(["/admin/", "_blank"]);
  });

  it("is offered as before to an organization's people where the console is served to everyone", async () => {
    await open(true, "/console/");
    expect(screen.getByRole("button", { name: "Sign in with single sign-on" })).toBeTruthy();
    expect(screen.queryByText(/^Single sign-on does not open/)).toBeNull();
  });
});

describe("sign-in page", () => {
  const methods = (over: Partial<AuthMethods> = {}): AuthMethods => ({
    password: { enabled: true, forgotPassword: true },
    sso: { enabled: false, tenantRequired: false },
    keyFirst: false,
    ...over,
  });
  const none = () => {};
  const page = (m: AuthMethods, onKey = none) => wrap(<SignInStep methods={m} onSubmit={none} onForgot={none} onSso={none} onKey={onKey} />);

  it("folds the admin key under the other ways, and sends it from there", () => {
    const onKey = vi.fn();
    page(methods(), onKey);
    const fold = screen.getByText("Other ways to sign in").closest("details")!;
    expect(fold.open).toBe(false);
    expect(fold.contains(screen.getByLabelText("Admin key"))).toBe(true);
    expect(fold.contains(screen.getByLabelText("E-mail"))).toBe(false);
    fireEvent.change(screen.getByLabelText("Admin key"), { target: { value: " ga_admin_x " } });
    fireEvent.click(screen.getByRole("button", { name: "Sign in with key" }));
    expect(onKey).toHaveBeenCalledWith("ga_admin_x");
  });

  it("shows single sign-on beside the password only when the installation has it", () => {
    page(methods());
    expect(screen.queryByRole("button", { name: "Sign in with single sign-on" })).toBeNull();
    expect(screen.getByRole("button", { name: "Forgot password?" })).toBeTruthy();
    document.body.innerHTML = "";
    page(methods({ sso: { enabled: true, tenantRequired: false }, password: { enabled: true, forgotPassword: false } }));
    expect(screen.getByRole("button", { name: "Sign in with single sign-on" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Forgot password?" })).toBeNull();
  });

  it("puts the key first on a new installation", () => {
    page(methods({ keyFirst: true, password: { enabled: false, forgotPassword: false } }));
    expect(screen.getByLabelText("Admin key").closest("details")).toBeNull();
    expect(screen.getByText(/No account has a password yet/).closest('[role="status"]')).toBeTruthy();
    expect(screen.queryByText("Other ways to sign in")).toBeNull();
  });

  it("tries images only from this server", () => {
    const origin = "https://console.example.org";
    expect(localPath("/console/__demo/logo.png", origin)).toBe(true);
    for (const v of ["//evil.example/x.png", "/\t/evil.example/x.png", "/\n/evil.example/x.png", "/\\evil.example/x.png", "https://evil.example/x.png", "/a b.png", "javascript:alert(1)"])
      expect(localPath(v, origin), JSON.stringify(v)).toBe(false);
  });

  it("shows no fold when there is nothing in it", () => {
    wrap(<OtherWays>{null}</OtherWays>);
    expect(screen.queryByText("Other ways to sign in")).toBeNull();
  });
});

describe("session module", () => {
  it("sends the console header on every call, names its session only to /v1, and holds no credential to send", async () => {
    const fetch = vi.fn((_url: string, _init: RequestInit) => Promise.resolve(new Response("{}", { status: 200, headers: { "content-type": "application/json" } })));
    vi.stubGlobal("fetch", fetch);
    runOn("ses_1");
    await api("/auth/methods");
    await api("/v1/admin/me");
    const [auth, admin] = fetch.mock.calls.map((c) => c[1].headers as Record<string, string>);
    expect(auth).toEqual({ Accept: "application/json", [CONSOLE_HEADER]: "1" });
    expect(admin).toEqual({ Accept: "application/json", [CONSOLE_HEADER]: "1", [SESSION_HEADER]: "ses_1" });
    expect(fetch.mock.calls.every((c) => c[1].credentials === "same-origin" && c[1].cache === "no-store")).toBe(true);
  });

  it("never lets a call replace the console's own headers", async () => {
    const fetch = vi.fn((_url: string, _init: RequestInit) => Promise.resolve(new Response("{}", { status: 200 })));
    vi.stubGlobal("fetch", fetch);
    runOn("ses_1");
    await api("/v1/admin/me", { headers: { [CONSOLE_HEADER]: "0", [SESSION_HEADER]: "ses_other", "x-m-ai-a-code": "123456" } });
    expect(fetch.mock.calls[0]![1].headers).toMatchObject({ [CONSOLE_HEADER]: "1", [SESSION_HEADER]: "ses_1", "x-m-ai-a-code": "123456" });
  });
});

describe("support contact", () => {
  it("links an e-mail or an https address and nothing else", () => {
    expect(supportHref("help@example.com")).toBe("mailto:help@example.com");
    expect(supportHref("https://example.com/help")).toBe("https://example.com/help");
    expect(supportHref("javascript:alert(1)")).toBeNull();
    expect(supportHref("http://example.com")).toBeNull();
    expect(supportHref("IT desk, ext. 1234")).toBeNull();
  });
});
