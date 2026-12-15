// @vitest-environment happy-dom
// A link to another page: one that moved opens in the new console, one that has not opens the classic page with
// its item, in a new tab, and says so to screen readers.
import { cleanup, render, screen } from "@testing-library/react";
import { Outlet, RouterProvider, createMemoryHistory, createRootRoute, createRouter } from "@tanstack/react-router";
import { afterEach, describe, expect, it } from "vitest";
import { I18nProvider } from "@m-ai-a/ui/i18n";
import { CATALOGS } from "../src/i18n";
import { PageLink, classicHref, movedPage, opensHere } from "../src/links";

afterEach(cleanup);

describe("page links", () => {
  it("builds the classic address of a page and its item", () => {
    expect(classicHref({ pageId: "knowledge" })).toBe("/admin/#/knowledge");
    expect(classicHref({ pageId: "knowledge", open: "src 1" })).toBe("/admin/#/knowledge?open=src+1");
    expect(classicHref({ pageId: "assistants", open: "a1", query: { readiness: 1 } })).toBe("/admin/#/assistants?open=a1&readiness=1");
    expect(classicHref({ pageId: "evals", open: "s1" })).toBe("/admin/#/evals/s1");
  });

  it("knows which pages moved from the menu", () => {
    expect(movedPage("usage")).toBe(true);
    expect(movedPage("knowledge")).toBe(false);
    expect(movedPage("no-such-page")).toBe(false);
    // A moved page that cannot open an item yet sends it to the classic page that can.
    expect(opensHere({ pageId: "usage", query: { days: 30 } })).toBe(true);
    expect(opensHere({ pageId: "widgets", open: "w1" })).toBe(false);
    expect(opensHere({ pageId: "widgets", query: { readiness: "w1" } })).toBe(false);
  });

  it("opens a moved page here, keeping a valid period, and a classic page in a new tab", async () => {
    const root = createRootRoute({
      component: () => (
        <>
          <PageLink pageId="usage" query={{ days: 7 }}>
            Usage
          </PageLink>
          <PageLink pageId="knowledge" open="s1" data-testid="classic" className="underline">
            Knowledge
          </PageLink>
          <PageLink pageId="widgets" open="w1">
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
    const usage = await screen.findByRole("link", { name: "Usage" });
    expect(usage.getAttribute("href")).toBe("/console/usage?days=7");
    expect(usage.getAttribute("target")).toBeNull();
    const knowledge = screen.getByRole("link", { name: /^Knowledge/ });
    expect(knowledge.getAttribute("href")).toBe("/admin/#/knowledge?open=s1");
    expect(knowledge.getAttribute("target")).toBe("_blank");
    expect(knowledge.textContent).toBe("Knowledge (console classica, nuova scheda)");
    expect(knowledge.getAttribute("data-testid")).toBe("classic");
    expect(knowledge.className).toBe("underline");
    expect(screen.getByRole("link", { name: /^Front desk/ }).getAttribute("href")).toBe("/admin/#/widgets?open=w1");
  });
});
