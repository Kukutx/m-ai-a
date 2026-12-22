// @vitest-environment happy-dom
// Saving a verified answer from another page (VerifyAnswerDialog): the answer it adds to is sent with the revision it
// was read at, and a save someone else's overtook (409 `changed`) keeps what was typed and offers to read it again. It
// is sent with what it is written for (a reply, a gap), the assistants concerned ticked; the window says it when one of
// them will not read the answer, and when the server could not mark the reply or the gap.
import * as React from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Outlet, RouterProvider, createMemoryHistory, createRootRoute, createRouter } from "@tanstack/react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { I18nProvider } from "@m-ai-a/ui/i18n";
import { CATALOGS } from "../src/i18n";

const api = vi.hoisted(() => vi.fn());
const can = vi.hoisted(() => vi.fn((_perm: string) => true));
vi.mock("../src/session/api", async (orig) => ({ ...(await orig<typeof import("../src/session/api")>()), api }));
vi.mock("../src/session/session", () => ({
  useSession: () => ({ can }),
  useQueryKey: () => (...parts: unknown[]) => ["tenant", "me", ...parts],
}));
const { VerifyAnswerDialog } = await import("../src/pages/knowledge/answers/VerifyAnswerDialog");
const { ApiError } = await import("../src/session/api");

beforeEach(() => {
  api.mockReset();
  can.mockReset().mockImplementation(() => true);
});
afterEach(cleanup);

const noop = () => {};

/** The dialog inside the console's router, as on a page. */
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

const ANSWERS = "/v1/admin/sources/src_1/answers";
const stored = (revision: number, question: string) => ({ id: "ans_1", sourceId: "src_1", question, answer: "Mornings.", revision, documentId: "doc_1" });

describe("saving a verified answer from another page", () => {
  it("sends the revision it read; overtaken, it keeps the typed text, reads the answer again and saves over the new one", async () => {
    let now = stored(3, "When is the desk open?");
    let reads = 0;
    const puts: Record<string, unknown>[] = [];
    // As the server: a PUT with an older revision is refused and saves nothing; without one, nothing is checked.
    api.mockImplementation(async (path: string, opts: { method?: string; body?: Record<string, unknown> } = {}) => {
      if (path === "/v1/admin/sources") return [{ id: "src_1", name: "FAQ", type: "answers" }];
      if (path === "/v1/admin/assistants") return [];
      if (path === "/v1/admin/evals") return { items: [] };
      if (path === ANSWERS && !opts.method) {
        const read = now;
        // Someone else adds a wording just after the dialog's first read, before its save.
        if (++reads === 1) now = stored(4, "When is the desk open?\nDesk hours");
        return [read];
      }
      if (path === ANSWERS && opts.method === "PUT") {
        const body = opts.body!;
        puts.push(body);
        if (body.revision !== undefined && body.revision !== now.revision) throw new ApiError(409, "conflict", "changed", { reason: "changed", revision: now.revision }, "changed");
        return (now = { ...now, question: String(body.question), answer: String(body.answer), revision: now.revision + 1 });
      }
      throw new Error(`unexpected ${opts.method ?? "GET"} ${path}`);
    });
    const onClose = vi.fn();
    show(<VerifyAnswerDialog question="When is the desk open?" answer="From nine." onClose={onClose} />);
    const typed = "From nine to one, Monday to Friday.";
    fireEvent.change(await screen.findByLabelText("Answer"), { target: { value: typed } });
    const save = () => fireEvent.submit(document.getElementById("verify-form")!);

    save();
    expect(await screen.findByText("Someone else saved a change meanwhile, so this was not saved.", { exact: false })).toBeTruthy();
    expect(puts).toEqual([{ id: "ans_1", revision: 3, question: "When is the desk open?", answer: typed }]);
    expect((screen.getByLabelText("Answer") as HTMLTextAreaElement).value).toBe(typed);
    expect(onClose).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Reload and keep my changes" }));
    expect(await screen.findByText("Reloaded as saved by the other person, with your changes kept.", { exact: false })).toBeTruthy();
    expect(screen.queryByText("Someone else saved a change meanwhile", { exact: false })).toBeNull();
    expect((screen.getByLabelText("Answer") as HTMLTextAreaElement).value).toBe(typed);

    // Saved over the other's save: its wording kept, this person's answer.
    save();
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(puts[1]).toEqual({ id: "ans_1", revision: 4, question: "When is the desk open?\nDesk hours", answer: typed });
    expect(now).toMatchObject({ question: "When is the desk open?\nDesk hours", answer: typed, revision: 5 });
  });
});

