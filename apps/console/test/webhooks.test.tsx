// @vitest-environment happy-dom
// The Webhooks page (pages/webhooks): events and delivery results in words, the form as data, the form on the form
// pattern (an example address, only the description optional, at least one event), the signing secret shown once,
// and the list with a test event's result. Layout at each width is measured in a browser: e2e/console-next-webhooks.spec.js.
import * as React from "react";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Outlet, RouterProvider, createMemoryHistory, createRootRoute, createRoute, createRouter } from "@tanstack/react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Webhook } from "@m-ai-a/protocol";
import { I18nProvider } from "@m-ai-a/ui/i18n";
import { CATALOGS } from "../src/i18n";

const api = vi.hoisted(() => vi.fn());
/** Whether the signed-in person may change the configuration (config:write); reading it they always may. */
const role = vi.hoisted(() => ({ write: true }));
vi.mock("../src/session/api", async (original) => ({ ...(await original<typeof import("../src/session/api")>()), api }));
vi.mock("../src/session/session", () => ({
  useSession: () => ({ state: { status: "signed-in", me: { tenantId: "t1", type: "user", id: "u1" } }, can: (perm: string) => perm !== "config:write" || role.write }),
  useSessionIfAny: () => null,
  useQueryKey: () => (...parts: unknown[]) => ["t1", "u1", ...parts],
}));
const words = await import("../src/pages/webhooks/webhookWords");
const form = await import("../src/pages/webhooks/webhookForm");
const { WebhookDialog } = await import("../src/pages/webhooks/WebhookDialog");
const { SecretDialog } = await import("../src/pages/webhooks/SecretDialog");
const { WebhooksPage } = await import("../src/pages/webhooks/WebhooksPage");

// Braces: a function returned from beforeEach is run as its cleanup, and mockReset returns the mock.
beforeEach(() => {
  api.mockReset();
  role.write = true;
});
afterEach(cleanup);

const t = (s: string, ...args: unknown[]) => s.replace(/\{(\d+)\}/g, (_, i: string) => String(args[Number(i)]));

const hook = (w: Partial<Webhook> = {}): Webhook => ({
  id: "h1",
  url: "https://hooks.example.org/assistant",
  description: "",
  events: ["handoff.requested"],
  enabled: true,
  createdAt: "2026-12-01T09:00:00.000Z",
  updatedAt: "2026-12-01T09:00:00.000Z",
  ...w,
});

/** `ui` inside the console's router. */
function show(ui: React.ReactNode, lang: "en" | "it" = "en") {
  const root = createRootRoute({ component: () => <Outlet /> });
  const page = createRoute({ getParentRoute: () => root, path: "$pageId", component: () => <>{ui}</> });
  const router = createRouter({ routeTree: root.addChildren([page]), basepath: "/console", history: createMemoryHistory({ initialEntries: ["/console/webhooks"] }) });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } } });
  return render(
    <I18nProvider initial={lang} catalogs={CATALOGS}>
      <QueryClientProvider client={client}>
        <RouterProvider router={router} />
      </QueryClientProvider>
    </I18nProvider>,
  );
}

describe("webhook words, as the classic page has them", () => {
  it("names each event in words and an unknown one by its code", () => {
    expect(words.eventLabel(t, "handoff.requested")).toBe("A visitor asks for a person");
    expect(words.eventLabel(t, "something.new")).toBe("something.new");
  });

  it("says why a test event was not delivered, and that it was with the endpoint's status", () => {
    expect(words.testWords(t, { ok: true, status: 204, error: null, code: null })).toBe("Test delivered (204)");
    expect(words.testWords(t, { ok: false, status: 0, error: "x", code: "secret_unreadable" })).toBe("Test not delivered: Signing secret not readable: rotate it.");
    expect(words.testWords(t, { ok: false, status: 500, error: "x", code: null })).toBe("Test not delivered: The server there answered with error 500.");
    expect(words.testWords(t, { ok: false, status: 0, error: null, code: "nonsense" })).toBe("Test not delivered: The test event could not be delivered.");
  });

  it("gives each delivery state its words and tone", () => {
    expect(words.deliveryStatus(t, "failed")).toEqual({ text: "not delivered", tone: "attention" });
    expect(words.deliveryStatus(t, "succeeded")).toEqual({ text: "delivered", tone: "success" });
    expect(words.deliveryStatus(t, "later")).toEqual({ text: "later", tone: "neutral" });
  });
});

