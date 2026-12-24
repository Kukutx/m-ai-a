// @vitest-environment happy-dom
// Every dialog of the provider console that asks for the authenticator app's code answers a refusal the same way, in
// Italian and in English: a wrong or an already used code is said at the field, brought into view, with the focus in it
// for the next one; only a missing right speaks of the role; a code used in this page is refused without asking.
import * as React from "react";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { RouterProvider, createMemoryHistory, createRootRoute, createRouter } from "@tanstack/react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Recovery } from "@m-ai-a/protocol";
import { I18nProvider } from "@m-ai-a/ui/i18n";
import { CATALOGS } from "../src/i18n";
import type { Customer } from "../src/platform/health";

const api = vi.hoisted(() => vi.fn());
vi.mock("../src/session/api", async (original) => ({ ...(await original<typeof import("../src/session/api")>()), api }));
vi.mock("../src/session/session", () => ({
  useSession: () => ({ state: { status: "signed-in", me: { tenantId: "t0", type: "user", id: "op1" } }, can: () => true }),
  useQueryKey: () => (...parts: unknown[]) => ["t0", "op1", ...parts],
}));
vi.mock("../src/platform/platformSession", () => ({ usePlatformCan: () => () => true }));
const { ApiError } = await import("../src/session/api");
const { ApproveRecoveryDialog, DeleteDialog, StartRecoveryDialog, SuspendDialog } = await import("../src/platform/lifecycle");
const { EnterDialog, ManagementDialog } = await import("../src/platform/management");
const { codeUsed, forgetUsedCodes } = await import("../src/shell/codes");

const NOW = "2026-12-01T09:00:00.000Z";
const customer = (over: Partial<Customer> = {}): Customer => ({
  id: "ten_1", name: "Example Org", externalId: null, status: "active", metadata: {}, createdAt: NOW, updatedAt: NOW, suspendedAt: null,
  usage: { conversations: 0, inputTokens: 0, outputTokens: 0 }, suspensionReason: null, deletion: null, dailyTokenCeiling: null, management: "status_only", ...over,
});
const recovery = { id: "rec_1", email: "new.owner@example.org", writtenRequest: "Prot. 12" } as Recovery;

const at = (id: string) => document.getElementById(id) as HTMLInputElement;
const type = (id: string, value: string) => fireEvent.change(at(id), { target: { value } });

/** Each dialog: its code field, and what else it needs before it can be sent. */
const DIALOGS: { name: string; code: string; dialog: (onClose: () => void) => React.ReactNode; fill?: () => void }[] = [
  { name: "changing the management", code: "management-code", dialog: (onClose) => <ManagementDialog customer={customer()} onClose={onClose} />, fill: () => fireEvent.click(at("management-managed")) },
  { name: "entering a customer's console", code: "enter-code", dialog: (onClose) => <EnterDialog customer={customer({ management: "managed" })} onClose={onClose} /> },
  { name: "suspending", code: "suspend-code", dialog: (onClose) => <SuspendDialog customer={customer()} onClose={onClose} /> },
  {
    name: "scheduling a deletion",
    code: "delete-code",
    dialog: (onClose) => <DeleteDialog customer={customer({ status: "suspended", suspendedAt: NOW })} onClose={onClose} />,
    fill: () => {
      type("delete-name", "Example Org");
      type("delete-reason", "Contract ended");
    },
  },
  {
    name: "starting a recovery",
    code: "recovery-code",
    dialog: (onClose) => <StartRecoveryDialog customer={customer()} onClose={onClose} />,
    fill: () => {
      type("recovery-email", "owner@example.org");
      type("recovery-reason", "No owner can sign in");
      type("recovery-ticket", "T-1");
    },
  },
  { name: "approving a recovery", code: "approve-code", dialog: (onClose) => <ApproveRecoveryDialog recovery={recovery} onClose={onClose} /> },
];

