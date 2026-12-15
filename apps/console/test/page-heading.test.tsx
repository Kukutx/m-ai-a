// @vitest-environment happy-dom
// A page's title takes the focus after a navigation (also from a link on the page before, which is gone with it), not
// on the first page shown, and not when only the period changes.
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { Link, Outlet, RouterProvider, createMemoryHistory, createRootRoute, createRoute, createRouter } from "@tanstack/react-router";
import { afterEach, expect, it } from "vitest";
import { I18nProvider } from "@m-ai-a/ui/i18n";
import { CATALOGS } from "../src/i18n";
import { PageHeading } from "../src/shell/PageHeading";

afterEach(cleanup);

it("focuses the new page's title after a navigation from a link on the page before, not on first load", async () => {
  const root = createRootRoute({ component: () => <Outlet /> });
  const first = createRoute({
    getParentRoute: () => root,
    path: "/",
    component: () => (
      <>
        <PageHeading title="Overview" />
        <Link to="/$pageId" params={{ pageId: "usage" }}>
          To usage
        </Link>
      </>
    ),
  });
  const second = createRoute({ getParentRoute: () => root, path: "/$pageId", component: () => <PageHeading title="Usage" /> });
  const router = createRouter({ routeTree: root.addChildren([first, second]), history: createMemoryHistory({ initialEntries: ["/"] }) });
  render(
    <I18nProvider initial="en" catalogs={CATALOGS}>
      <RouterProvider router={router} />
    </I18nProvider>,
  );
  await screen.findByRole("heading", { name: "Overview" });
  expect(document.activeElement).not.toBe(screen.getByRole("heading", { name: "Overview" }));
  const link = screen.getByRole("link", { name: "To usage" });
  link.focus();
  fireEvent.click(link);
  const usage = await screen.findByRole("heading", { name: "Usage" });
  await waitFor(() => expect(document.activeElement).toBe(usage));
  expect(document.title).toBe("Usage");
});
