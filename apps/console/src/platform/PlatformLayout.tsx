/**
 * The platform area (/console/platform/…): the provider's console over every customer organisation, for its operators
 * (design: provider and customer consoles, §6). Loaded only when an operator opens it, so customers never download it.
 *
 * It is the whole console for an operator: signing in leads to the customers, first through the authenticator app's
 * set-up where there is none (SecondFactorSetup), and an address of the organisation's area leads here too
 * (OperatorElsewhere), never to the pages of the provider's own organisation.
 *
 * Its guard reads who is calling the platform API (GET /v1/platform/me); the server is the control: every platform
 * call is refused to anyone else, and an operator's session reaches no customer's /v1/admin.
 */
import * as React from "react";
import { Link, Navigate, Outlet, useMatches, useRouterState } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import type { Me, PlatformMe, PlatformRole } from "@m-ai-a/protocol";
import { Button } from "@m-ai-a/ui/components/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@m-ai-a/ui/components/dropdown-menu";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@m-ai-a/ui/components/empty";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarHeader,
  SidebarInset,
  SidebarMenu,
  SidebarMenuItem,
  SidebarProvider,
  SidebarTrigger,
  SidebarWords,
  useSidebar,
} from "@m-ai-a/ui/components/sidebar";
import { Spinner } from "@m-ai-a/ui/components/spinner";
import { useLeaveCheck } from "@m-ai-a/ui/components/unsaved-changes";
import { useI18n } from "@m-ai-a/ui/i18n";
import { setBrandAccent, setThemeName } from "@m-ai-a/ui/lib/theme";
import { ExternalLink, LogOut, ShieldAlert, UserRound } from "lucide-react";
import { brandLogos, brandMarks, brandName, useTabIcon } from "../brand";
import { ClassicPage, NotFoundPage } from "../pages/ClassicPage";
import { useThemeChoice } from "../prefs";
import { ApiError, CLASSIC_CONSOLE, api } from "../session/api";
import { covered } from "../session/covered";
import { useQueryKey, useSession } from "../session/session";
import { AccountCard, AccountDetails, MENU_WORDS } from "../shell/AccountCard";
import { AppShell } from "../shell/AppShell";
import { MENU_KEPT, MenuPages } from "../shell/menu";
import { ACCOUNT_PAGE, PLATFORM_GROUPS, platformPageOf } from "../shell/nav";
import { PrefsItems } from "../shell/PrefsMenu";
import { MenuFoot, UpdateInBar, UpdateItem, UpdateSaid, useUpdateBadge } from "../shell/UpdateNotice";
import { BrandMark } from "../signin/AuthLayout";
import { ACCOUNT_IN_CLASSIC } from "./account";
import { PlatformProvider, usePlatformMe } from "./platformSession";
import { SecondFactorSetup } from "./SecondFactorSetup";
import { PLATFORM_ROLE } from "./words";

export function PlatformLayout() {
  const { state } = useSession();
  const me = state.status === "signed-in" ? state.me : null;
  if (!me) return null;
  // A customer's person never calls the platform API from here: for them the area does not exist.
  if (me.type !== "operator")
    return (
      <AppShell>
        <NotFoundPage />
      </AppShell>
    );
  return (
    <OperatorArea me={me}>
      <Outlet />
    </OperatorArea>
  );
}

/** The provider's own page for the same matter as a page of the organisation's area; every other one: the customers. */
const PLATFORM_PAGE_FOR: Readonly<Record<string, string>> = { team: "operators", log: "log", settings: "settings" };

/**
 * An operator at an address outside the platform area (the console's start, a page of the organisation's area typed or
 * kept as a bookmark): the provider's page for it, else the customers. `missing`: an address that is nowhere.
 */
export function OperatorElsewhere({ missing = false }: { missing?: boolean }) {
  const { state } = useSession();
  const me = state.status === "signed-in" ? state.me : null;
  // The page shown, not the address: that already names the next page while its file loads.
  const id = useMatches({ select: (shown) => (shown.at(-1)?.pathname ?? "").replace(/^\/(console\/)?/, "").split("/")[0] ?? "" });
  if (!me) return null;
  return <OperatorArea me={me}>{missing ? <NotFoundPage /> : id === ACCOUNT_PAGE.id ? <ClassicPage page={ACCOUNT_PAGE} /> : <ToPlatformPage id={PLATFORM_PAGE_FOR[id]} />}</OperatorArea>;
}

function ToPlatformPage({ id }: { id: string | undefined }) {
  const { permissions } = usePlatformMe();
  const page = PLATFORM_GROUPS.flatMap((g) => g.pages).find((p) => p.id === id && permissions.includes(p.perm));
  return <Navigate to={page?.to ?? "/platform"} replace />;
}

