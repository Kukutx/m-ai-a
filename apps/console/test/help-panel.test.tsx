// @vitest-environment happy-dom
// The console's help (shell/HelpPanel.tsx): what another role does is said with where to see it; the steps of the last
// answer stay in reach in a dialog opened from the page, which hides the panel; a support session has no help.
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { RouterProvider, createMemoryHistory, createRootRoute, createRouter } from "@tanstack/react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { HelpAnswer, Me } from "@m-ai-a/protocol";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from "@m-ai-a/ui/components/dialog";
import { I18nProvider } from "@m-ai-a/ui/i18n";
import { CATALOGS } from "../src/i18n";
import { ThemeProvider } from "../src/prefs";
import { json } from "./browser";

const PERSON = {
  type: "user",
  id: "u1",
  name: "Ada Rossi",
  email: "ada@example.org",
  role: "admin",
  permissions: ["analytics:read", "config:read"],
  tenantId: "t1",
  brand: { name: null, logo: null, accent: null, supportContact: null },
} as unknown as Me;
const signedIn = vi.hoisted(() => ({ me: null as unknown }));
vi.mock("../src/session/session", () => ({
  useSession: () => ({ state: { status: "signed-in", me: signedIn.me }, can: () => true, signOut: async () => {} }),
  useQueryKey: () => (...parts: unknown[]) => ["t1", "u1", ...parts],
}));
const { AppShell } = await import("../src/shell/AppShell");

const LEAD = "They get an invitation.\n\n1. Press **Invite**.\n2. Pick the role.";
const STEPS = { id: "en/how-to#add-a-colleague", guide: "How to", path: ["People and access", "Add a colleague"], content: LEAD, excerpt: LEAD, lead: LEAD };
const HERE = [{ page: "knowledge", open: true, roles: [] }];
const reply = (more: Partial<HelpAnswer>): HelpAnswer => ({ answer: null, reason: "no_model", found: "answer", sources: [], more: [STEPS], pages: HERE, other: null, starters: [], ...more }) as HelpAnswer;

