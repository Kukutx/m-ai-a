// @vitest-environment happy-dom
// The Channels page (pages/channels): a channel's state in words, its connection's fields on the form pattern (only a
// field that may be left empty says so, rarely changed settings folded, a required secret asked for on saving), the
// new channel's form in the classic page's order, the form's data, and the page's list. Layout at each width is
// measured in a browser: e2e/console-next-channels.spec.js.
import * as React from "react";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Outlet, RouterProvider, createMemoryHistory, createRootRoute, createRoute, createRouter } from "@tanstack/react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AdminDefaults, Assistant, ChannelAdapterInfo, ChannelConnection, ChannelField, Widget } from "@m-ai-a/protocol";
import { I18nProvider } from "@m-ai-a/ui/i18n";
import { CATALOGS } from "../src/i18n";

const api = vi.hoisted(() => vi.fn());
vi.mock("../src/session/api", async (original) => ({ ...(await original<typeof import("../src/session/api")>()), api }));
vi.mock("../src/session/session", () => ({
  useSession: () => ({ state: { status: "signed-in", me: { tenantId: "t1", type: "user", id: "u1" } }, can: () => true }),
  useSessionIfAny: () => null,
  useQueryKey: () => (...parts: unknown[]) => ["t1", "u1", ...parts],
}));
const words = await import("../src/pages/channels/channelWords");
const form = await import("../src/pages/channels/channelForm");
const { ChannelFields } = await import("../src/pages/channels/ChannelFields");
const { NewChannelDialog } = await import("../src/pages/channels/NewChannelDialog");
const { ChannelsPage } = await import("../src/pages/channels/ChannelsPage");

// Braces: a function returned from beforeEach is run as its cleanup, and mockReset returns the mock.
beforeEach(() => {
  api.mockReset();
});
afterEach(cleanup);

const t = (s: string, ...args: unknown[]) => s.replace(/\{(\d+)\}/g, (_, i: string) => String(args[Number(i)]));
const w = { t, lang: "en" as const, plural: (n: number, one: string, many: string) => t(n === 1 ? one : many, n) };

const field = (f: Partial<ChannelField> & Pick<ChannelField, "name" | "kind">): ChannelField => ({ label: f.name, required: false, default: null, help: null, ...f });
const caps = { maxText: 4096, markup: "html", replyWindowHours: null, buttons: 0, perSecond: 30, perChatPerSecond: 1, register: true, simulate: false, typing: true } as const;
const telegram: ChannelAdapterInfo = {
  id: "telegram",
  title: "Telegram Bot API",
  docsUrl: "https://core.telegram.org/bots/api",
  capabilities: caps,
  evidence: [],
  fields: [
    field({ name: "botToken", kind: "secret", required: true }),
    field({ name: "groups", kind: "boolean", default: false }),
    field({ name: "apiBaseUrl", kind: "url", default: "https://api.telegram.org", advanced: true }),
    field({ name: "buttons", kind: "number", advanced: true }),
  ],
};
const simulator: ChannelAdapterInfo = { id: "simulator", title: "Simulator", docsUrl: "https://example.org/docs", capabilities: { ...caps, register: false, simulate: true }, evidence: [], fields: [] };
const whatsapp: ChannelAdapterInfo = { ...telegram, id: "whatsapp", title: "WhatsApp Cloud API", fields: [field({ name: "accessToken", kind: "secret", required: true })] };

const status = { lastInAt: null, lastOutAt: null, lastError: null, lastErrorAt: null, lastErrorAbout: null, sentThisMonth: 0, kept: 0, failed: 0 };
const connection = (c: Partial<ChannelConnection> = {}): ChannelConnection => ({
  widgetId: "w1",
  provider: "telegram",
  enabled: false,
  settings: {},
  secrets: {},
  secretsUnreadable: false,
  webhookUrl: "https://chat.example.org/v1/channels/w1",
  missing: [],
  status,
  createdAt: "2026-12-01T09:00:00.000Z",
  updatedAt: "2026-12-01T09:00:00.000Z",
  ...c,
});

