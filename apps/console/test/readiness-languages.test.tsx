// @vitest-environment happy-dom
// The readiness list (each item in words, confirming with the revision check) and the language controls (versions
// as data, the tabs, adding and removing a language, a refused field on a hidden tab).
import * as React from "react";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Outlet, RouterProvider, createMemoryHistory, createRootRoute, createRouter } from "@tanstack/react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AdminDefaults, ReadinessItem, WidgetReadiness } from "@m-ai-a/protocol";
import { I18nProvider, format, makeT } from "@m-ai-a/ui/i18n";
import { CATALOGS } from "../src/i18n";
import { classicHref, opensHere } from "../src/links";
import { LanguageTabs, useLanguageTabs } from "../src/languages/LanguageTabs";
import { languagesToAdd, missingTexts, versionNotes, versionTexts, versionValue } from "../src/languages/versions";
import { CHECK_TITLES, describeItem } from "../src/readiness/readinessText";

const { api, rights } = vi.hoisted(() => ({ api: vi.fn(), rights: { write: true } }));
vi.mock("../src/session/api", async (orig) => ({ ...(await orig<typeof import("../src/session/api")>()), api }));
vi.mock("../src/session/session", () => ({
  useSession: () => ({ state: { status: "signed-in", me: { type: "user" } }, can: (p: string) => p !== "config:write" || rights.write }),
  useSessionIfAny: () => null,
  useQueryKey: () => (...parts: unknown[]) => ["tenant", "me", ...parts],
}));
const { ReadinessList } = await import("../src/readiness/ReadinessList");
const { ApiError } = await import("../src/session/api");

const installation = {
  language: "it",
  languages: [
    { code: "it", name: "Italiano" },
    { code: "en", name: "English" },
    { code: "de", name: "Deutsch" },
  ],
} as AdminDefaults;

const en = { t: (s: string, ...a: unknown[]) => format(s, a), plural: (n: number, one: string, other: string) => format(n === 1 ? one : other, [n]), lang: "en" as const };
const it_ = { t: makeT("it", CATALOGS), plural: (n: number, one: string, other: string) => makeT("it", CATALOGS)(n === 1 ? one : other, n), lang: "it" as const };

beforeEach(() => {
  api.mockReset();
  rights.write = true;
});
afterEach(cleanup);

