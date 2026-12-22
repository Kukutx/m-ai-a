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
import { Avatar, AvatarFallback } from "@m-ai-a/ui/components/avatar";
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
import { Separator } from "@m-ai-a/ui/components/separator";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarInset,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarProvider,
  SidebarTrigger,
  useSidebar,
} from "@m-ai-a/ui/components/sidebar";
import { Spinner } from "@m-ai-a/ui/components/spinner";
import { useLeaveCheck } from "@m-ai-a/ui/components/unsaved-changes";
import { useI18n } from "@m-ai-a/ui/i18n";
import { setBrandAccent, setThemeName } from "@m-ai-a/ui/lib/theme";
import { ChevronsUpDown, ExternalLink, LogOut, ShieldAlert, UserRound } from "lucide-react";
import { brandLogos, brandName, useTabIcon } from "../brand";
import { ClassicPage, NotFoundPage } from "../pages/ClassicPage";
import { useThemeChoice } from "../prefs";
import { ApiError, CLASSIC_CONSOLE, api } from "../session/api";
import { useQueryKey, useSession } from "../session/session";
import { AppShell } from "../shell/AppShell";
import { ACCOUNT_PAGE, PLATFORM_GROUPS, platformPageOf } from "../shell/nav";
import { PrefsItems } from "../shell/PrefsMenu";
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
  if (platform.isPending)
    return (
      <div className="flex min-h-svh items-center justify-center" role="status" aria-label={t("Loading")}>
        <Spinner aria-hidden="true" />
      </div>
    );
  if (platform.isError) {
    const err = platform.error instanceof ApiError ? platform.error : null;
    if (err?.reason === "second_factor_required") return <SecondFactorSetup me={me} onDone={() => platform.refetch()} />;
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

const showActive = (el: HTMLAnchorElement | null) => el?.scrollIntoView({ block: "nearest" });

/**
 * The platform area's frame: its own menu (PLATFORM_GROUPS) beside the page, a bar with the menu on phones, the
 * operator's account at the foot. The product's neutral theme: no organisation's colour on top. `platform` null: the
 * platform API did not say who they are, so the menu has no pages.
 */
function PlatformShell({ me, platform, children }: { me: Me; platform: PlatformMe | null; children: React.ReactNode }) {
  const { t } = useI18n();
  const [theme] = useThemeChoice();
  const themeName = (me.brand as { theme?: string | null }).theme;
  React.useEffect(() => setThemeName(themeName), [themeName]);
  // The provider's console is no customer's: the theme's own accent, never an organisation's colour.
  React.useEffect(() => setBrandAccent(null, theme), [theme]);
  useTabIcon(brandLogos({ page: me.brand.page ?? null }));
  return (
    <SidebarProvider>
      <a
        href="#main"
        className="sr-only z-50 rounded-md bg-background px-3 py-2 text-sm font-medium shadow-md focus:not-sr-only focus:fixed focus:top-2 focus:left-1/2 focus:-translate-x-1/2"
      >
        {t("Skip to content")}
      </a>
      <PlatformSidebar me={me} platform={platform} />
      <SidebarInset>
        <header className="sticky top-0 z-10 flex h-14 shrink-0 items-center gap-3 border-b bg-card px-4 sm:px-6 side-menu:hidden">
          <SidebarTrigger className="-ml-1" aria-label={t("Open the menu")} />
          <Separator orientation="vertical" className="data-[orientation=vertical]:h-5" />
          <PlatformBrand me={me} compact />
        </header>
        <main id="main" tabIndex={-1} className="flex-1 px-4 py-6 outline-none sm:px-6 md:px-8">
          <div className="mx-auto w-full max-w-7xl wide-page:max-w-page-wide">{children}</div>
        </main>
      </SidebarInset>
    </SidebarProvider>
  );
}

/** The installation's mark and name (its sign-in page's), and "Provider console" under it. */
function PlatformBrand({ me, compact = false }: { me: Me; compact?: boolean }) {
  const { t } = useI18n();
  const name = brandName({ page: me.brand.page ?? null });
  const subtitle = t("Provider console");
  const line = compact ? "truncate" : "wrap-anywhere";
  return (
    <div className={`flex min-w-0 gap-2 ${compact ? "items-center" : "items-start"}`}>
      <BrandMark sources={brandLogos({ page: me.brand.page ?? null })} className="size-8.5 shrink-0" />
      <div className="grid min-w-0 leading-tight">
        <span className={`${line} font-heading text-lg font-bold text-heading`} title={compact ? name : undefined}>
          {name}
        </span>
        <span className={`${line} text-xs font-semibold tracking-label text-primary uppercase`} title={compact ? subtitle : undefined}>
          {subtitle}
        </span>
      </div>
    </div>
  );
}

function PlatformSidebar({ me, platform }: { me: Me; platform: PlatformMe | null }) {
  const { t } = useI18n();
  const { setOpenMobile } = useSidebar();
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const current = platformPageOf(pathname)?.page.id ?? null;
  return (
    <Sidebar aria-label={t("Main menu")}>
      <SidebarHeader>
        <div className="px-2 pb-2">
          <PlatformBrand me={me} />
        </div>
      </SidebarHeader>
      <SidebarContent>
        <nav aria-label={t("Pages")}>
          {PLATFORM_GROUPS.map((group) => {
            const pages = group.pages.filter((p) => platform?.permissions.includes(p.perm));
            if (!pages.length) return null;
            return (
              <SidebarGroup key={group.label ?? "home"}>
                {group.label ? <SidebarGroupLabel>{t(group.label)}</SidebarGroupLabel> : null}
                <SidebarGroupContent>
                  <SidebarMenu>
                    {pages.map((p) => (
                      <SidebarMenuItem key={p.id}>
                        <SidebarMenuButton asChild isActive={current === p.id}>
                          <Link
                            to={p.to}
                            aria-current={current === p.id ? "page" : undefined}
                            ref={current === p.id ? showActive : undefined}
                            onClick={() => setOpenMobile(false)}
                          >
                            <p.icon aria-hidden="true" />
                            <span>{t(p.title)}</span>
                          </Link>
                        </SidebarMenuButton>
                      </SidebarMenuItem>
                    ))}
                  </SidebarMenu>
                </SidebarGroupContent>
              </SidebarGroup>
            );
          })}
        </nav>
      </SidebarContent>
      <SidebarFooter>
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
  return (
    <SidebarMenu>
      <SidebarMenuItem>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            {/* As tall as the person's name and role need: neither is cut. */}
            <SidebarMenuButton size="lg" className="h-auto min-h-12">
              <Avatar aria-hidden="true" className="size-8.5">
                <AvatarFallback variant="brand">{label.trim().charAt(0).toUpperCase() || <UserRound className="size-4" />}</AvatarFallback>
              </Avatar>
              <div className="grid min-w-0 flex-1 text-left leading-tight">
                <span className="text-sm font-semibold wrap-anywhere text-heading">{label}</span>
                <span className="text-xs text-muted-foreground">{role ? t(PLATFORM_ROLE[role]) : ""}</span>
              </div>
              <ChevronsUpDown className="ml-auto size-4" aria-hidden="true" />
            </SidebarMenuButton>
          </DropdownMenuTrigger>
          <DropdownMenuContent side={isMobile ? "top" : "right"} align="end" sideOffset={8} className="w-64">
            <DropdownMenuLabel>
              <div className="grid leading-tight">
                <span className="truncate">{label}</span>
                {me.email && me.email !== label ? <span className="truncate text-xs font-normal text-muted-foreground">{me.email}</span> : null}
              </div>
            </DropdownMenuLabel>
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
