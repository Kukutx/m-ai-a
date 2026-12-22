/**
 * The platform area (/console/platform/…): the provider's console over every customer organisation, for its operators
 * (design: provider and customer consoles, §6). Loaded only when an operator opens it, so customers never download it.
 *
 * Its guard reads who is calling the platform API (GET /v1/platform/me); the server is the control: every platform
 * call is refused to anyone else, and an operator's session reaches no customer's /v1/admin.
 */
import * as React from "react";
import { Link, Outlet, useRouterState } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import type { Me, PlatformMe } from "@m-ai-a/protocol";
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
import { NotFoundPage } from "../pages/ClassicPage";
import { useThemeChoice } from "../prefs";
import { ApiError, api } from "../session/api";
import { useQueryKey, useSession } from "../session/session";
import { AppShell } from "../shell/AppShell";
import { PLATFORM_GROUPS, platformPageOf } from "../shell/nav";
import { PrefsItems } from "../shell/PrefsMenu";
import { BrandMark } from "../signin/AuthLayout";
import { PlatformProvider } from "./platformSession";
import { PLATFORM_ROLE } from "./words";

export function PlatformLayout() {
  const { t } = useI18n();
  const { state } = useSession();
  const key = useQueryKey();
  const me = state.status === "signed-in" ? state.me : null;
  const operator = me?.type === "operator";
  const platform = useQuery({
    queryKey: key("platform", "me"),
    queryFn: ({ signal }) => api<PlatformMe>("/v1/platform/me", { signal }),
    enabled: operator,
    staleTime: 60_000,
  });
  if (!me) return null;
  // A customer's person never calls the platform API from here: for them the area does not exist.
  const notFound = (
    <AppShell>
      <NotFoundPage />
    </AppShell>
  );
  if (!operator) return notFound;
  if (platform.isPending)
    return (
      <div className="flex min-h-svh items-center justify-center" role="status" aria-label={t("Loading")}>
        <Spinner aria-hidden="true" />
      </div>
    );
  if (platform.isError) {
    const err = platform.error instanceof ApiError ? platform.error : null;
    if (err?.reason === "second_factor_required") return <SecondFactorFirst />;
    // The platform API off (404), or refused: as any address that is not there.
    if (err && err.status >= 400 && err.status < 500) return notFound;
    return (
      <AppShell>
        <LoadFailed retry={() => void platform.refetch()} />
      </AppShell>
    );
  }
  return (
    <PlatformProvider value={platform.data}>
      <PlatformShell me={me} platform={platform.data}>
        <Outlet />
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

/** An operator without a second factor: the server opens no platform call until one is set up (My account). */
function SecondFactorFirst() {
  const { t } = useI18n();
  return (
    <AppShell>
      <Empty>
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <ShieldAlert aria-hidden="true" />
          </EmptyMedia>
          <EmptyTitle>{t("Set up an authenticator app first")}</EmptyTitle>
          <EmptyDescription>{t("The provider console opens only for operators with an authenticator app: entering a customer's console and changing its management ask for its code. Set it up in My account, then come back.")}</EmptyDescription>
        </EmptyHeader>
        <EmptyContent>
          {/* My account is still in the classic console (pages/ClassicPage.tsx): open it there directly. */}
          <Button asChild>
            <a href="/admin/#/account" target="_blank" rel="noopener">
              {t("My account")}
              <ExternalLink aria-hidden="true" />
            </a>
          </Button>
        </EmptyContent>
      </Empty>
    </AppShell>
  );
}

const showActive = (el: HTMLAnchorElement | null) => el?.scrollIntoView({ block: "nearest" });

/**
 * The platform area's frame: its own menu (PLATFORM_GROUPS) beside the page, a bar with the menu on phones, the
 * operator's account at the foot. The product's neutral theme: no organisation's colour on top.
 */
function PlatformShell({ me, platform, children }: { me: Me; platform: PlatformMe; children: React.ReactNode }) {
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
          <div className="mx-auto w-full max-w-7xl">{children}</div>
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

function PlatformSidebar({ me, platform }: { me: Me; platform: PlatformMe }) {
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
            const pages = group.pages.filter((p) => platform.permissions.includes(p.perm));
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
        <OperatorMenu platform={platform} />
      </SidebarFooter>
    </Sidebar>
  );
}

/** The operator: name and platform role; My account, language and theme, sign out. */
function OperatorMenu({ platform }: { platform: PlatformMe }) {
  const { t } = useI18n();
  const { signOut } = useSession();
  const leaveCheck = useLeaveCheck();
  const { isMobile, setOpenMobile } = useSidebar();
  const label = platform.name ?? platform.email ?? "";
  return (
    <SidebarMenu>
      <SidebarMenuItem>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <SidebarMenuButton size="lg">
              <Avatar aria-hidden="true" className="size-8.5">
                <AvatarFallback variant="brand">{label.trim().charAt(0).toUpperCase() || <UserRound className="size-4" />}</AvatarFallback>
              </Avatar>
              <div className="grid min-w-0 flex-1 text-left leading-tight">
                <span className="truncate text-sm font-semibold text-heading" title={label}>
                  {label}
                </span>
                <span className="truncate text-xs text-muted-foreground">{platform.role ? t(PLATFORM_ROLE[platform.role]) : ""}</span>
              </div>
              <ChevronsUpDown className="ml-auto size-4" aria-hidden="true" />
            </SidebarMenuButton>
          </DropdownMenuTrigger>
          <DropdownMenuContent side={isMobile ? "top" : "right"} align="end" sideOffset={8} className="w-64">
            <DropdownMenuLabel>
              <div className="grid leading-tight">
                <span className="truncate">{label}</span>
                {platform.email && platform.email !== label ? <span className="truncate text-xs font-normal text-muted-foreground">{platform.email}</span> : null}
              </div>
            </DropdownMenuLabel>
            <DropdownMenuSeparator />
            <DropdownMenuItem asChild>
              <a href="/admin/#/account" target="_blank" rel="noopener" onClick={() => setOpenMobile(false)}>
                <UserRound aria-hidden="true" />
                {t("My account")}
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