describe("readiness in words", () => {
  it("has a title for every check the server runs", () => {
    const checks = readFileSync(join(import.meta.dirname, "../../server/src/readiness/checks.ts"), "utf8").split("export const CHECKS")[1]!;
    const ids = [...checks.matchAll(/^ {4}id: "([a-z_]+)"/gm)].map((m) => m[1]!);
    expect(ids.length).toBeGreaterThan(15);
    expect(ids.filter((id) => !CHECK_TITLES[id])).toEqual([]);
  });

  it("words a channel's items as the classic console does", () => {
    const item = (reason: string | null, params: Record<string, unknown>, state: ReadinessItem["state"] = "todo") => ({ id: "channel", reason, params, state });
    expect(describeItem(en, installation, item("not_registered", { provider: "telegram" }))).toBe(
      "Telegram does not have this server's address for the channel as it is saved now, so messages may not arrive. Under Messaging, check the connection, then switch the channel off and on again.",
    );
    expect(describeItem(it_, installation, item("missing_fields", { fields: ["botToken", "customField"] }))).toBe("Campi del canale ancora da compilare: Token del bot, customField.");
    expect(describeItem(it_, installation, item(null, { provider: "simulator" }, "ok"))).toBe("Collegato a Simulatore e acceso.");
    expect(describeItem(en, installation, { id: "privacy_notice", reason: "channel_missing", params: {}, state: "todo" })).toBe(
      "The channel links no privacy notice. Enter its address in the channel's settings, under Answers.",
    );
  });

  it("names the widget editor's category of the privacy notice by the editor's own label", () => {
    // The label of the category in the widget editor (the classic console's views/widgets.js): a renamed category fails here.
    const widgets = readFileSync(join(import.meta.dirname, "../../server/static/admin/views/widgets.js"), "utf8");
    expect(widgets).toMatch(/key: "texts",\s*label: tx\("Texts for visitors"\)/);
    const missing = { id: "privacy_notice", reason: "missing", params: {}, state: "todo" as const };
    expect(describeItem(en, installation, missing)).toBe("The chat links no privacy notice. Enter its address in the widget, under “Texts for visitors”.");
    expect(describeItem(it_, installation, missing)).toBe("La chat non rimanda a nessuna informativa privacy. Inserisci l'indirizzo nel widget, in «Testi per i visitatori».");
  });

  it("says what an item found, by its check and reason", () => {
    const item = (id: string, reason: string | null, params: Record<string, unknown> = {}, state: ReadinessItem["state"] = "todo") => ({ id, reason, params, state });
    expect(describeItem(en, installation, item("sources", "failed", { sources: ["Website", "Guide"] }))).toBe(
      "Last sync failed: Website, Guide. Open the source to see why and sync it again.",
    );
    expect(describeItem(en, installation, item("privacy_review", null))).toBe(
      "Note here who reviewed the privacy notice and how this chat processes visitors' data.",
    );
    // A count that is not {0} still takes each language's singular or plural.
    const lines = (n: number) => item("assistant_languages", "missing", { lines: [{ reason: "missing", language: "de", texts: Array(n).fill("greeting") }] });
    expect(describeItem(en, installation, lines(1))).toBe("Deutsch: 1 text is only in the main language.");
    expect(describeItem(en, installation, lines(3))).toBe("Deutsch: 3 texts are only in the main language.");
    expect(describeItem(it_, installation, lines(3))).toBe(makeT("it", CATALOGS)("{0}: {1} texts are only in the main language.", "Deutsch", "3"));
    expect(describeItem(en, installation, item("a_new_check", "something"))).toBe("");
    // Answer languages (1.0.47): what visitors of a listed language notice, by language names.
    const answer = item("answer_languages", "no_texts", {
      lines: [
        { reason: "no_texts", language: "en", main: "it" },
        { reason: "no_interface", language: "hr", main: "it" },
        { reason: "note_off", languages: ["en", "hr"] },
      ],
    });
    expect(describeItem(en, installation, answer)).toContain(
      "English: answers come in this language, but the widget has no texts in it, so these visitors read the greeting and the suggested questions in Italiano. Add texts in English.",
    );
    expect(describeItem(en, installation, answer)).toContain("Hrvatski: answers come in this language, but the chat has no interface in it");
    expect(describeItem(it_, installation, answer)).toContain("Le risposte in English e Hrvatski non dicono in quale lingua è il testo ufficiale");
    expect(describeItem(en, installation, item("answer_languages", null, { languages: ["it", "en"], note: true }, "ok"))).toBe(
      "Answers only in Italiano and English; under them the language of the official text is named.",
    );
    expect(describeItem(it_, installation, item("answer_languages", null, { languages: ["it"], note: false }, "ok"))).toBe("Risponde solo in Italiano.");
  });
});

const readiness = (items: Partial<ReadinessItem>[]): WidgetReadiness => ({
  widgetId: "w1",
  widgetName: "Front desk",
  assistantId: "a1",
  assistantName: "Assistant",
  ready: false,
  open: { blocking: 1, advice: 0 },
  checkedAt: "2026-12-15T10:00:00Z",
  items: items.map((i) => ({
    id: "privacy_review",
    severity: "blocking",
    state: "todo",
    manual: true,
    confirmable: false,
    tags: [],
    reason: null,
    params: {},
    fix: { page: "knowledge", id: null },
    confirmation: null,
    fingerprint: "fp-1",
    revision: 0,
    ...i,
  })),
});

/** The list inside the console's router, as on a page. */
function show(ui: React.ReactNode) {
  const root = createRootRoute({ component: () => <>{ui}<Outlet /></> });
  const router = createRouter({ routeTree: root, history: createMemoryHistory({ initialEntries: ["/"] }) });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  client.setQueryData(["tenant", "me", "defaults"], installation);
  return render(
    <I18nProvider initial="en" catalogs={CATALOGS}>
      <QueryClientProvider client={client}>
        <RouterProvider router={router} />
      </QueryClientProvider>
    </I18nProvider>,
  );
}

