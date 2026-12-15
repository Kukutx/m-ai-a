/**
 * The frame of every page: the menu by category (a side bar on a computer, a drawer on a phone), the page's place
 * in the header, the account menu. Built from shadcn's Sidebar as it comes.
 */
import * as React from "react";
import { Link, useRouterState } from "@tanstack/react-router";
import type { Me } from "@m-ai-a/protocol";
import { Avatar, AvatarFallback } from "@m-ai-a/ui/components/avatar";
import { Breadcrumb, BreadcrumbItem, BreadcrumbList, BreadcrumbPage, BreadcrumbSeparator } from "@m-ai-a/ui/components/breadcrumb";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@m-ai-a/ui/components/dropdown-menu";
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
import { msg, useI18n } from "@m-ai-a/ui/i18n";
import { setBrandAccent } from "@m-ai-a/ui/lib/theme";
import { ChevronsUpDown, KeyRound, LogOut, UserRound } from "lucide-react";
import { useThemeChoice } from "../prefs";
import { useSession } from "../session/session";
import { BrandMark } from "../signin/AuthLayout";
import { PrefsItems } from "./PrefsMenu";
import { SupportLine } from "./SupportLine";
import { GROUPS, findPage } from "./nav";

const ROLE: Record<Me["role"], string> = {
  owner: msg("Owner"),
  admin: msg("Admin"),
  editor: msg("Editor"),
  analyst: msg("Analyst"),
  agent: msg("Agent"),
  viewer: msg("Viewer"),
};


/** The current page's entry, scrolled into view when the menu opens (it may sit below the fold). */
const showActive = (el: HTMLAnchorElement | null) => el?.scrollIntoView({ block: "nearest" });
export function AppShell({ children }: { children: React.ReactNode }) {
  const { t } = useI18n();
  const { state } = useSession();
  const [theme] = useThemeChoice();
  const me = state.status === "signed-in" ? state.me : null;
  const accent = me?.brand.accentColor ?? null;
  React.useEffect(() => setBrandAccent(accent, theme), [accent, theme]);
  if (!me) return null;

  return (
    <SidebarProvider>
      <a
        href="#main"
        className="sr-only z-50 rounded-md bg-background px-3 py-2 text-sm font-medium shadow-md focus:not-sr-only focus:fixed focus:top-2 focus:left-1/2 focus:-translate-x-1/2"
      >
        {t("Skip to content")}
      </a>
      <AppSidebar me={me} />
      <SidebarInset>
        <PageHeader />
        <main id="main" tabIndex={-1} className="flex-1 px-4 py-6 outline-none sm:px-6 md:px-8 md:py-8">
          <div className="mx-auto w-full max-w-6xl">{children}</div>
        </main>
      </SidebarInset>
    </SidebarProvider>
  );
}

function currentPageId(pathname: string): string {
  // The router's paths are without its base path ("/widgets").
  return pathname.replace(/^\/(console(\/|$))?/, "").split("/")[0] ?? "";
}

function PageHeader() {
  const { t } = useI18n();
  const { can } = useSession();
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const pageId = currentPageId(pathname);
  // A page the role cannot open is "not found", in the header too, as the page itself says.
  const found = findPage(pageId);
  const shown = found && can(found.page.perm) ? found : null;
  return (
    // Opaque: the page scrolls under it, and text behind a see-through bar shows as smears.
    <header className="sticky top-0 z-10 flex h-14 shrink-0 items-center gap-2 border-b bg-background px-4 sm:px-6 md:px-8">
      <SidebarTrigger className="-ml-1 md:hidden" aria-label={t("Open the menu")} />
      <Separator orientation="vertical" className="mr-1 data-[orientation=vertical]:h-4 md:hidden" />
      {shown ? (
        <Breadcrumb>
          <BreadcrumbList>
            {shown.group?.label ? (
              <>
                <BreadcrumbItem className="hidden sm:inline-flex">{t(shown.group.label)}</BreadcrumbItem>
                <BreadcrumbSeparator className="hidden sm:inline-flex" />
              </>
            ) : null}
            <BreadcrumbItem>
              <BreadcrumbPage>{t(shown.page.title)}</BreadcrumbPage>
            </BreadcrumbItem>
          </BreadcrumbList>
        </Breadcrumb>
      ) : pageId ? (
        <Breadcrumb>
          <BreadcrumbList>
            <BreadcrumbItem>
              <BreadcrumbPage>{t("Page not found")}</BreadcrumbPage>
            </BreadcrumbItem>
          </BreadcrumbList>
        </Breadcrumb>
      ) : null}
    </header>
  );
}

function AppSidebar({ me }: { me: Me }) {
  const { t } = useI18n();
  const { can } = useSession();
  const { setOpenMobile } = useSidebar();
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const current = currentPageId(pathname);
  const name = me.brand.name ?? "m-ai-a";

  return (
    <Sidebar aria-label={t("Main menu")}>
      <SidebarHeader>
        <div className="flex items-center gap-3 px-2 py-1.5">
          <BrandMark name={name} logoUrl={me.brand.logo} className="size-8" />
          <div className="grid min-w-0 leading-tight">
            <span className="truncate text-sm font-semibold">{name}</span>
            <span className="truncate text-xs text-muted-foreground">{me.brand.subtitle ?? t("Admin console")}</span>
          </div>
        </div>
      </SidebarHeader>
      <SidebarContent>
        <nav aria-label={t("Pages")}>
          {GROUPS.map((group) => {
            const pages = group.pages.filter((p) => can(p.perm));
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
                            to="/$pageId"
                            params={{ pageId: p.id }}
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
        <AccountMenu me={me} />
      </SidebarFooter>
    </Sidebar>
  );
}

function AccountMenu({ me }: { me: Me }) {
  const { t } = useI18n();
  const { signOut } = useSession();
  const { isMobile, setOpenMobile } = useSidebar();
  const key = me.type === "api_key";
  const label = key ? t("Admin key") : (me.name ?? me.email ?? "");
  return (
    <SidebarMenu>
      <SidebarMenuItem>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <SidebarMenuButton size="lg">
              <Avatar aria-hidden="true">
                <AvatarFallback>
                  {key ? <KeyRound className="size-4" aria-hidden="true" /> : (label.trim().charAt(0).toUpperCase() || <UserRound className="size-4" />)}
                </AvatarFallback>
              </Avatar>
              <div className="grid min-w-0 flex-1 text-left leading-tight">
                <span className="truncate text-sm font-medium" title={label}>
                  {label}
                </span>
                <span className="truncate text-xs text-muted-foreground">{t(ROLE[me.role])}</span>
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
            {!key ? (
              <DropdownMenuItem asChild>
                <Link to="/$pageId" params={{ pageId: "account" }} onClick={() => setOpenMobile(false)}>
                  <UserRound aria-hidden="true" />
                  {t("My account")}
                </Link>
              </DropdownMenuItem>
            ) : null}
            <DropdownMenuSeparator />
            <PrefsItems />
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={() => void signOut()}>
              <LogOut aria-hidden="true" />
              {t("Sign out")}
            </DropdownMenuItem>
            {me.brand.supportContact ? (
              <>
                <DropdownMenuSeparator />
                <div className="px-2 py-1.5">
                  <SupportLine contact={me.brand.supportContact} className="text-xs" />
                </div>
              </>
            ) : null}
          </DropdownMenuContent>
        </DropdownMenu>
      </SidebarMenuItem>
    </SidebarMenu>
  );
}
