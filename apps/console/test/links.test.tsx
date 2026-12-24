// @vitest-environment happy-dom
// A link to another page: one that moved opens in the new console, one that has not opens the classic page with
// its item, in a new tab, and says so to screen readers.
import { cleanup, render, screen } from "@testing-library/react";
import { Outlet, RouterProvider, createMemoryHistory, createRootRoute, createRouter } from "@tanstack/react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import { I18nProvider } from "@m-ai-a/ui/i18n";
import { CATALOGS } from "../src/i18n";
import { EntryLink, PageLink, classicHref, movedPage, opensHere } from "../src/links";
import { ACCOUNT_PAGE, GROUPS } from "../src/shell/nav";

const me = vi.hoisted(() => ({ type: "user" }));
vi.mock("../src/session/session", () => ({ useSession: () => ({ state: { status: "signed-in", me } }) }));

afterEach(() => {
  cleanup();
  me.type = "user";
});

/** A page that moved and one that has not, as the page table says now: a page moving breaks no test here. */
const PAGES = [...GROUPS.flatMap((g) => g.pages), ACCOUNT_PAGE];
const moved = PAGES.find((p) => p.built)!;
const notMoved = PAGES.find((p) => !p.built);

describe("page links", () => {
  it("builds the classic address of a page and its item", () => {
    expect(classicHref({ pageId: "knowledge" })).toBe("/admin/#/knowledge");
    expect(classicHref({ pageId: "knowledge", open: "src 1" })).toBe("/admin/#/knowledge?open=src+1");
    expect(classicHref({ pageId: "assistants", open: "a1", query: { readiness: 1 } })).toBe("/admin/#/assistants?open=a1&readiness=1");
    expect(classicHref({ pageId: "evals", open: "s1" })).toBe("/admin/#/evals/s1");
  });

  it("knows which pages moved from the menu", () => {
    for (const page of PAGES) expect(movedPage(page.id), page.id).toBe(page.built);
    expect(movedPage("no-such-page")).toBe(false);
    // A moved page that cannot open an item yet sends it to the classic page that can.
    expect(opensHere({ pageId: moved.id, query: { days: 30 } })).toBe(true);
    expect(opensHere({ pageId: moved.id, open: "w1" })).toBe(false);
    expect(opensHere({ pageId: moved.id, query: { readiness: "w1" } })).toBe(false);
    // Nor does one that shows and cannot change yet what the link is about.
    expect(opensHere({ pageId: moved.id, classic: true })).toBe(false);
    if (notMoved) expect(opensHere({ pageId: notMoved.id })).toBe(false);
  });

  it("opens a moved page here, keeping a valid period, and a classic page in a new tab", async () => {
    const root = createRootRoute({
      component: () => (
        <>
          <PageLink pageId={moved.id} query={{ days: 7 }}>
            Moved
          </PageLink>
          <PageLink pageId={(notMoved ?? moved).id} open="s1" data-testid="classic" className="underline">
            Classic
          </PageLink>
          <PageLink pageId={moved.id} open="w1">
            Front desk
          </PageLink>
          <Outlet />
        </>
      ),
    });
    const router = createRouter({ routeTree: root, basepath: "/console", history: createMemoryHistory({ initialEntries: ["/console/"] }) });
    render(
      <I18nProvider initial="it" catalogs={CATALOGS}>
        <RouterProvider router={router} />
      </I18nProvider>,
    );
    const here = await screen.findByRole("link", { name: "Moved" });
    expect(here.getAttribute("href")).toBe(`/console/${moved.id}?days=7`);
    expect(here.getAttribute("target")).toBeNull();
    const classic = screen.getByRole("link", { name: /^Classic/ });
    expect(classic.getAttribute("href")).toBe(classicHref({ pageId: (notMoved ?? moved).id, open: "s1" }));
    expect(classic.getAttribute("target")).toBe("_blank");
    expect(classic.textContent).toBe("Classic (console classica, nuova scheda)");
    expect(classic.getAttribute("data-testid")).toBe("classic");
    expect(classic.className).toBe("underline");
    const desk = screen.getByRole("link", { name: /^Front desk/ });
    expect(desk.getAttribute("href")).toBe(classicHref({ pageId: moved.id, open: "w1" }));
    // The new-tab icon stays with the last word, and the words are one item, so a button's gap stays out of them.
    const label = desk.firstElementChild!;
    expect(label.tagName).toBe("SPAN");
    expect(label.textContent).toBe("Front desk");
    const last = label.querySelector(".whitespace-nowrap")!;
    expect(last.textContent).toBe("desk");
    expect(last.querySelector("svg[aria-hidden=true]")).not.toBeNull();
    expect(desk.querySelectorAll(":scope > svg")).toHaveLength(0);
  });
});

