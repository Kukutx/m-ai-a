// @vitest-environment happy-dom
// The pages and catalogues found by themselves (pages/registry.ts, i18n/index.ts): a page is a folder with a page.ts,
// the menu keeps its own order and only learns which pages are built, a page needs no catalogue of its own, a folder
// cannot take an address another page or route has, and a page that cannot be downloaded says so under its title.
import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import * as React from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { RouterProvider, createMemoryHistory, createRootRoute, createRouter } from "@tanstack/react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { I18nProvider, isLang } from "@m-ai-a/ui/i18n";
import { CATALOGS, FILES } from "../src/i18n";
import { PageLoader } from "../src/pages/PageLoader";
import { PAGES, collectPages, forgetLoadedPages, pageProblems, prefetchPage, type RegisteredPage } from "../src/pages/registry";
import { router } from "../src/router";
import { ACCOUNT_PAGE, GROUPS, findPage, homePage, type Page } from "../src/shell/nav";

const session = vi.hoisted(() => ({ value: null as unknown }));
vi.mock("../src/session/session", async (original) => ({ ...(await original<typeof import("../src/session/session")>()), useSessionIfAny: () => session.value }));

const SRC = join(import.meta.dirname, "..", "src");
const load = () => Promise.resolve(() => null);
const MENU = [...GROUPS.flatMap((g) => g.pages.map((p) => p.id)), ACCOUNT_PAGE.id];
/** The first part of every address a route of router.tsx owns (gallery, and the platform area once it is there). */
const FIXED = [...new Set(Object.keys(router.routesByPath).map((path) => path.split("/")[1] ?? ""))].filter((s) => s && !s.startsWith("$"));

beforeEach(forgetLoadedPages);
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  session.value = null;
});

describe("the page registry", () => {
  it("takes each folder with a page.ts as a page, at the folder's address", () => {
    const outsideMenu = { title: "Quick replies", icon: ACCOUNT_PAGE.icon, perm: "conversations:read" };
    const { pages, problems } = collectPages({ "./inbox/page.ts": { default: { load } }, "./quick-replies/page.ts": { default: { load, outsideMenu } } });
    expect(problems).toEqual([]);
    expect([...pages.keys()]).toEqual(["inbox", "quick-replies"]);
    expect(pages.get("inbox")).toMatchObject({ id: "inbox", file: "pages/inbox/page.ts" });
    expect(pages.get("quick-replies")?.outsideMenu).toEqual(outsideMenu);
  });

  it("refuses a folder that is not an address in lower case, and a page.ts without its load", () => {
    const { pages, problems } = collectPages({ "./Inbox/page.ts": { default: { load } }, "./hours/page.ts": { default: {} }, "./team/page.ts": {} });
    expect(pages.size).toBe(0);
    expect(problems).toEqual([
      "pages/Inbox/page.ts: a page's folder is its address, in lower case: letters, digits and single hyphens",
      'pages/hours/page.ts: export default { load: () => import("./…") } is missing',
      'pages/team/page.ts: export default { load: () => import("./…") } is missing',
    ]);
  });

  it("refuses a path that is taken twice: a route of the router, a menu page given again outside the menu, a page nobody can reach", () => {
    const page = (id: string, outside = false): [string, RegisteredPage] => [
      id,
      { id, file: `pages/${id}/page.ts`, load, ...(outside ? { outsideMenu: { title: id, icon: ACCOUNT_PAGE.icon, perm: null } } : {}) },
    ];
    expect(FIXED).toContain("gallery");
    const pages = new Map([page("gallery"), page("widgets", true), page("widget"), page("knowledge"), page("replies", true)]);
    expect(pageProblems(pages, MENU, FIXED)).toEqual([
      "pages/gallery/page.ts: /console/gallery is already a route of router.tsx; choose another folder name",
      'pages/widgets/page.ts: "widgets" is in the menu (shell/nav.ts): drop outsideMenu',
      'pages/widget/page.ts: "widget" is not in the menu (shell/nav.ts): use its id there, or give outsideMenu',
    ]);
  });

  it("holds every page folder of the console, each reachable at its own address", () => {
    const folders = readdirSync(join(SRC, "pages"), { withFileTypes: true })
      .filter((d) => d.isDirectory() && existsSync(join(SRC, "pages", d.name, "page.ts")))
      .map((d) => d.name)
      .sort();
    expect(folders).toEqual(expect.arrayContaining(["conversations", "insights", "knowledge", "overview", "settings", "usage", "widgets"]));
    expect([...PAGES.keys()].sort()).toEqual(folders);
    expect(pageProblems(PAGES, MENU, FIXED)).toEqual([]);
  });

  it("opens a page that is outside the menu at its address, with the permission it gives", () => {
    expect(findPage("no-such-page")).toBeNull();
    expect(findPage(ACCOUNT_PAGE.id)).toEqual({ page: ACCOUNT_PAGE, group: null });
    for (const page of PAGES.values()) expect(findPage(page.id)?.page.built, page.id).toBe(true);
    // A folder that says it is outside the menu, as one opened from the Inbox would.
    const outsideMenu = { title: "Quick replies", icon: ACCOUNT_PAGE.icon, perm: "conversations:read" };
    const pages = PAGES as Map<string, RegisteredPage>;
    pages.set("quick-replies", { id: "quick-replies", file: "pages/quick-replies/page.ts", load, outsideMenu });
    try {
      expect(findPage("quick-replies")).toEqual({ page: { id: "quick-replies", ...outsideMenu, built: true }, group: null });
      expect(pageProblems(PAGES, MENU, FIXED)).toEqual([]);
    } finally {
      pages.delete("quick-replies");
    }
  });
});

