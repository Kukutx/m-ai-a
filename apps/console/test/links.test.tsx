// @vitest-environment happy-dom
// A link to another page: one that moved opens in the new console, one that has not opens the classic page with
// its item, in a new tab, and says so to screen readers.
import { cleanup, render, screen } from "@testing-library/react";
import { Outlet, RouterProvider, createMemoryHistory, createRootRoute, createRouter } from "@tanstack/react-router";
import { afterEach, describe, expect, it } from "vitest";
import { I18nProvider } from "@m-ai-a/ui/i18n";
import { CATALOGS } from "../src/i18n";
import { PageLink, classicHref, movedPage, opensHere } from "../src/links";
import { ACCOUNT_PAGE, GROUPS } from "../src/shell/nav";

afterEach(cleanup);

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