let answer: HelpAnswer;
let width: number;
beforeEach(() => {
  signedIn.me = PERSON;
  width = 1440;
  vi.stubGlobal("fetch", async (url: string) => (String(url).includes("/help/ask") ? json(answer) : json(String(url).includes("/help/starters") ? { questions: [], topics: [] } : {})));
  // Only the widths the shell asks about, in rem.
  vi.stubGlobal("matchMedia", (query: string) => {
    const [, sign, rem] = /width (>=|<) (\d+)rem/.exec(query) ?? [];
    return { matches: sign === ">=" ? width >= Number(rem) * 16 : sign === "<" ? width < Number(rem) * 16 : false, media: query, addEventListener() {}, removeEventListener() {} };
  });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/** The shell on the Knowledge page, with a dialog of its own and a question without a way to close it. */
async function show() {
  const root = createRootRoute({
    component: () => (
      <AppShell>
        {[true, false].map((close) => (
          <Dialog key={String(close)}>
            <DialogTrigger>{close ? "Add source" : "Delete"}</DialogTrigger>
            <DialogContent showCloseButton={close} aria-describedby={undefined}>
              <DialogHeader>
                <DialogTitle>Title</DialogTitle>
              </DialogHeader>
              <input aria-label="Name" />
            </DialogContent>
          </Dialog>
        ))}
      </AppShell>
    ),
  });
  const router = createRouter({ routeTree: root, basepath: "/console", history: createMemoryHistory({ initialEntries: ["/console/knowledge"] }) });
  render(
    <I18nProvider initial="en" catalogs={CATALOGS}>
      <ThemeProvider>
        <QueryClientProvider client={new QueryClient()}>
          <RouterProvider router={router} />
        </QueryClientProvider>
      </ThemeProvider>
    </I18nProvider>,
  );
  await screen.findByText("Add source");
}
const helpButtons = () => screen.queryAllByRole("button", { name: "Help", hidden: true });
const panel = () => document.getElementById("help-panel")!;
async function ask(question: string, with_: HelpAnswer) {
  if (!document.getElementById("help-panel")) fireEvent.click(helpButtons()[0]!);
  answer = with_;
  const field = within(panel()).getByLabelText("Your question");
  fireEvent.change(field, { target: { value: question } });
  fireEvent.keyDown(field, { key: "Enter" });
  await waitFor(() => expect(within(panel()).queryByText("Looking in the guide…", { selector: "p:not([role])" })).toBeNull());
}
const lastAnswer = () => [...panel().querySelectorAll("[data-turn]")].at(-1)!;

/** What a dialog opened now shows of the steps; `leave` runs before it closes. */
async function inDialog(name = "Add source", leave = (_: HTMLDetailsElement) => {}) {
  fireEvent.click(screen.getByText(name));
  const dialog = await screen.findByRole("dialog");
  const box = dialog.querySelector("details");
  const seen = box && { open: box.open, name: box.querySelector("summary")!.textContent, steps: box.textContent!.includes("1. Press") };
  if (box) leave(box);
  fireEvent.keyDown(dialog, { key: "Escape" });
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  return seen;
}
const OPEN = { open: true, name: "Help: Add a colleague", steps: true };

describe("what another role does", () => {
  const other = (pages: HelpAnswer["pages"]) => reply({ reason: "other_role", found: "nothing", more: [], pages, other: { name: "Add a colleague", roles: ["owner", "admin"] } });

  it("is said with where this person can see it, then who does it", async () => {
    await show();
    await ask("How do I invite a colleague?", other([{ page: "team", open: true, roles: ["owner", "admin"] }]));
    expect(lastAnswer().textContent).toContain("You can see how it is now in Team.");
    expect(within(lastAnswer() as HTMLElement).getByRole("link").textContent).toContain("Open Team");
    expect(lastAnswer().textContent).toContain("For “Add a colleague”, ask someone with the role Owner or Admin.");
    await ask("And here?", other([{ page: "knowledge", open: true, roles: ["owner", "admin"] }]));
    expect(lastAnswer().textContent).toContain("You can see how it is now on this page.");
    expect(within(lastAnswer() as HTMLElement).queryByRole("link")).toBeNull();
    // Of a page they do not open, only who does it.
    await ask("And that?", other([]));
    expect(lastAnswer().textContent).toContain("Your role cannot do this. Ask someone with the role Owner or Admin.");
    expect(within(lastAnswer() as HTMLElement).queryByRole("link")).toBeNull();
  });
});

describe("a dialog opened from the page while its steps are followed", () => {
  it("shows them under its title beside the page, as the person left them, never in a question", async () => {
    await show();
    await ask("How do I add a colleague?", reply({}));
    expect(await inDialog("Add source", (box) => fireEvent.click(box.querySelector("summary")!))).toEqual(OPEN);
    expect(await inDialog()).toEqual({ ...OPEN, open: false });
    expect(await inDialog("Delete")).toBeNull();
    await ask("And two?", reply({ answer: "Twice:\n\n1. Press **Invite**." }));
    expect(await inDialog()).toEqual({ ...OPEN, name: "Help: And two?" });
    // About another page, or no steps at all.
    await ask("Elsewhere?", reply({ pages: [{ page: "team", open: true, roles: [] }] }));
    expect(await inDialog()).toBeNull();
    await ask("How do I add a colleague?", reply({}));
    fireEvent.click(within(panel()).getByRole("button", { name: "New question" }));
    expect(await inDialog()).toBeNull();
  });

  it("offers them in one line where the panel was closed to go on, for a while", async () => {
    width = 390;
    await show();
    await ask("How do I add a colleague?", reply({}));
    fireEvent.click(within(panel()).getByRole("button", { name: "Close" }));
    expect(await inDialog()).toEqual({ ...OPEN, open: false });
    const later = Date.now() + 16 * 60_000;
    vi.spyOn(Date, "now").mockReturnValue(later);
    expect(await inDialog()).toBeNull();
  });
});

describe("a support session", () => {
  it("has no help: a written answer would spend the customer's own model", async () => {
    signedIn.me = { ...PERSON, type: "support" } as unknown as Me;
    await show();
    expect(helpButtons()).toEqual([]);
    cleanup();
    signedIn.me = PERSON;
    await show();
    expect(helpButtons()).not.toEqual([]);
  });
});
