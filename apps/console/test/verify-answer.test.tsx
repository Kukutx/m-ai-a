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
    // Not from a conversation: nothing is hidden, and nothing says so.
    expect(screen.queryByText(/^Only e-mails, phone numbers/)).toBeNull();
    const save = () => fireEvent.submit(document.getElementById("verify-form")!);

    save();
    expect(await screen.findByText("Someone else saved a change meanwhile, so this was not saved.", { exact: false })).toBeTruthy();
    expect(puts).toEqual([{ id: "ans_1", revision: 3, question: "When is the desk open?", answer: typed }]);
    // The focus is on the way out, not lost with the Save button.
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Reload and keep my changes" }));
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

  it("starts from the answer the source already has, says that saving replaces it, and saves what is shown", async () => {
    const puts: Record<string, unknown>[] = [];
    serve({ answers: () => [stored(3, "When is the desk open?")], puts });
    show(<VerifyAnswerDialog question="When is the desk open?" answer="From nine." onClose={() => {}} />);
    expect(((await screen.findByLabelText("Answer")) as HTMLTextAreaElement).value).toBe("Mornings.");
    expect(screen.getByText(REPLACES)).toBeTruthy();
    // Another question: the suggestion, and no note.
    fireEvent.change(screen.getByLabelText("Question"), { target: { value: "Where is the desk?" } });
    expect((screen.getByLabelText("Answer") as HTMLTextAreaElement).value).toBe("From nine.");
    expect(screen.queryByText(REPLACES)).toBeNull();
  });

  it("shows an answer saved meanwhile before replacing it", async () => {
    const puts: Record<string, unknown>[] = [];
    let reads = 0;
    serve({ answers: () => (++reads === 1 ? [] : [stored(3, "When is the desk open?")]), puts });
    show(<VerifyAnswerDialog question="When is the desk open?" answer="From nine." onClose={() => {}} />);
    expect(((await screen.findByLabelText("Answer")) as HTMLTextAreaElement).value).toBe("From nine.");
    save();
    expect(await screen.findByText(REPLACES)).toBeTruthy();
    expect(puts).toEqual([]);
    expect((screen.getByLabelText("Answer") as HTMLTextAreaElement).value).toBe("Mornings.");
    save();
    await waitFor(() => expect(puts).toEqual([{ id: "ans_1", revision: 3, question: "When is the desk open?", answer: "Mornings." }]));
  });

  it("hides what the visitor wrote about themselves before saving, says so, and saves with the conversation", async () => {
    const puts: Record<string, unknown>[] = [];
    const checks: string[][] = [];
    serve({
      puts,
      hide: (texts) => {
        checks.push(texts);
        // As the server: the visitor's own e-mail and phone are hidden; the office's number stays.
        const out = texts.map((x) => x.replace("luca.verdi@example.com", "[email]").replace("+39 000 000 0000", "[phone]"));
        const all = texts.join("\n");
        return { texts: out, masked: [...(all.includes("luca.verdi@example.com") ? ["email"] : []), ...(all.includes("+39 000 000 0000") ? ["phone"] : [])] };
      },
    });
    const onSaved = vi.fn();
    show(<VerifyAnswerDialog question="Write to luca.verdi@example.com" answer="We will write to luca.verdi@example.com." conversationId="conv_1" fromVisitor onSaved={onSaved} onClose={() => {}} />);
    expect(((await screen.findByLabelText("Question")) as HTMLTextAreaElement).value).toBe("Write to [e-mail hidden]");
    expect((screen.getByLabelText("Answer") as HTMLTextAreaElement).value).toBe("We will write to [e-mail hidden].");
    expect(screen.getByText("Hidden because the visitor wrote it about themselves: [e-mail hidden]. It stays hidden when saved.")).toBeTruthy();
    // What is hidden, by name: names and postal addresses are left to the person.
    expect(screen.getByText(/^Only e-mails, phone numbers, tax codes, IBANs, VAT and card numbers are hidden\. Check names, addresses, birth dates and ID numbers yourself\.$/)).toBeTruthy();
    // Typed after the dialog opened: hidden at Save, shown, not saved yet.
    fireEvent.change(screen.getByLabelText("Answer"), { target: { value: "Call +39 000 000 0000 or the office, +39 000 111 2222." } });
    save();
    expect(await screen.findByText("Hidden because the visitor wrote it about themselves: [e-mail hidden] and [phone number hidden]. It stays hidden when saved.")).toBeTruthy();
    expect(puts).toEqual([]);
    expect((screen.getByLabelText("Answer") as HTMLTextAreaElement).value).toBe("Call [phone number hidden] or the office, +39 000 111 2222.");
    await waitFor(() => expect(document.activeElement?.textContent).toContain("Hidden because the visitor wrote it about themselves"));
    save();
    await waitFor(() => expect(puts).toHaveLength(1));
    expect(puts[0]).toMatchObject({ question: "Write to [e-mail hidden]", answer: "Call [phone number hidden] or the office, +39 000 111 2222.", conversationId: "conv_1", fromVisitor: true });
    expect(JSON.stringify(puts)).not.toMatch(/luca\.verdi|000 000 0000/);
    expect(checks[0]).toEqual(["Write to luca.verdi@example.com", "We will write to luca.verdi@example.com."]);
    // Read in full, no pictures or actions: no line saying it was not.
    for (const line of [TOO_LONG, PICTURES, ACTIONS, BOTH]) expect(screen.queryByText(line)).toBeNull();
  });

  it("says when the conversation was too long to check in full, also when it grew that long before saving", async () => {
    const puts: Record<string, unknown>[] = [];
    let calls = 0;
    serve({ puts, hide: (texts) => ({ texts, masked: [], partial: ++calls > 1 }) });
    show(<VerifyAnswerDialog question="When is the desk open?" answer="Mornings." conversationId="conv_1" onClose={() => {}} />);
    await screen.findByLabelText("Question");
    expect(screen.queryByText(TOO_LONG)).toBeNull();
    // Grown past what is read while the dialog was open: said and shown first, nothing saved yet.
    save();
    expect(await screen.findByText(TOO_LONG)).toBeTruthy();
    expect(puts).toEqual([]);
    await waitFor(() => expect(document.activeElement?.textContent).toBe(TOO_LONG));
    // Seen: the next Save saves.
    save();
    await waitFor(() => expect(puts).toHaveLength(1));
    // Too long from the start: said when the dialog opens.
    cleanup();
    serve({ puts: [], hide: (texts) => ({ texts, masked: [], partial: true }) });
    show(<VerifyAnswerDialog question="When is the desk open?" answer="Mornings." conversationId="conv_1" onClose={() => {}} />);
    expect(await screen.findByText(TOO_LONG)).toBeTruthy();
  });

  it("says when the assistant read pictures or results of actions, which are not checked, also when that came before saving", async () => {
    const puts: Record<string, unknown>[] = [];
    let calls = 0;
    serve({ puts, hide: (texts) => ({ texts, masked: [], unchecked: ++calls > 1 ? ["actions"] : [] }) });
    show(<VerifyAnswerDialog question="Where is my request?" answer="It is open." conversationId="conv_1" onClose={() => {}} />);
    await screen.findByLabelText("Question");
    expect(screen.queryByText(ACTIONS)).toBeNull();
    // An action was called while the dialog was open: said and shown first, nothing saved yet.
    save();
    expect(await screen.findByText(ACTIONS)).toBeTruthy();
    expect(puts).toEqual([]);
    await waitFor(() => expect(document.activeElement?.textContent).toBe(ACTIONS));
    save();
    await waitFor(() => expect(puts).toHaveLength(1));
    // Pictures, or pictures and actions, from the start: said when the dialog opens.
    for (const [unchecked, line] of [[["images"], PICTURES], [["images", "actions"], BOTH]] as const) {
      cleanup();
      serve({ puts: [], hide: (texts) => ({ texts, masked: [], unchecked: [...unchecked] }) });
      show(<VerifyAnswerDialog question="Where is my request?" answer="It is open." conversationId="conv_1" onClose={() => {}} />);
      expect(await screen.findByText(line)).toBeTruthy();
    }
  });

  it("gives no reason for a tax code or a card number, hidden whoever wrote it (a picture the assistant read, say)", async () => {
    serve({ puts: [], hide: (texts) => ({ texts: texts.map((x) => x.replace("RSSMRA80A00H501U", "[tax id]")), masked: ["email", "taxId"] }) });
    show(<VerifyAnswerDialog question="My tax code?" answer="It is RSSMRA80A00H501U." conversationId="conv_1" onClose={() => {}} />);
    expect(await screen.findByText("Hidden: [e-mail hidden] and [tax ID hidden]. It stays hidden when saved.")).toBeTruthy();
    expect(screen.queryByText(/wrote it about themselves/)).toBeNull();
    // Texts with more details than are compared: every one hidden, whoever wrote it; also when found at Save.
    for (const atOpen of [true, false]) {
      cleanup();
      const puts: Record<string, unknown>[] = [];
      let calls = 0;
      serve({ puts, hide: (texts) => (atOpen || ++calls > 1 ? { texts: texts.map(() => "[email], [phone]"), masked: ["email", "phone"], everyDetail: true } : { texts, masked: [] }) });
      show(<VerifyAnswerDialog question="Numbers?" answer="Many numbers." conversationId="conv_1" onClose={() => {}} />);
      await screen.findByLabelText("Question");
      if (!atOpen) save();
      expect(await screen.findByText("Hidden: [e-mail hidden] and [phone number hidden]. It stays hidden when saved."), String(atOpen)).toBeTruthy();
      expect(puts).toEqual([]);
    }
  });

  it("says what a save that failed halfway saved and what not; saving again finishes it without repeating a step", async () => {
    const puts: Record<string, unknown>[] = [];
    const uses: string[] = [];
    const cases: unknown[] = [];
    let refuse = true;
    serve({
      puts,
      assistants: [{ id: "ast_1", name: "Front desk", sourceIds: [] }, { id: "ast_2", name: "Library", sourceIds: [] }],
      sets: [{ id: "set_1", name: "Basics" }],
      use: (id) => {
        uses.push(id);
        if (id === "ast_2" && refuse) {
          refuse = false;
          throw new ApiError(503, "unavailable", "unavailable", {}, "unavailable");
        }
        return { id, sourceIds: ["src_1"] };
      },
      cases,
    });
    const onSaved = vi.fn();
    const onClose = vi.fn();
    show(<VerifyAnswerDialog question="When is the desk open?" answer="From nine." onSaved={onSaved} onClose={onClose} />);
    fireEvent.click(await screen.findByLabelText("Library"));
    fireEvent.change(screen.getByLabelText("Also add to a test set"), { target: { value: "set_1" } });
    // No conversation's assistant: a source that exists is used by the assistants ticked by hand.
    fireEvent.click(screen.getByLabelText("Front desk"));
    save();
    const said = "The answer is saved, but it is not yet used by Library and added to the test set Basics. Saving again finishes this, without saving anything twice.";
    expect(await screen.findByText(said)).toBeTruthy();
    expect(puts).toHaveLength(1);
    expect(uses).toEqual(["ast_1", "ast_2"]);
    expect(cases).toEqual([]);
    // The reason and what is left take the focus, so they are read out and scrolled into view.
    expect(document.activeElement?.textContent).toContain(said);
    save();
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    // The same answer updated, not a second one; the assistant added before not added again; one test case.
    expect(puts).toHaveLength(2);
    expect(puts[1]).toMatchObject({ id: "ans_new" });
    expect(uses).toEqual(["ast_1", "ast_2", "ast_2"]);
    expect(cases).toHaveLength(1);
    expect(onSaved).toHaveBeenCalledTimes(1);
  });

  it("closed after a save that failed halfway, the page shows the answer as saved", async () => {
    serve({ puts: [], assistants: [{ id: "ast_1", name: "Front desk", sourceIds: [] }], use: () => Promise.reject(new ApiError(503, "unavailable", "unavailable", {}, "unavailable")) });
    const onSaved = vi.fn();
    const onClose = vi.fn();
    show(<VerifyAnswerDialog question="When is the desk open?" answer="From nine." assistantId="ast_1" onSaved={onSaved} onClose={onClose} />);
    await screen.findByLabelText("Answer");
    save();
    expect(await screen.findByText("used by Front desk", { exact: false })).toBeTruthy();
    expect(onSaved).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(onSaved).toHaveBeenCalledWith(expect.objectContaining({ id: "ans_new" }));
  });

  it("puts the first focus on the first field once it shows, not on Cancel while it loads", async () => {
    serve({ puts: [] });
    show(<VerifyAnswerDialog question="When is the desk open?" answer="From nine." onClose={() => {}} />);
    const first = await screen.findByLabelText("Save in");
    await waitFor(() => expect(document.activeElement).toBe(first));
  });

  it("while it loads, the focus is on the dialog itself, not on Cancel", async () => {
    api.mockImplementation(() => new Promise(() => {}));
    show(<VerifyAnswerDialog question="When is the desk open?" answer="From nine." onClose={() => {}} />);
    await screen.findByText("Loading…");
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("dialog")));
  });

  it("after a failed save puts the focus on the reason, just above the actions", async () => {
    serve({ puts: [], refusePut: true });
    show(<VerifyAnswerDialog question="When is the desk open?" answer="From nine." onClose={() => {}} />);
    await screen.findByLabelText("Answer");
    save();
    const alert = await screen.findByRole("alert");
    const box = document.activeElement as HTMLElement;
    expect(box.contains(alert)).toBe(true);
    expect(box.closest("form")).toBe(document.getElementById("verify-form"));
    expect(box.nextElementSibling).toBeNull();
  });
});

