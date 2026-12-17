/**
 * Addresses under /console/: one per page, so a page can be bookmarked and Back works.
 *
 * Areas, each with its own frame, side by side under the root:
 * - the organisation's area (`tenantRoute`): its pages at /console/<page>, in AppShell with the organisation's
 *   menu and brand;
 * - the platform area, the provider's view of every organisation, at /console/platform/…, beside the organisation's,
 *   with its own frame and menu (platform/PlatformLayout.tsx), for operators only, loaded only when one opens it;
 * - the component gallery at /console/gallery, and every sign-in step at /console/gallery/sign-in, for owners and
 *   admins, outside both.
 */
import type { ComponentType } from "react";
import { Navigate, Outlet, createRootRoute, createRoute, createRouter, lazyRouteComponent } from "@tanstack/react-router";
import { AppShell } from "./shell/AppShell";
import { homePage, findPage } from "./shell/nav";
import { useSession } from "./session/session";
import { ClassicPage, NotFoundPage } from "./pages/ClassicPage";
import { SettingsPage } from "./pages/SettingsPage";
import { ConversationsPage } from "./pages/conversations/ConversationsPage";
import { InsightsPage } from "./pages/insights/InsightsPage";
import { KnowledgePage } from "./pages/knowledge/KnowledgePage";
import { OverviewPage } from "./pages/overview/OverviewPage";
import { UsagePage } from "./pages/UsagePage";
import { WidgetsPage } from "./pages/WidgetsPage";
import { pageSearch } from "./period";
import { customersSearch, grantsSearch, logSearch } from "./platform/search";

const rootRoute = createRootRoute({
  component: Outlet,
  notFoundComponent: () => (
    <AppShell>
      <NotFoundPage />
    </AppShell>
  ),
});

/** The organisation's area: its frame around its pages. */
const tenantRoute = createRoute({
  getParentRoute: () => rootRoute,
  id: "tenant",
  component: () => (
    <AppShell>
      <Outlet />
    </AppShell>
  ),
});

function Home() {
  const { can, state } = useSession();
  // The provider's operators work in the platform area; their own organisation has only its account pages.
  if (state.status === "signed-in" && state.me.type === "operator") return <Navigate to="/platform" replace />;
  const home = homePage(can);
  return home ? <Navigate to="/$pageId" params={{ pageId: home.id }} replace /> : <NotFoundPage />;
}

const indexRoute = createRoute({ getParentRoute: () => tenantRoute, path: "/", component: Home });

/** Built pages by id; every other known page says it is still in the classic console. */
const BUILT: Record<string, ComponentType> = { conversations: ConversationsPage, insights: InsightsPage, knowledge: KnowledgePage, overview: OverviewPage, settings: SettingsPage, usage: UsagePage, widgets: WidgetsPage };

function PageById() {
  const { pageId } = pageRoute.useParams();
  const { can } = useSession();
  const found = findPage(pageId);
  if (!found || !can(found.page.perm)) return <NotFoundPage />;
  const Built = BUILT[pageId];
  return Built ? <Built /> : <ClassicPage page={found.page} />;
}

const pageRoute = createRoute({ getParentRoute: () => tenantRoute, path: "$pageId", validateSearch: pageSearch, component: PageById });

/** Every component in every variant, light and dark: its own frame, loaded only when opened. */
const galleryRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "gallery",
  component: lazyRouteComponent(() => import("./gallery/Gallery"), "Gallery"),
});

/** Every sign-in step in each of its states (?screen=…), with the installation's page tried from the address. */
const signInGalleryRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "gallery/sign-in",
  component: lazyRouteComponent(() => import("./gallery/SignInGallery"), "SignInGallery"),
});

/** The platform area: its frame and guard, then its pages; none of it is downloaded until an operator opens it. */
const platformRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "platform",
  component: lazyRouteComponent(() => import("./platform/PlatformLayout"), "PlatformLayout"),
});
const platformCustomers = createRoute({
  getParentRoute: () => platformRoute,
  path: "/",
  validateSearch: customersSearch,
  component: lazyRouteComponent(() => import("./platform/CustomersPage"), "CustomersPage"),
});
const platformCustomerHome = createRoute({
  getParentRoute: () => platformRoute,
  path: "customers/$tenantId",
  component: function CustomerHome() {
    const { tenantId } = platformCustomerHome.useParams();
    return <Navigate to="/platform/customers/$tenantId/$tab" params={{ tenantId, tab: "overview" }} replace />;
  },
});
const platformCustomer = createRoute({
  getParentRoute: () => platformRoute,
  path: "customers/$tenantId/$tab",
  component: lazyRouteComponent(() => import("./platform/CustomerPage"), "CustomerPage"),
});
const platformAccess = createRoute({
  getParentRoute: () => platformRoute,
  path: "access",
  validateSearch: grantsSearch,
  component: lazyRouteComponent(() => import("./platform/GrantsPage"), "GrantsPage"),
});
const platformOperators = createRoute({
  getParentRoute: () => platformRoute,
  path: "operators",
  component: lazyRouteComponent(() => import("./platform/OperatorsPage"), "OperatorsPage"),
});
const platformLog = createRoute({
  getParentRoute: () => platformRoute,
  path: "log",
  validateSearch: logSearch,
  component: lazyRouteComponent(() => import("./platform/LogPage"), "LogPage"),
});
const platformSettings = createRoute({
  getParentRoute: () => platformRoute,
  path: "settings",
  component: lazyRouteComponent(() => import("./platform/SettingsPage"), "PlatformSettingsPage"),
});

export const router = createRouter({
  routeTree: rootRoute.addChildren([
    tenantRoute.addChildren([indexRoute, pageRoute]),
    platformRoute.addChildren([platformCustomers, platformCustomerHome, platformCustomer, platformAccess, platformOperators, platformLog, platformSettings]),
    galleryRoute,
    signInGalleryRoute,
  ]),
  basepath: "/console",
  defaultPreload: false,
  scrollRestoration: true,
});

declare module "@tanstack/react-router" {
  interface Register {
    router: typeof router;
  }
}
