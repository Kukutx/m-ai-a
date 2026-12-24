/**
 * Addresses under /console/: one per page, so a page can be bookmarked and Back works.
 *
 * Areas, each with its own frame, side by side under the root:
 * - the organisation's area (`tenantRoute`): its pages at /console/<page>, in AppShell with the organisation's
 *   menu and brand;
 * - the platform area, the provider's view of every organisation, at /console/platform/…, beside the organisation's,
 *   with its own frame and menu (platform/PlatformLayout.tsx), for operators only, loaded only when one opens it; an
 *   operator is led there from every address of the organisation's area;
 * - the component gallery at /console/gallery, and every sign-in step at /console/gallery/sign-in, for owners and
 *   admins, outside both.
 */
import * as React from "react";
import { Navigate, Outlet, createRootRoute, createRoute, createRouter, lazyRouteComponent } from "@tanstack/react-router";
import { lazyFile, PageBroke } from "./lazyFile";
import { AppShell } from "./shell/AppShell";
import { useOpens, useSupport } from "./links";
import { closedToSupport, homePage, findPage } from "./shell/nav";
import { useSession } from "./session/session";
import { ClassicPage, ClosedToSupportPage, NotFoundPage } from "./pages/ClassicPage";
import { PageLoader } from "./pages/PageLoader";
import { pageSearch } from "./period";
import { customersSearch, grantsSearch, logSearch } from "./platform/search";

/** The provider's operators work in the platform area: any other address leads them into it. */
const OperatorElsewhere = lazyFile(() => import("./platform/PlatformLayout").then((m) => m.OperatorElsewhere), { whole: true });

/** The organisation's frame around `children`; for an operator, the way into the platform area instead. */
function TenantArea({ missing, children }: { missing?: boolean; children: React.ReactNode }) {
  const { state } = useSession();
  if (state.status === "signed-in" && state.me.type === "operator")
    return (
      <React.Suspense fallback={null}>
        <OperatorElsewhere missing={missing} />
      </React.Suspense>
    );
  return <AppShell>{children}</AppShell>;
}

const rootRoute = createRootRoute({
  component: Outlet,
  notFoundComponent: () => (
    <TenantArea missing>
      <NotFoundPage />
    </TenantArea>
  ),
});

/** The organisation's area: its frame around its pages. */
const tenantRoute = createRoute({
  getParentRoute: () => rootRoute,
  id: "tenant",
  component: () => (
    <TenantArea>
      <Outlet />
    </TenantArea>
  ),
});

function Home() {
  const home = homePage(useOpens());
  return home ? <Navigate to="/$pageId" params={{ pageId: home.id }} replace /> : <NotFoundPage />;
}

const indexRoute = createRoute({ getParentRoute: () => tenantRoute, path: "/", component: Home });

/** Where an operator's support tab lands once signed in (platform/SupportEntry.tsx): the customer's home. */
const supportEntryRoute = createRoute({ getParentRoute: () => tenantRoute, path: "assistenza", component: () => <Navigate to="/" replace /> });

/** A built page (its folder in pages/, pages/registry.ts); every other known page says it is still in the classic console. */
function PageById() {
  const { pageId } = pageRoute.useParams();
  const { can } = useSession();
  const support = useSupport();
  const found = findPage(pageId);
  if (!found || !can(found.page.perm)) return <NotFoundPage />;
  if (support && closedToSupport(found.page)) return <ClosedToSupportPage page={found.page} />;
  return found.page.built ? <PageLoader page={found.page} /> : <ClassicPage page={found.page} />;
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
  component: lazyFile(() => import("./platform/PlatformLayout").then((m) => m.PlatformLayout), { whole: true }),
});
const platformCustomers = createRoute({
  getParentRoute: () => platformRoute,
  path: "/",
  validateSearch: customersSearch,
  component: lazyFile(() => import("./platform/CustomersPage").then((m) => m.CustomersPage)),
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
  component: lazyFile(() => import("./platform/CustomerPage").then((m) => m.CustomerPage)),
});
const platformAccess = createRoute({
  getParentRoute: () => platformRoute,
  path: "access",
  validateSearch: grantsSearch,
  component: lazyFile(() => import("./platform/GrantsPage").then((m) => m.GrantsPage)),
});
const platformOperators = createRoute({
  getParentRoute: () => platformRoute,
  path: "operators",
  component: lazyFile(() => import("./platform/OperatorsPage").then((m) => m.OperatorsPage)),
});
const platformLog = createRoute({
  getParentRoute: () => platformRoute,
  path: "log",
  validateSearch: logSearch,
  component: lazyFile(() => import("./platform/LogPage").then((m) => m.LogPage)),
});
const platformSettings = createRoute({
  getParentRoute: () => platformRoute,
  path: "settings",
  component: lazyFile(() => import("./platform/SettingsPage").then((m) => m.PlatformSettingsPage)),
});

export const router = createRouter({
  routeTree: rootRoute.addChildren([
    tenantRoute.addChildren([indexRoute, supportEntryRoute, pageRoute]),
    platformRoute.addChildren([platformCustomers, platformCustomerHome, platformCustomer, platformAccess, platformOperators, platformLog, platformSettings]),
    galleryRoute,
    signInGalleryRoute,
  ]),
  basepath: "/console",
  defaultPreload: false,
  defaultErrorComponent: PageBroke,
  scrollRestoration: true,
});

declare module "@tanstack/react-router" {
  interface Register {
    router: typeof router;
  }
}
