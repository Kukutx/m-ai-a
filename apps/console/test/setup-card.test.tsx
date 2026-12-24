// @vitest-environment happy-dom
// Getting started: the steps as the server read them, and the installation's examples removed as the list shown, or
// not at all.
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Outlet, RouterProvider, createMemoryHistory, createRootRoute, createRouter } from "@tanstack/react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SETUP_STEPS, type SetupExamples, type SetupState } from "@m-ai-a/protocol";
import { I18nProvider } from "@m-ai-a/ui/i18n";
import { CATALOGS } from "../src/i18n";

const api = vi.hoisted(() => vi.fn());
const may = vi.hoisted(() => ({ not: [] as string[], as: "user" }));
vi.mock("../src/session/api", async (orig) => ({ ...(await orig<typeof import("../src/session/api")>()), api }));
vi.mock("../src/session/session", () => ({
  useSession: () => ({ can: (perm: string) => !may.not.includes(perm), state: { status: "signed-in", me: { type: may.as } } }),
  useSessionIfAny: () => null,
  useQueryKey: () => (...parts: unknown[]) => ["tenant", "me", ...parts],
}));
const { Examples, SetupCard, accountLeft, useSetup } = await import("../src/pages/overview/SetupCard");
const { ApiError } = await import("../src/session/api");

const examples = (over: Partial<SetupExamples> = {}): SetupExamples => ({
  revision: "r1",
  remove: [
    { kind: "source", id: "src_1", name: "Getting started (demo)" },
    { kind: "assistant", id: "ast_1", name: "Demo assistant" },
    { kind: "widget", id: "wgt_1", name: "Demo widget" },
  ],
  conversations: 0,
  since: null,
  testRuns: 0,
  stay: [],
  offered: true,
  ...over,
});
const state = (done: readonly string[], over: Partial<SetupState> = {}): SetupState => ({
  steps: SETUP_STEPS.map((id) => ({ id, done: done.includes(id) })),
  inUse: false,
  quickSetup: true,
  examples: null,
  ...over,
});
/** The server: GET /setup answers `now.setup`, a removal what `remove` says; the calls that change something, in order. */
function serve(setup: SetupState, remove: (revision: string) => unknown = () => ({ removed: [] })) {
  const now = { setup };
  const sent: string[] = [];
  api.mockImplementation(async (path: string, init?: { method?: string }) => {
    if (init?.method) sent.push(`${init.method} ${path}`);
    if (path === "/v1/admin/setup") return now.setup;
    if (init?.method === "DELETE") return remove(new URL(path, "http://x").searchParams.get("revision")!);
    return null;
  });
  return { now, sent };
}
const changed = () => new ApiError(409, "conflict", "changed", { reason: "changed" }, "changed");

beforeEach(() => {
  api.mockReset();
  may.not = [];
  may.as = "user";
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

/** As the Overview draws it (OverviewPage.tsx). */
function Card() {
  const { state: read } = useSetup(true);
  return read ? <SetupCard state={read} /> : null;
}
function show() {
  const root = createRootRoute({ component: () => <><Card /><Outlet /></> });
  const router = createRouter({ routeTree: root, history: createMemoryHistory({ initialEntries: ["/"] }) });
  return render(
    <I18nProvider initial="en" catalogs={CATALOGS}>
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } } })}>
        <RouterProvider router={router} />
      </QueryClientProvider>
    </I18nProvider>,
  );
}
/** What the card shows of the examples, each time the page is drawn anew: whether they are offered, a refusal, what was said. */
function drawings() {
  const seen: string[] = [];
  const look = () => {
    const card = document.querySelector("[data-slot=card]");
    const now = [card?.textContent?.includes("Delete the examples") ? "offered" : "", card?.querySelector("[role=alert]") ? "refused" : "", card?.querySelector("[role=status]")?.textContent ?? ""].filter(Boolean).join(", ");
    if (seen.at(-1) !== now) seen.push(now);
  };
  look();
  new MutationObserver(look).observe(document.body, { subtree: true, childList: true, characterData: true });
  return seen;
}
const step = (id: string) => document.querySelector<HTMLElement>(`[data-step="${id}"]`)!;
const ask = async () => {
  fireEvent.click(await screen.findByRole("button", { name: "Delete the examples" }));
  const dialog = await screen.findByRole("dialog", { name: "Delete the examples?" });
  return { dialog, go: () => fireEvent.click(within(dialog).getByRole("button", { name: "Delete the examples" })) };
};