const WORDS = {
  en: {
    wrong: "The code is wrong. Check that your phone's time is correct.",
    used: "This code was already used. Wait for the next code (at most 30 seconds).",
    limit: "Too many codes in a short time. Wait a few minutes and try again.",
    role: "Your role (Viewer) does not allow this. Ask an administrator.",
    ofRole: /role/i,
  },
  it: {
    wrong: "Il codice è errato. Controlla che l'ora del telefono sia giusta.",
    used: "Questo codice è già stato usato. Attendi il codice successivo (al massimo 30 secondi).",
    limit: "Troppi codici in poco tempo. Attendi qualche minuto e riprova.",
    role: "Il tuo ruolo (Visualizzatore) non consente questa operazione. Rivolgiti a un amministratore.",
    ofRole: /ruolo/i,
  },
} as const;

const refused = (cause: string) => new ApiError(403, "forbidden", "step_up", { reason: "step_up", cause, methods: ["totp"] }, "confirm with your current password or a code");
const noRight = () => new ApiError(403, "forbidden", "platform_permission", { reason: "platform_permission", permission: "platform:tenants.write", role: "viewer" }, "your platform role does not allow this");

const scrolled: Element[] = [];
const closed = vi.fn();
beforeEach(() => {
  HTMLElement.prototype.scrollIntoView = function (this: HTMLElement) {
    scrolled.push(this);
  };
  // The tab the enter dialog opens on the click.
  vi.stubGlobal("open", vi.fn(() => ({ closed: false, close: vi.fn(), postMessage: vi.fn() })));
});
afterEach(() => {
  cleanup();
  api.mockReset();
  closed.mockReset();
  forgetUsedCodes();
  scrolled.length = 0;
  vi.unstubAllGlobals();
});

async function show(lang: "en" | "it", d: (typeof DIALOGS)[number]) {
  const root = createRootRoute({ component: () => <>{d.dialog(closed)}</> });
  const router = createRouter({ routeTree: root, basepath: "/console", history: createMemoryHistory({ initialEntries: ["/console/platform"] }) });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  render(
    <I18nProvider initial={lang} catalogs={CATALOGS}>
      <QueryClientProvider client={client}>
        <RouterProvider router={router} />
      </QueryClientProvider>
    </I18nProvider>,
  );
  await waitFor(() => expect(document.querySelector('[role="dialog"]')).not.toBeNull());
  d.fill?.();
}
const send = (d: (typeof DIALOGS)[number], code: string) => {
  type(d.code, code);
  const submit = document.querySelector<HTMLButtonElement>('[role="dialog"] button[type="submit"]')!;
  expect(submit.disabled).toBe(false);
  // happy-dom does not submit a form from a button outside it (`form="…"`).
  fireEvent.submit(at(d.code).form!);
};
const alerts = () => [...document.querySelectorAll('[role="alert"]')].map((a) => a.textContent);

it.each(DIALOGS)("$name: while it is being sent the window stays, and asks nothing", async (d) => {
  api.mockReturnValue(new Promise(() => {}));
  await show("en", d);
  send(d, "123456");
  const cancel = screen.getByRole("button", { name: "Cancel" }) as HTMLButtonElement;
  await waitFor(() => expect(cancel.disabled).toBe(true));
  fireEvent.keyDown(at(d.code), { key: "Escape" });
  expect(document.querySelectorAll('[role="dialog"], [role="alertdialog"]')).toHaveLength(1);
  expect(closed).not.toHaveBeenCalled();
});

/** The refusal stands at the code's field: marked, tied to it, in view, with the focus in the field and its text selected. */
async function saidAtField(d: (typeof DIALOGS)[number], words: string) {
  await waitFor(() => expect(alerts()).toEqual([words]));
  const input = at(d.code);
  const field = input.closest('[data-slot="field"]')!;
  expect(field.querySelector('[role="alert"]')?.textContent).toBe(words);
  expect(input.getAttribute("aria-invalid")).toBe("true");
  expect(document.getElementById(input.getAttribute("aria-describedby")!.split(" ")[0]!)?.textContent).toBe(words);
  await waitFor(() => expect(document.activeElement).toBe(input));
  expect([input.selectionStart, input.selectionEnd]).toEqual([0, 6]);
  expect(scrolled).toContain(field);
  expect(closed).not.toHaveBeenCalled();
}