describe("a channel's state in words", () => {
  it("says what a channel needs, by kind, and names missing fields by their label", () => {
    expect(words.channelState(w, { paused: null }, null, telegram)).toMatchObject({ tone: "attention", badge: "Needs action", line: "Not connected: choose the channel and enter its details.", ready: false });
    expect(words.channelState(w, { paused: null }, connection({ secretsUnreadable: true }), telegram).need).toEqual({ kind: "secrets" });
    const fields = words.channelState(w, { paused: null }, connection({ missing: ["botToken"] }), telegram);
    expect(fields.line).toBe("To fill in before switching on: Bot token.");
    const register = words.channelState(w, { paused: null }, connection({ enabled: true, status: { ...status, lastErrorAbout: "register", lastError: "x" } }), telegram);
    expect(register.need).toEqual({ kind: "register" });
    expect(register.line).toBe("On, but Telegram did not take this server's address: messages may not arrive.");
  });

  it("says a connected channel is waiting, and how to write to it", () => {
    expect(words.channelState(w, { paused: null }, connection({ enabled: true }), telegram).line).toBe("Connected: waiting for the first message. Write to the channel from a phone.");
    expect(words.channelState(w, { paused: null }, connection({ enabled: true, provider: "simulator" }), simulator).line).toBe("Connected: waiting for the first message. Write to it with Try it.");
    const off = words.channelState(w, { paused: null }, connection(), telegram);
    expect(off).toMatchObject({ tone: "neutral", ready: true });
  });
});

describe("channel words, as the classic page has them", () => {
  it("names a field that may be left empty as optional, in the known adapters' own words", () => {
    expect(words.optionalLabel(t, field({ name: "appSecret", kind: "secret" }))).toBe("App secret (optional)");
    expect(words.optionalLabel(t, field({ name: "buttons", kind: "number" }))).toBe("Buttons (optional)");
    expect(words.optionalLabel(t, field({ name: "region", kind: "text", label: "Region" }))).toBe("Region (optional)");
  });

  it("gives a new channel's name an example after the channel chosen, none for the simulator or an unknown one", () => {
    expect(words.nameExample(t, "telegram")).toBe("e.g. Telegram help desk");
    expect(words.nameExample(t, "whatsapp")).toBe("e.g. WhatsApp help desk");
    expect(words.nameExample(t, "simulator")).toBe("");
    expect(words.nameExample(t, "messenger")).toBe("");
  });

  it("shows short names in a list and says what each is under it", () => {
    expect(words.adapterName(t, telegram)).toBe("Telegram");
    expect(words.adapterName(t, { id: "line", title: "LINE Messaging API" })).toBe("LINE Messaging API");
    expect(words.adapterNote(t, whatsapp)).toBe("The Meta Cloud API format: Meta's own, or a partner's that uses it.");
    expect(words.adapterNote(t, { id: "line" })).toBeNull();
    expect(words.choiceText(t, "verification", "signature")).toBe("Meta's signature");
  });

  it("spaces a phone number for reading and leaves a chat id as it is", () => {
    expect(words.addressText("whatsapp", "393331234567")).toBe("+39 333 123 4567");
    expect(words.addressText("telegram", "123456789")).toBe("123456789");
  });
});

describe("a channel's form as data", () => {
  it("starts from the saved values or the adapter's defaults, with no secret typed", () => {
    const f = form.channelFormOf({ assistantId: "a1", dailyTokenBudget: null, theme: {}, features: {} } as Widget, connection({ settings: { buttons: 3 } }), telegram);
    expect(f.settings).toEqual({ groups: false, apiBaseUrl: "https://api.telegram.org", buttons: "3" });
    expect(f.secrets).toEqual({ botToken: "" });
    // A secret left empty keeps the saved one: it is not sent.
    expect(form.connectionBody({ ...f, secrets: { botToken: "" } }, telegram).secrets).toEqual({});
  });
});

/** `ui` inside the console's router, with the installation's languages known. */
function show(ui: React.ReactNode, lang: "en" | "it" = "en") {
  const root = createRootRoute({ component: () => <Outlet /> });
  const page = createRoute({ getParentRoute: () => root, path: "$pageId", component: () => <>{ui}</> });
  const router = createRouter({ routeTree: root.addChildren([page]), basepath: "/console", history: createMemoryHistory({ initialEntries: ["/console/channels"] }) });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } } });
  client.setQueryData(["t1", "u1", "defaults"], { language: "it", languages: [{ code: "it", name: "Italiano" }, { code: "en", name: "English" }] } as AdminDefaults);
  return render(
    <I18nProvider initial={lang} catalogs={CATALOGS}>
      <QueryClientProvider client={client}>
        <RouterProvider router={router} />
      </QueryClientProvider>
    </I18nProvider>,
  );
}