describe("a webhook's form as data", () => {
  it("starts a new webhook on, with the request for a person", () => {
    expect(form.webhookFormOf(null)).toEqual({ url: "", description: "", events: ["handoff.requested"], enabled: true });
  });

  it("keeps the page's order of events, and an event the page does not know at the end", () => {
    const f = form.webhookFormOf(hook({ events: ["audit.recorded", "future.event" as never, "conversation.created"] }));
    expect(f.events).toEqual(["conversation.created", "audit.recorded", "future.event"]);
    expect(form.withEvent(f, "handoff.requested", true).events).toEqual(["conversation.created", "handoff.requested", "audit.recorded", "future.event"]);
    expect(form.withEvent(f, "audit.recorded", false).events).toEqual(["conversation.created", "future.event"]);
  });

  it("sends the values trimmed", () => {
    expect(form.webhookBody({ url: " https://hooks.example.org/a ", description: " Desk ", events: ["handoff.requested"], enabled: false })).toEqual({
      url: "https://hooks.example.org/a",
      description: "Desk",
      events: ["handoff.requested"],
      enabled: false,
    });
  });
});

describe("a new webhook", () => {
  it("asks for the address with an example, marks only the description optional, in Italian", async () => {
    show(<WebhookDialog webhook={null} onClose={() => {}} onCreated={() => {}} onCloseAutoFocus={() => {}} />, "it");
    const dialog = await screen.findByRole("dialog", { name: "Nuovo webhook" });
    const url = within(dialog).getByRole("textbox", { name: "URL dell'endpoint" }) as HTMLInputElement;
    expect(url.required).toBe(true);
    expect(url.placeholder).toBe("es. https://hooks.example.org/assistant");
    const description = within(dialog).getByRole("textbox", { name: "Descrizione (facoltativa)" }) as HTMLInputElement;
    expect(description.required).toBe(false);
    expect(within(dialog).queryByText(/\*/)).toBeNull();
    expect(within(dialog).getByRole("checkbox", { name: "Un visitatore chiede di parlare con un operatore" }).getAttribute("aria-checked")).toBe("true");
  });

  it("refuses to save without an event, then sends the form and hands on the signing secret", async () => {
    const created = vi.fn();
    api.mockResolvedValue({ webhook: hook(), secret: "whsec_test" });
    show(<WebhookDialog webhook={null} onClose={() => {}} onCreated={created} onCloseAutoFocus={() => {}} />);
    const dialog = await screen.findByRole("dialog", { name: "New webhook" });
    fireEvent.change(within(dialog).getByRole("textbox", { name: "Endpoint URL" }), { target: { value: " https://hooks.example.org/desk " } });
    fireEvent.click(within(dialog).getByRole("checkbox", { name: "A visitor asks for a person" }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Create" }));
    expect(await within(dialog).findByText("Choose at least one event.")).toBeTruthy();
    expect(api).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole("checkbox", { name: "A conversation starts" }));
    await waitFor(() => expect(within(dialog).queryByText("Choose at least one event.")).toBeNull());
    fireEvent.click(within(dialog).getByRole("button", { name: "Create" }));
    await waitFor(() => expect(created).toHaveBeenCalledWith({ webhook: hook(), secret: "whsec_test" }));
    expect(api).toHaveBeenCalledWith("/v1/admin/webhooks", { method: "POST", body: { url: "https://hooks.example.org/desk", description: "", events: ["conversation.created"], enabled: true } });
  });
});

describe("an edit", () => {
  it("sends only the form's values to the webhook, and says it was saved", async () => {
    const saved = vi.fn();
    const closed = vi.fn();
    api.mockResolvedValue(hook({ description: "Desk" }));
    show(<WebhookDialog webhook={hook()} onClose={closed} onSaved={saved} onCreated={() => {}} onCloseAutoFocus={() => {}} />);
    const dialog = await screen.findByRole("dialog", { name: "Edit webhook" });
    fireEvent.change(within(dialog).getByRole("textbox", { name: "Description (optional)" }), { target: { value: "Desk " } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(closed).toHaveBeenCalledOnce());
    expect(api).toHaveBeenCalledWith("/v1/admin/webhooks/h1", { method: "PATCH", body: { url: "https://hooks.example.org/assistant", description: "Desk", events: ["handoff.requested"], enabled: true } });
    expect(saved).toHaveBeenCalledWith(hook({ description: "Desk" }));
  });

  it("only shows the webhook to whoever may not change the configuration", async () => {
    role.write = false;
    show(<WebhookDialog webhook={hook()} onClose={() => {}} onCreated={() => {}} onCloseAutoFocus={() => {}} />);
    const dialog = await screen.findByRole("dialog", { name: "Webhook" });
    expect((within(dialog).getByRole("textbox", { name: "Endpoint URL" }) as HTMLInputElement).readOnly).toBe(true);
    expect(within(dialog).getByRole("checkbox", { name: "A visitor asks for a person" }).hasAttribute("disabled")).toBe(true);
    expect(within(dialog).queryByRole("button", { name: "Save" })).toBeNull();
  });
});

describe("the signing secret", () => {
  it("asks before Escape closes it when it was not copied, and closes at once once copied", async () => {
    const closed = vi.fn();
    const writeText = vi.fn(async () => {});
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    show(<SecretDialog title="Webhook created" secret="whsec_test" onClose={closed} onCloseAutoFocus={() => {}} />);
    const dialog = await screen.findByRole("dialog", { name: "Webhook created" });
    fireEvent.keyDown(dialog, { key: "Escape" });
    expect(await within(dialog).findByText("Close without copying the signing secret? It is not shown again.")).toBeTruthy();
    expect(closed).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole("button", { name: /^Copy/ }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith("whsec_test"));
    await waitFor(() => expect(within(dialog).queryByText("Close without copying the signing secret? It is not shown again.")).toBeNull());
    fireEvent.click(within(dialog).getByRole("button", { name: "Done" }));
    expect(closed).toHaveBeenCalledOnce();
  });

  it("asks before closing when it was not copied, and closes when asked again", async () => {
    const closed = vi.fn();
    show(<SecretDialog title="Webhook created" secret="whsec_test" onClose={closed} onCloseAutoFocus={() => {}} />);
    const dialog = await screen.findByRole("dialog", { name: "Webhook created" });
    expect(within(dialog).getByText("whsec_test")).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: "Done" }));
    expect(await within(dialog).findByText("Close without copying the signing secret? It is not shown again.")).toBeTruthy();
    expect(closed).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole("button", { name: "Close without copying" }));
    expect(closed).toHaveBeenCalledOnce();
  });
});