describe("inside a customer's console, with support access", () => {
  it("links the pages it opens, without their item, says the words of the others, and shows no button that leads nowhere", async () => {
    me.type = "support";
    const closed = PAGES.find((p) => p.noSupport)!;
    const root = createRootRoute({
      component: () => (
        <>
          <PageLink pageId="knowledge" open="src_1">
            The source
          </PageLink>
          <p>
            <PageLink pageId={closed.id} className="underline">
              The settings
            </PageLink>
          </p>
          <PageLink pageId={closed.id} data-slot="button">
            Open the settings
          </PageLink>
        </>
      ),
    });
    const router = createRouter({ routeTree: root, basepath: "/console", history: createMemoryHistory({ initialEntries: ["/console/"] }) });
    render(
      <I18nProvider initial="en" catalogs={CATALOGS}>
        <RouterProvider router={router} />
      </I18nProvider>,
    );
    expect((await screen.findByRole("link", { name: "The source" })).getAttribute("href")).toBe("/console/knowledge");
    expect(screen.getAllByRole("link")).toHaveLength(1);
    expect(screen.getByText("The settings").className).toBe("");
    expect(screen.queryByText("Open the settings")).toBeNull();
  });
});

describe("the menu's entries", () => {
  /** Every page of the menu and the account page, each drawn as its entry. */
  async function entries() {
    const root = createRootRoute({
      component: () =>
        PAGES.map((page) => (
          <EntryLink key={page.id} page={page} data-testid={page.id}>
            <span>{page.title}</span>
          </EntryLink>
        )),
    });
    const router = createRouter({ routeTree: root, basepath: "/console", history: createMemoryHistory({ initialEntries: ["/console/"] }) });
    render(
      <I18nProvider initial="it" catalogs={CATALOGS}>
        <RouterProvider router={router} />
      </I18nProvider>,
    );
    await screen.findByTestId(PAGES[0]!.id);
    return PAGES.map((page) => {
      const a = screen.getByTestId(page.id);
      return { id: page.id, href: a.getAttribute("href"), target: a.getAttribute("target"), title: a.getAttribute("title"), sign: a.querySelectorAll("svg").length, last: a.lastElementChild!.textContent };
    });
  }
  const here = (page: (typeof PAGES)[number]) => ({ id: page.id, href: `/console/${page.id}`, target: null, title: null, sign: 0, last: page.title });
  const there = (page: (typeof PAGES)[number]) => ({ id: page.id, href: `/admin/#/${page.id}`, target: null, title: "Si apre nella console classica", sign: 1, last: page.title });

  it("open a built page here, and any other in the classic console, in this tab, with a sign", async () => {
    expect(PAGES.some((p) => p.built)).toBe(true);
    expect(await entries()).toEqual(PAGES.map((p) => (p.built ? here(p) : there(p))));
  });

  it("stay here inside a customer's console: the classic console is not on that session", async () => {
    me.type = "support";
    expect(await entries()).toEqual(PAGES.map(here));
  });
});
