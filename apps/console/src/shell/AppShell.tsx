/**
 * The frame of every page: the menu by category (a side bar on a computer, a drawer on a phone, opened from a bar
 * at the top), the organisation's mark, the account menu at the foot. Built from shadcn's Sidebar. Each page says
 * where it is above its own title (PageHeading).
 */
import * as React from "react";
import { useRouterState } from "@tanstack/react-router";
import type { Me } from "@m-ai-a/protocol";
import { DialogNote } from "@m-ai-a/ui/components/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@m-ai-a/ui/components/dropdown-menu";
import { IconButton } from "@m-ai-a/ui/components/icon-button";
import { useLeaveCheck } from "@m-ai-a/ui/components/unsaved-changes";
import {
  Sidebar,
  SidebarContent,
  SidebarFold,
  SidebarFooter,
  SidebarHeader,
  SidebarInset,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarProvider,
  SidebarTrigger,
  SidebarWords,
  useSidebar,
} from "@m-ai-a/ui/components/sidebar";
import { useI18n } from "@m-ai-a/ui/i18n";
import { setBrandAccent, setThemeName } from "@m-ai-a/ui/lib/theme";
import { cn } from "@m-ai-a/ui/lib/utils";
import { KeyRound, LogOut, UserRound } from "lucide-react";
import { brandLogos, brandMarks, brandName, useTabIcon } from "../brand";
import { EntryLink, LEAVES, useLeaves } from "../links";
import { useThemeChoice } from "../prefs";
import { covered } from "../session/covered";
import { useSession } from "../session/session";
import { BrandMark } from "../signin/AuthLayout";
import { SupportBanner } from "../platform/SupportBanner";
import { AccountCard, AccountDetails, DOT, MENU_WORDS } from "./AccountCard";
import { useAway } from "./presence";
import { HELP_BUTTON, HelpIcon, HelpPanel } from "./HelpPanel";
import { MENU_KEPT, MenuPages } from "./menu";
import { PrefsItems } from "./PrefsMenu";
import { ROLE_NAMES } from "./roles";
import { SupportLine } from "./SupportLine";
import { UpdateLine } from "./UpdateLine";
import { FrameBand, FrameBarLogo, FrameFooter, cleanFrame, useFrameRoot, type Frame } from "./Frame";
import { ACCOUNT_PAGE, GROUPS, currentPageId } from "./nav";

/** In a window this narrow the menu folds to its icons while Help is open, so the page keeps its room (as in the classic console). */
const TIGHT = "(width < 103rem)";
const watchTight = (changed: () => void) => {
  const query = window.matchMedia(TIGHT);
  query.addEventListener("change", changed);
  return () => query.removeEventListener("change", changed);
};

