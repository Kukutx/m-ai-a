// @vitest-environment happy-dom
// Saving a verified answer from another page (VerifyAnswerDialog): the answer it adds to is sent with the revision it
// was read at, and a save someone else's overtook (409 `changed`) keeps what was typed and offers to read it again.
import * as React from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Outlet, RouterProvider, createMemoryHistory, createRootRoute, createRouter } from "@tanstack/react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { I18nProvider } from "@m-ai-a/ui/i18n";
import { CATALOGS } from "../src/i18n";

const api = vi.hoisted(() => vi.fn());
vi.mock("../src/session/api", async (orig) => ({ ...(await orig<typeof import("../src/session/api")>()), api }));
vi.mock("../src/session/session", () => ({
  useSession: () => ({ can: () => true }),
  useQueryKey: () => (...parts: unknown[]) => ["tenant", "me", ...parts],
}));
const { VerifyAnswerDialog } = await import("../src/pages/knowledge/answers/VerifyAnswerDialog");
const { ApiError } = await import("../src/session/api");

beforeEach(() => {
  api.mockReset();
});
afterEach(cleanup);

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