describe("the menu", () => {
  it("keeps the order, groups and titles written in shell/nav.ts: a page that is built changes none of them", () => {
    // Changing the menu is deliberate: change it here too.
    expect(GROUPS.map((g) => [g.label, g.pages.map((p) => `${p.id}: ${p.title}`)])).toEqual([
      [null, ["overview: Overview"]],
      ["Activity", ["inbox: Inbox", "hours: Operator hours", "teams: Groups", "conversations: Conversations", "insights: Insights"]],
      ["Build", ["assistants: Assistants", "models: AI models", "knowledge: Knowledge", "actions: Actions", "playbooks: Playbooks", "mcp: MCP servers", "evals: Quality tests"]],
      ["Deploy", ["widgets: Widgets", "channels: Messaging", "webhooks: Webhooks"]],
      ["Administration", ["team: Team and sign-in", "audit: Audit log", "usage: Usage", "settings: Settings"]],
    ]);
  });

  it("marks built exactly the pages whose folder is there, and opens on the first built one in its own order", () => {
    for (const page of [...GROUPS.flatMap((g) => g.pages), ACCOUNT_PAGE]) expect(page.built, page.id).toBe(PAGES.has(page.id));
    // The registry lists its folders by name (insights before overview); the start page follows the menu.
    expect(homePage((page) => page.perm === "analytics:read")?.id).toBe("overview");
  });
});

