/**
 * The frame of every page: the menu by category (a side bar on a computer, a drawer on a phone, opened from a bar
 * at the top), the organisation's mark, the account menu at the foot. Built from shadcn's Sidebar. Each page says
 * where it is above its own title (PageHeading). The menu shows what the person's role works on, the technical pages
 * under «Avanzate» (menu.ts).
 */
import * as React from "react";
import { Link, useRouterState } from "@tanstack/react-router";
import type { Me } from "@m-ai-a/protocol";
import { Avatar, AvatarFallback } from "@m-ai-a/ui/components/avatar";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@m-ai-a/ui/components/dropdown-menu";
import { Separator } from "@m-ai-a/ui/components/separator";
import { useLeaveCheck } from "@m-ai-a/ui/components/unsaved-changes";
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
import { setBrandAccent, setThemeName } from "@m-ai-a/ui/lib/theme";
import { ChevronRight, ChevronsUpDown, KeyRound, LogOut, UserRound } from "lucide-react";
import { brandLogos, brandName, useTabIcon } from "../brand";
import { useThemeChoice } from "../prefs";
import { useSession } from "../session/session";
import { BrandMark } from "../signin/AuthLayout";
import { PrefsItems } from "./PrefsMenu";
import { SupportLine } from "./SupportLine";
import { menuFor, type MenuGroup } from "./menu";
import { currentPageId } from "./nav";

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
  // The installation's theme as the server names it now (Settings may have changed it since the page loaded).
  const themeName = (me?.brand as { theme?: string | null } | undefined)?.theme;
  React.useEffect(() => setThemeName(themeName), [themeName]);
  React.useEffect(() => setBrandAccent(accent, theme), [accent, theme]);
  useTabIcon(me ? brandLogos(me.brand) : []);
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
        <PhoneBar me={me} />
        <main id="main" tabIndex={-1} className="flex-1 px-4 py-6 outline-none sm:px-6 md:px-8">
          <div className="mx-auto w-full max-w-6xl">{children}</div>
        </main>
      </SidebarInset>
    </SidebarProvider>
  );
}

/**
 * The organisation's mark and name, else the installation's, else the product's name (brandName, brandLogos); with no
 * logo, the name alone. In the menu the name and the subtitle wrap, so they show whole at any length and text size (each
 * has at most 60 characters). In the phone bar (`compact`) each keeps one line, the whole text as its tooltip; the menu,
 * one tap away, shows them whole.
 */
function Brand({ me, compact = false }: { me: Me; compact?: boolean }) {
  const { t } = useI18n();
  const name = brandName(me.brand);
  const subtitle = me.brand.subtitle ?? t("Admin console");
  const line = compact ? "truncate" : "wrap-anywhere";
  return (
    // In the menu the mark (size-8.5) is centred on the name's first line and the subtitle's (--lines, their text-lg and
    // text-xs lines): a one-line name sits centred on it, and a name that wraps goes on below it. The phone bar keeps one
    // line each, centred.
    <div
      className={`flex min-w-0 gap-2 ${compact ? "items-center" : "items-start [--lines:calc(var(--text-lg)*var(--text-lg--line-height)_+_var(--text-xs)*var(--text-xs--line-height))]"}`}
    >
      <BrandMark sources={brandLogos(me.brand)} className={`size-8.5 ${compact ? "" : "mt-[max(--spacing(0),calc((var(--lines)_-_--spacing(8.5))/2))]"}`} />
      <div className="grid min-w-0 leading-tight">
        <span className={`${line} font-heading text-lg font-bold text-heading ${compact ? "" : "pt-[max(--spacing(0),calc((--spacing(8.5)_-_var(--lines))/2))]"}`} title={compact ? name : undefined}>
          {name}
        </span>
        <span className={`${line} text-xs text-muted-foreground`} title={compact ? subtitle : undefined}>
          {subtitle}
        </span>
      </div>
    </div>
  );
}

/**
 * On phones, tablets and narrow windows (below the side menu's breakpoint, side-menu:): the bar that opens the menu,
 * with the organisation's mark.
 */
function PhoneBar({ me }: { me: Me }) {
  const { t } = useI18n();
  return (
    // Opaque: the page scrolls under it, and text behind a see-through bar shows as smears.
    <header className="sticky top-0 z-10 flex h-14 shrink-0 items-center gap-3 border-b bg-card px-4 sm:px-6 side-menu:hidden">
      <SidebarTrigger className="-ml-1" aria-label={t("Open the menu")} />
      <Separator orientation="vertical" className="data-[orientation=vertical]:h-5" />
      <Brand me={me} compact />
    </header>
  );
}