export function AppShell({ children }: { children: React.ReactNode }) {
  const { t } = useI18n();
  const { state } = useSession();
  const [theme] = useThemeChoice();
  const me = state.status === "signed-in" ? state.me : null;
  const accent = me?.brand.accentColor ?? null;
  // The installation's theme as the server names it now (Settings may have changed it since the page loaded).
  const themeName = (me?.brand as { theme?: string | null } | undefined)?.theme;
  const under = covered(state);
  React.useEffect(() => {
    if (!under) setThemeName(themeName);
  }, [themeName, under]);
  React.useEffect(() => {
    if (!under) setBrandAccent(accent, theme);
  }, [accent, theme, under]);
  useTabIcon(me && !under ? brandLogos(me.brand) : []);
  // The installation's frame (Frame.tsx), while it is on: a band above the box, a footer below it.
  const rawFrame = me?.brand.frame;
  const frame = React.useMemo(() => cleanFrame(rawFrame), [rawFrame]);
  useFrameRoot(frame);
  // The help panel, in reach once it was opened: closed and opened again it still has its conversation.
  const [help, setHelp] = React.useState<boolean | null>(null);
  const toggleHelp = React.useCallback(() => setHelp((open) => !open), []);
  // The steps its last answer gave, for the dialogs opened from the page, which hide the panel.
  const [steps, setSteps] = React.useState<React.ReactNode>(null);
  const tight = React.useSyncExternalStore(watchTight, () => window.matchMedia(TIGHT).matches);
  if (!me) return null;
  // The provider's staff inside a customer's organisation have none: a written answer would spend the customer's model.
  const onHelp = me.type === "support" ? null : toggleHelp;

  const shell = (
    // In the frame the box around it (cf-box) sets the height: the menu and the page fill it, not the whole window.
    <SidebarProvider kept={MENU_KEPT} fold={help === true && tight} className={frame ? "min-h-0 grow" : undefined}>
      <a
        href="#main"
        className="sr-only z-50 rounded-md bg-background px-3 py-2 text-sm font-medium shadow-md focus:not-sr-only focus:fixed focus:top-2 focus:left-1/2 focus:-translate-x-1/2"
      >
        {t("Skip to content")}
      </a>
      <AppSidebar me={me} help={help === true} onHelp={onHelp} />
      {/* Another person, or another organisation, starts from an empty one. */}
      {help !== null ? <HelpPanel key={`${me.tenantId}:${me.id}`} open={help} onClose={() => setHelp(false)} onSteps={setSteps} /> : null}
      <SidebarInset>
        {me.type === "support" ? <SupportBanner /> : null}
        <PhoneBar me={me} frame={frame} help={help === true} onHelp={onHelp} />
        {/* Where the menu is a drawer, Help stands at the page's end (HelpPanel). */}
        <main id="main" tabIndex={-1} className={cn("flex-1 px-4 py-6 outline-none sm:px-6 md:px-8", help && "not-help-covers:not-side-menu:me-85")}>
          {/* The content's width and its wider rule on wide screens are tokens (consoleShape.page), as the classic's; what a
              narrower menu gives goes to it. */}
          <div className="mx-auto w-full max-w-[calc(var(--container-page)+var(--menu-gives))] motion-safe:transition-[max-width] motion-safe:duration-180 in-data-pulling:transition-none! wide-page:max-w-page-wide wide-page:transition-none">
            <UpdateLine closable className="mb-6" />
            <DialogNote.Provider value={steps}>{children}</DialogNote.Provider>
          </div>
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
 * The organisation's mark and name, else the installation's, else the product's (brandName, brandMarks). In the menu the name
 * and the subtitle wrap, so they show whole at any length and text size (each has at most 60 characters). The phone bar
 * (`compact`) has room for the name alone, as the classic console's: on two lines at most, whole as its tooltip; the menu,
 * one tap away, shows both whole. In the menu folded to its icons the mark stands alone.
 */
function Brand({ me, compact = false }: { me: Me; compact?: boolean }) {
  const { t } = useI18n();
  const name = brandName(me.brand);
  const subtitle = me.brand.subtitle ?? t("Admin console");
  return (
    // In the menu, as large as in the classic console's: the mark (size-9) is centred on the name's first line and the
    // subtitle's (--lines): a one-line name sits centred on it, and a name that wraps goes on below it.
    <div className={`flex min-w-0 ${compact ? "me-auto items-center gap-2.5" : "items-start gap-2.5 [--lines:calc(var(--text-base)*1.375_+_var(--text-2xs)*1.375)] [--words-room:calc(var(--sidebar-usual)-(--spacing(17.75)))]"}`}>
      <BrandMark sources={brandMarks(me.brand)} className={compact ? "size-6.5" : "size-9 mt-[max(--spacing(0),calc((var(--lines)_-_--spacing(9))/2))]"} />
      <div className={`grid min-w-0 leading-tight ${compact ? "" : MENU_WORDS}`}>
        <span
          className={`font-heading text-base font-bold text-heading wrap-anywhere ${compact ? "line-clamp-2 leading-tight" : "leading-snug pt-[max(--spacing(0),calc((--spacing(9)_-_var(--lines))/2))]"}`}
          title={name}
        >
          {compact ? name : <SidebarWords>{name}</SidebarWords>}
        </span>
        {compact ? null : (
          <span className="text-2xs leading-snug wrap-anywhere text-muted-foreground" title={subtitle}>
            <SidebarWords>{subtitle}</SidebarWords>
          </span>
        )}
      </div>
    </div>
  );
}

interface HelpProps {
  /** The help panel is open, and what opens or closes it. */
  help: boolean;
  onHelp: (() => void) | null;
}

// Whole words in a plain string, so Tailwind finds each class (side-menu:hidden right before ${…} it would not).
const PHONE_BAR = "sticky top-0 z-10 flex h-14 shrink-0 items-center gap-1.5 border-b bg-card px-3 sm:px-6 side-menu:hidden";

/**
 * On phones, tablets and narrow windows (below the side menu's breakpoint, side-menu:): the bar that opens the menu,
 * with the organisation's mark, and Help at its end. In the frame it is the band: its colour, and the frame's first logo.
 */
function PhoneBar({ me, frame, help, onHelp }: { me: Me; frame: Frame | null } & HelpProps) {
  const { t } = useI18n();
  return (
    // Opaque: the page scrolls under it, and text behind a see-through bar shows as smears.
    <header className={frame ? `${PHONE_BAR} cf-phone-bar` : PHONE_BAR}>
      {/* Both buttons are as large as a finger needs on a touch screen; the blank around their icons is taken back. */}
      <SidebarTrigger className="pointer-coarse:-ms-1.5 pointer-coarse:-me-1" aria-label={t("Open the menu")} />
      <Brand me={me} compact />
      <FrameBarLogo frame={frame} />
      {onHelp ? (
        <IconButton id={HELP_BUTTON} name={t("Help")} className="pointer-coarse:-mx-1.5 pointer-coarse:min-h-(--target-touch) pointer-coarse:min-w-(--target-touch)" aria-expanded={help} onClick={onHelp}>
          <HelpIcon className="size-4.5" aria-hidden="true" />
        </IconButton>
      ) : null}
    </header>
  );
}

function AppSidebar({ me, help, onHelp }: { me: Me } & HelpProps) {
  const { t } = useI18n();
  const { open, isMobile, setOpenMobile } = useSidebar();
  const { can } = useSession();
  const leaves = useLeaves();
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  return (
    <Sidebar collapsible="icon" aria-label={t("Main menu")}>
      <SidebarHeader>
        <Brand me={me} />
      </SidebarHeader>
      <SidebarContent>
        <MenuPages
          groups={GROUPS.map((group) => ({ ...group, pages: group.pages.filter((p) => can(p.perm)) }))}
          current={currentPageId(pathname)}
          link={(p, link) => <EntryLink page={p} folded={!open && !isMobile} {...link} />}
          note={(p) => (leaves(p) ? t(LEAVES) : null)}
        />
      </SidebarContent>
      <SidebarFooter>
        <SidebarMenu className="flex-row items-stretch justify-end group-data-[collapsible=icon]:flex-col">
          {onHelp ? (
            <SidebarMenuItem className="min-w-0 grow">
              <SidebarMenuButton
                type="button"
                variant="panel"
                tooltip={t("Help")}
                aria-expanded={help}
                onClick={() => {
                  setOpenMobile(false);
                  onHelp();
                }}
              >
                <HelpIcon aria-hidden="true" />
                <span>{t("Help")}</span>
              </SidebarMenuButton>
            </SidebarMenuItem>
          ) : null}
          <SidebarFold />
        </SidebarMenu>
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
  const away = useAway();
  const key = me.type === "api_key";
  // A key shows its name, and that it is one beside its role, as in the classic console.
  const label = (key ? me.name : (me.name ?? me.email)) || (key ? t("Admin key") : "");
  // Inside support access, the provider's operator acting for the customer (as the banner says), not a role of its own.
  const role = me.type === "support" ? t("Provider support") : key ? `${t("Key")}${DOT}${t(ROLE_NAMES[me.role])}` : t(ROLE_NAMES[me.role]);
  // Not the name the installation's first setup gave the organisation («Default»), as in the classic console.
  const place = me.tenantNameFromSetup ? null : me.tenantName;
  return (
    <SidebarMenu>
      <SidebarMenuItem>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <AccountCard name={label} role={role} state={away ? t("Away") : null} place={place} icon={key ? <KeyRound className="size-4" aria-hidden="true" /> : undefined} />
          </DropdownMenuTrigger>
          <DropdownMenuContent side={isMobile ? "top" : "right"} align="end" sideOffset={8} className="w-64">
            <DropdownMenuLabel>
              <AccountDetails name={label} email={me.email} />
            </DropdownMenuLabel>
            {!key ? (
              <>
                <DropdownMenuSeparator />
                <DropdownMenuItem asChild>
                  <EntryLink page={ACCOUNT_PAGE} onClick={() => setOpenMobile(false)}>
                    <UserRound aria-hidden="true" />
                    {t("My account")}
                  </EntryLink>
                </DropdownMenuItem>
              </>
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