describe("readiness list", () => {
  it("says whether the widget is ready and lists each item with its state and actions", async () => {
    show(<ReadinessList readiness={readiness([{}, { id: "retention", severity: "advice", state: "ok", manual: false, reason: "ok", fingerprint: null }])} />);
    expect(await screen.findByText("Not ready: 1 blocking item is open.")).toBeTruthy();
    const items = screen.getAllByRole("listitem");
    expect(within(items[0]!).getByText("To do")).toBeTruthy();
    expect(within(items[0]!).getByRole("button", { name: "Confirm…" })).toBeTruthy();
    // The page where it is fixed opens here once it has moved to the new console, else in the classic one, in a new
    // tab: as the page table says.
    const open = within(items[0]!).getByRole("link", { name: /Open/ });
    const fix = { pageId: "knowledge", open: null };
    expect(open.getAttribute("href")).toBe(opensHere(fix) ? "/knowledge" : classicHref(fix));
    expect(open.getAttribute("target")).toBe(opensHere(fix) ? null : "_blank");
    expect(within(items[1]!).getByText("Done")).toBeTruthy();
    expect(within(items[1]!).queryByRole("button")).toBeNull();
  });

  it("names the server's setting folded under «Technical details», never in the sentence", async () => {
    show(<ReadinessList readiness={readiness([{ id: "security_contact", severity: "advice", manual: false, reason: "not_https", fingerprint: null }, { id: "retention", manual: false, reason: "forever", fingerprint: null }])} />);
    const [contact, other] = await screen.findAllByRole("listitem");
    const details = contact!.querySelector("details")!;
    expect(details.open).toBe(false);
    expect(details.textContent).toContain("PUBLIC_BASE_URL");
    details.remove();
    expect(contact!.textContent).toMatch(/not https/);
    expect(contact!.textContent).not.toMatch(/PUBLIC_BASE_URL/);
    expect(other!.querySelector("details")).toBeNull();
  });

  it("lists what is for later in a group of its own, after the things to do, and never counts it", async () => {
    const outdated = { by: "Ada", at: "2026-12-01T10:00:00Z", note: "Opinion 12", scope: "widget", outdated: true } as ReadinessItem["confirmation"];
    const items = [{ id: "retention", manual: false, reason: "forever", fingerprint: null }, { severity: "advice" as const, later: true }];
    const view = show(<ReadinessList readiness={readiness(items)} />);
    const group = await screen.findByRole("group", { name: "When you sign the contract" });
    expect(within(group).getByText("For later")).toBeTruthy();
    expect(within(group).getByText("For the contract's documents: the chat works without it.")).toBeTruthy();
    expect(within(group).getByRole("button", { name: "Confirm…" })).toBeTruthy();
    const [todo, later] = screen.getAllByRole("list");
    expect(todo!.querySelector('[data-check="privacy_review"]')).toBeNull();
    expect(todo!.querySelector('[data-check="retention"]')).toBeTruthy();
    expect(later!.querySelector('[data-check="privacy_review"]')).toBeTruthy();
    view.unmount();
    // Confirmed, then a setting changed: said, not asked again; the person's note stands on its own line.
    show(<ReadinessList readiness={readiness([items[0]!, { severity: "advice", later: true, state: "confirmed", confirmation: outdated }])} />);
    const done = await screen.findByRole("group", { name: "When you sign the contract" });
    expect(within(done).getByText("Confirmed")).toBeTruthy();
    expect(within(done).getByText(/^Confirmed by Ada on .+\. Something in the chat has changed since\.$/)).toBeTruthy();
    expect(within(done).getByText("Note: Opinion 12")).toBeTruthy();
    expect(within(done).queryByRole("button", { name: "Confirm…" })).toBeNull();
    expect(done.textContent).not.toContain("confirm it again");
  });

  it("offers neither the update nor the withdrawal to who may not change the configuration", async () => {
    rights.write = false;
    const confirmation = { by: "Ada", at: "2026-12-01T10:00:00Z", note: "Opinion 12", scope: "widget", outdated: true } as ReadinessItem["confirmation"];
    show(<ReadinessList readiness={readiness([{ severity: "advice", later: true, state: "confirmed", confirmation }])} />);
    const done = await screen.findByRole("group", { name: "When you sign the contract" });
    expect(within(done).getByText("Note: Opinion 12")).toBeTruthy();
    expect(within(done).queryAllByRole("button")).toEqual([]);
  });

  it("shows the note someone else saved meanwhile before replacing it, with who and when", async () => {
    const by = (name: string, at: string, note: string) => ({ by: name, at, note, scope: "widget", outdated: true }) as ReadinessItem["confirmation"];
    const review = { severity: "advice", later: true, state: "confirmed" } as const;
    const mine = { ...review, confirmation: by("Ada", "2026-12-01T10:00:00Z", "Opinion 12"), revision: 3 };
    // The list behind is read again while the dialog is open, as on a page: the item it was opened on becomes the new one.
    let read: (r: WidgetReadiness) => void = () => {};
    const Page = () => {
      const [r, set] = React.useState(() => readiness([mine]));
      read = set;
      return <ReadinessList readiness={r} />;
    };
    show(<Page />);
    fireEvent.click(await screen.findByRole("button", { name: "Update the confirmation…" }));
    fireEvent.change(await screen.findByLabelText("Note (optional)"), { target: { value: "Opinion 14" } });
    const intoView = vi.spyOn(Element.prototype, "scrollIntoView");
    const meet = async (now: WidgetReadiness) => {
      api.mockRejectedValueOnce(new ApiError(409, "conflict", "changed", undefined, "changed"));
      api.mockResolvedValueOnce(now);
      const calls = api.mock.calls.length;
      fireEvent.click(screen.getByRole("button", { name: "Confirm" }));
      await waitFor(() => expect(api.mock.calls.length).toBe(calls + 2));
      act(() => read(now));
      expect(await screen.findByText(/^This item changed while you were reading it\./)).toBeTruthy();
    };
    // Only a setting changed: the saved note is still the one it started from.
    await meet(readiness([{ ...mine, fingerprint: "fp-2" }]));
    expect(screen.queryByText(/^Note saved meanwhile/)).toBeNull();
    // A colleague confirmed with another note, and a setting changed again.
    intoView.mockClear();
    await meet(readiness([{ ...review, confirmation: by("Grace", "2026-12-05T10:00:00Z", "Opinion 13"), fingerprint: "fp-3", revision: 4 }]));
    expect(await within(screen.getByRole("dialog")).findByText(/^Note saved meanwhile by Grace on .*2026.*: Opinion 13$/)).toBeTruthy();
    expect((screen.getByLabelText("Note (optional)") as HTMLTextAreaElement).value).toBe("Opinion 14");
    // Brought into view again: on a phone it opens below the fold.
    expect((intoView.mock.contexts.at(-1) as Element | undefined)?.textContent).toContain("Opinion 13");
    intoView.mockRestore();
    api.mockResolvedValue({});
    fireEvent.click(screen.getByRole("button", { name: "Confirm" }));
    await waitFor(() => expect(api.mock.calls.at(-1)![1].body).toEqual({ check: "privacy_review", note: "Opinion 14", fingerprint: "fp-3", revision: 4 }));
  });

  it("updates in place a confirmation once something has changed since, from its own note", async () => {
    const confirmation = { by: "Ada", at: "2026-12-01T10:00:00Z", note: "Opinion 12", scope: "widget", outdated: true } as ReadinessItem["confirmation"];
    show(<ReadinessList readiness={readiness([{ severity: "advice", later: true, state: "confirmed", confirmation, revision: 3 }])} />);
    fireEvent.click(await screen.findByRole("button", { name: "Update the confirmation…" }));
    const note = (await screen.findByLabelText("Note (optional)")) as HTMLTextAreaElement;
    expect(note.value).toBe("Opinion 12");
    expect(within(screen.getByRole("dialog")).getByText("Note here who reviewed the privacy notice and how this chat processes visitors' data.")).toBeTruthy();
    fireEvent.change(note, { target: { value: "Opinion 14" } });
    api.mockResolvedValue({});
    fireEvent.click(screen.getByRole("button", { name: "Confirm" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(api.mock.calls[0]).toEqual(["/v1/admin/widgets/w1/readiness/confirm", { method: "POST", body: { check: "privacy_review", note: "Opinion 14", fingerprint: "fp-1", revision: 3 } }]);
  });

  it("asks who reviewed it only while it is open, and claims no change it does not know of", async () => {
    const asked = "Note here who reviewed the privacy notice and how this chat processes visitors' data.";
    const view = show(<ReadinessList readiness={readiness([{ severity: "advice", later: true }])} />);
    expect(await screen.findByText(asked)).toBeTruthy();
    view.unmount();
    const confirmation = { by: "Ada", at: "2026-12-01T10:00:00Z", note: null, scope: "widget", outdated: false } as ReadinessItem["confirmation"];
    show(<ReadinessList readiness={readiness([{ severity: "advice", later: true, state: "confirmed", confirmation, fingerprint: null }])} />);
    expect(await screen.findByText(/^Confirmed by Ada on [^.]+\.$/)).toBeTruthy();
    expect(screen.queryByText(asked)).toBeNull();
    expect(screen.queryByText(/^Note:/)).toBeNull();
    expect(screen.queryByRole("button", { name: "Update the confirmation…" })).toBeNull();
    expect(screen.getByRole("button", { name: "Withdraw" })).toBeTruthy();
  });

  it("has no group when nothing is for later", async () => {
    show(<ReadinessList readiness={readiness([{}])} />);
    expect(await screen.findByText("To do")).toBeTruthy();
    expect(screen.queryByRole("group")).toBeNull();
  });

  it("confirms with the item's fingerprint and revision, and shows it again when it changed meanwhile, keeping the note", async () => {
    show(<ReadinessList readiness={readiness([{ revision: 4 }])} />);
    fireEvent.click(await screen.findByRole("button", { name: "Confirm…" }));
    const note = await screen.findByLabelText("Note (optional)");
    fireEvent.change(note, { target: { value: "DPO opinion of 3 December" } });
    api.mockRejectedValueOnce(new ApiError(409, "conflict", "changed", undefined, "changed"));
    api.mockResolvedValueOnce(readiness([{ revision: 5, fingerprint: "fp-2" }]));
    fireEvent.click(screen.getByRole("button", { name: "Confirm" }));
    expect(await screen.findByText("This item changed while you were reading it. It is shown again as it is now: read it, then confirm.")).toBeTruthy();
    expect(api.mock.calls[0]).toEqual([
      "/v1/admin/widgets/w1/readiness/confirm",
      { method: "POST", body: { check: "privacy_review", note: "DPO opinion of 3 December", fingerprint: "fp-1", revision: 4 } },
    ]);
    expect((screen.getByLabelText("Note (optional)") as HTMLTextAreaElement).value).toBe("DPO opinion of 3 December");

    api.mockResolvedValue({});
    fireEvent.click(screen.getByRole("button", { name: "Confirm" }));
    await waitFor(() => expect(api.mock.calls.at(-1)![1].body).toMatchObject({ fingerprint: "fp-2", revision: 5 }));
  });

  it("says when the item is not open any more, and when a withdrawal met a change", async () => {
    show(<ReadinessList readiness={readiness([{}, { id: "retention", state: "confirmed", confirmation: { by: "Ada", at: "2026-12-01T10:00:00Z", note: null, scope: "widget", outdated: false } as ReadinessItem["confirmation"] }])} />);
    fireEvent.click(await screen.findByRole("button", { name: "Confirm…" }));
    api.mockRejectedValueOnce(new ApiError(409, "conflict", "not_open", undefined, "not open"));
    fireEvent.click(await screen.findByRole("button", { name: "Confirm" }));
    expect(await screen.findByText("This item is not open any more: it changed meanwhile. Close this window to see the list as it is now.")).toBeTruthy();
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

    api.mockRejectedValueOnce(new ApiError(409, "conflict", "changed", undefined, "changed"));
    fireEvent.click(screen.getByRole("button", { name: "Withdraw" }));
    expect(await screen.findByText("This item changed meanwhile: it is shown as it is now.")).toBeTruthy();
    expect(screen.queryByText(/could not do this/)).toBeNull();
  });

  it("asks before dropping a typed note", async () => {
    show(<ReadinessList readiness={readiness([{}])} />);
    fireEvent.click(await screen.findByRole("button", { name: "Confirm…" }));
    fireEvent.change(await screen.findByLabelText("Note (optional)"), { target: { value: "Board decision" } });
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(await screen.findByText("You have changes that are not saved. Leave without saving them?")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Keep editing" }));
    expect((screen.getByLabelText("Note (optional)") as HTMLTextAreaElement).value).toBe("Board decision");
  });
});

describe("versions as data", () => {
  it("sends what a version's fields hold over what was saved, and leaves out an empty version", () => {
    expect(versionValue({ greeting: "Hi", extra: 1 }, { greeting: "", disclaimer: "Be careful" })).toEqual({ extra: 1, disclaimer: "Be careful" });
    expect(versionTexts(new Map([["en", { greeting: "Hi" }], ["de", {}]]))).toEqual({ en: { greeting: "Hi" } });
  });

  it("counts the main texts a version lacks, and says it before saving", () => {
    expect(missingTexts({ greeting: "Ciao", disclaimer: "", note: "x" }, { greeting: "Hi" })).toBe(1);
    expect(missingTexts({ greeting: "Ciao" }, {}, { greeting: false })).toBe(0);
    expect(
      versionNotes(en, installation, [
        { code: "en", missing: 2, onScreen: true },
        { code: "de", missing: 0, onScreen: true },
        { code: "fr", missing: 1, onScreen: true },
        { code: "es", missing: 1, onScreen: false },
      ]),
    ).toEqual(["English: 2 texts are only in the main language.", "Français: the chat has no interface in this language, so these texts are kept but not shown."]);
  });

  it("offers the interface languages not used yet, not the main texts' own", () => {
    expect(languagesToAdd(installation, ["en"], "it", "en").map((l) => l.code)).toEqual(["de"]);
    // Automatic main language: the installation's counts as the main texts'.
    expect(languagesToAdd(installation, [], null, "en").map((l) => l.code)).toEqual(["en", "de"]);
  });

  it("names the languages to add as the person reads them, then by their own name, in that order", () => {
    const many = { ...installation, languages: [{ code: "zh", name: "中文" }, { code: "de", name: "Deutsch" }, { code: "sq", name: "Shqip" }, { code: "it", name: "Italiano" }] };
    // Italian: albanese, cinese, tedesco; Italiano is its own name, so it is said once.
    expect(languagesToAdd(many, [], "en", "it")).toEqual([
      { code: "sq", name: "Shqip", local: "Albanese" },
      { code: "zh", name: "中文", local: "Cinese" },
      { code: "it", name: "Italiano", local: null },
      { code: "de", name: "Deutsch", local: "Tedesco" },
    ]);
    expect(languagesToAdd(many, [], "en", "en").map((l) => l.local)).toEqual(["Albanian", "Chinese", "German", "Italian"]);
  });
});

function Texts({ onRemove = () => {}, initial = ["en"], mainRequired = false }: { onRemove?: (code: string) => void; initial?: string[]; mainRequired?: boolean }) {
  const [codes, setCodes] = React.useState(initial);
  const tabs = useLanguageTabs();
  return (
    <form onSubmit={(e) => e.preventDefault()}>
      <LanguageTabs
        legend="Texts visitors read"
        installation={installation}
        mainLanguage="it"
        codes={codes}
        main={<input aria-label="Greeting (Italiano)" defaultValue="Ciao" required={mainRequired} />}
        version={(code) => <input aria-label={`Greeting (${code})`} required />}
        missing={(code) => (code === "en" ? 1 : 0)}
        onAdd={(code) => setCodes((c) => [...c, code])}
        onRemove={(code) => {
          setCodes((c) => c.filter((x) => x !== code));
          onRemove(code);
        }}
        tab={tabs.tab}
        onTab={tabs.onTab}
      />
    </form>
  );
}

describe("language tabs", () => {
  const wrap = (ui: React.ReactNode) =>
    render(
      <I18nProvider initial="en" catalogs={CATALOGS}>
        {ui}
      </I18nProvider>,
    );

  it("names each tab by its language, with what a version still lacks", () => {
    wrap(<Texts />);
    const [main, english] = screen.getAllByRole("tab");
    expect(main!.textContent).toBe("Italiano");
    expect(main!.getAttribute("aria-selected")).toBe("true");
    expect(english!.textContent).toBe("English1, 1 main text not yet in this language");
    expect((screen.getByLabelText("Greeting (en)").closest("[role=tabpanel]") as HTMLElement).hidden).toBe(true);
    // The number is said on screen too, while a version lacks texts.
    const said = /The number beside a language counts the main texts not yet written in it/;
    expect(screen.getByText(said)).toBeTruthy();
    cleanup();
    wrap(<Texts initial={[]} />);
    expect(screen.queryByText(said)).toBeNull();
  });

  it("adds a language from those left, and removes one after asking", async () => {
    const removed = vi.fn();
    wrap(<Texts onRemove={removed} />);
    fireEvent.keyDown(screen.getByRole("button", { name: "Add a language" }), { key: "Enter" });
    const choices = await screen.findAllByRole("menuitem");
    expect(choices.map((c) => c.textContent)).toEqual(["German Deutsch"]);
    expect(choices[0]!.querySelector("[lang=de]")!.textContent).toBe("Deutsch");
    fireEvent.click(choices[0]!);
    await waitFor(() => expect(screen.getByRole("tab", { name: "Deutsch" }).getAttribute("aria-selected")).toBe("true"));
    // The new language's first field takes the focus, not the button that opened the list.
    await waitFor(() => expect(document.activeElement).toBe(screen.getByLabelText("Greeting (de)")));

    fireEvent.click(screen.getByRole("button", { name: "Remove this language" }));
    expect(await screen.findByText("Remove the texts in Deutsch? They are deleted when you save.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Remove" }));
    expect(removed).toHaveBeenCalledWith("de");
    expect(screen.queryByRole("tab", { name: "Deutsch" })).toBeNull();
    expect(screen.getAllByRole("tab")[0]!.getAttribute("aria-selected")).toBe("true");
    // The question's button went with the language: the focus goes to the main texts' tab.
    await waitFor(() => expect(document.activeElement).toBe(screen.getAllByRole("tab")[0]));
  });

  it("shows the tab of a field the browser refuses", async () => {
    wrap(<Texts />);
    const hidden = screen.getByLabelText("Greeting (en)");
    await act(async () => {
      hidden.dispatchEvent(new Event("invalid", { cancelable: true }));
    });
    expect(screen.getByRole("tab", { name: /English/ }).getAttribute("aria-selected")).toBe("true");
    expect((hidden.closest("[role=tabpanel]") as HTMLElement).hidden).toBe(false);
  });

  it("shows only the first refused field's tab when one check refuses fields on two tabs", async () => {
    wrap(<Texts mainRequired />);
    fireEvent.click(screen.getByRole("tab", { name: /English/ }));
    const main = screen.getByLabelText("Greeting (Italiano)") as HTMLInputElement;
    main.value = "";
    await act(async () => {
      // The browser's order: every refused field, first to last, in one go.
      main.dispatchEvent(new Event("invalid", { cancelable: true }));
      screen.getByLabelText("Greeting (en)").dispatchEvent(new Event("invalid", { cancelable: true }));
    });
    expect((main.closest("[role=tabpanel]") as HTMLElement).hidden).toBe(false);
  });
});