const REPLACES = "This question already has a verified answer here: the Answer shows it, and saving replaces it.";
const TOO_LONG = "The conversation is too long to check in full: check e-mails and numbers too.";
const PICTURES = "The visitor sent pictures, which are not checked: check e-mails and numbers too.";
const ACTIONS = "The assistant used actions, whose results are not checked: check e-mails and numbers too.";
const BOTH = "The visitor sent pictures and the assistant used actions, which are not checked: check e-mails and numbers too.";
const save = () => fireEvent.submit(document.getElementById("verify-form")!);

/** The server, as the dialog reads and writes it. */
function serve(o: {
  puts: Record<string, unknown>[];
  answers?: () => unknown[];
  assistants?: { id: string; name: string; sourceIds: string[] }[];
  sets?: { id: string; name: string }[];
  hide?: (texts: string[]) => { texts: string[]; masked: string[]; partial?: boolean; unchecked?: string[]; everyDetail?: boolean };
  use?: (id: string) => unknown;
  cases?: unknown[];
  refusePut?: boolean;
}) {
  let saved: Record<string, unknown> | null = null;
  api.mockImplementation(async (path: string, opts: { method?: string; body?: Record<string, unknown> } = {}) => {
    if (path === "/v1/admin/sources") return [{ id: "src_1", name: "FAQ", type: "answers" }];
    if (path === "/v1/admin/assistants") return o.assistants ?? [];
    if (path === "/v1/admin/evals") return { items: o.sets ?? [] };
    if (path === ANSWERS && !opts.method) return o.answers?.() ?? [];
    if (path === ANSWERS && opts.method === "PUT") {
      o.puts.push(opts.body!);
      if (o.refusePut) throw new ApiError(500, "internal", "internal", {}, "internal");
      saved = { id: "ans_new", sourceId: "src_1", revision: 1, documentId: "doc_1", ...saved, ...opts.body, ...(opts.body!.id ? {} : { id: saved?.id ?? "ans_new" }) };
      return saved;
    }
    if (path === "/v1/admin/conversations/conv_1/without-visitor-data") return { partial: false, unchecked: [], everyDetail: false, ...o.hide!(opts.body!.texts as string[]) };
    const use = /^\/v1\/admin\/assistants\/([^/]+)\/sources$/.exec(path);
    if (use && opts.method === "POST") return o.use!(use[1]!);
    if (path === "/v1/admin/evals/set_1/cases" && opts.method === "POST") return void o.cases!.push(...(opts.body!.cases as unknown[]));
    throw new Error(`unexpected ${opts.method ?? "GET"} ${path}`);
  });
}
