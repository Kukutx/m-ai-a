// @vitest-environment happy-dom
// The Knowledge forms on the console's form pattern (shell/form.tsx): the source form's basics shown and its settings
// with a good default under «Impostazioni avanzate», in the same place for every type; optional said in the label; a
// long hint split into one line and «?»; a disabled control that says why beside it; a refusal under the fold opens it.
import * as React from "react";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Outlet, RouterProvider, createMemoryHistory, createRootRoute, createRouter } from "@tanstack/react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { KnowledgeSource } from "@m-ai-a/protocol";
import { I18nProvider } from "@m-ai-a/ui/i18n";
import { CATALOGS } from "../src/i18n";

const api = vi.hoisted(() => vi.fn());
vi.mock("../src/session/api", async (orig) => ({ ...(await orig<typeof import("../src/session/api")>()), api }));
vi.mock("../src/session/session", () => ({
  useSession: () => ({ state: { status: "signed-in", me: { type: "user" } }, can: () => true }),
  useSessionIfAny: () => null,
  useQueryKey: () => (...parts: unknown[]) => ["tenant", "me", ...parts],
}));
const { SourceDialog } = await import("../src/pages/knowledge/SourceDialog");
const { UploadDialog } = await import("../src/pages/knowledge/UploadDialog");
const { SearchDialog } = await import("../src/pages/knowledge/SearchDialog");
const { VerifyAnswerDialog } = await import("../src/pages/knowledge/answers/VerifyAnswerDialog");
const { ApiError } = await import("../src/session/api");

beforeEach(() => {
  api.mockReset();
});
afterEach(cleanup);

function show(ui: React.ReactNode) {
  const root = createRootRoute({ component: () => <>{ui}<Outlet /></> });
  const router = createRouter({ routeTree: root, history: createMemoryHistory({ initialEntries: ["/"] }) });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <I18nProvider initial="en" catalogs={CATALOGS}>
      <QueryClientProvider client={client}>
        <RouterProvider router={router} />
      </QueryClientProvider>
    </I18nProvider>,
  );
}

const noop = () => {};
const described = (el: HTMLElement) =>
  (el.getAttribute("aria-describedby") ?? "")
    .split(/\s+/)
    .filter(Boolean)
    .map((id) => document.getElementById(id)?.textContent ?? `#${id} missing`);
/** The fold «Advanced settings», and the names of the fields in it, in order. */
const fold = () => {
  const details = screen.getByText("Advanced settings").closest("details")!;
  const names = [...details.querySelectorAll<HTMLElement>("input, select, textarea")].map((el) => document.querySelector(`label[for="${el.id}"]`)?.textContent ?? el.id);
  return { details, names };
};

async function newSource(type: string) {
  show(<SourceDialog source={null} onClose={noop} onCreated={noop} onCloseAutoFocus={noop} />);
  const kind = await screen.findByRole("combobox", { name: "Type" });
  fireEvent.change(kind, { target: { value: type } });
}

