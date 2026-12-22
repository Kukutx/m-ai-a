/**
 * The frame of every page: the menu by category (a side bar on a computer, a drawer on a phone, opened from a bar
 * at the top), the organisation's mark, the account menu at the foot. Built from shadcn's Sidebar. Each page says
 * where it is above its own title (PageHeading).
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
import { ChevronsUpDown, KeyRound, LogOut, UserRound } from "lucide-react";
import { brandLogos, brandName, useTabIcon } from "../brand";
import { useThemeChoice } from "../prefs";
import { useSession } from "../session/session";
import { BrandMark } from "../signin/AuthLayout";
import { SupportBanner } from "../platform/SupportBanner";
import { PrefsItems } from "./PrefsMenu";
import { SupportLine } from "./SupportLine";
import { FrameBand, FrameBarLogo, FrameFooter, cleanFrame, useFrameRoot, type Frame } from "./Frame";
import { GROUPS, currentPageId } from "./nav";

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
  // The installation's frame (Frame.tsx), while it is on: a band above the box, a footer below it.
  const rawFrame = me?.brand.frame;
  const frame = React.useMemo(() => cleanFrame(rawFrame), [rawFrame]);
  useFrameRoot(frame);
  if (!me) return null;

  const shell = (
    // In the frame the box around it (cf-box) sets the height: the menu and the page fill it, not the whole window.
    <SidebarProvider className={frame ? "min-h-0 grow" : undefined}>
      <a
        href="#main"
        className="sr-only z-50 rounded-md bg-background px-3 py-2 text-sm font-medium shadow-md focus:not-sr-only focus:fixed focus:top-2 focus:left-1/2 focus:-translate-x-1/2"
      >
        {t("Skip to content")}
      </a>
      <AppSidebar me={me} />
      <SidebarInset>
        {me.type === "support" ? <SupportBanner /> : null}
        <PhoneBar me={me} frame={frame} />
        <main id="main" tabIndex={-1} className="flex-1 px-4 py-6 outline-none sm:px-6 md:px-8">
          {/* The content's width and its wider rule on wide screens are tokens (consoleShape.page), as the classic's. */}
          <div className="mx-auto w-full max-w-page wide-page:max-w-page-wide">{children}</div>
        </main>
      </SidebarInset>
    </SidebarProvider>
  );
  if (!frame) return shell;
  return (
    <>
      <FrameBand frame={frame} name={brandName(me.brand)} subtitle={me.brand.subtitle ?? t("Admin console")} marks={brandLogos(me.brand)} />
      <div className="cf-box flex flex-col">{shell}</div>
      <FrameFooter frame={frame} poweredBy={me.brand.page?.poweredByName ?? null} />
    </>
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

// Whole words in a plain string, so Tailwind finds each class (side-menu:hidden right before ${…} it would not).
const PHONE_BAR = "sticky top-0 z-10 flex h-14 shrink-0 items-center gap-3 border-b bg-card px-4 sm:px-6 side-menu:hidden";

/**
 * On phones, tablets and narrow windows (below the side menu's breakpoint, side-menu:): the bar that opens the menu,
 * with the organisation's mark. In the frame it is the band: its colour, and the frame's first logo at its end.
 */
function PhoneBar({ me, frame }: { me: Me; frame: Frame | null }) {
  const { t } = useI18n();
  return (
    // Opaque: the page scrolls under it, and text behind a see-through bar shows as smears.
    <header className={frame ? `${PHONE_BAR} cf-phone-bar` : PHONE_BAR}>
      <SidebarTrigger className="-ml-1" aria-label={t("Open the menu")} />
      <Separator orientation="vertical" className="data-[orientation=vertical]:h-5" />
      <Brand me={me} compact />
      <FrameBarLogo frame={frame} />
    </header>
  );
}

function AppSidebar({ me }: { me: Me }) {
  const { t } = useI18n();
  const { can } = useSession();
  const { setOpenMobile } = useSidebar();
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const current = currentPageId(pathname);

  return (
    <Sidebar aria-label={t("Main menu")}>
      <SidebarHeader>
        <div className="px-2 pb-2">
          <Brand me={me} />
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
                {/* Inside support access, the provider's operator acting for the customer (as the banner says), not a role of its own. */}
                <span className="truncate text-xs text-muted-foreground">{me.type === "support" ? t("Provider support") : t(ROLE[me.role])}</span>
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