/** What an operator opens, in the provider's frame: once the platform API says who they are, or why it cannot. */
function OperatorArea({ me, children }: { me: Me; children: React.ReactNode }) {
  const { t } = useI18n();
  const key = useQueryKey();
  const platform = useQuery({
    queryKey: key("platform", "me"),
    queryFn: ({ signal }) => api<PlatformMe>("/v1/platform/me", { signal }),
    staleTime: 60_000,
  });
  const err = platform.error instanceof ApiError ? platform.error : null;
  // The set-up shows a key and codes that cannot be shown twice. Once open it stays until its own end, whatever this
  // query does meanwhile (it asks again when the connection comes back); each opening, by its refusal, starts clean.
  const [setUp, setSetUp] = React.useState<number | null>(null);
  if (setUp === null && err?.reason === "second_factor_required") setSetUp(platform.errorUpdatedAt);
  // The app may be set up in another tab, or in the classic console: this query asks again when the tab is shown again,
  // and here when the window gets the focus (two windows side by side).
  const { refetch } = platform;
  React.useEffect(() => {
    if (setUp === null) return;
    const seen = () => void refetch();
    window.addEventListener("focus", seen);
    return () => window.removeEventListener("focus", seen);
  }, [setUp, refetch]);
  if (setUp !== null)
    return (
      <SecondFactorSetup
        key={setUp}
        me={me}
        letIn={platform.isSuccess}
        onLetIn={() => setSetUp(null)}
        onDone={async () => {
          await platform.refetch();
          setSetUp(null);
        }}
      />
    );
  if (platform.isPending)
    return (
      <div className="flex min-h-svh items-center justify-center" role="status" aria-label={t("Loading")}>
        <Spinner aria-hidden="true" />
      </div>
    );
  // Only while who they are was never read: a later request that fails (the connection back, a busy server, a session
  // that ended) leaves the open page, and what is typed in it, where it is.
  if (!platform.data) {
    // The platform API off (404), or refused: nothing here to open, and a way on.
    const off = err !== null && err.status >= 400 && err.status < 500 && err.status !== 429;
    return (
      <PlatformShell me={me} platform={null}>
        {off ? <NotOpen /> : <LoadFailed retry={() => void platform.refetch()} />}
      </PlatformShell>
    );
  }
  return (
    <PlatformProvider value={platform.data}>
      <PlatformShell me={me} platform={platform.data}>
        {children}
      </PlatformShell>
    </PlatformProvider>
  );
}

function LoadFailed({ retry }: { retry: () => void }) {
  const { t } = useI18n();
  return (
    <Empty>
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <ShieldAlert aria-hidden="true" />
        </EmptyMedia>
        <EmptyTitle>{t("The provider console could not be opened")}</EmptyTitle>
        <EmptyDescription>{t("Check the connection and try again.")}</EmptyDescription>
      </EmptyHeader>
      <EmptyContent>
        <Button onClick={retry}>{t("Try again")}</Button>
      </EmptyContent>
    </Empty>
  );
}

function NotOpen() {
  const { t } = useI18n();
  return (
    <Empty>
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <ShieldAlert aria-hidden="true" />
        </EmptyMedia>
        <EmptyTitle>{t("The provider console is not open to you here")}</EmptyTitle>
        <EmptyDescription>{t("It is off on this server, or your account is no longer an operator's. Your organization's pages are in the classic console.")}</EmptyDescription>
      </EmptyHeader>
      <EmptyContent>
        <Button asChild>
          <a href={CLASSIC_CONSOLE}>{t("Open the classic console")}</a>
        </Button>
      </EmptyContent>
    </Empty>
  );
}

/**
 * The platform area's frame: its own menu (PLATFORM_GROUPS) beside the page, a bar with the menu on phones, the
 * operator's account at the foot. The product's neutral theme: no organisation's colour on top. `platform` null: the
 * platform API did not say who they are, so the menu has no pages.
 */
function PlatformShell({ me, platform, children }: { me: Me; platform: PlatformMe | null; children: React.ReactNode }) {
  const { t } = useI18n();
  const [theme] = useThemeChoice();
  const themeName = (me.brand as { theme?: string | null }).theme;
  const under = covered(useSession().state);
  React.useEffect(() => {
    if (!under) setThemeName(themeName);
  }, [themeName, under]);
  // The provider's console is no customer's: the theme's own accent, never an organisation's colour.
  React.useEffect(() => {
    if (!under) setBrandAccent(null, theme);
  }, [theme, under]);
  useTabIcon(brandLogos({ page: me.brand.page ?? null }));
  return (
    <SidebarProvider kept={MENU_KEPT}>
      <a
        href="#main"
        className="sr-only z-50 rounded-md bg-background px-3 py-2 text-sm font-medium shadow-md focus:not-sr-only focus:fixed focus:top-2 focus:left-1/2 focus:-translate-x-1/2"
      >
        {t("Skip to content")}
      </a>
      <PlatformSidebar me={me} platform={platform} />
      <SidebarInset>
        <UpdateSaid />
        {/* The organisation's bar (AppShell's PhoneBar), as tall as its words need: with large text they take a line more. */}
        <header className="sticky top-0 z-20 flex min-h-14 shrink-0 items-center gap-1.5 border-b bg-card px-3 py-1 sm:px-6 side-menu:hidden">
          <SidebarTrigger className="pointer-coarse:-ms-1.5 pointer-coarse:-me-0.5" aria-label={t("Open the menu")} />
          <PlatformBrand me={me} compact />
          {/* Its place is there before it: with large text the brand's words wrap for it, and the bar would grow as it comes. */}
          <div className="-me-1.5 size-8.5 shrink-0 pointer-coarse:size-(--target-touch)">
            <UpdateInBar />
          </div>
        </header>
        <main id="main" tabIndex={-1} className="flex-1 px-4 py-6 outline-none sm:px-6 md:px-8">
          <div className="mx-auto w-full max-w-[calc(var(--container-7xl)+var(--menu-gives))] motion-safe:transition-[max-width] motion-safe:duration-180 in-data-pulling:transition-none! wide-page:max-w-page-wide wide-page:transition-none">
            {children}
          </div>
        </main>
      </SidebarInset>
    </SidebarProvider>
  );
}

