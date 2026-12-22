// @vitest-environment happy-dom
/**
 * Console (1.0.55): the verified answers editor stays open after a save, so typing goes on while it saves. An answer
 * changed during its save stays the one edited: the form is compared with what was saved (what was typed since stays
 * «Unsaved changes», typing it back clears it), and the next save goes over the revision that save made. Runs on
 * happy-dom, in English, with a server the test answers.
 */
import { beforeAll, describe, expect, it, vi } from "vitest";

// The widget editor loads the widget's look from the built widget, which a browser test environment cannot resolve: the
// editor is not needed here, only the names other views take from it.
vi.mock("../static/admin/views/widgets.js", () => ({ widgets: () => {}, choice: () => null, disclosure: () => null, secretBox: () => null }));

let answersDialog: (s: { id: string; name: string }, o?: { answerId?: string }) => Promise<void>;

/** The bodies of the PUTs sent, and the way to answer the one waiting. */
const puts: Array<Record<string, unknown>> = [];
let release: (() => void) | null = null;
let revision = 1;
let stored = { id: "ans_1", question: "Come si rinnova la carta?", answer: "In comune.", revision, updatedAt: "2026-12-21T10:00:00Z", questionFromVisitor: false };

const turn = () => new Promise((r) => setTimeout(r, 0));
const settle = async () => {
  for (let i = 0; i < 8; i++) await turn();
};
const reply = (body: unknown, status = 200) => ({ ok: status < 400, status, headers: new Headers(), json: async () => body, text: async () => JSON.stringify(body) });

beforeAll(async () => {
  localStorage.setItem("m-ai-a-admin-lang", "en");
  sessionStorage.setItem("m-ai-a-admin-key", "ga_cs_test");
  (globalThis as any).fetch = async (url: string, init: { method?: string; body?: string } = {}) => {
    const path = String(url).split("?")[0];
    const method = init.method ?? "GET";
    if (path === "/v1/admin/me") return reply({ type: "user", id: "usr_1", name: "Anna", role: "editor", permissions: ["knowledge:read", "knowledge:write"], tenantId: "ten_1", brand: {} });
    if (path === "/v1/admin/sources/src_1/answers" && method === "GET") return reply([stored]);
    if (path === "/v1/admin/sources/src_1/answers" && method === "PUT") {
      const body = JSON.parse(init.body ?? "{}");
      puts.push(body);
      // Held until the test answers it, as a slow server would.
      await new Promise<void>((resolve) => (release = resolve));
      revision += 1;
      stored = { ...stored, question: body.question, answer: body.answer, revision, updatedAt: "2026-12-21T10:05:00Z" };
      return reply(stored);
    }
    return reply({ items: [] });
  };
  // @ts-expect-error plain browser module without types
  const auth = await import("../static/admin/lib/auth.js");
  await auth.signedIn();
  // Signing in may move to the first page this role sees: that move is over before a dialog opens, as leaving a page
  // closes its dialogs.
  await settle();
  // @ts-expect-error plain browser module without types
  ({ answersDialog } = await import("../static/admin/views/answers.js"));
});

describe("verified answers editor: an answer changed while it saves", () => {
  it("keeps the change unsaved against what was saved, and saves next over the revision that save made", async () => {
    await answersDialog({ id: "src_1", name: "Risposte" }, { answerId: "ans_1" });
    await settle();
    const editor = document.querySelector("dialog[open] form[data-stays-open]") as HTMLFormElement;
    expect(editor).toBeTruthy();
    const answer = editor.querySelector('textarea[name="answer"]') as HTMLTextAreaElement;
    const save = editor.querySelector('button[type="submit"]') as HTMLButtonElement;
    const type = (text: string) => {
      answer.value = text;
      answer.dispatchEvent(new Event("input", { bubbles: true }));
    };
    expect(answer.value).toBe("In comune.");

    type("All'ufficio anagrafe.");
    save.click();
    await settle();
    expect(puts).toEqual([{ id: "ans_1", question: "Come si rinnova la carta?", answer: "All'ufficio anagrafe.", revision: 1 }]);
    // The editor stays open to typing while it saves.
    expect(answer.readOnly).toBe(false);
    type("All'ufficio anagrafe, con un documento.");
    release?.();
    await settle();

    // The text typed since stays, unsaved: the form is compared with what was saved, not with what was opened.
    expect(answer.value).toBe("All'ufficio anagrafe, con un documento.");
    expect(editor.dataset.dirty).toBeTruthy();
    type("All'ufficio anagrafe.");
    await settle();
    expect(editor.dataset.dirty).toBeUndefined();
    type("In comune.");
    await settle();
    expect(editor.dataset.dirty).toBeTruthy();

    // The next save is the same answer, over the revision the first save made: no question about a save made meanwhile.
    type("All'ufficio anagrafe, con un documento.");
    save.click();
    await settle();
    expect(puts[1]).toEqual({ id: "ans_1", question: "Come si rinnova la carta?", answer: "All'ufficio anagrafe, con un documento.", revision: 2 });
    release?.();
    await settle();
    expect(document.querySelector("dialog[open] .notice.warn")).toBeNull();
    (document.querySelector("dialog[open]") as HTMLDialogElement | null)?.close();
  });
});
