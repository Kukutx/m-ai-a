// @vitest-environment happy-dom
// The Knowledge windows as the #262 review asked (docs/console-texts.md): the answers window says what it is in one
// line, with no internal term, and the rest behind «?»; its title reads well whatever the source's name. Who can read a
// source is said in the glossary's words (rule 8), the classic console's. «Prova» is never a disabled button.
import * as React from "react";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Outlet, RouterProvider, createMemoryHistory, createRootRoute, createRouter } from "@tanstack/react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { KnowledgeSource } from "@m-ai-a/protocol";
import { I18nProvider, type Lang } from "@m-ai-a/ui/i18n";
import { CATALOGS } from "../src/i18n";

const api = vi.hoisted(() => vi.fn());
/** Whether the person may change the knowledge (an editor), or only read it. */
const rights = vi.hoisted(() => ({ write: true }));
vi.mock("../src/session/api", async (orig) => ({ ...(await orig<typeof import("../src/session/api")>()), api }));
vi.mock("../src/session/session", () => ({
  useSession: () => ({ state: { status: "signed-in", me: { type: "user" } }, can: (p: string) => rights.write || !p.endsWith(":write") }),
  useSessionIfAny: () => null,
  useQueryKey: () => (...parts: unknown[]) => ["tenant", "me", ...parts],
}));
const { AnswersDialog } = await import("../src/pages/knowledge/answers/AnswersDialog");
const { SourceDialog } = await import("../src/pages/knowledge/SourceDialog");
const { accessText } = await import("../src/pages/knowledge/sourceWords");

beforeEach(() => {
  api.mockReset();
  rights.write = true;
});
afterEach(cleanup);

function show(ui: React.ReactNode, lang: Lang = "en") {
  const root = createRootRoute({ component: () => <>{ui}<Outlet /></> });
  const router = createRouter({ routeTree: root, history: createMemoryHistory({ initialEntries: ["/"] }) });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <I18nProvider initial={lang} catalogs={CATALOGS}>
      <QueryClientProvider client={client}>
        <RouterProvider router={router} />
      </QueryClientProvider>
    </I18nProvider>,
  );
}

const noop = () => {};
/** One line at 1366 px (docs/console-texts.md rule 2): about 90 characters. */
const ONE_LINE = 90;

