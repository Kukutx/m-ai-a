// @vitest-environment happy-dom
// The sign-in's steps joined to the server (answers stubbed): the code step names the account and starts each way
// clean, "Forgot password?" asks for a link to this console, a set-password link opens its own step and leaves the
// address bar, each step puts focus on its heading, and the page says what the console is once, with no label pill,
// step picture or greeting beside the mascot.
import { startAuthentication, WebAuthnAbortService } from "@simplewebauthn/browser";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AuthMethods } from "@m-ai-a/protocol";
import { I18nProvider } from "@m-ai-a/ui/i18n";
import { CATALOGS } from "../src/i18n";
import { ThemeProvider } from "../src/prefs";
import { runOn, sessionId } from "../src/session/api";
import { SessionProvider } from "../src/session/session";
import { AuthLayout, SignInPreview, type SignInLook } from "../src/signin/AuthLayout";
import { SignIn } from "../src/signin/SignIn";

vi.mock("@simplewebauthn/browser", () => ({ startAuthentication: vi.fn(), WebAuthnAbortService: { cancelCeremony: vi.fn() } }));

const METHODS: AuthMethods = { password: { enabled: true, forgotPassword: true }, sso: { enabled: false, tenantRequired: false }, keyFirst: false };
const json = (body: unknown, status = 200) => new Response(body === undefined ? null : JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const refused = (status: number, reason: string, details = {}) => json({ error: { code: "x", message: "x", details: { reason, ...details } } }, status);

type Answer = (body: Record<string, unknown>) => Response | Promise<Response>;
/** An answer the test sends when it chooses (a slow connection). */
function later() {
  let send!: (r: Response) => void;
  const answer = new Promise<Response>((r) => (send = r));
  return { answer, send };
}
/** The server's answers by path; every call is kept with its body. */
function server(answers: Record<string, Answer>) {
  const calls: { path: string; body: Record<string, unknown> }[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (path: string, init?: RequestInit) => {
      const body = init?.body ? JSON.parse(String(init.body)) : {};
      calls.push({ path, body });
      if (path === "/auth/methods") return json(METHODS);
      if (path === "/auth/brand") return json({ name: null, subtitle: null, logo: null, logoUrl: null, accentColor: null, supportContact: null, language: "en" });
      const answer = answers[path];
      return answer ? answer(body) : json({}, 404);
    }),
  );
  return calls;
}

const signIn = (lang: "en" | "it" = "en") =>
  render(
    <I18nProvider initial={lang} catalogs={CATALOGS}>
      <ThemeProvider>
        <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
          <SessionProvider>
            <SignIn />
          </SessionProvider>
        </QueryClientProvider>
      </ThemeProvider>
    </I18nProvider>,
  );

/** The lines read with a field, in their order. */
const described = (el: HTMLElement) => (el.getAttribute("aria-describedby") ?? "").split(" ").filter(Boolean).map((id) => document.getElementById(id)?.textContent);

const passwordSignIn = async (email = "sam@example.com") => {
  fireEvent.change(await screen.findByLabelText("E-mail"), { target: { value: email } });
  fireEvent.change(screen.getByLabelText("Password"), { target: { value: "a quiet bookshelf in the corner" } });
  fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
};

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  runOn(null);
  sessionStorage.clear();
  history.replaceState(null, "", "/console/");
});

describe("a refused password", () => {
  it("marks its field, with the focus, until it is typed in again; a server that does not answer marks nothing", async () => {
    let answer: () => Response = () => refused(401, "sign_in_failed");
    server({ "/auth/password": () => answer() });
    signIn();
    await passwordSignIn();
    const password = screen.getByLabelText("Password");
    expect((await screen.findByRole("alert")).textContent).toContain("E-mail or password is wrong");
    await waitFor(() => expect(document.activeElement).toBe(password));
    expect(password.getAttribute("aria-invalid")).toBe("true");
    fireEvent.change(password, { target: { value: "another quiet bookshelf" } });
    expect(password.getAttribute("aria-invalid")).toBeNull();
    // In the classic console's words.
    answer = () => json({ error: { code: "busy", message: "x", details: { reason: "password_queue" } } }, 503);
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    await waitFor(() => expect(screen.getByRole("alert").textContent).toMatch(/^The server is busy\. Try again in a moment\./));
    expect(password.getAttribute("aria-invalid")).toBeNull();
    answer = () => {
      throw new TypeError("Failed to fetch");
    };
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    await waitFor(() => expect(screen.getByRole("alert").textContent).toBe("The server cannot be reached. Check the connection and try again."));
  });
});

describe("a field left empty", () => {
  it.each([
    ["en", "Fill in this field.", "Enter an e-mail address, such as name@example.com.", "Password", "Sign in"],
    ["it", "Compila questo campo.", "Inserisci un indirizzo e-mail, ad esempio nome@example.com.", "Password", "Accedi"],
  ] as const)("is said under it in the page's language (%s), the first one with the focus, and nothing is sent", async (lang, empty, address, passwordName, submit) => {
    const calls = server({ "/auth/password": () => refused(401, "sign_in_failed") });
    signIn(lang);
    const email = await screen.findByLabelText("E-mail");
    const password = screen.getByLabelText(passwordName);
    password.focus();
    fireEvent.click(screen.getByRole("button", { name: submit }));
    expect([described(email), described(password)]).toEqual([[empty], [empty]]);
    expect([email, password].map((f) => f.getAttribute("aria-invalid"))).toEqual(["true", "true"]);
    expect(document.activeElement).toBe(email);
    // Typed in: its mark goes, the other one's stays.
    fireEvent.input(email, { target: { value: "sam" } });
    expect([described(email), described(password)]).toEqual([[], [empty]]);
    expect(email.getAttribute("aria-invalid")).toBeNull();
    fireEvent.input(password, { target: { value: "a quiet bookshelf in the corner" } });
    fireEvent.click(screen.getByRole("button", { name: submit }));
    expect([described(email), described(password)]).toEqual([[address], []]);
    expect(calls.filter((c) => c.path === "/auth/password")).toEqual([]);
    fireEvent.input(email, { target: { value: "sam@example.com" } });
    fireEvent.click(screen.getByRole("button", { name: submit }));
    await screen.findByRole("alert");
    expect(calls.filter((c) => c.path === "/auth/password")).toHaveLength(1);
  });
});