describe("the source form", () => {
  it("shows a website's basics and folds its number of pages and its sync, with a good default", async () => {
    await newSource("website");
    const { details, names } = fold();
    expect(details.open).toBe(false);
    expect(names).toEqual(["Max pages", "Keep in sync"]);
    expect((screen.getByRole("spinbutton", { name: "Max pages", hidden: true }) as HTMLInputElement).value).toBe("200");
    // The address's hint one line, the rest behind «?»; optional said in the label.
    expect(described(screen.getByRole("textbox", { name: "URL" }))).toEqual(["The start page: links are followed on the same site, under its folder."]);
    expect(screen.getByRole("button", { name: "More about URL" })).toBeTruthy();
    expect(screen.getByRole("textbox", { name: "Description (optional)" })).toBeTruthy();
  });

  it("keeps «?» on the same field whatever the kind: every address has it, the kind's line never", async () => {
    await newSource("website");
    for (const type of ["website", "sitemap", "api", "suggestions"]) {
      fireEvent.change(screen.getByRole("combobox", { name: "Type" }), { target: { value: type } });
      expect(screen.getAllByRole("button", { name: "More about URL" }), type).toHaveLength(1);
      expect(screen.queryByRole("button", { name: "More about Type" }), type).toBeNull();
      expect(described(screen.getByRole("textbox", { name: "URL" })), type).toHaveLength(1);
    }
  });

  it("puts the settings every crawled source has first in the fold, for an API and a feed as for a website", async () => {
    await newSource("api");
    let { names } = fold();
    expect(names.slice(0, 2)).toEqual(["Max items", "Keep in sync"]);
    expect(names).toContain("ID field (optional)");
    expect(names).toContain("Pagination");
    // An API's basics stay in view: where the items are and what makes a document.
    for (const name of ["Items path (optional)", "Title field", "Content fields"]) expect(screen.getByRole("textbox", { name })).toBeTruthy();
    cleanup();
    await newSource("suggestions");
    ({ names } = fold());
    expect(names.slice(0, 2)).toEqual(["Max items", "Keep in sync"]);
    expect(names).toContain("Rank field (optional)");
    for (const name of ["Items path (optional)", "Text field"]) expect(screen.getByRole("textbox", { name })).toBeTruthy();
  });

  it("Test, pressed with no address, says so on the URL field and focuses it; typed, the message goes", async () => {
    await newSource("api");
    const test = screen.getByRole("button", { name: "Test the API" }) as HTMLButtonElement;
    expect(test.disabled).toBe(false);
    fireEvent.click(test);
    const url = screen.getByRole("textbox", { name: "URL" });
    await waitFor(() => expect(document.activeElement).toBe(url));
    expect(described(url)).toContain("Write the URL to test.");
    expect(api).not.toHaveBeenCalled();
    fireEvent.change(url, { target: { value: "https://example.com/api/v1/news" } });
    expect(described(url)).not.toContain("Write the URL to test.");
  });

  it("opens the fold when the server refuses a value in it, and focuses that value", async () => {
    api.mockImplementation(async (path: string, opts: { method?: string } = {}) => {
      if (path === "/v1/admin/sources" && opts.method === "POST")
        throw new ApiError(400, "bad_request", undefined, [{ path: "maxPages", code: "too_big", origin: "number", maximum: 5000, message: "Too big" }] as unknown as Record<string, unknown>, "Invalid");
      throw new Error(`unexpected ${opts.method ?? "GET"} ${path}`);
    });
    await newSource("website");
    fireEvent.change(screen.getByRole("textbox", { name: "URL" }), { target: { value: "https://example.com/help/" } });
    fireEvent.submit(document.getElementById("source-form")!);
    await waitFor(() => expect(fold().details.open).toBe(true));
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("spinbutton", { name: "Max pages" })));
  });

  it("says in the warning colour, once who can read a saved source changes, that it applies at once", async () => {
    const saved = { id: "src_1", name: "Help", description: null, type: "website", url: "https://example.com/help/", access: ["public"], maxPages: 200, syncIntervalHours: 24, revision: 1 } as unknown as KnowledgeSource;
    show(<SourceDialog source={saved} onClose={noop} onCreated={noop} onCloseAutoFocus={noop} />);
    await screen.findByRole("textbox", { name: "URL" });
    expect(screen.queryByRole("note")).toBeNull();
    fireEvent.click(screen.getByRole("radio", { name: "Anyone signed in" }));
    const note = await screen.findByRole("note");
    expect(note.textContent).toContain("Changing who can read it applies to all stored documents immediately.");
    expect(described(screen.getByRole("radiogroup"))).toEqual(["Changing who can read it applies to all stored documents immediately."]);
  });
});

