// @vitest-environment happy-dom
// The console's help (shell/HelpPanel.tsx): what another role does is said with where to see it; what the help itself
// offers is its own heading, and a topic has the way back to its list; the steps of the last answer stay in reach in a
// dialog opened from the page, which hides the panel; a support session has no help.
import { readFileSync } from "node:fs";
import { join } from "node:path";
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
  useSessionIfAny: () => null,
  useQueryKey: () => (...parts: unknown[]) => ["t1", "u1", ...parts],
}));
const { AppShell } = await import("../src/shell/AppShell");

const LEAD = "They get an invitation.\n\n1. Press **Invite**.\n2. Pick the role.";
const STEPS = { id: "en/how-to#add-a-colleague", guide: "How to", path: ["People and access", "Add a colleague"], content: LEAD, excerpt: LEAD, lead: LEAD };
const HERE = [{ page: "knowledge", open: true, roles: [] }];
const reply = (more: Partial<HelpAnswer>): HelpAnswer => ({ answer: null, reason: "no_model", found: "answer", sources: [], more: [STEPS], pages: HERE, other: null, starters: [], ...more }) as HelpAnswer;

const OFFERS = { questions: ["Where do I start?"], topics: [{ name: "People and access", topics: ["Add a colleague", "Change a role"] }] };

let answer: HelpAnswer;
let asked: { folded?: boolean } | null;
let width: number;
beforeEach(() => {
  signedIn.me = PERSON;
  width = 1440;
  asked = null;
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    if (!String(url).includes("/help/ask")) return json(String(url).includes("/help/starters") ? OFFERS : {});
    asked = JSON.parse(String(init?.body));
    return json(answer);
  });
  // Only the widths the shell asks about, in rem, and the one the lists fold at.
  vi.stubGlobal("matchMedia", (query: string) => {
    const [, sign, rem] = /width (>=|<) (\d+)rem/.exec(query) ?? [];
    const most = /max-width: (\d+)px/.exec(query)?.[1];
    return { matches: most ? width <= Number(most) : sign === ">=" ? width >= Number(rem) * 16 : sign === "<" ? width < Number(rem) * 16 : false, media: query, addEventListener() {}, removeEventListener() {} };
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
const open = () => document.getElementById("help-panel") ?? fireEvent.click(helpButtons()[0]!);
const answered = () => waitFor(() => expect(within(panel()).queryByText("Looking in the guide…", { selector: "p:not([role])" })).toBeNull());
async function ask(question: string, with_: HelpAnswer) {
  open();
  answer = with_;
  const field = within(panel()).getByLabelText("Your question");
  fireEvent.change(field, { target: { value: question } });
  fireEvent.keyDown(field, { key: "Enter" });
  await answered();
}
/** Presses a question or a topic of the help's own, the last there is with that name. */
async function press(name: string, with_: HelpAnswer) {
  open();
  answer = with_;
  await waitFor(() => expect(within(panel()).queryAllByText(name, { selector: "button, button *" })).not.toEqual([]));
  const button = within(panel()).getAllByText(name, { selector: "button, button *" }).at(-1)!.closest("button")!;
  button.focus();
  fireEvent.click(button);
  await answered();
  return button;
}
const status = () => panel().querySelector("[role=status]:last-child")!.textContent;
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
  const other = (pages: HelpAnswer["pages"], how = true) => reply({ reason: "other_role", found: "nothing", more: [], pages, other: { name: "Add a colleague", roles: ["owner", "admin"], how } });
  const says = () => [...lastAnswer().querySelectorAll("h4, p, a")].map((el) => el.textContent);
  const at = (page: string): HelpAnswer["pages"] => [{ page, open: true, roles: ["owner", "admin"] }];

  it("is said with who does it first when how to do it was asked, with where to see it first when that was", async () => {
    await show();
    const who = "Your role cannot do this. Ask someone with the role Owner or Admin.";
    await ask("How do I invite a colleague?", other(at("team")));
    expect(says()).toEqual(["Add a colleague", who, "You can see how it is now in Team and sign-in.", expect.stringContaining("Open Team and sign-in")]);
    expect(status()).toBe(`${who} You can see how it is now in Team and sign-in.`);
    const change = "To change something, ask someone with the role Owner or Admin.";
    await ask("Who is in the team?", other(at("team"), false));
    expect(says()).toEqual(["You can see how it is now in Team and sign-in.", expect.stringContaining("Open Team and sign-in"), change]);
    await ask("And here?", other(at("knowledge"), false));
    expect(says()).toEqual(["You can see how it is now on this page.", change]);
    expect(within(lastAnswer() as HTMLElement).queryByRole("link")).toBeNull();
    // Of a page they do not open, only who does it.
    await ask("And that?", other([]));
    expect(says()).toEqual(["Add a colleague", who]);
    expect(within(lastAnswer() as HTMLElement).queryByRole("link")).toBeNull();
  });
});