describe("the code step", () => {
  it("names the account with a way back to another, and starts the recovery code clean after a wrong app code", async () => {
    server({
      "/auth/password": () => json({ next: "second-factor", pending: "p1", methods: ["totp", "recovery"] }),
      "/auth/second-factor": () => refused(401, "code_wrong"),
    });
    signIn();
    await passwordSignIn();
    const code = await screen.findByLabelText("Verification code");
    expect(screen.getByText("sam@example.com")).toBeTruthy();
    fireEvent.change(code, { target: { value: "123456" } });
    fireEvent.click(screen.getByRole("button", { name: "Verify and sign in" }));
    await screen.findByText(/Check that your phone's time is correct/);
    expect(screen.getByLabelText("Verification code").getAttribute("aria-invalid")).toBe("true");

    fireEvent.click(screen.getByRole("button", { name: "Use a recovery code" }));
    const recovery = await screen.findByLabelText("Recovery code");
    expect(screen.queryByText(/Check that your phone's time is correct/)).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(recovery.getAttribute("aria-invalid")).toBeNull();
    // And back: the app's way is clean too.
    fireEvent.click(screen.getByRole("button", { name: "Use the authenticator app" }));
    expect((await screen.findByLabelText("Verification code")).getAttribute("aria-invalid")).toBeNull();

    // "Change account" goes back to the sign-in.
    fireEvent.click(screen.getByRole("button", { name: "Change account" }));
    expect(await screen.findByLabelText("Password")).toBeTruthy();
  });
});

describe("too many wrong codes from this address", () => {
  it.each([["540", "Wait 9 minutes"], ["61", "Wait 2 minutes"], ["60", "Wait one minute and"], ["1", "Wait one minute and"], [null, "Wait one minute and"]])("says how long to wait (Retry-After %s)", async (seconds, words) => {
    server({
      "/auth/password": () => json({ next: "second-factor", pending: "p1", methods: ["totp"] }),
      "/auth/second-factor": () => new Response(JSON.stringify({ error: { code: "rate_limited", message: "x", details: { reason: "held" } } }), { status: 429, headers: seconds ? { "retry-after": seconds } : {} }),
    });
    signIn();
    await passwordSignIn();
    fireEvent.change(await screen.findByLabelText("Verification code"), { target: { value: "123456" } });
    fireEvent.click(screen.getByRole("button", { name: "Verify and sign in" }));
    expect((await screen.findByRole("alert")).textContent).toContain(words);
  });
});

describe("a password for more than one organization", () => {
  it.each([
    ["to choose", { organizations: [{ id: "ten_1", name: "Northwind" }, { id: "ten_2", name: "Fabrikam" }] }, () => screen.getByRole("radio", { name: "Northwind" })],
    ["to write", {}, () => screen.getByLabelText("Organization id")],
  ])("puts the focus on the organization %s, however late it is drawn", async (_, details, field) => {
    server({ "/auth/password": () => refused(409, "tenant_required", details) });
    // The next frame comes before the choice: nothing to focus yet.
    vi.stubGlobal("requestAnimationFrame", () => 0);
    signIn();
    await passwordSignIn();
    await screen.findByText(/work in more than one organization/);
    // An effect moves it there, after the choice is drawn.
    await waitFor(() => expect(document.activeElement).toBe(field()));
  });
});

describe("a passkey", () => {
  /** A browser with passkeys, its prompt answered by `prompt`. */
  const browser = (prompt: () => Promise<unknown>) => {
    vi.stubGlobal("isSecureContext", true);
    vi.stubGlobal("PublicKeyCredential", class {});
    return vi.mocked(startAuthentication).mockReset().mockImplementation(prompt as never);
  };
  const refusedPrompt = (name: string) => () => Promise.reject(Object.assign(new Error("x"), { name }));
  const codeStep = async (methods: string[], answers: Record<string, Answer> = {}) => {
    const calls = server({
      "/auth/password": () => json({ next: "second-factor", pending: "p1", methods }),
      "/auth/passkey/options": () => json({ challenge: "c1", allowCredentials: [{ id: "k1", type: "public-key" }] }),
      ...answers,
    });
    signIn();
    await passwordSignIn();
    await screen.findByRole("heading", { name: "Two-step verification" });
    return calls;
  };
  const button = (name: string) => screen.queryByRole("button", { name });

  it("is the first way for an account without an authenticator app, with the focus, and signs in", async () => {
    const prompt = browser(() => Promise.resolve({ id: "k1", response: {} }));
    const calls = await codeStep(["passkey", "recovery"], { "/auth/passkey": () => json({ next: "done", token: "t1", recoveryCodes: ["AAAA-BBBB-CCCC"] }) });
    expect(screen.getByText("Confirm with your passkey to finish signing in.")).toBeTruthy();
    expect([screen.queryByLabelText("Recovery code"), screen.queryByLabelText("Verification code")]).toEqual([null, null]);
    expect(document.activeElement).toBe(button("Use a passkey"));
    fireEvent.click(button("Use a passkey")!);
    // The answer goes on as after a code (here, recovery codes to save).
    await screen.findByText("AAAA-BBBB-CCCC");
    expect(prompt.mock.calls[0]![0].optionsJSON).toMatchObject({ challenge: "c1" });
    expect(calls.filter((c) => c.path.startsWith("/auth/passkey"))).toEqual([
      { path: "/auth/passkey/options", body: { pending: "p1" } },
      { path: "/auth/passkey", body: { pending: "p1", response: { id: "k1", response: {} } } },
    ]);
  });

  it("stands under the authenticator app's code, and leaves room for a recovery code", async () => {
    browser(() => new Promise(() => undefined));
    await codeStep(["totp", "passkey", "recovery"]);
    expect(document.activeElement).toBe(screen.getByLabelText("Verification code"));
    expect([button("Use a passkey"), button("Use a recovery code")].map(Boolean)).toEqual([true, true]);
    fireEvent.click(button("Use a recovery code")!);
    expect(await screen.findByLabelText("Recovery code")).toBeTruthy();
    expect(button("Use a passkey")).not.toBeNull();
  });

  it.each([
    ["in a browser without passkeys", ["passkey", "recovery"], () => undefined],
    ["for an account without one", ["totp", "recovery"], () => browser(() => Promise.resolve({}))],
  ])("is not offered %s", async (_, methods, ready) => {
    ready();
    await codeStep(methods);
    expect(button("Use a passkey")).toBeNull();
    expect(screen.getByLabelText(methods.includes("totp") ? "Verification code" : "Recovery code")).toBeTruthy();
  });

  it.each([
    ["closed by the person", refusedPrompt("NotAllowedError"), undefined, "The passkey was not used. Try again, or use another way."],
    ["not accepted", () => Promise.resolve({}), () => refused(401, "code_wrong", { left: 3 }), "The passkey was not accepted. Try again, or use another way."],
    ["not accepted, one try left", () => Promise.resolve({}), () => refused(401, "code_wrong", { left: 1 }), "Last try: if the next code is wrong too, you will have to start the sign-in again.The passkey was not accepted. Try again, or use another way."],
  ])("%s: says so, marks no field, and has the focus again", async (_, prompt, answer, words) => {
    browser(prompt);
    await codeStep(["totp", "passkey"], answer ? { "/auth/passkey": answer } : {});
    fireEvent.click(button("Use a passkey")!);
    expect((await screen.findByRole("alert")).textContent).toBe(words);
    expect(screen.getByLabelText("Verification code").getAttribute("aria-invalid")).toBeNull();
    await waitFor(() => expect(document.activeElement).toBe(button("Use a passkey")));
  });

  it("leaves with the browser's prompt when a recovery code is chosen instead, before it comes and while it is open", async () => {
    const options = later();
    let closed!: (e: Error) => void;
    const prompt = browser(() => new Promise((_, no) => (closed = no)));
    const cancel = vi.mocked(WebAuthnAbortService.cancelCeremony).mockReset().mockImplementation(() => closed(Object.assign(new Error("x"), { name: "AbortError" })));
    await codeStep(["passkey", "recovery"], { "/auth/passkey/options": () => options.answer });
    // Before the prompt: it does not come afterwards.
    fireEvent.click(button("Use a passkey")!);
    fireEvent.click(button("Use a recovery code")!);
    const recovery = await screen.findByLabelText("Recovery code");
    options.send(json({ challenge: "c1" }));
    await waitFor(() => expect(button("Use a passkey")).toHaveProperty("disabled", false));
    expect(prompt).not.toHaveBeenCalled();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(document.activeElement).toBe(recovery);
    // While it is open: it is closed with the step.
    fireEvent.click(button("Use a passkey")!);
    await waitFor(() => expect(prompt).toHaveBeenCalledTimes(1));
    fireEvent.click(button("Change account")!);
    expect(await screen.findByLabelText("E-mail")).toBeTruthy();
    expect(cancel).toHaveBeenCalledTimes(1);
  });
});

describe("a sign-in that is over", () => {
  const TOTP = { secret: "ABCD EFGH IJKL MNOP", uri: "otpauth://totp/x", qrSvg: "data:image/svg+xml;base64,PHN2Zy8+" };
  /** The step keeps its message and offers one thing: the way back, focused, to the sign-in with the address in it. */
  const onlyWayBack = async (words: RegExp) => {
    expect((await screen.findByRole("alert")).textContent).toMatch(words);
    const buttons = [...document.querySelectorAll<HTMLElement>(".signin-card button")];
    expect(buttons.map((b) => b.textContent)).toEqual(["Back to sign-in"]);
    expect(document.activeElement).toBe(buttons[0]);
    for (const field of document.querySelectorAll<HTMLInputElement>(".signin-card input")) expect(field.disabled).toBe(true);
    fireEvent.click(buttons[0]!);
    expect(((await screen.findByLabelText("E-mail")) as HTMLInputElement).value).toBe("sam@example.com");
    expect(screen.queryByRole("alert")).toBeNull();
  };

  it("after too many wrong codes, which the last try says first", async () => {
    let tries = 0;
    server({
      "/auth/password": () => json({ next: "second-factor", pending: "p1", methods: ["totp", "recovery"] }),
      "/auth/second-factor": () => (tries++ ? refused(410, "too_many_codes") : refused(401, "code_wrong", { left: 1 })),
    });
    signIn();
    await passwordSignIn();
    const code = await screen.findByLabelText("Verification code");
    fireEvent.change(code, { target: { value: "123456" } });
    fireEvent.click(screen.getByRole("button", { name: "Verify and sign in" }));
    expect((await screen.findByRole("alert")).textContent).toMatch(/^Last try: .*The code is wrong/);
    fireEvent.click(screen.getByRole("button", { name: "Verify and sign in" }));
    await screen.findByText(/Too many wrong codes/);
    expect(screen.getByText("sam@example.com")).toBeTruthy();
    await onlyWayBack(/Too many wrong codes. For your safety, sign in again from the start/);
  });

  it("while two-step verification is set up", async () => {
    let expired = true;
    server({
      "/auth/password": () => json({ next: "setup", pending: "p1", postponable: true, dueAt: "2026-12-29T10:00:00Z" }),
      "/auth/setup/totp": () => (expired ? refused(410, "pending_expired") : json(TOTP)),
      "/auth/setup/totp/confirm": () => refused(409, "factor_added"),
    });
    signIn();
    await passwordSignIn();
    fireEvent.click(await screen.findByRole("button", { name: "Authenticator app" }));
    await onlyWayBack(/This sign-in has expired/);

    expired = false;
    fireEvent.change(screen.getByLabelText("Password"), { target: { value: "a quiet bookshelf in the corner" } });
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    fireEvent.click(await screen.findByRole("button", { name: "Authenticator app" }));
    fireEvent.change(await screen.findByLabelText("Enter the 6-digit code it shows"), { target: { value: "123456" } });
    fireEvent.click(screen.getByRole("button", { name: "Confirm" }));
    await onlyWayBack(/two-step verification was set up meanwhile/);
    // The key of a set-up that is over is of no use.
    expect(screen.queryByText(TOTP.secret)).toBeNull();
  });
});

describe("the set-up of two-step verification", () => {
  it("says why it is asked again, what the app does, and until when it can wait", async () => {
    server({ "/auth/password": () => json({ next: "setup", pending: "p1", postponable: true, dueAt: "2026-12-29T10:00:00Z", afterReset: true }) });
    signIn();
    await passwordSignIn();
    expect((await screen.findByText("Your two-step verification was reset: set it up again.")).closest('[role="status"]')).toBeTruthy();
    expect(screen.getByText("An app on your phone that shows a new 6-digit code every 30 seconds.")).toBeTruthy();
    expect(screen.getByRole("button", { name: /^Later \(due by 12\/29\/2026/ })).toBeTruthy();
  });
});

const SESSION = { id: "ses_01ARZ3NDEKTSV4RRFFQ69G5FAV", tenantId: "ten_1", actor: { type: "user", id: "usr_1", role: "owner" } };
/** The sessions the page ended, by the name it gave. */
const endedSessions = () =>
  vi.mocked(fetch).mock.calls.filter(([path]) => path === "/v1/admin/logout").map(([, init]) => new Headers(init?.headers).get("x-m-ai-a-session"));

describe("an answer that comes late", () => {
  const toCodeStep = async (answers: Record<string, Answer>) => {
    server({ "/auth/password": () => json({ next: "second-factor", pending: "p1", methods: ["totp", "recovery"] }), ...answers });
    signIn();
    await passwordSignIn();
    fireEvent.change(await screen.findByLabelText("Verification code"), { target: { value: "123456" } });
    fireEvent.click(screen.getByRole("button", { name: "Verify and sign in" }));
  };

  it("for an app code does not put its error on the recovery code chosen meanwhile", async () => {
    const slow = later();
    await toCodeStep({ "/auth/second-factor": () => slow.answer });
    fireEvent.click(screen.getByRole("button", { name: "Use a recovery code" }));
    const recovery = await screen.findByLabelText("Recovery code");
    slow.send(refused(401, "code_wrong"));
    await waitFor(() => expect(screen.getByRole("button", { name: "Verify and sign in" }).hasAttribute("disabled")).toBe(false));
    expect(screen.queryByText(/Check that your phone's time is correct/)).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(recovery.getAttribute("aria-invalid")).toBeNull();
  });

  it("after Change account goes nowhere: the sign-in stays on the e-mail and password", async () => {
    const slow = later();
    await toCodeStep({ "/auth/second-factor": () => slow.answer });
    fireEvent.click(screen.getByRole("button", { name: "Change account" }));
    await screen.findByLabelText("Password");
    slow.send(json({ next: "setup", pending: "p9", postponable: false, dueAt: null }));
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.queryByRole("heading", { level: 1, name: "Set up two-step verification" })).toBeNull();
    expect(screen.getByLabelText("Password")).toBeTruthy();
  });

  it("with the sign-in done after Change account: its session ends, and the page stays on the e-mail and password", async () => {
    const slow = later();
    await toCodeStep({ "/auth/second-factor": () => slow.answer, "/v1/admin/logout": () => json(undefined, 204) });
    fireEvent.click(screen.getByRole("button", { name: "Change account" }));
    await screen.findByLabelText("Password");
    slow.send(json({ next: "done", session: SESSION }));
    await waitFor(() => expect(endedSessions()).toEqual([SESSION.id]));
    expect(screen.getByLabelText("Password")).toBeTruthy();
  });

  it("with the set-up put off after Back to sign-in: its session ends, and the page stays on the e-mail and password", async () => {
    const slow = later();
    server({
      "/auth/password": () => json({ next: "setup", pending: "p1", postponable: true, dueAt: "2099-01-01T00:00:00.000Z" }),
      "/auth/setup/postpone": () => slow.answer,
      "/v1/admin/logout": () => json(undefined, 204),
    });
    signIn();
    await passwordSignIn();
    fireEvent.click(await screen.findByRole("button", { name: /^Later/ }));
    fireEvent.click(screen.getByRole("button", { name: "Back to sign-in" }));
    await screen.findByLabelText("Password");
    slow.send(json({ next: "done", session: SESSION }));
    await waitFor(() => expect(endedSessions()).toEqual([SESSION.id]));
    expect(screen.getByLabelText("Password")).toBeTruthy();
  });

  it("with the sign-in done once the page went on by itself ends no session: the browser's may be another tab's", async () => {
    const slow = later();
    await toCodeStep({ "/auth/second-factor": () => slow.answer });
    cleanup();
    slow.send(json({ next: "done", session: SESSION }));
    await new Promise((r) => setTimeout(r, 50));
    expect(endedSessions()).toEqual([]);
  });

  it("that accepts the app code still goes on after switching to a recovery code: the same sign-in, now done", async () => {
    const slow = later();
    await toCodeStep({ "/auth/second-factor": () => slow.answer });
    fireEvent.click(screen.getByRole("button", { name: "Use a recovery code" }));
    await screen.findByLabelText("Recovery code");
    slow.send(json({ next: "setup", pending: "p2", postponable: false, dueAt: null }));
    expect(await screen.findByRole("heading", { level: 1, name: "Set up two-step verification" })).toBeTruthy();
  });

  const LINK = { purpose: "reset", email: "sam@example.com", organisation: null, minPasswordLength: 12 };
  const TOTP = { secret: "ABCD EFGH IJKL MNOP", uri: "otpauth://totp/x", qrSvg: "data:image/svg+xml;base64,PHN2Zy8+" };
  const CODES = { next: "done", session: SESSION, recoveryCodes: ["AAAA-BBBB-CCCC"] };
  const press = async (name: string | RegExp) => void fireEvent.click(await screen.findByRole("button", { name }));
  const setUp = { "/auth/password": () => json({ next: "setup", pending: "p1", postponable: true, dueAt: "2099-01-01T00:00:00.000Z" }) };
  const newPassword = async () => {
    for (const field of ["New password", "Repeat the password"]) fireEvent.change(await screen.findByLabelText(field), { target: { value: "a long walk by the quiet river" } });
    await press("Save the password");
  };
  const sendLink = async () => {
    fireEvent.change(await screen.findByLabelText("E-mail"), { target: { value: "sam@example.com" } });
    await press("Send the link");
  };
  /** Every request of a sign-in: the way to it, the way out while it waits, its answer, and whether that holds a session. */
  const CALLS: [what: string, path: string, answers: Record<string, Answer>, send: () => Promise<void>, out: string, answer: unknown, session: boolean][] = [
    ["the password", "/auth/password", {}, () => passwordSignIn(), "Forgot password?", { next: "done", session: SESSION }, true],
    [
      "an admin key",
      "/auth/console-session/key",
      {},
      async () => {
        fireEvent.change(await screen.findByLabelText("Admin key"), { target: { value: "a key" } });
        fireEvent.submit(screen.getByLabelText("Admin key").closest("form")!);
      },
      "Forgot password?",
      { session: SESSION },
      true,
    ],
    [
      "a code",
      "/auth/second-factor",
      { "/auth/password": () => json({ next: "second-factor", pending: "p1", methods: ["totp"] }) },
      async () => {
        await passwordSignIn();
        fireEvent.change(await screen.findByLabelText("Verification code"), { target: { value: "123456" } });
        await press("Verify and sign in");
      },
      "Change account",
      { next: "done", session: SESSION },
      true,
    ],
    [
      "a passkey",
      "/auth/passkey",
      { "/auth/password": () => json({ next: "second-factor", pending: "p1", methods: ["passkey"] }), "/auth/passkey/options": () => json({ challenge: "c1" }) },
      async () => {
        vi.stubGlobal("isSecureContext", true);
        vi.stubGlobal("PublicKeyCredential", class {});
        vi.mocked(startAuthentication).mockReset().mockResolvedValue({ id: "k1" } as never);
        await passwordSignIn();
        await press("Use a passkey");
      },
      "Change account",
      { next: "done", session: SESSION },
      true,
    ],
    ["the set-up put off", "/auth/setup/postpone", setUp, async () => (await passwordSignIn(), press(/^Later/)), "Back to sign-in", { next: "done", session: SESSION }, true],
    ["the app's key", "/auth/setup/totp", setUp, async () => (await passwordSignIn(), press("Authenticator app")), "Back to sign-in", TOTP, false],
    [
      "the app's first code",
      "/auth/setup/totp/confirm",
      { ...setUp, "/auth/setup/totp": () => json(TOTP) },
      async () => {
        await passwordSignIn();
        await press("Authenticator app");
        fireEvent.change(await screen.findByLabelText("Enter the 6-digit code it shows"), { target: { value: "123456" } });
        await press("Confirm");
      },
      "Back to sign-in",
      CODES,
      true,
    ],
    [
      "a new password",
      "/auth/password-link",
      { "/auth/password-link/check": () => json(LINK) },
      () => newPassword(),
      "Back to sign-in",
      CODES,
      true,
    ],
    ["the forgotten password", "/auth/forgot-password", {}, async () => (await press("Forgot password?"), await sendLink()), "Back to sign-in", {}, false],
  ];

  it.each(CALLS)("%s, left before its answer: nobody is signed in, nothing of theirs is shown, and an answer that comes all the same ends its session", async (_what, path, answers, send, out, answer, session) => {
    if (path === "/auth/password-link") history.replaceState(null, "", "/console/#/set-password?token=tok_1");
    const slow = later();
    const calls = server({ ...answers, [path]: () => slow.answer, "/v1/admin/logout": () => json(undefined, 204), "/v1/admin/me": () => json({}, 500) });
    signIn();
    await send();
    await waitFor(() => expect(calls.filter((c) => c.path === path)).toHaveLength(1));
    await press(out);
    await waitFor(() => expect(screen.queryByRole("button", { name: out }) === null || out === "Forgot password?").toBe(true));
    const heading = screen.getByRole("heading", { level: 1 }).textContent;
    // Stopped: the browser takes no cookie from it. Asking for an e-mail signs nobody in, and goes on.
    const { signal } = vi.mocked(fetch).mock.calls.find(([p]) => p === path)![1] as RequestInit;
    expect(signal?.aborted ?? false).toBe(path !== "/auth/forgot-password");
    slow.send(json(answer));
    if (session) await waitFor(() => expect(endedSessions()).toEqual([SESSION.id]));
    else await new Promise((r) => setTimeout(r, 50));
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe(heading);
    expect(document.body.textContent).not.toMatch(/AAAA-BBBB-CCCC|ABCD EFGH/);
    expect(calls.filter((c) => c.path === "/v1/admin/me")).toEqual([]);
  });

  it("with the page asking who the new session is, then Change account: nobody goes on, and that session ends", async () => {
    const who = later();
    await toCodeStep({ "/auth/second-factor": () => json({ next: "done", session: SESSION }), "/v1/admin/me": () => who.answer, "/v1/admin/logout": () => json(undefined, 204) });
    await waitFor(() => expect(vi.mocked(fetch).mock.calls.filter(([p]) => p === "/v1/admin/me")).toHaveLength(1));
    fireEvent.click(screen.getByRole("button", { name: "Change account" }));
    await screen.findByLabelText("Password");
    // At once, not when that answer comes: a new tab opens signed out.
    expect(endedSessions()).toEqual([SESSION.id]);
    who.send(json({ tenantId: "ten_1", type: "user", id: "usr_1", role: "owner" }));
    await new Promise((r) => setTimeout(r, 50));
    expect(endedSessions()).toEqual([SESSION.id]);
    expect(sessionId()).toBeNull();
    expect(screen.getByLabelText("Password")).toBeTruthy();
  });

  it("with the page that could not ask who the new session is, then Change account: that session ends", async () => {
    await toCodeStep({ "/auth/second-factor": () => json({ next: "done", session: SESSION }), "/v1/admin/me": () => json({}, 500), "/v1/admin/logout": () => json(undefined, 204) });
    await screen.findByRole("alert");
    expect(endedSessions()).toEqual([]);
    await press("Change account");
    await screen.findByLabelText("Password");
    expect(endedSessions()).toEqual([SESSION.id]);
  });

  const openLink = () => {
    history.replaceState(null, "", "/console/#/set-password?token=tok_2");
    window.dispatchEvent(new HashChangeEvent("hashchange"));
  };
  it.each([
    ["the recovery codes", CODES],
    ["how many recovery codes are left", { next: "done", session: SESSION, recoveryCodesLeft: 3 }],
  ])("another link opened over %s ends the session they came with", async (_what, answer) => {
    await toCodeStep({ "/auth/second-factor": () => json(answer), "/auth/password-link/check": () => json(LINK), "/v1/admin/logout": () => json(undefined, 204) });
    await screen.findByRole("button", { name: "Continue" });
    expect(endedSessions()).toEqual([]);
    openLink();
    await screen.findByLabelText("New password");
    expect(endedSessions()).toEqual([SESSION.id]);
    // And only once; the tab forgets the link too.
    await press("Back to sign-in");
    await screen.findByLabelText("Password");
    expect(endedSessions()).toEqual([SESSION.id]);
  });

  it("the browser's Back over the recovery codes, from a link opened in the tab that asked for it, ends their session", async () => {
    server({ "/auth/password-link/check": () => json(LINK), "/auth/password-link": () => json(CODES), "/v1/admin/logout": () => json(undefined, 204) });
    signIn();
    await press("Forgot password?");
    await screen.findByRole("button", { name: "Send the link" });
    openLink();
    await newPassword();
    await screen.findByRole("button", { name: "Continue" });
    window.dispatchEvent(new PopStateEvent("popstate"));
    await screen.findByLabelText("Password");
    expect(endedSessions()).toEqual([SESSION.id]);
  });

  it("over the recovery codes, a page with 401 in the place of who the session's is says so where the person is: the session is not over", async () => {
    let inFront = true;
    await toCodeStep({ "/auth/second-factor": () => json(CODES), "/v1/admin/me": () => (inFront ? new Response("<h1>Not here</h1>", { status: 401 }) : json({ tenantId: "ten_1", type: "user", id: "usr_1", role: "owner" })) });
    fireEvent.click(await screen.findByRole("checkbox", { name: "I have saved them" }));
    await press("Continue");
    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(screen.queryByLabelText("Password")).toBeNull();
    expect([sessionId(), endedSessions()]).toEqual([null, []]);
    inFront = false;
    await press("Continue");
    await waitFor(() => expect(sessionId()).toBe(SESSION.id));
  });

  it("over the page that says how many recovery codes are left, a session that is over leads back to the sign-in", async () => {
    await toCodeStep({ "/auth/second-factor": () => json({ next: "done", session: SESSION, recoveryCodesLeft: 3 }), "/v1/admin/me": () => refused(401, "session_ended") });
    await press("Continue");
    expect(await screen.findByLabelText("Password")).toBeTruthy();
  });
});

describe("focus", () => {
  it("goes to the heading of the authenticator app's setup, as to every step's", async () => {
    server({
      "/auth/password": () => json({ next: "setup", pending: "p1", postponable: false, dueAt: null }),
      "/auth/setup/totp": () => json({ secret: "ABCD EFGH IJKL MNOP", uri: "otpauth://totp/x", qrSvg: "data:image/svg+xml;base64,PHN2Zy8+" }),
    });
    signIn();
    await passwordSignIn();
    const setUp = await screen.findByRole("button", { name: "Authenticator app" });
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("heading", { level: 1, name: "Set up two-step verification" })));
    setUp.focus();
    fireEvent.click(setUp);
    const heading = await screen.findByRole("heading", { level: 1, name: "Authenticator app" });
    await waitFor(() => expect(document.activeElement).toBe(heading));
  });
});

describe("the first step", () => {
  it("has the admin key folded under the other ways, its line read with its field, and says there when it is refused", async () => {
    const calls = server({ "/auth/console-session/key": () => refused(401, "invalid_key") });
    signIn();
    const key = await screen.findByLabelText("Admin key");
    const fold = key.closest("details")!;
    expect(fold.open).toBe(false);
    expect(described(key)).toEqual(["Your administrator gives you the key. It is not kept in this browser."]);
    fold.open = true;
    const calledBefore = calls.length;
    fireEvent.click(screen.getByRole("button", { name: "Sign in with key" }));
    expect((await screen.findByText("Enter the admin key.")).closest("details")).toBe(fold);
    expect(document.activeElement).toBe(key);
    expect(calls).toHaveLength(calledBefore);
    fireEvent.change(key, { target: { value: "ga_admin_wrong" } });
    fireEvent.click(screen.getByRole("button", { name: "Sign in with key" }));
    const alert = await screen.findByText("This key is wrong or has been revoked. Check it, or ask your administrator for a new one.");
    expect(fold.contains(alert)).toBe(true);
    // Between the field and the button, as in the classic console.
    expect(alert.compareDocumentPosition(key) & Node.DOCUMENT_POSITION_PRECEDING).toBeTruthy();
    expect(alert.compareDocumentPosition(screen.getByRole("button", { name: "Sign in with key" })) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(fold.open).toBe(true);
    await waitFor(() => expect(document.activeElement).toBe(key));
    expect(calls.filter((c) => c.path === "/auth/password")).toEqual([]);
    expect(calls.find((c) => c.path === "/auth/console-session/key")?.body).toEqual({ key: "ga_admin_wrong" });
  });

  it("does not call an admin key wrong when a page with 401 came in the place of the server's answer", async () => {
    server({ "/auth/console-session/key": () => new Response("<h1>Not here</h1>", { status: 401 }) });
    signIn();
    const key = await screen.findByLabelText("Admin key");
    key.closest("details")!.open = true;
    fireEvent.change(key, { target: { value: "ga_admin_right" } });
    fireEvent.click(screen.getByRole("button", { name: "Sign in with key" }));
    expect((await screen.findByRole("alert")).textContent).not.toMatch(/wrong or has been revoked/);
  });

  it("offers the organizations one password opens, to choose by name", async () => {
    let first = true;
    const calls = server({
      "/auth/password": () => {
        if (!first) return json({ next: "second-factor", pending: "p1", methods: ["totp"] });
        first = false;
        return json({ error: { code: "x", message: "x", details: { reason: "tenant_required", organizations: [{ id: "ten_1", name: "Example" }, { id: "ten_2", name: "Example Two" }] } } }, 409);
      },
    });
    signIn();
    await passwordSignIn();
    const two = await screen.findByRole("radio", { name: "Example Two" });
    expect(screen.queryByRole("alert")).toBeNull();
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("radio", { name: "Example" })));
    fireEvent.click(two);
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    await screen.findByLabelText("Verification code");
    expect(calls.filter((c) => c.path === "/auth/password").map((c) => c.body.tenant)).toEqual([undefined, "ten_2"]);
  });

  it("asks an older server's organization once, with the field's own line, and goes to that field", async () => {
    server({ "/auth/password": () => refused(400, "tenant_required") });
    signIn();
    await passwordSignIn();
    const org = await screen.findByLabelText("Organization id");
    expect(described(org)).toEqual(["Ask your administrator."]);
    expect(screen.getByText("This e-mail and password work in more than one organization: enter the organization id.")).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
    await waitFor(() => expect(document.activeElement).toBe(org));
  });

  it("has the address again after Back to sign-in, and none after Change account", async () => {
    server({ "/auth/password": () => json({ next: "second-factor", pending: "p1", methods: ["totp"] }) });
    signIn();
    await passwordSignIn();
    await screen.findByLabelText("Verification code");
    fireEvent.click(screen.getByRole("button", { name: "Back to sign-in" }));
    expect(((await screen.findByLabelText("E-mail")) as HTMLInputElement).value).toBe("sam@example.com");
    fireEvent.change(screen.getByLabelText("Password"), { target: { value: "a quiet bookshelf in the corner" } });
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    await screen.findByLabelText("Verification code");
    fireEvent.click(screen.getByRole("button", { name: "Change account" }));
    expect(((await screen.findByLabelText("E-mail")) as HTMLInputElement).value).toBe("");
  });
});

describe("forgot password", () => {
  it("asks for a link that opens this console", async () => {
    const calls = server({ "/auth/forgot-password": () => json(undefined, 202) });
    signIn();
    fireEvent.click(await screen.findByRole("button", { name: "Forgot password?" }));
    fireEvent.change(await screen.findByLabelText("E-mail"), { target: { value: "sam@example.com" } });
    fireEvent.click(screen.getByRole("button", { name: "Send the link" }));
    await screen.findByText("Check your e-mail");
    expect(calls.find((c) => c.path === "/auth/forgot-password")?.body).toEqual({ email: "sam@example.com", console: "new" });
  });
});

describe("a set-password link", () => {
  const LINK = { email: "sam@example.com", organisation: "Example", purpose: "reset", expiresAt: "2026-12-21T18:00:00Z", sharedInstallation: false };

  it("opens its own step, takes the token out of the address bar, and goes on to the code step for that account", async () => {
    history.replaceState(null, "", "/console/#/set-password?token=tok_1");
    const calls = server({
      "/auth/password-link/check": () => json(LINK),
      "/auth/password-link": () => json({ next: "second-factor", pending: "p2", methods: ["totp"] }),
    });
    signIn();
    expect(location.hash).toBe("");
    const heading = await screen.findByRole("heading", { level: 1, name: "Choose a new password" });
    expect(heading).toBeTruthy();
    // One organization: the page does not name it.
    expect(screen.getByText(/For the account/).textContent).toBe("For the account sam@example.com.");
    // On arrival, focus is in the new password's field.
    expect(document.activeElement).toBe(screen.getByLabelText("New password"));
    const pw = "a long walk by the quiet river";
    fireEvent.change(screen.getByLabelText("New password"), { target: { value: pw } });
    fireEvent.change(screen.getByLabelText("Repeat the password"), { target: { value: pw } });
    fireEvent.click(screen.getByRole("button", { name: "Save the password" }));
    expect(await screen.findByLabelText("Verification code")).toBeTruthy();
    expect(screen.getByText("sam@example.com")).toBeTruthy();
    expect(calls.find((c) => c.path === "/auth/password-link")?.body).toEqual({ token: "tok_1", password: pw });
    expect(sessionStorage.length).toBe(0);
  });

  it("works where the browser refuses storage: the token stays in the page's memory", async () => {
    history.replaceState(null, "", "/console/#/set-password?token=tok_mem");
    // As a browser that blocks site data: reading sessionStorage itself throws.
    vi.spyOn(window, "sessionStorage", "get").mockImplementation(() => {
      throw new DOMException("The operation is insecure.", "SecurityError");
    });
    expect(() => sessionStorage.setItem("x", "y")).toThrow();
    const calls = server({ "/auth/password-link/check": () => json(LINK) });
    signIn();
    expect(await screen.findByRole("heading", { level: 1, name: "Choose a new password" })).toBeTruthy();
    expect(location.hash).toBe("");
    expect(calls.find((c) => c.path === "/auth/password-link/check")?.body).toEqual({ token: "tok_mem" });
    // Left: the page's memory forgets it too.
    fireEvent.click(screen.getByRole("button", { name: "Back to sign-in" }));
    expect(await screen.findByLabelText("Password")).toBeTruthy();
  });

  it("left while the new password is saved: the session it makes ends, and the page stays on the sign-in", async () => {
    history.replaceState(null, "", "/console/#/set-password?token=tok_left");
    const slow = later();
    server({ "/auth/password-link/check": () => json(LINK), "/auth/password-link": () => slow.answer, "/v1/admin/logout": () => json(undefined, 204) });
    signIn();
    await screen.findByRole("heading", { level: 1, name: "Choose a new password" });
    const pw = "a long walk by the quiet river";
    fireEvent.change(screen.getByLabelText("New password"), { target: { value: pw } });
    fireEvent.change(screen.getByLabelText("Repeat the password"), { target: { value: pw } });
    fireEvent.click(screen.getByRole("button", { name: "Save the password" }));
    fireEvent.click(screen.getByRole("button", { name: "Back to sign-in" }));
    await screen.findByLabelText("Password");
    slow.send(json({ next: "done", session: SESSION }));
    await waitFor(() => expect(endedSessions()).toEqual([SESSION.id]));
    expect(screen.getByLabelText("Password")).toBeTruthy();
  });

  it("a new link pasted in the tab after a refused one starts clean", async () => {
    history.replaceState(null, "", "/console/#/set-password?token=tok_a");
    server({
      "/auth/password-link/check": () => json(LINK),
      "/auth/password-link": () => refused(410, "link_invalid"),
    });
    signIn();
    await screen.findByRole("heading", { level: 1, name: "Choose a new password" });
    const pw = "a long walk by the quiet river";
    fireEvent.change(screen.getByLabelText("New password"), { target: { value: pw } });
    fireEvent.change(screen.getByLabelText("Repeat the password"), { target: { value: pw } });
    fireEvent.click(screen.getByRole("button", { name: "Save the password" }));
    await screen.findByRole("heading", { level: 1, name: "This link no longer works" });
    // The newer link from the e-mail, pasted in the same tab: only the fragment changes.
    history.replaceState(null, "", "/console/#/set-password?token=tok_b");
    dispatchEvent(new HashChangeEvent("hashchange"));
    expect(await screen.findByRole("heading", { level: 1, name: "Choose a new password" })).toBeTruthy();
    expect(screen.queryByRole("heading", { level: 1, name: "This link no longer works" })).toBeNull();
  });

  it("says when the link no longer works, with a new one through Forgot password?", async () => {
    history.replaceState(null, "", "/console/#/set-password?token=tok_old");
    server({ "/auth/password-link/check": () => refused(410, "link_invalid") });
    signIn();
    await screen.findByRole("heading", { level: 1, name: "This link no longer works" });
    fireEvent.click(screen.getByRole("button", { name: "Ask for a new link" }));
    expect(await screen.findByRole("heading", { level: 1, name: "Forgot password?" })).toBeTruthy();
    expect(sessionStorage.length).toBe(0);
  });

  it("names the rule a refused password breaks and puts focus back in the field", async () => {
    history.replaceState(null, "", "/console/#/set-password?token=tok_2");
    server({
      "/auth/password-link/check": () => json({ ...LINK, sharedInstallation: true }),
      "/auth/password-link": () => json({ error: { code: "bad_request", message: "x", details: { reason: "password_rule", rule: "common" } } }, 400),
    });
    signIn();
    await screen.findByText("Example");
    const pw = "password password password";
    fireEvent.change(screen.getByLabelText("New password"), { target: { value: pw } });
    fireEvent.change(screen.getByLabelText("Repeat the password"), { target: { value: pw } });
    fireEvent.click(screen.getByRole("button", { name: "Save the password" }));
    expect(await screen.findByText("This password is too common: choose another one.")).toBeTruthy();
    await waitFor(() => expect(document.activeElement).toBe(screen.getByLabelText("New password")));
  });
});

describe("the page around the steps", () => {
  const MASCOT = "/immagini/mascotte.png";
  const look = (page: Partial<NonNullable<SignInLook["page"]>>, over: Partial<SignInLook> = {}): SignInLook => ({
    name: null, subtitle: null, logo: null, logoUrl: null, accentColor: null, supportContact: null, language: "en", page, ...over,
  });
  const show = (brand: SignInLook) =>
    render(
      <I18nProvider initial="en" catalogs={CATALOGS}>
        <ThemeProvider>
          <QueryClientProvider client={new QueryClient()}>
            <SignInPreview value={{ brand }}>
              <AuthLayout title="Sign in">
                <p>form</p>
              </AuthLayout>
            </SignInPreview>
          </QueryClientProvider>
        </ThemeProvider>
      </I18nProvider>,
    );

  it("says what the console is once: as a line under the installation's mark, else in the organisation's mark", () => {
    show(look({ logo: "/immagini/marchio.png", logoName: "Example", mascot: MASCOT }));
    expect(screen.getAllByText("Admin console")).toHaveLength(1);
    cleanup();
    show(look({}, { name: "Example", subtitle: "Digital services" }));
    expect(screen.getAllByText("Digital services")).toHaveLength(1);
    expect(screen.queryByText("Admin console")).toBeNull();
  });

  it("shows the mascot still: no greeting beside it, no label pill, no picture over the heading", () => {
    show(look({ logo: "/immagini/marchio.png", logoName: "Example", mascot: MASCOT }));
    expect(document.querySelector(`img[src="${MASCOT}"]`)).toBeTruthy();
    for (const text of ["Welcome!", "Welcome back!", "One more step"]) expect(screen.queryByText(text)).toBeNull();
    expect(document.querySelector('[data-slot="badge"]')).toBeNull();
    expect(document.querySelector('[data-slot="icon-tile"]')).toBeNull();
  });

  it("puts the installation's background in the panel beside the form, with or without a picture, never on the page", () => {
    const BACK = "/immagini/sfondo.png";
    const page = () => document.querySelector(".signin-page")!;
    show(look({ background: BACK, mascot: MASCOT }));
    expect(page().querySelector(".signin-panel img")?.getAttribute("src")).toBe(MASCOT);
    expect((page() as HTMLElement).style.getPropertyValue("--signin-background")).toContain(BACK);
    expect([...page().classList].filter((c) => c.includes("bg-"))).toEqual([]);
    cleanup();
    show(look({ background: BACK }));
    expect(page().querySelector(".signin-panel")).toBeTruthy();
    cleanup();
    // Neither: no empty panel.
    show(look({}));
    expect(page().querySelector(".signin-panel")).toBeNull();
    expect(page().hasAttribute("data-panel")).toBe(false);
  });

  it("goes without a picture that does not load: its background stays, or the panel goes", () => {
    show(look({ background: "/immagini/sfondo.png", mascot: MASCOT }));
    fireEvent.error(document.querySelector(".signin-panel img")!);
    expect(document.querySelector(".signin-panel")).toBeTruthy();
    expect(document.querySelector(".signin-panel img")).toBeNull();
    cleanup();
    show(look({ mascot: MASCOT }));
    fireEvent.error(document.querySelector(".signin-panel img")!);
    expect(document.querySelector(".signin-panel")).toBeNull();
  });
});