describe("the list", () => {
  it("shows each webhook with its events in words, in Italian, and a test event's result under its address", async () => {
    api.mockImplementation(async (path: string, init?: { method?: string }) => {
      if (path === "/v1/admin/webhooks") return [hook({ description: "Sportello", enabled: false, secretUnreadable: true })];
      if (path === "/v1/admin/webhooks/h1/test" && init?.method === "POST") return { ok: false, status: 500, error: "HTTP 500 Internal Server Error", code: "http_error" };
      throw new Error(`unexpected ${path}`);
    });
    show(<WebhooksPage />, "it");
    const table = await screen.findByRole("table", { name: "Webhook" });
    expect(within(table).getAllByText("https://hooks.example.org/assistant").length).toBeGreaterThan(0);
    expect(within(table).getByText("Un visitatore chiede di parlare con un operatore")).toBeTruthy();
    expect(within(table).getByText("disattivato")).toBeTruthy();
    expect(within(table).getByText("Segreto di firma non leggibile: rigeneralo.")).toBeTruthy();
    const more = within(table).getByRole("button", { name: "Altre azioni per https://hooks.example.org/assistant" });
    fireEvent.keyDown(more, { key: "Enter" });
    const menu = await screen.findByRole("menu");
    expect(within(menu).getAllByRole("menuitem").map((m) => m.textContent)).toEqual(["Invia una prova", "Invii", "Rigenera il segreto", "Elimina"]);
    fireEvent.click(within(menu).getByRole("menuitem", { name: "Invia una prova" }));
    expect(await within(table).findByText("Prova non consegnata: Il server di destinazione ha risposto con l'errore 500.")).toBeTruthy();
  });

  it("gives whoever may not change the configuration View and Deliveries only", async () => {
    role.write = false;
    api.mockResolvedValue([hook({ secretUnreadable: true })]);
    show(<WebhooksPage />);
    const table = await screen.findByRole("table", { name: "Webhooks" });
    expect(screen.queryByRole("button", { name: "New webhook" })).toBeNull();
    expect(within(table).getByRole("button", { name: /^View/ })).toBeTruthy();
    fireEvent.keyDown(within(table).getByRole("button", { name: "More actions for https://hooks.example.org/assistant" }), { key: "Enter" });
    const menu = await screen.findByRole("menu");
    expect(within(menu).getAllByRole("menuitem").map((m) => m.textContent)).toEqual(["Deliveries"]);
  });

  it("says there are none yet, with New webhook", async () => {
    api.mockResolvedValue([]);
    show(<WebhooksPage />);
    expect(await screen.findByText("No webhooks yet")).toBeTruthy();
    expect(screen.getByRole("button", { name: "New webhook" })).toBeTruthy();
  });
});
