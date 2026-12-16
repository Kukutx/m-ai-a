// @vitest-environment happy-dom
// A page's title takes the focus after a navigation (also from a link on the page before, which is gone with it), not
// on the first page shown, and not when only the period changes. The tab names the page and, signed in, whose console it is.
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { Link, Outlet, RouterProvider, createMemoryHistory, createRootRoute, createRoute, createRouter } from "@tanstack/react-router";
import { afterEach, expect, it, vi } from "vitest";
import { I18nProvider } from "@m-ai-a/ui/i18n";
import { CATALOGS } from "../src/i18n";
import { PageHeading } from "../src/shell/PageHeading";

const session = vi.hoisted(() => ({ value: null as unknown }));
vi.mock("../src/session/session", async (original) => ({ ...(await original<typeof import("../src/session/session")>()), useSessionIfAny: () => session.value }));

afterEach(() => {
  cleanup();
  session.value = null;
});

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

it("names whose console it is in the tab: the organisation's name, else the installation's mark, else the product's", async () => {
  const shown = async (brand: object) => {
    session.value = { state: { status: "signed-in", me: { brand } } };
    const root = createRootRoute({ component: () => <PageHeading title="Overview" /> });
    const router = createRouter({ routeTree: root, history: createMemoryHistory({ initialEntries: ["/"] }) });
    render(
      <I18nProvider initial="en" catalogs={CATALOGS}>
        <RouterProvider router={router} />
      </I18nProvider>,
    );
    await screen.findByRole("heading", { name: "Overview" });
    const title = document.title;
    cleanup();
    return title;
  };
  expect(await shown({ name: "Comune di Esempio", page: { logoName: "M-AI-A Digital" } })).toBe("Overview · Comune di Esempio");
  expect(await shown({ name: null, page: { logoName: "M-AI-A Digital" } })).toBe("Overview · M-AI-A Digital");
  expect(await shown({ name: null, page: null })).toBe("Overview · M-AI-A");
});