describe("what an answer is written for", () => {
  const QUESTION = "When is the desk open?";
  /** One answers source «FAQ», which only the first assistant reads; each save is kept in `puts`, and answered with `origin`. */
  function server(origin: Record<string, unknown>[]) {
    const puts: Record<string, unknown>[] = [];
    const added: string[] = [];
    const cases: unknown[] = [];
    api.mockImplementation(async (path: string, opts: { method?: string; body?: Record<string, unknown> } = {}) => {
      if (path === "/v1/admin/sources") return [{ id: "src_1", name: "FAQ", type: "answers" }];
      if (path === "/v1/admin/assistants")
        return [
          { id: "a1", name: "Front desk", sourceIds: ["src_1"] },
          { id: "a2", name: "Registry", sourceIds: [] },
          { id: "a3", name: "Library", sourceIds: [] },
        ];
      if (path === "/v1/admin/evals") return { items: [{ id: "e1", name: "Frequent questions" }] };
      if (path === ANSWERS && opts.method !== "PUT") return [];
      if (path === ANSWERS) {
        puts.push(opts.body!);
        return { ...stored(puts.length, String(opts.body!.question)), answer: opts.body!.answer, updatedAt: "2026-12-22T10:00:00Z", origin: origin[puts.length - 1] };
      }
      const assistant = /^\/v1\/admin\/assistants\/(.+)\/sources$/.exec(path)?.[1];
      if (assistant) return added.push(assistant), { sourceIds: ["src_1"] };
      if (path === "/v1/admin/evals/e1/cases") return cases.push(opts.body), {};
      throw new Error(`unexpected ${opts.method ?? "GET"} ${path}`);
    });
    return { puts, added, cases };
  }
  const box = (name: string) => screen.findByRole("checkbox", { name });
  const save = () => fireEvent.submit(document.getElementById("verify-form")!);

  it("goes with the save, and the assistants the question was asked in read it from then on", async () => {
    const { puts, added } = server([{ linked: true }]);
    const onSaved = vi.fn();
    const onClose = vi.fn();
    show(<VerifyAnswerDialog question={QUESTION} answer="From nine." askedIn={["a1", "a2"]} origin={{ gapKey: "abc" }} fromVisitor onSaved={onSaved} onClose={onClose} />);
    // The one that reads the source already cannot be unticked; the one the question was not asked in is left out.
    expect((await box("Front desk")).getAttribute("aria-checked")).toBe("true");
    expect((await box("Registry")).getAttribute("aria-checked")).toBe("true");
    expect((await box("Library")).getAttribute("aria-checked")).toBe("false");
    // Rewritten as the team would say it: the origin still says which question it answers.
    fireEvent.change(screen.getByLabelText("Question"), { target: { value: "Desk opening hours" } });
    save();
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(puts).toEqual([expect.objectContaining({ question: "Desk opening hours", origin: { gapKey: "abc" } })]);
    expect(added).toEqual(["a2"]);
    expect(onSaved).toHaveBeenCalledWith({ sourceId: "src_1", answerId: "ans_1", at: "2026-12-22T10:00:00Z" }, { inUse: true });
  });

  it("says what leaving out an assistant concerned means, and then does not call the question answered", async () => {
    server([{ linked: true }]);
    const onSaved = vi.fn();
    show(<VerifyAnswerDialog question={QUESTION} answer="From nine." askedIn={["a1", "a2"]} origin={{ gapKey: "abc" }} onSaved={onSaved} onClose={noop} />);
    const note = "The question was asked to Registry: without the tick it stays open there.";
    await box("Registry");
    expect(screen.queryByText(note)).toBeNull();
    fireEvent.click(await box("Registry"));
    expect(screen.getByText(note).closest('[role="status"]')).toBeTruthy();
    // One not concerned has nothing to say.
    fireEvent.click(await box("Library"));
    fireEvent.click(await box("Library"));
    expect(screen.getByText(note)).toBeTruthy();
    save();
    await waitFor(() => expect(onSaved).toHaveBeenCalledWith(expect.anything(), { inUse: false }));
    cleanup();
    show(<VerifyAnswerDialog question={QUESTION} answer="From nine." assistantId="a3" origin={{ messageId: "m1" }} onClose={noop} />);
    fireEvent.click(await box("Library"));
    expect(screen.getByText("Library gave this reply: without the tick it goes on answering as before.")).toBeTruthy();
  });

  it("stays open when the reply could not be marked, and saving again sends the same answer, its test case once", async () => {
    const { puts, cases } = server([{ linked: false }, { linked: true, corrected: true }]);
    const onSaved = vi.fn();
    const onClose = vi.fn();
    show(<VerifyAnswerDialog question={QUESTION} answer="From nine." assistantId="a1" origin={{ messageId: "m1" }} onSaved={onSaved} onClose={onClose} />);
    fireEvent.change(await screen.findByLabelText("Also add to a test set"), { target: { value: "e1" } });
    save();
    expect(await screen.findByText(/^Verified answer saved at .+, but it could not be marked as written for this question: save it again to mark it\.$/)).toBeTruthy();
    expect(onClose).not.toHaveBeenCalled();
    expect(onSaved).not.toHaveBeenCalled();
    save();
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(onSaved).toHaveBeenCalledWith(expect.anything(), { inUse: true });
    expect(puts.map((p) => [p.id, p.revision, p.question, p.origin])).toEqual([
      [undefined, undefined, QUESTION, { messageId: "m1" }],
      ["ans_1", 1, QUESTION, { messageId: "m1" }],
    ]);
    expect(cases).toHaveLength(1);
  });

  it("tells a role that cannot see the assistants when the reply's does not read the answer, before it closes", async () => {
    can.mockImplementation((perm) => perm !== "config:write");
    server([{ linked: true, corrected: false }]);
    const onSaved = vi.fn();
    const onClose = vi.fn();
    show(<VerifyAnswerDialog question={QUESTION} answer="From nine." assistantId="a2" origin={{ messageId: "m1" }} onSaved={onSaved} onClose={onClose} />);
    await screen.findByLabelText("Answer");
    expect(screen.queryByRole("checkbox")).toBeNull();
    save();
    expect(await screen.findByText(/^Verified answer saved at .+, but the assistant that gave this reply does not read “FAQ”: an admin can add it to that assistant's knowledge\.$/)).toBeTruthy();
    expect(onSaved).toHaveBeenCalledWith(expect.anything(), { inUse: false });
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
    // The dialog's own cross has the same name: the one in sight in the footer has the focus.
    const close = screen.getAllByRole("button", { name: "Close" }).find((b) => b.dataset["variant"] === "outline")!;
    expect(document.activeElement).toBe(close);
    fireEvent.click(close);
    expect(onClose).toHaveBeenCalled();
  });
});