/** Whether «Avanzate» was left open in this browser (closed until the person opens it). */
const ADVANCED_KEY = "m-ai-a-console-advanced";
function useAdvancedOpen(): [boolean, (open: boolean) => void] {
  const [open, setOpen] = React.useState(() => {
    try {
      return localStorage.getItem(ADVANCED_KEY) === "open";
    } catch {
      return false;
    }
  });
  const choose = React.useCallback((next: boolean) => {
    setOpen(next);
    try {
      if (next) localStorage.setItem(ADVANCED_KEY, "open");
      else localStorage.removeItem(ADVANCED_KEY);
    } catch {}
  }, []);
  return [open, choose];
}

function AppSidebar({ me }: { me: Me }) {
  const { t } = useI18n();
  const { can } = useSession();
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const current = currentPageId(pathname);
  const groups = menuFor(me.role, can);

  return (
    <Sidebar aria-label={t("Main menu")}>
      <SidebarHeader>
        <div className="px-2 pb-2">
          <Brand me={me} />
        </div>
      </SidebarHeader>
      <SidebarContent>
        <nav aria-label={t("Pages")}>
          {groups.map((group) => (group.advanced ? <AdvancedGroup key="advanced" group={group} current={current} /> : <MenuSection key={group.label ?? "home"} group={group} current={current} />))}
        </nav>
      </SidebarContent>
      <SidebarFooter>
        <AccountMenu me={me} />
      </SidebarFooter>
    </Sidebar>
  );
}

/** A group of the menu: its title names its list, so a screen reader moving by list hears the group. */
function MenuSection({ group, current }: { group: MenuGroup; current: string }) {
  const { t } = useI18n();
  const titleId = React.useId();
  return (
    <SidebarGroup>
      {group.label ? <SidebarGroupLabel id={titleId}>{t(group.label)}</SidebarGroupLabel> : null}
      <SidebarGroupContent>
        <MenuList pages={group.pages} current={current} labelledBy={group.label ? titleId : undefined} />
      </SidebarGroupContent>
    </SidebarGroup>
  );
}

/**
 * «Avanzate»: the technical pages, closed until the person opens it (and then as they left it, in this browser).
 * It opens by itself when one of its pages becomes the current one, so the current entry is in sight.
 */
function AdvancedGroup({ group, current }: { group: MenuGroup; current: string }) {
  const { t } = useI18n();
  const [stored, store] = useAdvancedOpen();
  const holdsCurrent = group.pages.some((p) => p.id === current);
  const [open, setOpen] = React.useState(stored || holdsCurrent);
  React.useEffect(() => {
    if (holdsCurrent) setOpen(true);
  }, [holdsCurrent]);
  const buttonId = React.useId();
  const listId = React.useId();
  return (
    <SidebarGroup>
      <SidebarGroupLabel asChild>
        <button
          id={buttonId}
          type="button"
          aria-expanded={open}
          aria-controls={listId}
          onClick={() => {
            setOpen(!open);
            store(!open);
          }}
          className="w-full cursor-pointer justify-between gap-2 text-left hover:text-sidebar-accent-foreground pointer-coarse:min-h-(--target-touch) pointer-coarse:items-center pointer-coarse:pt-1.5"
        >
          <span>{t(group.label!)}</span>
          <ChevronRight aria-hidden="true" className={`transition-transform motion-reduce:transition-none ${open ? "rotate-90" : ""}`} />
        </button>
      </SidebarGroupLabel>
      <SidebarGroupContent id={listId} hidden={!open}>
        <MenuList pages={group.pages} current={current} labelledBy={buttonId} />
      </SidebarGroupContent>
    </SidebarGroup>
  );
}

function MenuList({ pages, current, labelledBy }: { pages: MenuGroup["pages"]; current: string; labelledBy?: string }) {
  const { t } = useI18n();
  const { setOpenMobile } = useSidebar();
  return (
    <SidebarMenu aria-labelledby={labelledBy}>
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
  );
}

function AccountMenu({ me }: { me: Me }) {
  const { t } = useI18n();
  const { signOut } = useSession();
  // Signing out drops what a page's form holds: it asks first, as leaving the page does.
  const leaveCheck = useLeaveCheck();
  const { isMobile, setOpenMobile } = useSidebar();
  const key = me.type === "api_key";
  const label = key ? t("Admin key") : (me.name ?? me.email ?? "");
  return (
    <SidebarMenu>
      <SidebarMenuItem>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <SidebarMenuButton size="lg">
              <Avatar aria-hidden="true" className="size-8.5">
                <AvatarFallback variant="brand">
                  {key ? <KeyRound className="size-4" aria-hidden="true" /> : (label.trim().charAt(0).toUpperCase() || <UserRound className="size-4" />)}
                </AvatarFallback>
              </Avatar>
              <div className="grid min-w-0 flex-1 text-left leading-tight">
                <span className="truncate text-sm font-semibold text-heading" title={label}>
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
            <DropdownMenuItem onSelect={() => leaveCheck.check(() => void signOut())}>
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
        {leaveCheck.prompt}
      </SidebarMenuItem>
    </SidebarMenu>
  );
}