function Fields({ saved, missing = [] }: { saved: ChannelConnection | null; missing?: string[] }) {
  const start = form.channelFormOf({ assistantId: "a1", dailyTokenBudget: null, theme: {}, features: {} } as Widget, saved, telegram);
  const [f, setF] = React.useState(start);
  return (
    <form>
      <ChannelFields
        adapter={telegram}
        saved={saved ? { ...saved, missing } : null}
        form={f}
        setSetting={(name, value) => setF({ ...f, settings: { ...f.settings, [name]: value } })}
        setSecret={(name, value) => setF({ ...f, secrets: { ...f.secrets, [name]: value } })}
        write
        refused={new Map()}
        savedAt={0}
      />
    </form>
  );
}

describe("a connection's fields on the form pattern", () => {
  it("marks only fields that may be left empty, and asks for a required secret not saved yet", async () => {
    show(<Fields saved={connection()} />);
    const token = (await screen.findByLabelText("Bot token")) as HTMLInputElement;
    expect(token.required).toBe(true);
    expect(token.getAttribute("aria-required")).toBe("true");
    expect(document.body.textContent).not.toContain("*");
    expect(screen.getByLabelText("Answer in groups")).toBeTruthy();
    // Folded until asked: the rarely changed settings.
    const fold = document.querySelector<HTMLDetailsElement>('details[data-slot="advanced"]')!;
    expect(fold.open).toBe(false);
    expect(within(fold).getByLabelText("Buttons (optional)")).toBeTruthy();
    expect(within(fold).getByLabelText("Provider address (optional)")).toBeTruthy();
  });

  it("keeps a saved secret without asking for it again", async () => {
    show(<Fields saved={connection({ secrets: { botToken: true } })} />);
    const token = (await screen.findByLabelText("Bot token")) as HTMLInputElement;
    expect(token.required).toBe(false);
    expect(token.placeholder).toBe("••••••••");
  });

  it("opens the fold on an advanced field still to fill in, which then has no «optional»", async () => {
    show(<Fields saved={connection()} missing={["buttons"]} />);
    await screen.findByLabelText("Bot token");
    const fold = document.querySelector<HTMLDetailsElement>('details[data-slot="advanced"]')!;
    expect(fold.open).toBe(true);
    expect(within(fold).getByLabelText("Buttons")).toBeTruthy();
  });
});

describe("a new channel", () => {
  const assistants = [{ id: "a1", name: "Help desk" }] as Assistant[];

  it("asks for the channel first, then the name with an example after it, in Italian too", async () => {
    show(<NewChannelDialog assistants={assistants} adapters={[telegram, whatsapp, simulator]} onClose={() => {}} onCreated={() => {}} onCloseAutoFocus={() => {}} />, "it");
    const dialog = await screen.findByRole("dialog", { name: "Nuovo canale" });
    const selects = within(dialog).getAllByRole("combobox");
    expect(selects[0]).toBe(within(dialog).getByRole("combobox", { name: "Canale" }));
    expect([...(selects[0] as HTMLSelectElement).options].map((o) => o.text)).toEqual(["Telegram", "WhatsApp", "Simulatore"]);
    const name = within(dialog).getByRole("textbox", { name: "Nome" }) as HTMLInputElement;
    expect(name.placeholder).toBe("es. Sportello Telegram");
    fireEvent.change(selects[0]!, { target: { value: "whatsapp" } });
    await waitFor(() => expect(name.placeholder).toBe("es. Sportello WhatsApp"));
    expect(within(dialog).getByText("Il formato Meta Cloud API: quello di Meta o di un partner che lo usa.")).toBeTruthy();
    fireEvent.change(selects[0]!, { target: { value: "simulator" } });
    await waitFor(() => expect(name.placeholder).toBe(""));
  });
});

describe("the list", () => {
  it("shows each channel with its service and state in words, in Italian", async () => {
    const widget = { id: "w1", name: "Sportello Telegram", assistantId: "a1", paused: null } as unknown as Widget;
    api.mockImplementation(async (path: string) => {
      if (path === "/v1/admin/channels") return { items: [{ widget, connection: connection({ enabled: true, status: { ...status, sentThisMonth: 4 } }) }] };
      if (path === "/v1/admin/assistants") return [{ id: "a1", name: "Help desk" }];
      if (path === "/v1/admin/channels/adapters") return { items: [telegram] };
      throw new Error(`unexpected ${path}`);
    });
    show(<ChannelsPage />, "it");
    const table = await screen.findByRole("table", { name: "Canali" });
    expect(within(table).getAllByText("Sportello Telegram").length).toBeGreaterThan(0);
    expect(within(table).getByRole("columnheader", { name: "Canale" })).toBeTruthy();
    expect(within(table).getAllByText("Collegato: in attesa del primo messaggio. Scrivi al canale da un telefono.").length).toBeGreaterThan(0);
  });
});