describe("the catalogues", () => {
  const dir = join(SRC, "i18n");
  const folders = readdirSync(dir, { withFileTypes: true }).filter((d) => d.isDirectory());

  it("are every file of each language's folder, found without a list", () => {
    const onDisk = folders.flatMap((d) => readdirSync(join(dir, d.name)).filter((f) => f.endsWith(".json")).map((f) => `${d.name}/${f}`));
    expect(onDisk.length).toBeGreaterThan(10);
    expect(Object.keys(FILES).filter((f) => !f.startsWith("ui/")).sort()).toEqual(onDisk.sort());
    for (const d of folders) expect(isLang(d.name), `i18n/${d.name}/ is not a language of the console`).toBe(true);
  });

  it("give each language every text of its files and of the kit", () => {
    for (const [file, catalog] of Object.entries(FILES)) {
      const lang = file.startsWith("ui/") ? file.slice(3, -5) : file.split("/")[0]!;
      for (const [key, text] of Object.entries(catalog)) expect(CATALOGS[lang as "it"]?.[key], `${file}: ${key}`).toBe(text.replace(/(?<=[\s'’(«])e-(?=mail)/g, "e-\u2060"));
    }
  });

  it("never let a line end after the «e-» of «e-mail», and leave a mark that is saved as it is written", () => {
    expect(CATALOGS.it!["Check your e-mail"]).toBe("Controlla la tua e-\u2060mail");
    const cut = Object.values(CATALOGS.it!).filter((text) => /[\s'’(«]e-mail/.test(text));
    expect(cut).toEqual([]);
    expect(CATALOGS.it!["[e-mail hidden]"]).toBe("[e-mail oscurata]");
  });

  it("are not needed by a page: one with no file of its own is built and opens all the same", () => {
    const { pages, problems } = collectPages({ "./example/page.ts": { default: { load } } });
    expect(problems).toEqual([]);
    expect(pages.has("example")).toBe(true);
    expect(Object.keys(FILES).some((f) => f.endsWith("/example.json"))).toBe(false);
  });
});

/** A page as the router opens it, in English. */
function open(page: Page, errorComponent?: (props: { error: unknown }) => React.ReactNode) {
  const root = createRootRoute({ component: () => <PageLoader page={page} />, ...(errorComponent ? { errorComponent } : {}) });
  const r = createRouter({ routeTree: root, basepath: "/console", history: createMemoryHistory({ initialEntries: [`/console/${page.id}`] }) });
  return render(
    <I18nProvider initial="en" catalogs={CATALOGS}>
      <RouterProvider router={r} />
    </I18nProvider>,
  );
}

describe("a page downloaded when opened", () => {
  const widgets = findPage("widgets")!.page;
  const Fake = () => <h1>Widgets, downloaded</h1>;

  it("is downloaded once, however often it is opened", async () => {
    const download = vi.spyOn(PAGES.get("widgets")!, "load").mockResolvedValue(Fake);
    const first = open(widgets);
    expect(await screen.findByRole("heading", { name: "Widgets, downloaded" })).toBeTruthy();
    first.unmount();
    open(widgets);
    open(widgets);
    await waitFor(() => expect(screen.getAllByRole("heading", { name: "Widgets, downloaded" })).toHaveLength(2));
    expect(download).toHaveBeenCalledOnce();
  });

  it("says under its title that it could not be downloaded, with a way to reload, after a second try", async () => {
    const download = vi.spyOn(PAGES.get("widgets")!, "load").mockRejectedValue(new TypeError("Failed to fetch dynamically imported module: /console/assets/WidgetsPage-x.js"));
    const reload = vi.spyOn(window.location, "reload").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
    open(widgets);
    // The second try comes a second after the first.
    expect(await screen.findByText("This page could not be loaded", {}, { timeout: 5_000 })).toBeTruthy();
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Widgets");
    expect(screen.getByRole("alert").textContent).toContain("Reload the page to try again.");
    fireEvent.click(screen.getByRole("button", { name: "Reload the page" }));
    expect(reload).toHaveBeenCalledOnce();
    expect(download).toHaveBeenCalledTimes(2);
  });

  it("leaves a fault of the page itself to the router, not taken for a failed download", async () => {
    vi.spyOn(PAGES.get("widgets")!, "load").mockResolvedValue(() => {
      throw new Error("a fault of the page");
    });
    vi.spyOn(console, "error").mockImplementation(() => {});
    open(widgets, ({ error }) => <p>The router caught: {error instanceof Error ? error.message : String(error)}</p>);
    expect(await screen.findByText("The router caught: a fault of the page")).toBeTruthy();
    expect(screen.queryByText("This page could not be loaded")).toBeNull();
  });

  it("is downloaded again when opened after a download ahead of need failed", async () => {
    const download = vi.spyOn(PAGES.get("widgets")!, "load").mockRejectedValueOnce(new TypeError("offline")).mockResolvedValue(Fake);
    prefetchPage("widgets");
    await waitFor(() => expect(download).toHaveBeenCalledOnce());
    await new Promise((r) => setTimeout(r, 0));
    open(widgets);
    // The second try comes a second after the first.
    expect(await screen.findByRole("heading", { name: "Widgets, downloaded" }, { timeout: 5_000 })).toBeTruthy();
    expect(download).toHaveBeenCalledTimes(2);
  });

  it("brings the other pages this person may open in the background, once the first one is on screen", async () => {
    const downloads = new Map([...PAGES.values()].map((p) => [p.id, vi.spyOn(p, "load").mockResolvedValue(Fake)]));
    session.value = { state: { status: "signed-in", me: { type: "user" } }, can: (perm: string | null) => perm === "config:read" };
    open(widgets);
    await screen.findByRole("heading", { name: "Widgets, downloaded" });
    const mayOpen = GROUPS.flatMap((g) => g.pages).filter((p) => p.built && p.perm === "config:read").map((p) => p.id);
    expect(mayOpen).toEqual(expect.arrayContaining(["knowledge", "widgets"]));
    await waitFor(() => expect([...downloads].filter(([, d]) => d.mock.calls.length).map(([id]) => id).sort()).toEqual(mayOpen.sort()), { timeout: 3000 });
    for (const [id, d] of downloads) expect(d.mock.calls.length, id).toBeLessThanOrEqual(1);
  });
});