describe("the other Knowledge forms", () => {
  it("Upload, pressed with no file, says so on the field and focuses it instead of staying off", async () => {
    const source = { id: "src_1", name: "Help", type: "manual" } as unknown as KnowledgeSource;
    show(<UploadDialog source={source} onClose={noop} onCloseAutoFocus={noop} />);
    const upload = await screen.findByRole("button", { name: "Upload" });
    expect((upload as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(upload);
    const files = screen.getByLabelText("Files");
    await waitFor(() => expect(document.activeElement).toBe(files));
    expect(described(files)).toContain("Choose one or more files.");
    expect(api).not.toHaveBeenCalled();
  });

  it("Upload says of a file the server had no room to read to try again, not that the file is damaged", async () => {
    const source = { id: "src_1", name: "Help", type: "manual" } as unknown as KnowledgeSource;
    api.mockImplementation(async () => ({ results: [{ name: "resi.pdf", documentId: null, title: null, changed: false, code: "busy", error: "the server is busy reading other files" }] }));
    show(<UploadDialog source={source} onClose={noop} onCloseAutoFocus={noop} />);
    fireEvent.change(await screen.findByLabelText("Files"), { target: { files: [new File(["x"], "resi.pdf", { type: "application/pdf" })] } });
    fireEvent.click(screen.getByRole("button", { name: "Upload" }));
    expect(await screen.findByText("The server is busy. Try again in a moment.")).toBeTruthy();
    expect(screen.queryByText(/damaged/)).toBeNull();
  });

  it("Search says beside its button, in the warning colour, why an assistant without sources finds nothing", async () => {
    show(<SearchDialog assistants={[{ id: "a1", name: "Front desk", sourceIds: [] } as never]} onClose={noop} onCloseAutoFocus={noop} />);
    const search = await screen.findByRole("button", { name: "Search" });
    expect((search as HTMLButtonElement).disabled).toBe(true);
    expect(described(search)[0]).toContain("has no knowledge sources");
    expect(document.getElementById("search-no-sources")!.getAttribute("data-variant") ?? document.getElementById("search-no-sources")!.className).toMatch(/warning/);
  });

  it("Upload says at once that the files chosen are too many or too large, and sends nothing", async () => {
    api.mockResolvedValue({ results: [] });
    show(<UploadDialog source={{ id: "src_1", name: "Help", type: "manual" } as unknown as KnowledgeSource} onClose={noop} onCloseAutoFocus={noop} />);
    const files = await screen.findByLabelText("Files");
    expect(described(files).join(" ")).toContain("at most 25 files and 100 MB at a time, up to 20 MB each.");
    /** `n` files of `mb` megabytes, by their size only. */
    const choose = (n: number, mb: number) => fireEvent.change(files, { target: { files: Array.from({ length: n }, (_, i) => Object.defineProperty(new File(["x"], `sheet-${i + 1}.txt`), "size", { value: mb * 1024 * 1024 })) } });
    for (const [n, mb, said] of [
      [26, 1, "At most 25 files at a time: 26 are chosen."],
      [4, 21, "Files over 20 MB are not accepted: sheet-1.txt, sheet-2.txt, sheet-3.txt, …"],
      [6, 18, "At most 100 MB at a time: the files chosen are 108 MB in all."],
      [6, 16.7, "At most 100 MB at a time: the files chosen are 101 MB in all."],
    ] as const) {
      choose(n, mb);
      await waitFor(() => expect(described(files)).toContain(said));
      fireEvent.click(screen.getByRole("button", { name: "Upload" }));
    }
    expect(api).not.toHaveBeenCalled();
    choose(5, 20);
    await waitFor(() => expect(described(files).join(" ")).not.toMatch(/are chosen|in all|not accepted/));
    fireEvent.click(screen.getByRole("button", { name: "Upload" }));
    await waitFor(() => expect(api).toHaveBeenCalledTimes(1));
  });

  it("«Used by» says why an assistant that already reads the answers cannot be cleared", async () => {
    api.mockImplementation(async (path: string) => {
      if (path === "/v1/admin/sources") return [{ id: "src_1", name: "FAQ", type: "answers" }];
      if (path === "/v1/admin/assistants") return [{ id: "a1", name: "Front desk", sourceIds: ["src_1"] }, { id: "a2", name: "Registry", sourceIds: [] }];
      if (path === "/v1/admin/evals") return { items: [] };
      if (path === "/v1/admin/sources/src_1/answers") return [];
      throw new Error(`unexpected ${path}`);
    });
    show(<VerifyAnswerDialog question="When is the desk open?" answer="From nine." onClose={noop} />);
    const fixed = await screen.findByRole("checkbox", { name: "Front desk" });
    expect(fixed.hasAttribute("disabled") || fixed.getAttribute("data-disabled") !== null).toBe(true);
    expect(described(fixed)).toEqual(["It already reads these answers."]);
    expect(within(screen.getByRole("group", { name: "Used by" })).getByRole("checkbox", { name: "Registry" }).getAttribute("aria-describedby")).toBeNull();
  });
});