/**
 * The installation's mark and name (its sign-in page's), and "Provider console" under it, on one line in a menu of the usual
 * width. In the phone's bar (`compact`) that line goes on under itself: it is the only place of the screen that says whose
 * console this is.
 */
function PlatformBrand({ me, compact = false }: { me: Me; compact?: boolean }) {
  const { t } = useI18n();
  const name = brandName({ page: me.brand.page ?? null });
  const subtitle = t("Provider console");
  return (
    <div className={`flex min-w-0 gap-2 ${compact ? "me-auto items-center" : "items-start [--words-room:calc(var(--sidebar-usual)-(--spacing(16.75)))]"}`}>
      <BrandMark sources={brandMarks({ page: me.brand.page ?? null })} className={`size-8.5 shrink-0 ${compact ? "narrow-bar:hidden" : ""}`} />
      <div className={`grid min-w-0 leading-tight ${compact ? "" : MENU_WORDS}`}>
        <span className={`${compact ? "truncate" : "wrap-anywhere"} font-heading text-lg font-bold text-heading`} title={name}>
          {compact ? name : <SidebarWords>{name}</SidebarWords>}
        </span>
        <span className={`text-2xs font-semibold wrap-anywhere tracking-label text-primary uppercase`} title={compact ? undefined : subtitle}>
          {compact ? subtitle : <SidebarWords>{subtitle}</SidebarWords>}
        </span>
      </div>
    </div>
  );
}

function PlatformSidebar({ me, platform }: { me: Me; platform: PlatformMe | null }) {
  const { t } = useI18n();
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  return (
    <Sidebar collapsible="icon" aria-label={t("Main menu")}>
      <SidebarHeader>
        <PlatformBrand me={me} />
      </SidebarHeader>
      <SidebarContent>
        <MenuPages
          groups={PLATFORM_GROUPS.map((group) => ({ ...group, pages: group.pages.filter((p) => platform?.permissions.includes(p.perm)) }))}
          current={platformPageOf(pathname)?.page.id ?? null}
          link={(p, link) => <Link to={p.to} {...link} />}
        />
      </SidebarContent>
      <SidebarFooter>
        <MenuFoot className="flex-row justify-end group-data-[collapsible=icon]:flex-col group-data-[collapsible=icon]:items-end" />
        <OperatorMenu me={me} role={platform?.role ?? null} />
      </SidebarFooter>
    </Sidebar>
  );
}

/**
 * The operator: their name (the session's: the platform API answers with the e-mail in its place) and platform role;
 * My account, language and theme, sign out.
 */
function OperatorMenu({ me, role }: { me: Me; role: PlatformRole | null }) {
  const { t } = useI18n();
  const { signOut } = useSession();
  const leaveCheck = useLeaveCheck();
  const { isMobile, setOpenMobile } = useSidebar();
  const label = me.name?.trim() || (me.email ?? "");
  const account = React.useId();
  const update = useUpdateBadge();
  return (
    <SidebarMenu>
      <SidebarMenuItem>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <AccountCard name={label} role={role ? t(PLATFORM_ROLE[role]) : null} notice={update} />
          </DropdownMenuTrigger>
          <DropdownMenuContent side={isMobile ? "top" : "right"} align="end" sideOffset={8} className="w-64">
            <DropdownMenuLabel>
              <AccountDetails name={label} email={me.email} />
            </DropdownMenuLabel>
            <UpdateItem />
            <DropdownMenuSeparator />
            <DropdownMenuItem asChild>
              {/* Where it leads is said before the click: another console, with a sign-in of its own. */}
              <a {...ACCOUNT_IN_CLASSIC} aria-labelledby={account} aria-describedby={`${account}-where`} onClick={() => setOpenMobile(false)}>
                <UserRound aria-hidden="true" />
                <span className="grid min-w-0 flex-1 gap-0.5">
                  <span id={account}>{t("My account")}</span>
                  <span id={`${account}-where`} className="text-xs text-muted-foreground">
                    {t("Opens in the classic console, which may ask you to sign in again.")}
                  </span>
                </span>
                <ExternalLink aria-hidden="true" className="ms-auto" />
              </a>
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <PrefsItems />
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={() => leaveCheck.check(() => void signOut())}>
              <LogOut aria-hidden="true" />
              {t("Sign out")}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        {leaveCheck.prompt}
      </SidebarMenuItem>
    </SidebarMenu>
  );
}
