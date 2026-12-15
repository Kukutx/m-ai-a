// @vitest-environment happy-dom
// The sign-in pieces that carry the most behaviour: the code field, the recovery codes shown once, the session
// module's headers, and where the support contact links.
import { act, fireEvent, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, describe, expect, it, vi } from "vitest";
import { I18nProvider } from "@m-ai-a/ui/i18n";
import { CATALOGS } from "../src/i18n";
import { ThemeProvider } from "../src/prefs";
import { CONSOLE_HEADER, api, bridgeSignIn, bridgeSignOut } from "../src/session/api";
import { CodeField } from "../src/signin/CodeField";
import { RecoveryCodesView } from "../src/signin/RecoveryCodes";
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
  bridgeSignOut();
});

describe("code field", () => {
  it("sends six digits by itself, from a paste with spaces too, and only once", () => {
    const onSubmit = vi.fn();
    wrap(<CodeField kind="totp" busy={false} error={null} onSubmit={onSubmit} submitLabel="Verify" />);
    const input = screen.getByLabelText("Code from your authenticator app");
    expect(input.getAttribute("autocomplete")).toBe("one-time-code");
    expect(input.getAttribute("inputmode")).toBe("numeric");
    fireEvent.change(input, { target: { value: "123 45" } });
    expect(onSubmit).not.toHaveBeenCalled();
    expect((screen.getByRole("button", { name: "Verify" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(input, { target: { value: "123 456" } });
    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(onSubmit).toHaveBeenCalledWith("123456");
  });

  it("takes a recovery code as typed, with its dashes, on Verify", () => {
    const onSubmit = vi.fn();
    wrap(<CodeField kind="recovery" busy={false} error={null} onSubmit={onSubmit} submitLabel="Verify" />);
    const input = screen.getByLabelText("Recovery code");
    fireEvent.change(input, { target: { value: "abcd-efgh-ijk" } });
    expect((screen.getByRole("button", { name: "Verify" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(input, { target: { value: " abcd-efgh-ijkl " } });
    fireEvent.click(screen.getByRole("button", { name: "Verify" }));
    expect(onSubmit).toHaveBeenCalledWith("abcd-efgh-ijkl");
  });

  it("names the error and marks the field", () => {
    wrap(<CodeField kind="totp" busy={false} error="The code is wrong." onSubmit={() => {}} submitLabel="Verify" />);
    expect(screen.getByLabelText("Code from your authenticator app").getAttribute("aria-invalid")).toBe("true");
    expect(screen.getByRole("alert").textContent).toContain("The code is wrong.");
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

describe("session module", () => {
  it("sends the console header on every call and the bridge credential only to /v1", async () => {
    const fetch = vi.fn((_url: string, _init: RequestInit) => Promise.resolve(new Response("{}", { status: 200, headers: { "content-type": "application/json" } })));
    vi.stubGlobal("fetch", fetch);
    bridgeSignIn("ga_cs_test");
    await api("/auth/methods");
    await api("/v1/admin/me");
    const [auth, admin] = fetch.mock.calls.map((c) => c[1].headers as Record<string, string>);
    expect(auth![CONSOLE_HEADER]).toBe("1");
    expect(auth!.Authorization).toBeUndefined();
    expect(admin![CONSOLE_HEADER]).toBe("1");
    expect(admin!.Authorization).toBe("Bearer ga_cs_test");
    expect(fetch.mock.calls.every((c) => c[1].credentials === "same-origin" && c[1].cache === "no-store")).toBe(true);
  });

  it("keeps nothing in storage", async () => {
    vi.stubGlobal("fetch", vi.fn(() => Promise.resolve(new Response("{}", { status: 200 }))));
    bridgeSignIn("ga_cs_secret_value");
    await api("/v1/admin/me");
    const stored = [...Object.keys(localStorage).map((k) => localStorage.getItem(k)), ...Object.keys(sessionStorage).map((k) => sessionStorage.getItem(k))].join();
    expect(stored).not.toContain("ga_cs_secret_value");
    expect(document.cookie).not.toContain("ga_cs_secret_value");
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