describe("the answers window", () => {
  const source = { id: "src_1", name: "Risposte dell'anagrafe", type: "answers", documentCount: 1 } as unknown as KnowledgeSource;
  for (const lang of ["en", "it"] as const) {
    it(`says what it is in one line, without internal terms, and the rest behind «?» (${lang})`, async () => {
      api.mockResolvedValue([]);
      show(<AnswersDialog source={source} onClose={noop} onCloseAutoFocus={noop} />, lang);
      const dialog = await screen.findByRole("dialog");
      const description = dialog.querySelector<HTMLElement>('[data-slot="dialog-description"]')!;
      const line = (description.querySelector("span") ?? description).textContent!.trim();
      expect(line.length).toBeLessThanOrEqual(ONE_LINE);
      expect(line).not.toMatch(/embedding|modello di/i);
      // How it works: behind «?», closed, in plain words.
      const help = within(description).getByRole("button");
      const more = document.getElementById(help.getAttribute("aria-controls")!)!;
      expect(more.hidden).toBe(true);
      fireEvent.click(help);
      expect(more.hidden).toBe(false);
      expect(more.textContent).not.toMatch(/embedding/i);
    });
  }

  it("is named by the source alone, which reads well whatever the name: «Risposte dell'anagrafe · risposte verificate» said «risposte» twice", async () => {
    api.mockResolvedValue([]);
    show(<AnswersDialog source={source} onClose={noop} onCloseAutoFocus={noop} />, "it");
    expect(await screen.findByRole("dialog", { name: "Risposte dell'anagrafe" })).toBeTruthy();
  });

  describe("opened on one answer («See the answer», as the classic console's openAnswer)", () => {
    const at = "2026-12-20T10:00:00Z";
    const ANSWERS = [
      { id: "va_1", question: "When is the office open?", answer: "Monday to Friday, 9 to 12.", updatedAt: at, updatedBy: null, questionFromVisitor: false },
      { id: "va_2", question: "How do I renew my ID card?\nID card renewal", answer: "Book at the front desk.", updatedAt: at, updatedBy: null, questionFromVisitor: false },
    ];

    it("shows it in the editor to those who may change it", async () => {
      api.mockResolvedValue(ANSWERS);
      show(<AnswersDialog source={source} answerId="va_2" onClose={noop} onCloseAutoFocus={noop} />);
      const question = (await screen.findByRole("textbox", { name: "Question" })) as HTMLTextAreaElement;
      expect(question.value).toBe("How do I renew my ID card?\nID card renewal");
    });

    it("keeps the search when an answer found with it is opened and left", async () => {
      api.mockResolvedValue(ANSWERS);
      show(<AnswersDialog source={source} onClose={noop} onCloseAutoFocus={noop} />);
      const search = () => screen.findByRole("searchbox", { name: "Search the answers" }) as Promise<HTMLInputElement>;
      fireEvent.change(await search(), { target: { value: "renew" } });
      fireEvent.click(screen.getAllByRole("button", { name: /^Edit the answer to/ })[0]!);
      await screen.findByRole("textbox", { name: "Question" });
      fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
      expect((await search()).value).toBe("renew");
    });

    it("lists it, searched for by its first question, to those who only read", async () => {
      rights.write = false;
      api.mockResolvedValue(ANSWERS);
      show(<AnswersDialog source={source} answerId="va_2" onClose={noop} onCloseAutoFocus={noop} />);
      const search = (await screen.findByRole("searchbox", { name: "Search the answers" })) as HTMLInputElement;
      expect(search.value).toBe("How do I renew my ID card?");
      const list = screen.getByRole("list", { name: "Verified answers" });
      expect(within(list).getAllByRole("listitem")).toHaveLength(1);
      expect(screen.queryByRole("textbox", { name: "Question" })).toBeNull();
    });

    it("says that one deleted meanwhile is gone, above the whole list", async () => {
      api.mockResolvedValue(ANSWERS);
      show(<AnswersDialog source={source} answerId="va_9" onClose={noop} onCloseAutoFocus={noop} />, "it");
      expect(await screen.findByText("Nel frattempo questa risposta è stata eliminata.")).toBeTruthy();
      expect(within(screen.getByRole("list", { name: "Risposte verificate" })).getAllByRole("listitem")).toHaveLength(2);
    });
  });
});

describe("who can read a source", () => {
  const GLOSSARY = {
    en: ["Everyone", "Anyone signed in", "Only these groups"],
    it: ["Tutti", "Chi ha effettuato l'accesso", "Solo questi gruppi"],
  } as const;
  for (const lang of ["en", "it"] as const) {
    it(`offers the glossary's three choices (${lang})`, async () => {
      show(<SourceDialog source={null} onClose={noop} onCreated={noop} onCloseAutoFocus={noop} />, lang);
      const group = await screen.findByRole("radiogroup");
      expect(within(group).getAllByRole("radio").map((r) => r.getAttribute("id") && document.querySelector(`label[for="${r.id}"]`)?.textContent)).toEqual(GLOSSARY[lang]);
    });
  }

  it("says the same words in the list of sources", () => {
    const t = (k: string, ...v: unknown[]) => k.replace(/\{(\d+)\}/g, (_, i) => String(v[Number(i)]));
    expect([accessText(t, ["public"]), accessText(t, ["users"])]).toEqual(["Everyone", "Anyone signed in"]);
  });
});

describe("«Prova l'API» and «Prova il feed»", () => {
  for (const [type, name] of [["api", "Prova l'API"], ["suggestions", "Prova il feed"]]) {
    it(`is never off: with no address it marks the URL field and focuses it (${type})`, async () => {
      show(<SourceDialog source={null} onClose={noop} onCreated={noop} onCloseAutoFocus={noop} />, "it");
      fireEvent.change(await screen.findByRole("combobox", { name: "Tipo" }), { target: { value: type } });
      const test = screen.getByRole("button", { name }) as HTMLButtonElement;
      expect(test.disabled).toBe(false);
      fireEvent.click(test);
      const url = screen.getByRole("textbox", { name: "URL" });
      await waitFor(() => expect(document.activeElement).toBe(url));
      expect(url.getAttribute("aria-invalid")).toBe("true");
      expect(document.getElementById(`${url.id}-error`)?.textContent).toBe("Scrivi l'URL da provare.");
      expect(api).not.toHaveBeenCalled();
    });
  }
});
