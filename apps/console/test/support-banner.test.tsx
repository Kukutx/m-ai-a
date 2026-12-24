// @vitest-environment happy-dom
// The line over a customer's console during support access (src/platform/SupportBanner.tsx): its end is read again when the
// operator comes back to the tab, since more time is asked for, and approved, in other ones. The console's own default asks
// nothing then (main.tsx).
import { act, cleanup, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, expect, it, vi } from "vitest";
import { I18nProvider } from "@m-ai-a/ui/i18n";
import { CATALOGS } from "../src/i18n";

const api = vi.hoisted(() => vi.fn());
vi.mock("../src/session/api", async (original) => ({ ...(await original<typeof import("../src/session/api")>()), api }));
vi.mock("../src/session/session", () => ({
  useSession: () => ({ state: { status: "signed-in", me: { tenantId: "t1", type: "support", id: "u1" } }, signOut: async () => {} }),
  useSessionIfAny: () => null,
  useQueryKey: () => (...parts: unknown[]) => ["t1", ...parts],
}));
const { SupportBanner } = await import("../src/platform/SupportBanner");

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const time = (iso: string) => new Date(iso).toLocaleTimeString("en", { hour: "2-digit", minute: "2-digit" });
const comeBack = () => act(async () => void document.dispatchEvent(new Event("visibilitychange", { bubbles: true })));

it("says the new end when the operator comes back after more time was approved, asking at most once a minute", async () => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-20T10:00:00Z") });
  let expiresAt = "2026-12-20T12:10:00Z";
  api.mockImplementation(async () => ({ grantId: "spg_1", scope: "write", sites: null, operator: { id: "u1", name: "Ada" }, provider: "Example provider", tenantName: "Example town", expiresAt }));
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } } });
  render(
    <I18nProvider initial="en" catalogs={CATALOGS}>
      <QueryClientProvider client={client}>
        <SupportBanner />
      </QueryClientProvider>
    </I18nProvider>,
  );
  const line = await screen.findByText(/You act as Ada/);
  expect(line.textContent).toContain(time(expiresAt));
  expiresAt = "2026-12-20T14:25:00Z";
  await comeBack();
  expect(api).toHaveBeenCalledTimes(1);
  vi.setSystemTime(new Date("2026-12-20T10:01:01Z"));
  await comeBack();
  await vi.waitFor(() => expect(screen.getByText(/You act as Ada/).textContent).toContain(time(expiresAt)));
  expect(api).toHaveBeenCalledTimes(2);
});