for (const lang of ["it", "en"] as const) {
  const w = WORDS[lang];
  describe.each(DIALOGS)(`a refused code, ${lang}: $name`, (d) => {
    it("wrong: said at the field, and gone as soon as the next one is typed", async () => {
      api.mockRejectedValue(refused("code_wrong"));
      await show(lang, d);
      send(d, "000000");
      await saidAtField(d, w.wrong);
      expect(document.body.textContent).not.toMatch(w.ofRole);
      type(d.code, "1");
      expect(alerts()).toEqual([]);
      expect(at(d.code).getAttribute("aria-invalid")).toBeNull();
    });

    it("already used: said at the field; the same code again is not sent, the next one is", async () => {
      api.mockRejectedValueOnce(refused("code_used"));
      await show(lang, d);
      send(d, "123456");
      await saidAtField(d, w.used);
      const calls = api.mock.calls.length;
      send(d, "123456");
      await saidAtField(d, w.used);
      expect(api).toHaveBeenCalledTimes(calls);
      api.mockResolvedValue({ ...customer(), token: "t" });
      send(d, "123457");
      await waitFor(() => expect(closed).toHaveBeenCalled());
      expect(api.mock.calls.at(-1)![1].headers).toEqual({ "x-m-ai-a-code": "123457" });
    });

    it("the code of the sign-in a moment ago: told before anything is sent or opened", async () => {
      codeUsed("123456");
      await show(lang, d);
      send(d, "123456");
      await saidAtField(d, w.used);
      expect(api).not.toHaveBeenCalled();
      expect(window.open).not.toHaveBeenCalled();
    });

    it("too many: said at the field", async () => {
      api.mockRejectedValue(new ApiError(429, "rate_limited", "code_limit", { reason: "code_limit", limit: 10, windowSeconds: 900 }, "too many"));
      await show(lang, d);
      send(d, "123456");
      await saidAtField(d, w.limit);
    });

    it("a missing right: speaks of the role, in view, and does not blame the code", async () => {
      api.mockRejectedValue(noRight());
      await show(lang, d);
      send(d, "123456");
      await waitFor(() => expect(alerts().join()).toContain(w.role));
      const said = [...document.querySelectorAll('[role="alert"]')].find((a) => a.textContent!.includes(w.role))!;
      expect(scrolled.some((e) => e.contains(said))).toBe(true);
      expect(at(d.code).getAttribute("aria-invalid")).toBeNull();
      expect(document.body.textContent).not.toContain(w.wrong);
    });
  });
}

it("changing the choice that asks for a code forgets the refusal", async () => {
  api.mockRejectedValue(refused("code_wrong"));
  await show("en", DIALOGS[0]!);
  send(DIALOGS[0]!, "000000");
  await saidAtField(DIALOGS[0]!, WORDS.en.wrong);
  fireEvent.click(at("management-status_only"));
  expect(at("management-code")).toBeNull();
  fireEvent.click(at("management-managed"));
  expect(alerts()).toEqual([]);
});

it.each(DIALOGS)("$name: a second click before the page shows the first on its way sends nothing", async (d) => {
  let arrive!: (v: unknown) => void;
  api.mockImplementation(() => new Promise((r) => (arrive = r)));
  await show("en", d);
  type(d.code, "123456");
  const form = at(d.code).form!;
  // Both before the page is drawn again.
  act(() => {
    fireEvent.submit(form);
    fireEvent.submit(form);
  });
  await waitFor(() => expect(document.querySelector<HTMLButtonElement>('[role="dialog"] button[type="submit"]')!.disabled).toBe(true));
  expect(api.mock.calls.filter(([, o]) => o?.method && o.method !== "GET")).toHaveLength(1);
  arrive({ ...customer(), token: "t" });
  await waitFor(() => expect(closed).toHaveBeenCalled());
});
