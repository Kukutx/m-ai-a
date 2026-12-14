/** Addresses under /console/: one per page, so a page can be bookmarked and Back works. */
import type { ComponentType } from "react";
import { Navigate, Outlet, createRootRoute, createRoute, createRouter, useParams } from "@tanstack/react-router";
import { AppShell } from "./shell/AppShell";
import { homePage, findPage } from "./shell/nav";
import { useSession } from "./session/session";
import { ClassicPage, NotFoundPage } from "./pages/ClassicPage";
import { WidgetsPage } from "./pages/WidgetsPage";

const rootRoute = createRootRoute({
  component: () => (
    <AppShell>
      <Outlet />
    </AppShell>
  ),
  notFoundComponent: NotFoundPage,
});

function Home() {
  const { can } = useSession();
  const home = homePage(can);
  return home ? <Navigate to="/$pageId" params={{ pageId: home.id }} replace /> : <NotFoundPage />;
}

const indexRoute = createRoute({ getParentRoute: () => rootRoute, path: "/", component: Home });

/** Built pages by id; every other known page says it is still in the classic console. */
const BUILT: Record<string, ComponentType> = { widgets: WidgetsPage };

function PageById() {
  const { pageId } = useParams({ from: "/$pageId" });
  const { can } = useSession();
  const found = findPage(pageId);
  if (!found || !can(found.page.perm)) return <NotFoundPage />;
  const Built = BUILT[pageId];
  return Built ? <Built /> : <ClassicPage page={found.page} />;
}

const pageRoute = createRoute({ getParentRoute: () => rootRoute, path: "/$pageId", component: PageById });

export const router = createRouter({
  routeTree: rootRoute.addChildren([indexRoute, pageRoute]),
  basepath: "/console",
  defaultPreload: false,
  scrollRestoration: true,
});

declare module "@tanstack/react-router" {
  interface Register {
    router: typeof router;
  }
}