describe("a question", () => {
  it("says whether the console's lists show a row by its name alone, at the width they do (foldRows.js)", async () => {
    const lists = readFileSync(join(import.meta.dirname, "../../server/static/admin/lib/foldRows.js"), "utf8");
    const most = Number(/PHONE = "screen and \(max-width:(\d+)px\)"/.exec(lists)![1]);
    await show();
    for (const [now, folded] of [[most + 1, false], [most, true]] as const) {
      width = now;
      await ask("How do I change the colors?", reply({}));
      expect(asked).toMatchObject({ folded });
    }
  });

  const nothing = (reason: HelpAnswer["reason"]) => reply({ reason, found: "nothing", more: [], pages: [], starters: OFFERS.questions });

  it("typed is over the name of its answer; one of the help's own is the name itself", async () => {
    await show();
    await ask("someone new starts on Monday", reply({}));
    expect(lastAnswer().querySelector("h3")!.textContent).toBe("someone new starts on Monday");
    expect([...lastAnswer().querySelectorAll("h4")].map((h) => h.textContent)).toEqual(["Add a colleague"]);
    expect(status()).toBe("Add a colleague: answer ready");
    fireEvent.click(within(panel()).getByRole("button", { name: "New question" }));
    await press("Where do I start?", reply({}));
    expect(lastAnswer().querySelector("h3")!.textContent).toBe("Where do I start?");
    expect(document.activeElement).toBe(lastAnswer().querySelector("h3"));
    expect(lastAnswer().querySelector("h4")).toBeNull();
    expect(within(lastAnswer() as HTMLElement).queryByText("Back to the topics")).toBeNull();
  });

  it("about something else is told so; one the guide has nothing for, that nothing was found: both with where to go on from", async () => {
    await show();
    await ask("Will it rain tomorrow?", nothing("not_about"));
    expect(lastAnswer().textContent).toContain("Here you find only how to use the console: there is nothing about this.");
    expect(status()).toContain("Here you find only how to use the console");
    await ask("Will it rain on the website?", nothing("no_match"));
    expect(lastAnswer().textContent).toContain("Not found in the guide.");
    expect(lastAnswer().textContent).not.toContain("Here you find only");
    expect(within(lastAnswer() as HTMLElement).getByText("Where do I start?")).toBeTruthy();
    // Somebody who does not know what to ask is not told that something was not found.
    await ask("hello", nothing("no_question"));
    expect(lastAnswer().textContent).toContain("What would you like to do? Write it below, or start here:");
    expect(lastAnswer().textContent).not.toContain("Not found");
    expect(within(lastAnswer() as HTMLElement).getByText("Where do I start?")).toBeTruthy();
  });

  it("chosen among the topics has the way back to where it was in the list, under the last answer only", async () => {
    await show();
    const back = () => within(panel()).queryAllByRole("button", { name: "Back to the topics" });
    const chosen = await press("Change a role", reply({}));
    expect(back()).toHaveLength(1);
    fireEvent.click(back()[0]!);
    expect(panel().querySelector("[data-turn]")).toBeNull();
    expect(document.activeElement).toBe(chosen);
    // In the list of an answer the conversation stays, and so does what was chosen in it.
    await ask("Will it rain tomorrow?", nothing("not_about"));
    const there = await press("Change a role", reply({}));
    expect(there).not.toBe(chosen);
    fireEvent.click(back()[0]!);
    expect(panel().querySelectorAll("[data-turn]")).toHaveLength(2);
    expect(document.activeElement).toBe(there);
    await ask("And then?", reply({}));
    expect(back()).toEqual([]);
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
