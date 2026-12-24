// @vitest-environment happy-dom
// Saving a verified answer from another page (VerifyAnswerDialog): it opens on the answer the question already has, asks
// before it replaces one it did not show, and sends the revision it showed, so a save someone else's overtook (409
// `changed`) is refused, keeps what was typed and offers to read the answer again. It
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

/** What the button beside Save says: the window's own × is always «Close». */
const leave = () => screen.getAllByRole("button", { name: /^(Close|Cancel)$/ }).find((b) => b.dataset["variant"] === "outline")!.textContent;

const ANSWERS = "/v1/admin/sources/src_1/answers";
const stored = (revision: number, question: string) => ({ id: "ans_1", sourceId: "src_1", question, answer: "Mornings.", revision, documentId: "doc_1" });

describe("saving a verified answer from another page", () => {
  it("sends the revision it opened on; overtaken, it keeps the typed text, reads the answer again and saves over the new one", async () => {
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
        // Someone else adds a wording once the window is open, before its save.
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
    // Open on the answer that is there, not on the text the page suggests.
    expect(((await screen.findByLabelText("Answer")) as HTMLTextAreaElement).value).toBe("Mornings.");
    fireEvent.change(screen.getByLabelText("Answer"), { target: { value: typed } });
    const save = () => fireEvent.submit(document.getElementById("verify-form")!);

    save();
    expect(await screen.findByText("Someone else saved a change meanwhile, so this was not saved.", { exact: false })).toBeTruthy();
    expect(puts).toEqual([{ id: "ans_1", revision: 3, question: "When is the desk open?\nDesk hours", answer: typed }]);
    expect(now.answer).toBe("Mornings.");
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

describe("a question that already has an answer", () => {
  const typed = "From nine to one.";
  /** Two answers sources, the second with one answer; `put` are the saves. `meanwhile`: the lists as the save reads them. */
  function server(question: string, meanwhile?: { src_1: unknown[]; src_2: unknown[] }) {
    const put: Record<string, unknown>[] = [];
    let saving = false;
    const lists = { src_1: [] as unknown[], src_2: [{ ...stored(7, question), sourceId: "src_2" }] as unknown[] };
    api.mockImplementation(async (path: string, opts: { method?: string; body?: Record<string, unknown> } = {}) => {
      if (path === "/v1/admin/sources") return [{ id: "src_1", name: "FAQ", type: "answers" }, { id: "src_2", name: "Desk", type: "answers" }, { id: "src_3", name: "Site", type: "website" }];
      if (path === "/v1/admin/assistants") return [];
      if (path === "/v1/admin/evals") return { items: [] };
      const source = /^\/v1\/admin\/sources\/(src_[12])\/answers$/.exec(path)?.[1] as "src_1" | "src_2" | undefined;
      if (!source) throw new Error(`unexpected ${opts.method ?? "GET"} ${path}`);
      if (opts.method !== "PUT") return (saving && meanwhile ? meanwhile : lists)[source];
      put.push({ source, ...opts.body });
      return { ...stored(8, String(opts.body!.question)), answer: opts.body!.answer, updatedAt: "2026-12-22T10:00:00Z" };
    });
    return { put, save: () => ((saving = true), fireEvent.submit(document.getElementById("verify-form")!)) };
  }
  const field = async (label: string) => (await screen.findByLabelText(label)) as HTMLTextAreaElement & HTMLSelectElement;
  const asks = /^Replace the answer this question already has\? It is in “(.+)”: yours takes its place\.$/;

  it("opens on it, in the source that has it, whatever its wording there; edited, it is replaced with no question asked", async () => {
    const { put, save } = server("Opening hours\nWhen is the   DESK open?");
    const onClose = vi.fn();
    show(<VerifyAnswerDialog question="When is the desk open?" answer="From nine." fromVisitor onClose={onClose} />);
    expect((await field("Answer")).value).toBe("Mornings.");
    expect((await field("Save in")).value).toBe("src_2");
    // Another source, which does not have the question: the text the page suggests; back: the answer again.
    fireEvent.change(await field("Save in"), { target: { value: "src_1" } });
    expect((await field("Answer")).value).toBe("From nine.");
    fireEvent.change(await field("Save in"), { target: { value: "src_2" } });
    expect((await field("Answer")).value).toBe("Mornings.");
    fireEvent.change(await field("Answer"), { target: { value: typed } });
    save();
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(put).toEqual([{ source: "src_2", id: "ans_1", revision: 7, question: "Opening hours\nWhen is the   DESK open?", answer: typed, fromVisitor: true }]);
  });

  it("asks, its text in view, before it replaces one it did not show: another wording typed here", async () => {
    const { put, save } = server("Desk hours");
    const onClose = vi.fn();
    show(<VerifyAnswerDialog question="When is the desk open?" answer={typed} onClose={onClose} />);
    expect((await field("Answer")).value).toBe(typed);
    fireEvent.change(await field("Save in"), { target: { value: "src_2" } });
    fireEvent.change(await field("Question"), { target: { value: "desk hours" } });
    save();
    expect((await screen.findByText(asks)).textContent).toContain("“Desk”");
    expect(screen.getByText("Mornings.")).toBeTruthy();
    expect(put).toEqual([]);
    // Saved again without agreeing: asked again, nothing sent.
    save();
    expect(await screen.findByText(asks)).toBeTruthy();
    expect(put).toEqual([]);
    fireEvent.click(screen.getByRole("button", { name: "Replace" }));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(put).toEqual([{ source: "src_2", id: "ans_1", revision: 7, question: "Desk hours", answer: typed }]);
  });

  it("asks before it replaces one written while the window was open, and one whose source was picked after typing", async () => {
    const other = { ...stored(1, "When is the desk open?"), id: "ans_9", sourceId: "src_1", answer: "Closed." };
    const first = server("Something else", { src_1: [other], src_2: [] });
    show(<VerifyAnswerDialog question="When is the desk open?" answer={typed} onClose={noop} />);
    await field("Answer");
    first.save();
    expect(await screen.findByText(asks)).toBeTruthy();
    expect(screen.getByText("Closed.")).toBeTruthy();
    expect(first.put).toEqual([]);
    cleanup();
    const second = server("Desk hours");
    show(<VerifyAnswerDialog question="When is the desk open?" onClose={noop} />);
    fireEvent.change(await field("Answer"), { target: { value: typed } });
    fireEvent.change(await field("Question"), { target: { value: "Desk hours" } });
    fireEvent.change(await field("Save in"), { target: { value: "src_2" } });
    // What was typed stays, so that source's answer is not in sight.
    expect((await field("Answer")).value).toBe(typed);
    second.save();
    expect(await screen.findByText(asks)).toBeTruthy();
    expect(second.put).toEqual([]);
  });

  it("takes a visitor's message of several lines as one question, and finds one kept with masked data", async () => {
    server("Good morning");
    show(<VerifyAnswerDialog question={"Good morning\n\nWhen is the desk open?"} answer={typed} fromVisitor onClose={noop} />);
    expect((await field("Question")).value).toBe("Good morning When is the desk open?");
    // Not the answer to a greeting.
    expect((await field("Answer")).value).toBe(typed);
    cleanup();
    server("Who reads [email]?");
    show(<VerifyAnswerDialog question="Who reads [e-mail hidden]?" answer={typed} fromVisitor onClose={noop} />);
    expect((await field("Answer")).value).toBe("Mornings.");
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

  it("offers to close what is saved, also when saving it again fails, and to cancel what was typed since", async () => {
    server([{ linked: false }]);
    const served = api.getMockImplementation()!;
    let tries = 0;
    api.mockImplementation(async (path: string, opts: { method?: string } = {}) => {
      if (opts.method === "PUT" && ++tries > 1) throw new ApiError(503, "unavailable", "unavailable", {}, "unavailable");
      return served(path, opts);
    });
    show(<VerifyAnswerDialog question={QUESTION} answer="From nine." assistantId="a1" origin={{ messageId: "m1" }} onClose={noop} />);
    const answer = await screen.findByLabelText("Answer");
    expect(leave()).toBe("Cancel");
    save();
    await screen.findByText(/could not be marked as written for this question/);
    expect(leave()).toBe("Close");
    fireEvent.change(answer, { target: { value: "From ten." } });
    expect(leave()).toBe("Cancel");
    fireEvent.change(answer, { target: { value: "From nine." } });
    expect(leave()).toBe("Close");
    save();
    await waitFor(() => expect(tries).toBe(2));
    await waitFor(() => expect((screen.getByRole("button", { name: "Save" }) as HTMLButtonElement).disabled).toBe(false));
    expect(leave()).toBe("Close");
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
    // An effect moves it there, after the message is drawn.
    await waitFor(() => expect(document.activeElement).toBe(close));
    fireEvent.click(close);
    expect(onClose).toHaveBeenCalled();
  });
});

describe("an answer written from a conversation", () => {
  type Check = { texts?: string[]; masked?: string[]; partial?: boolean; unchecked?: string[]; everyDetail?: boolean };
  /** The visitor's e-mail and phone, which the server hides in what is saved; `more` is what else it says of each check. */
  const hide = (text: string) => text.replaceAll("luca.verdi@example.com", "[email]").replaceAll("+39 000 000 0000", "[phone]");
  function server(more: (n: number) => Check = () => ({}), o: { answers?: unknown[]; failing?: { use?: string; cases?: boolean; put?: boolean } } = {}) {
    const checks: Record<string, unknown>[] = [];
    const puts: Record<string, unknown>[] = [];
    const uses: string[] = [];
    const cases: Record<string, unknown>[] = [];
    const down = () => new ApiError(503, "unavailable", "unavailable", {}, "unavailable");
    api.mockImplementation(async (path: string, opts: { method?: string; body?: Record<string, unknown> } = {}) => {
      if (path === "/v1/admin/sources") return [{ id: "src_1", name: "FAQ", type: "answers" }];
      if (path === "/v1/admin/assistants") return [{ id: "a1", name: "Front desk", sourceIds: [] }, { id: "a2", name: "Library", sourceIds: [] }];
      if (path === "/v1/admin/evals") return { items: [{ id: "e1", name: "Basics" }] };
      if (path === "/v1/admin/conversations/conv_1/without-visitor-data") {
        checks.push(opts.body!);
        const texts = opts.body!.texts as string[];
        const all = texts.join("\n");
        const masked = [...(all.includes("luca.verdi@example.com") ? ["email"] : []), ...(all.includes("+39 000 000 0000") ? ["phone"] : [])];
        return { texts: texts.map(hide), masked, partial: false, unchecked: [], everyDetail: false, ...more(checks.length) };
      }
      if (path === ANSWERS && opts.method !== "PUT") return o.answers ?? [];
      if (path === ANSWERS) {
        if (o.failing?.put) throw down();
        puts.push(opts.body!);
        return { ...stored(puts.length, hide(String(opts.body!.question))), answer: hide(String(opts.body!.answer)), updatedAt: "2026-12-22T10:00:00Z", origin: { linked: true } };
      }
      const assistant = /^\/v1\/admin\/assistants\/(.+)\/sources$/.exec(path)?.[1];
      if (assistant) {
        uses.push(assistant);
        if (o.failing?.use === assistant) throw down();
        return { id: assistant, sourceIds: ["src_1"] };
      }
      if (path === "/v1/admin/evals/e1/cases") {
        if (o.failing?.cases) throw down();
        return cases.push(...(opts.body!.cases as Record<string, unknown>[])), {};
      }
      throw new Error(`unexpected ${opts.method ?? "GET"} ${path}`);
    });
    return { checks, puts, uses, cases, failing: o.failing ?? {} };
  }
  const value = async (label: string) => ((await screen.findByLabelText(label)) as HTMLTextAreaElement).value;
  const save = () => fireEvent.submit(document.getElementById("verify-form")!);
  const NOT_HIDDEN = "Read the texts before saving: names, addresses and ID numbers are not hidden.";
  const NOT_SAVED = "Not saved yet: check the texts, then save.";
  const dialog = (over: Partial<React.ComponentProps<typeof VerifyAnswerDialog>> = {}) =>
    show(<VerifyAnswerDialog question="When is the desk open?" answer="Mornings." conversationId="conv_1" fromVisitor onClose={noop} {...over} />);

  it("opens with the visitor's details hidden, says which kinds and what is never hidden, and saves for that conversation", async () => {
    const { checks, puts, cases } = server();
    const onClose = vi.fn();
    dialog({ question: "Write to luca.verdi@example.com", answer: "We will write to luca.verdi@example.com.", origin: { messageId: "m1" }, onClose });
    expect(await value("Question")).toBe("Write to [e-mail hidden]");
    expect(await value("Answer")).toBe("We will write to [e-mail hidden].");
    expect(screen.getByText("Personal data: e-mail hidden. It stays hidden when saved.")).toBeTruthy();
    expect(screen.getByText(NOT_HIDDEN)).toBeTruthy();
    expect(screen.queryByText(/^Not checked/)).toBeNull();
    expect(checks[0]).toEqual({ texts: ["Write to luca.verdi@example.com", "We will write to luca.verdi@example.com."], fromVisitor: true });
    fireEvent.change(screen.getByLabelText("Also add to a test set"), { target: { value: "e1" } });
    save();
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(puts).toEqual([expect.objectContaining({ question: "Write to [email]", answer: "We will write to [email].", conversationId: "conv_1", fromVisitor: true, questionFromVisitor: true })]);
    expect(cases).toEqual([expect.objectContaining({ expectedAnswer: "We will write to [email].", conversationId: "conv_1", fromVisitor: true })]);
  });

  it("stops a save whose text holds more of them: shown hidden first, saved the next time", async () => {
    const { puts, checks } = server();
    dialog();
    fireEvent.change(await screen.findByLabelText("Answer"), { target: { value: "Call +39 000 000 0000 or the office, +39 000 111 2222." } });
    expect(screen.queryByText(/^Personal data/)).toBeNull();
    save();
    const said = await screen.findByText(`Personal data: phone number hidden. It stays hidden when saved. ${NOT_SAVED}`);
    await waitFor(() => expect(document.activeElement?.contains(said)).toBe(true));
    expect(await value("Answer")).toBe("Call [phone number hidden] or the office, +39 000 111 2222.");
    expect(puts).toEqual([]);
    save();
    await waitFor(() => expect(puts).toHaveLength(1));
    expect(puts[0]!["answer"]).toBe("Call [phone] or the office, +39 000 111 2222.");
    // The texts just shown are not checked again.
    expect(checks).toHaveLength(2);
  });

  it("checks an answer saved before, which the window opens on, too", async () => {
    const { puts } = server(undefined, { answers: [{ ...stored(2, "When is the desk open?"), answer: "Ask luca.verdi@example.com." }] });
    dialog();
    expect(await value("Answer")).toBe("Ask luca.verdi@example.com.");
    save();
    expect(await screen.findByText(/^Personal data: e-mail hidden\./)).toBeTruthy();
    expect(await value("Answer")).toBe("Ask [e-mail hidden].");
    expect(puts).toEqual([]);
  });

  it("says what could not be checked, also when it came to be so before saving", async () => {
    const line = (what: string) => `Not checked: ${what}. Check e-mails and numbers too.`;
    const LONG = "part of the conversation, which is too long";
    const ACTIONS = "the results of the assistant's actions";
    for (const [more, words] of [
      [{ partial: true }, LONG],
      [{ unchecked: ["images"] }, "the pictures sent"],
      [{ partial: true, unchecked: ["actions", "images"] }, `${LONG}, the pictures sent, and ${ACTIONS}`],
    ] as const) {
      server(() => ({ ...more, unchecked: [...("unchecked" in more ? more.unchecked : [])] }));
      dialog();
      expect(await screen.findByText(line(words)), words).toBeTruthy();
      cleanup();
    }
    for (const [more, words] of [[{ partial: true }, LONG], [{ unchecked: ["actions"] }, ACTIONS]] as const) {
      const { puts } = server((n) => (n > 1 ? { ...more } as Check : {}));
      dialog();
      await screen.findByLabelText("Answer");
      expect(screen.queryByText(line(words))).toBeNull();
      save();
      expect(await screen.findByText(line(words)), words).toBeTruthy();
      expect(screen.getByText(NOT_SAVED)).toBeTruthy();
      expect(puts).toEqual([]);
      save();
      await waitFor(() => expect(puts).toHaveLength(1));
      cleanup();
    }
  });

  it("checks the question lines an answer has together with those typed, shows them, and saves what it showed", async () => {
    const there = { ...stored(2, "When is the desk open?\nCan you write to luca.verdi@example.com?"), answer: "Mornings." };
    const { checks, puts, cases } = server(undefined, { answers: [there] });
    const onClose = vi.fn();
    dialog({ onClose });
    fireEvent.change(await screen.findByLabelText("Question"), { target: { value: "When is the desk open?\nAnd on Saturdays?" } });
    fireEvent.change(screen.getByLabelText("Also add to a test set"), { target: { value: "e1" } });
    save();
    expect(await screen.findByText(`Personal data: e-mail hidden. It stays hidden when saved. ${NOT_SAVED}`)).toBeTruthy();
    expect(await value("Question")).toBe("When is the desk open?\nCan you write to [e-mail hidden]?\nAnd on Saturdays?");
    expect(puts).toEqual([]);
    save();
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(puts).toEqual([expect.objectContaining({ id: "ans_1", revision: there.revision, question: "When is the desk open?\nCan you write to [email]?\nAnd on Saturdays?" })]);
    expect(checks).toHaveLength(2);
    expect(cases[0]!["question"]).toBe("When is the desk open?");
  });

  it("asks in the test case the question as the window shows it: a line changed after the stop is not kept", async () => {
    const there = { ...stored(2, "Opening times, luca.verdi@example.com\nWhen is the desk open? I am Maria Rossi, [email]"), answer: "Mornings." };
    for (const [edit, asked] of [
      [(q: string) => q, "When is the desk open? I am Maria Rossi, [email]"],
      [(q: string) => q.replace(" I am Maria Rossi, [e-mail hidden]", ""), "Opening times, [email]"],
    ] as const) {
      const { puts, cases } = server(undefined, { answers: [there] });
      const onClose = vi.fn();
      dialog({ question: "When is the desk open? I am Maria Rossi, luca.verdi@example.com", onClose });
      fireEvent.change(await screen.findByLabelText("Also add to a test set"), { target: { value: "e1" } });
      save();
      expect(await screen.findByText(new RegExp(NOT_SAVED))).toBeTruthy();
      fireEvent.change(screen.getByLabelText("Question"), { target: { value: edit(await value("Question")) } });
      save();
      await waitFor(() => expect(onClose).toHaveBeenCalled());
      expect(cases[0]!["question"]).toBe(asked);
      expect(puts[0]!["question"]).toContain(asked);
      cleanup();
    }
  });

  it("shows the texts as saved when more was hidden in them than the check showed", async () => {
    server((n) => (n > 1 ? { texts: ["When is the desk open?", "Call +39 000 000 0000."], masked: [] } as Check : {}));
    const onSaved = vi.fn();
    const onClose = vi.fn();
    dialog({ onSaved, onClose });
    fireEvent.change(await screen.findByLabelText("Answer"), { target: { value: "Call +39 000 000 0000." } });
    save();
    expect(await screen.findByText(/^Verified answer saved at .+ with more personal data hidden: these are the texts as saved\.$/)).toBeTruthy();
    expect(await value("Answer")).toBe("Call [phone number hidden].");
    // No check had found it: named all the same.
    expect(screen.getByText("Personal data: phone number hidden. It stays hidden when saved.")).toBeTruthy();
    expect(onSaved).toHaveBeenCalledTimes(1);
    expect(onClose).not.toHaveBeenCalled();
  });

  it("shows the texts as saved also when a later step fails", async () => {
    server((n) => (n > 1 ? { texts: ["When is the desk open?", "Call +39 000 000 0000."], masked: [] } as Check : {}), { failing: { cases: true } });
    dialog();
    fireEvent.change(await screen.findByLabelText("Answer"), { target: { value: "Call +39 000 000 0000." } });
    fireEvent.change(await screen.findByLabelText("Also add to a test set"), { target: { value: "e1" } });
    save();
    expect(await screen.findByText(/^The answer is saved, but it is not yet added/)).toBeTruthy();
    expect(await value("Answer")).toBe("Call [phone number hidden].");
    expect(screen.getByText("Personal data: phone number hidden. It stays hidden when saved.")).toBeTruthy();
    expect(leave()).toBe("Close");
  });

  it("goes on saying what an answer saved is not yet, until a save finishes it", async () => {
    const LEFT = "The answer is saved, but it is not yet added to the test set Basics. Save again to finish.";
    const { failing } = server(undefined, { failing: { cases: true } });
    const onSaved = vi.fn();
    const onClose = vi.fn();
    dialog({ onSaved, onClose });
    fireEvent.change(await screen.findByLabelText("Also add to a test set"), { target: { value: "e1" } });
    save();
    expect(await screen.findByText(LEFT)).toBeTruthy();
    // The next try fails earlier, then one stops to show what it hides.
    failing.put = true;
    save();
    await waitFor(() => expect((screen.getByRole("button", { name: "Save" }) as HTMLButtonElement).disabled).toBe(true));
    expect(await screen.findByText(LEFT)).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Answer"), { target: { value: "Call +39 000 000 0000." } });
    save();
    expect(await screen.findByText(new RegExp(NOT_SAVED))).toBeTruthy();
    expect(screen.getByText(LEFT)).toBeTruthy();
    expect(leave()).toBe("Cancel");
    fireEvent.change(screen.getByLabelText("Answer"), { target: { value: "Mornings." } });
    fireEvent.click(screen.getAllByRole("button", { name: "Close" }).find((b) => b.dataset["variant"] === "outline")!);
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(onSaved).toHaveBeenCalledTimes(1);
  });

  it("says when there are too many details to compare, and stops a save where it is news", async () => {
    const { puts } = server((n) => (n > 1 ? { everyDetail: true } : {}));
    dialog();
    await screen.findByLabelText("Answer");
    save();
    expect(await screen.findByText(`Too many to compare: check what is hidden and the numbers left. ${NOT_SAVED}`)).toBeTruthy();
    expect(puts).toEqual([]);
    cleanup();
    server(() => ({ everyDetail: true }));
    dialog({ answer: "Call +39 000 000 0000." });
    expect(await screen.findByText("Personal data: phone number hidden. It stays hidden when saved. Too many to compare: check what is hidden and the numbers left.")).toBeTruthy();
  });

  it("names what is hidden in the texts as they are now, and too many to compare only for the last check", async () => {
    const TOO_MANY = "Too many to compare: check what is hidden and the numbers left.";
    server((n) => ({ everyDetail: n === 1 }), { failing: { cases: true } });
    dialog({ question: "Write to luca.verdi@example.com", answer: "Call +39 000 000 0000." });
    expect(await screen.findByText(`Personal data: e-mail hidden and phone number hidden. It stays hidden when saved. ${TOO_MANY}`)).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Answer"), { target: { value: "Mornings." } });
    expect(screen.getByText(`Personal data: e-mail hidden. It stays hidden when saved. ${TOO_MANY}`)).toBeTruthy();
    fireEvent.change(await screen.findByLabelText("Also add to a test set"), { target: { value: "e1" } });
    save();
    expect(await screen.findByText(/^The answer is saved, but it is not yet added/)).toBeTruthy();
    expect(screen.getByText("Personal data: e-mail hidden. It stays hidden when saved.")).toBeTruthy();
  });

  it("does not show the form when the check fails, and tries again", async () => {
    server((n) => {
      if (n === 1) throw new ApiError(503, "unavailable", "unavailable", {}, "unavailable");
      return {};
    });
    dialog({ answer: "We will write to luca.verdi@example.com." });
    expect(await screen.findByText("The conversation could not be loaded")).toBeTruthy();
    expect(screen.queryByLabelText("Answer")).toBeNull();
    expect((screen.getByRole("button", { name: "Save" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await value("Answer")).toBe("We will write to [e-mail hidden].");
  });

  it("says nothing of it where there is no conversation behind the question", async () => {
    const { checks } = server();
    dialog({ conversationId: undefined });
    expect(await value("Answer")).toBe("Mornings.");
    expect(screen.queryByText(NOT_HIDDEN)).toBeNull();
    save();
    await waitFor(() => expect(api).toHaveBeenCalledWith(ANSWERS, expect.objectContaining({ method: "PUT" })));
    expect(checks).toEqual([]);
  });

  it("says what a save that failed halfway did not do; saving again finishes it, repeating no step", async () => {
    const { puts, uses, cases, failing } = server(undefined, { failing: { use: "a2" } });
    const onSaved = vi.fn();
    const onClose = vi.fn();
    dialog({ askedIn: ["a1", "a2"], onSaved, onClose });
    fireEvent.change(await screen.findByLabelText("Also add to a test set"), { target: { value: "e1" } });
    save();
    expect(await screen.findByText("The answer is saved, but it is not yet used by Library and added to the test set Basics. Save again to finish.")).toBeTruthy();
    expect([puts.length, uses, cases]).toEqual([1, ["a1", "a2"], []]);
    delete failing.use;
    save();
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(puts.map((p) => p["id"])).toEqual([undefined, "ans_1"]);
    expect(uses).toEqual(["a1", "a2", "a2"]);
    expect(cases).toHaveLength(1);
    expect(onSaved).toHaveBeenCalledTimes(1);
    expect(onSaved).toHaveBeenCalledWith(expect.anything(), { inUse: true });
  });

  it("closed after such a save, tells the page of the answer that is saved", async () => {
    server(undefined, { failing: { cases: true } });
    const onSaved = vi.fn();
    const onClose = vi.fn();
    dialog({ assistantId: "a1", onSaved, onClose });
    fireEvent.change(await screen.findByLabelText("Also add to a test set"), { target: { value: "e1" } });
    save();
    expect(await screen.findByText("The answer is saved, but it is not yet added to the test set Basics. Save again to finish.")).toBeTruthy();
    expect(onSaved).not.toHaveBeenCalled();
    fireEvent.click(screen.getAllByRole("button", { name: "Close" }).find((b) => b.dataset["variant"] === "outline")!);
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(onSaved).toHaveBeenCalledWith({ sourceId: "src_1", answerId: "ans_1", at: "2026-12-22T10:00:00Z" }, { inUse: true });
  });
});