describe("getting started", () => {
  it("counts what the server read, with what is left of a step done", async () => {
    serve(state(["model", "website"]));
    show();
    expect(await screen.findByRole("heading", { name: "Getting started · 2 of 8 done" })).toBeTruthy();
    expect(within(step("website")).getByText("done")).toBeTruthy();
    expect(step("website").textContent).toContain("Address allowed. Now paste the code into the pages.");
    expect(within(step("model")).queryByRole("link")).toBeNull();
    expect(within(step("knowledge")).getByText("to do")).toBeTruthy();
    // One at a time: what to do is said, and marked, for the next step only.
    const marked = [...document.querySelectorAll("[data-step]")].filter((li) => li.querySelector("[data-variant=warning]")).map((li) => li.getAttribute("data-step"));
    expect(marked).toEqual(["account"]);
    expect(step("account").textContent).toContain("Sign in with your own e-mail");
    expect(step("knowledge").querySelector("p")).toBeNull();
    expect(screen.getByRole("link", { name: /^Quick setup/ })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Delete the examples" })).toBeNull();
  });

  it("says of a site allowed what its check has open, as the check says it, before the code goes into the pages", async () => {
    const steps = (left: number) => SETUP_STEPS.map((id) => (id === "website" ? { id, done: true, widgetId: "wgt_1", left } : { id, done: false }));
    const server = serve(state([], { steps: steps(4) }));
    show();
    await screen.findByRole("heading", { name: "Getting started · 1 of 8 done" });
    expect(step("website").textContent).toContain("Address allowed. Before publishing, 4 items are left.");
    expect(step("website").textContent).not.toContain("paste the code");
    cleanup();
    server.now.setup = state([], { steps: steps(1) });
    show();
    await screen.findByRole("heading", { name: "Getting started · 1 of 8 done" });
    expect(step("website").textContent).toContain("Address allowed. Before publishing, 1 item is left.");
  });

  it("offers Quick setup only while the server says so, and the steps to who can do them", async () => {
    serve(state([], { quickSetup: false }));
    const { unmount } = show();
    await screen.findByRole("heading", { name: "Getting started · 0 of 8 done" });
    expect(screen.queryByRole("link", { name: /^Quick setup/ })).toBeNull();
    unmount();
    may.not = ["security:manage"];
    serve(state([]));
    const second = show();
    await screen.findByRole("heading", { name: "Getting started · 0 of 8 done" });
    // The page of the people is not theirs to open: the step is said, without a link.
    expect(within(step("account")).queryByRole("link")).toBeNull();
    expect(step("account").textContent).toContain("Create your account");
    second.unmount();
    // Whoever cannot change the configuration can do none of them: nothing is asked, or shown.
    may.not = ["config:write"];
    api.mockClear();
    show();
    await new Promise((r) => setTimeout(r, 50));
    expect(api).not.toHaveBeenCalled();
    expect(document.querySelector("[data-slot=card]")).toBeNull();
  });

  it("is over once visitors write, whatever is left, but for examples still offered", async () => {
    serve(state(["website"], { inUse: true }));
    const { unmount } = show();
    await waitFor(() => expect(api).toHaveBeenCalled());
    await new Promise((r) => setTimeout(r, 50));
    expect(document.querySelector("[data-slot=card]")).toBeNull();
    unmount();
    serve(state(["website"], { inUse: true, examples: examples() }));
    show();
    expect(await screen.findByRole("heading", { name: "Examples" })).toBeTruthy();
    expect(document.querySelector("[data-step]")).toBeNull();
    expect(screen.queryByRole("link", { name: /^Quick setup/ })).toBeNull();
  });

  it("is the organization's own people's: the provider's support access does not ask for it", async () => {
    may.as = "support";
    serve(state([], { examples: examples() }));
    show();
    await new Promise((r) => setTimeout(r, 50));
    expect(api).not.toHaveBeenCalled();
    expect(screen.queryByRole("heading")).toBeNull();
  });

  it("reads the setup again when its tab is looked at again: Quick setup is done in another one", async () => {
    const server = serve(state([]));
    show();
    await screen.findByRole("heading", { name: "Getting started · 0 of 8 done" });
    server.now.setup = state(["assistant", "website", "questions"], { quickSetup: false });
    fireEvent(window, new Event("visibilitychange"));
    expect(await screen.findByRole("heading", { name: "Getting started · 3 of 8 done" })).toBeTruthy();
    expect(screen.queryByRole("link", { name: /^Quick setup/ })).toBeNull();
  });

  it("says of an organization that answers only on a channel what is done there, and where its privacy notice goes", async () => {
    const on = (done: boolean) => SETUP_STEPS.map((id) => (id === "website" ? { id, done: true, channel: true as const } : id === "privacy" ? { id, done, channel: true as const, ...(done ? {} : { widgetId: "wgt_7" }) } : { id, done: id !== "team" }));
    const server = serve(state([], { steps: on(false) }));
    const { unmount } = show();
    await screen.findByRole("heading", { name: "Getting started · 6 of 8 done" });
    expect(step("website").textContent).toContain("Your assistant already answers on a channel.");
    expect(step("privacy").textContent).toContain("Its address in the channel's settings, under Answers.");
    expect(within(step("privacy")).getByRole("link").getAttribute("href")).toMatch(/channels.*open=wgt_7/);
    unmount();
    server.now.setup = state([], { steps: on(true) });
    show();
    await screen.findByRole("heading", { name: "Getting started · 7 of 8 done" });
    expect(within(step("privacy")).queryByRole("link")).toBeNull();
  });

  it("sends the steps about a site to the classic page, which can do them, and asks nothing of who has nobody to invite", async () => {
    const steps = SETUP_STEPS.map((id) => (id === "team" ? { id, done: true, notNeeded: true as const } : { id, done: false }));
    serve(state([], { steps }));
    show();
    await screen.findByRole("heading", { name: "Getting started · 1 of 8 done" });
    for (const id of ["website", "privacy", "questions"]) expect(within(step(id)).getByRole("link").getAttribute("href"), id).toBe("/admin/#/widgets");
    expect(step("team").textContent).toContain("Not needed: no assistant hands visitors to a person.");
    expect(within(step("team")).queryByRole("link")).toBeNull();
  });

  it("goes away with every step done, but for examples still offered", async () => {
    serve(state(SETUP_STEPS));
    const { unmount } = show();
    await waitFor(() => expect(api).toHaveBeenCalled());
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.queryByRole("heading", { name: /Getting started|Examples/ })).toBeNull();
    expect(document.querySelector("[data-slot=card]")).toBeNull();
    unmount();
    serve(state(SETUP_STEPS, { examples: examples() }));
    show();
    expect(await screen.findByRole("heading", { name: "Examples" })).toBeTruthy();
    expect(document.querySelector("[data-step]")).toBeNull();
    expect(screen.getByText("Examples to try the product: 1 widget, 1 assistant, and 1 knowledge source.")).toBeTruthy();
  });

  it("keeps the examples when asked to, and does not offer again what they chose to keep", async () => {
    const server = serve(state([], { examples: examples() }));
    show();
    const keep = await screen.findByRole("button", { name: "Keep them" });
    server.now.setup = state([], { examples: examples({ offered: false }) });
    fireEvent.click(keep);
    await waitFor(() => expect(screen.queryByRole("button", { name: "Delete the examples" })).toBeNull());
    expect(server.sent).toEqual(["POST /v1/admin/examples/keep"]);
    // It says where they can be deleted later; the focus is on the card, not lost with the button.
    expect(screen.getByRole("status").textContent).toBe("The examples stay. You can delete them in Settings.");
    expect(document.activeElement?.textContent).toBe("Getting started · 0 of 8 done");
  });

  it("says what became of the examples also when nothing else is left to show", async () => {
    const server = serve(state(SETUP_STEPS, { examples: examples() }));
    show();
    const keep = await screen.findByRole("button", { name: "Keep them" });
    server.now.setup = state(SETUP_STEPS, { examples: examples({ offered: false }) });
    fireEvent.click(keep);
    await waitFor(() => expect(screen.queryByRole("button", { name: "Keep them" })).toBeNull());
    expect(screen.getByText("The examples stay. You can delete them in Settings.")).toBeTruthy();
    expect(document.activeElement?.textContent).toBe("Examples");
  });

  it("says what became of the examples in their place, in the drawing that takes them away: the page moves once", async () => {
    let answer!: () => void;
    const slow = (now: SetupState) => new Promise<SetupState>((r) => (answer = () => r(now)));
    for (const [press, said, after] of [
      [async () => fireEvent.click(await screen.findByRole("button", { name: "Keep them" })), "The examples stay. You can delete them in Settings.", examples({ offered: false })],
      [async () => (await ask()).go(), "Examples deleted.", null],
    ] as const) {
      const server = serve(state([], { examples: examples() }));
      const { unmount } = show();
      await screen.findByRole("button", { name: "Delete the examples" });
      const seen = drawings();
      // What the server says next takes its time, as on a slow line.
      server.now.setup = slow(state([], { examples: after })) as never;
      await press();
      await waitFor(() => expect(screen.getByRole("status").textContent).toBe(said));
      expect(seen).toEqual(["offered", said]);
      answer();
      await new Promise((r) => setTimeout(r, 50));
      expect(seen, "read again").toEqual(["offered", said]);
      unmount();
    }
  });

  it("a refusal stays until the next answer: the page does not move at the press", async () => {
    const server = serve(state([], { examples: examples() }));
    let refusals = 2;
    const answers = api.getMockImplementation()!;
    api.mockImplementation(async (path: string, init?: { method?: string }) => {
      if (init?.method === "POST" && refusals-- > 0) throw new ApiError(500, "internal", undefined, undefined, "boom");
      return answers(path, init);
    });
    show();
    const keep = await screen.findByRole("button", { name: "Keep them" });
    const seen = drawings();
    for (const n of [1, 2]) {
      fireEvent.click(keep);
      await waitFor(() => expect(api.mock.calls.filter(([, init]) => init?.method === "POST")).toHaveLength(n));
      await waitFor(() => expect(screen.getByRole("alert")).toBeTruthy());
      await waitFor(() => expect(keep.hasAttribute("disabled")).toBe(false));
    }
    server.now.setup = state([], { examples: examples({ offered: false }) });
    fireEvent.click(keep);
    await waitFor(() => expect(screen.getByRole("status").textContent).toContain("The examples stay."));
    expect(seen).toEqual(["offered", "offered, refused", "The examples stay. You can delete them in Settings."]);
  });

  it("on a phone the state is a circle beside the title, and its words are still read out", async () => {
    serve(state(["model"]));
    show();
    await screen.findByRole("heading", { name: "Getting started · 1 of 8 done" });
    const circles = SETUP_STEPS.map((id) => step(id).querySelector("svg")!);
    expect(circles.every((x) => x.parentElement!.getAttribute("aria-hidden") === "true" && x.parentElement!.classList.contains("sm:hidden"))).toBe(true);
    const of = (id: string) => [...step(id).querySelector("svg")!.classList].find((x) => x.startsWith("text-"));
    expect([of("model"), of("account"), of("knowledge")]).toEqual(["text-success", "text-primary", "text-muted-foreground"]);
    for (const [id, words] of [["model", "done"], ["account", "to do"]]) expect(within(step(id!)).getByText(words!).closest("[data-slot=badge]")!.classList.contains("max-sm:sr-only")).toBe(true);
  });

  it("once visitors write, tells who manages access that nobody has an account of their own", () => {
    expect(accountLeft(state(["website"], { inUse: true }))).toBe(true);
    expect([accountLeft(state(["website"])), accountLeft(state(["account"], { inUse: true })), accountLeft(undefined)]).toEqual([false, false, false]);
  });

  it("opens the example's own page, or the example sites' one", async () => {
    const more = [...examples().remove, { kind: "widget" as const, id: "wgt_2", name: "Second widget" }];
    for (const [remove, name, href] of [[examples().remove, /^Try the example\b/, "/demo?widget=wgt_1"], [more, /^Try the examples\b/, "/demo"], [examples().remove.slice(0, 1), null, ""]] as const) {
      serve(state([], { examples: examples({ remove: [...remove] }) }));
      const { unmount } = show();
      await screen.findByRole("button", { name: "Delete the examples" });
      expect(screen.queryByRole("link", { name: name ?? /^Try/ })?.getAttribute("href") ?? "").toBe(href);
      unmount();
    }
  });

  it("in their lasting place offers what it always can, not to keep them", async () => {
    serve(state([]));
    const Lasting = () => <Examples examples={examples({ offered: false })} title={{ current: null }} onDone={() => {}} lasting />;
    render(
      <I18nProvider initial="en" catalogs={CATALOGS}>
        <QueryClientProvider client={new QueryClient()}>
          <Lasting />
        </QueryClientProvider>
      </I18nProvider>,
    );
    expect(screen.getByRole("button", { name: "Delete the examples" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Keep them" })).toBeNull();
  });
});

describe("deleting the examples", () => {
  it("says everything that goes and what stays, and why, and deletes that list", async () => {
    const server = serve(
      state([], { examples: examples({ conversations: 2, since: "2026-08-26T10:00:00.000Z", testRuns: 3, stay: [{ kind: "widget", id: "wgt_9", name: "Shown site", reason: "confirmed" }, { kind: "widget", id: "wgt_8", name: "Second site", reason: "used", by: "Front desk" }, { kind: "assistant", id: "ast_9", name: "Its assistant", reason: "used", by: "Shown site" }] }) }),
    );
    show();
    const { dialog, go } = await ask();
    for (const text of ["Widgets (1)", "Demo widget", "Assistants (1)", "Demo assistant", "Knowledge sources (1)", "Getting started (demo)", "2 conversations go with them, the first held on August 26, 2026.", "The results of 3 past test runs go with them.", "Shown site: a check before going live is confirmed on it", "Second site: it uses \"Front desk\", which is yours", "Its assistant: \"Shown site\" uses it"])
      expect(within(dialog).getByText(text), text).toBeTruthy();
    expect(within(dialog).queryByText(/Test sets/)).toBeNull();
    // One of each: the names say how many.
    expect(within(dialog).queryByText(/^To delete/)).toBeNull();
    // Enter does not delete: the focus is on the title.
    expect(document.activeElement?.textContent).toBe("Delete the examples?");
    server.now.setup = state([]);
    go();
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(server.sent).toEqual(["DELETE /v1/admin/examples?revision=r1"]);
    await waitFor(() => expect(screen.queryByRole("button", { name: "Delete the examples" })).toBeNull());
    // It says so, and the focus is on the card, not lost with the button.
    expect(screen.getByRole("status").textContent).toBe("Examples deleted.");
    await waitFor(() => expect(document.activeElement?.textContent).toBe("Getting started · 0 of 8 done"));
  });

  it("says how much goes and what stays before a long list of names", async () => {
    const more = [...examples().remove, { kind: "widget" as const, id: "wgt_2", name: "Second widget" }];
    serve(state([], { examples: examples({ remove: more, stay: [{ kind: "widget", id: "wgt_9", name: "Shown site", reason: "person" }] }) }));
    show();
    const { dialog } = await ask();
    const at = (text: string | RegExp) => dialog.textContent!.search(text);
    expect(within(dialog).getByText("To delete: 2 widgets, 1 assistant, and 1 knowledge source.")).toBeTruthy();
    expect([at("To delete"), at("These stay"), at(/Widgets \(2\)/)].every((x, i, all) => x >= 0 && (!i || x > all[i - 1]!))).toBe(true);
  });

  it("deletes nothing without a yes", async () => {
    const server = serve(state([], { examples: examples({ conversations: 1, since: "2026-12-08T10:00:00.000Z", testRuns: 1 }) }));
    show();
    const { dialog } = await ask();
    for (const text of ["1 conversation goes with them, held on December 8, 2026.", "The results of 1 past test run go with them."]) expect(within(dialog).getByText(text), text).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(server.sent).toEqual([]);
  });

  it("shows the list again when it changed meanwhile, and deletes only the one shown last", async () => {
    const server = serve(state([], { examples: examples() }), (revision) => {
      if (revision !== "r3") throw changed();
      return { removed: [] };
    });
    const intoView = vi.spyOn(Element.prototype, "scrollIntoView").mockImplementation(() => {});
    show();
    const { dialog, go } = await ask();
    server.now.setup = state([], { examples: examples({ revision: "r2", remove: examples().remove.slice(0, 1) }) });
    go();
    expect(await within(dialog).findByText("Something changed meanwhile, so nothing was deleted. This is the list now.")).toBeTruthy();
    expect(within(dialog).queryByText("Demo widget")).toBeNull();
    expect(server.sent).toEqual(["DELETE /v1/admin/examples?revision=r1"]);
    expect(document.activeElement?.textContent).toBe("Delete the examples?");
    expect(intoView).toHaveBeenCalledTimes(1);
    // Another list again: read from its beginning too.
    server.now.setup = state([], { examples: examples({ revision: "r3", remove: examples().remove.slice(1, 2) }) });
    go();
    expect(await within(dialog).findByText("Demo assistant")).toBeTruthy();
    expect(intoView).toHaveBeenCalledTimes(2);
    await waitFor(() => expect(within(dialog).getByRole("button", { name: "Delete the examples" }).hasAttribute("disabled")).toBe(false));
    go();
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(server.sent).toEqual(["r1", "r2", "r3"].map((r) => `DELETE /v1/admin/examples?revision=${r}`));
  });

  it("closes when nothing of the list is left to delete, and says any other refusal", async () => {
    let refusal: Error = new ApiError(500, "internal", undefined, undefined, "boom");
    const server = serve(state([], { examples: examples() }), () => {
      throw refusal;
    });
    show();
    const { dialog, go } = await ask();
    go();
    expect(await within(dialog).findByRole("alert")).toBeTruthy();
    // It stays in sight until the next answer: the window keeps its height at the press.
    const sure = within(dialog).getByRole("button", { name: "Delete the examples" });
    await waitFor(() => expect(sure.hasAttribute("disabled")).toBe(false));
    const seen: boolean[] = [];
    new MutationObserver(() => seen.push(!!within(dialog).queryByRole("alert"))).observe(dialog, { subtree: true, childList: true, attributes: true });
    go();
    await waitFor(() => expect(server.sent).toHaveLength(2));
    await waitFor(() => expect(sure.hasAttribute("disabled")).toBe(false));
    expect(new Set(seen)).toEqual(new Set([true]));
    refusal = changed();
    server.now.setup = state([]);
    go();
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });
});
