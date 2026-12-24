/**
 * A newer console on the server (update.ts), said in the frame and not in the page, so nothing being read or pressed
 * moves (the classic console's too). Beside an open side menu: a row at its foot, «New version», which reloads, with × to
 * put it off for that version; at the foot of a menu with no room to spare, and in the phone's bar, an icon with a dot,
 * which opens a small panel with the two choices. In the menu folded to its icons, where an entry more would stand out of
 * the window or push the others: a badge on the account's picture, and the first entry of its menu. The sentence is read out once, from
 * a region that was there before it (UpdateSaid). It never reloads by itself; in the forms that guard what is typed
 * (unsaved.ts), the browser asks first. The sign-in has a line of its own (UpdateLine).
 */
import * as React from "react";
import { Button } from "@m-ai-a/ui/components/button";
import { IconButton } from "@m-ai-a/ui/components/icon-button";
import { Popover, PopoverContent, PopoverTrigger } from "@m-ai-a/ui/components/popover";
import { DropdownMenuItem, DropdownMenuSeparator } from "@m-ai-a/ui/components/dropdown-menu";
import { SidebarFold, SidebarMenu, SidebarMenuButton, SidebarMenuItem, useSidebar } from "@m-ai-a/ui/components/sidebar";
import { useI18n } from "@m-ai-a/ui/i18n";
import { RefreshCw, X } from "lucide-react";
import { FILL_AFTER } from "./UpdateLine";
import { closeUpdate, updateOpen, useUpdateOffered } from "./update";

const reload = () => window.location.reload();

/** The sentence for screen readers, wherever the notice shows. */
export function UpdateSaid() {
  const { t } = useI18n();
  const offered = useUpdateOffered(true);
  const [there, setThere] = React.useState(false);
  React.useEffect(() => {
    const timer = setTimeout(() => setThere(true), FILL_AFTER);
    return () => clearTimeout(timer);
  }, []);
  return (
    <div role="status" data-slot="update" className="sr-only">
      {there && offered ? t("An updated version of the console is available.") : null}
    </div>
  );
}

/** What had the focus went with the notice (put off, or the upgrade taken back): the focus goes to the page. */
function useFocusToPage(own: React.RefObject<HTMLElement | null>) {
  React.useLayoutEffect(() => {
    const at = own.current;
    return () => {
      // A panel that only closes gives the focus back to its button.
      if (updateOpen() || !at?.contains(document.activeElement)) return;
      setTimeout(() => {
        const now = document.activeElement;
        if (!now || now === document.body) document.getElementById("main")?.focus({ preventScroll: true });
      });
    };
  }, [own]);
}

/**
 * The icon, and a dot off its corner; what they are in is `relative`. The dot is small, without a ring and clear of the
 * arrows, which stay whole; it is all border, so it is as large at any text size.
 */
const ICON = (
  <>
    <span aria-hidden="true" data-slot="update-dot" className="absolute start-1/2 top-1/2 ms-2.75 -mt-2.5 size-0 -translate-1/2 rounded-pill border-3 border-primary rtl:translate-x-1/2 forced-colors:border-[CanvasText] forced-colors:forced-color-adjust-none" />
    <RefreshCw aria-hidden="true" className="size-4.5" />
  </>
);

/** An icon's button (`children`) and the panel it opens. */
function UpdateMenu({ side, children }: { side: "bottom" | "right"; children: React.ReactElement }) {
  const words = React.useId();
  return (
    <Popover>
      <PopoverTrigger asChild>{children}</PopoverTrigger>
      <PopoverContent side={side} aria-labelledby={words}>
        <Choices words={words} />
      </PopoverContent>
    </Popover>
  );
}

function Choices({ words }: { words: string }) {
  const { t } = useI18n();
  const own = React.useRef<HTMLDivElement>(null);
  useFocusToPage(own);
  return (
    <div ref={own} className="grid gap-3">
      <p id={words}>{t("An updated version of the console is available.")}</p>
      <div className="flex flex-wrap gap-2">
        <Button onClick={reload}>{t("Reload")}</Button>
        <Button variant="outline" onClick={closeUpdate}>
          {t("Later")}
        </Button>
      </div>
    </div>
  );
}

/** In the phone's bar, right after the brand, whose name gives the room: what stands at the bar's end (a frame's logo, «Help») keeps its place. */
export function UpdateInBar() {
  const { t } = useI18n();
  if (!useUpdateOffered(true)) return null;
  return (
    <UpdateMenu side="bottom">
      <IconButton
        name={t("New version")}
        data-slot="update-button"
        className="pointer-coarse:min-h-(--target-touch) pointer-coarse:min-w-(--target-touch)"
      >
        <span className="motion-safe:animate-in motion-safe:fade-in-0">{ICON}</span>
      </IconButton>
    </UpdateMenu>
  );
}

/** What the notice takes at the foot of the open menu: a row, or, where that would push what stands there, an icon. */
type Room = "row" | "icon";

/**
 * How the notice fits at the menu's foot: the row while the footer has room to spare above what stands in it (it rests at
 * the menu's end, so a row above it moves nothing), else the icon. Read as the notice comes and the menu changes size.
 */
function useRoom(foot: React.RefObject<HTMLElement | null>, offered: boolean): Room {
  const [room, setRoom] = React.useState<Room>("icon");
  React.useLayoutEffect(() => {
    const footer = foot.current?.closest<HTMLElement>('[data-slot="sidebar-footer"]');
    if (!offered || !footer) return;
    const read = () => {
      const style = getComputedStyle(footer);
      const gap = parseFloat(style.rowGap) || 0;
      const tall = (el: Element | null) => el?.getBoundingClientRect().height ?? 0;
      const taken = [...footer.children].reduce((sum, el) => sum + tall(el) + gap, -gap);
      const blank = tall(footer) - (parseFloat(style.paddingTop) || 0) - (parseFloat(style.paddingBottom) || 0) - taken;
      // With the notice in it already, any blank left says it fits: it pushes something exactly when there is none.
      const need = footer.querySelector(":scope > [data-update]") ? 0 : tall(footer.querySelector('[data-slot="sidebar-fold"]')) + gap;
      setRoom(blank >= need + 1 ? "row" : "icon");
    };
    read();
    const watch = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(read);
    watch?.observe(footer);
    return () => watch?.disconnect();
  }, [foot, offered]);
  return room;
}

/** Whether the open menu is at rest: not while it unfolds, nor while its edge is pulled. */
function useAtRest(foot: React.RefObject<HTMLElement | null>, open: boolean): boolean {
  const [still, setStill] = React.useState(open);
  React.useLayoutEffect(() => {
    if (!open) return setStill(false);
    const menu = foot.current?.closest<HTMLElement>('[data-slot="sidebar"]');
    let here = true;
    const rest = async () => {
      if (menu?.closest("[data-pulling]")) await new Promise((done) => ["pointerup", "pointercancel"].forEach((e) => document.addEventListener(e, done, { once: true })));
      await Promise.allSettled((menu?.getAnimations?.() ?? []).map((a) => a.finished));
      if (here) setStill(true);
    };
    void rest();
    return () => void (here = false);
  }, [foot, open]);
  return open && still;
}

/**
 * Whether the notice may come where it takes room from something, the icon: not while the pointer is over the menu, whose
 * entries it may be about to press, nor while anything is held down. Once there, it stays.
 */
function useQuiet(foot: React.RefObject<HTMLElement | null>, waiting: boolean): boolean {
  const [quiet, setQuiet] = React.useState(false);
  React.useLayoutEffect(() => {
    if (!waiting) return setQuiet(false);
    const menu = foot.current?.closest<HTMLElement>('[data-slot="sidebar"]');
    // A finger leaves no pointer over what it pressed, though the browser goes on saying so.
    const over = () => matchMedia("(hover: hover)").matches && Boolean(menu?.matches(":hover"));
    let timer: ReturnType<typeof setTimeout> | undefined;
    const look = () => {
      clearTimeout(timer);
      // After the press or the move under way has had its effect.
      timer = setTimeout(() => {
        if (over() || document.querySelector(":active")) return;
        stop();
        setQuiet(true);
      });
    };
    const events = ["pointerup", "pointercancel", "keyup"] as const;
    const stop = () => {
      clearTimeout(timer);
      menu?.removeEventListener("pointerleave", look);
      for (const e of events) document.removeEventListener(e, look);
    };
    menu?.addEventListener("pointerleave", look);
    for (const e of events) document.addEventListener(e, look);
    look();
    return stop;
  }, [foot, waiting]);
  return waiting && quiet;
}

/**
 * The first entries at the menu's foot: `children`, the notice, and the button that folds the menu, which keeps its place.
 * All of it scrolls with the menu, and no entry moves as the notice comes: the row takes blank room, the icon takes some of
 * «Help»'s end. Folded, the account's picture has the notice (useUpdateBadge); in the phone's drawer, the bar has it.
 */
export function MenuFoot({ className, children }: { className: string; children?: React.ReactNode }) {
  const { open, isMobile } = useSidebar();
  const foot = React.useRef<HTMLUListElement>(null);
  const rest = useAtRest(foot, open);
  const offered = useUpdateOffered(true) && rest && !isMobile;
  const room = useRoom(foot, offered);
  const icon = useQuiet(foot, offered && room === "icon");
  return (
    <>
      {offered && room === "row" ? <UpdateRow /> : null}
      <SidebarMenu ref={foot} className={className}>
        {children}
        {icon ? <UpdateEntry /> : null}
        <SidebarFold />
      </SidebarMenu>
    </>
  );
}

/** What the account's picture says of a newer version: only in the menu folded to its icons. */
export function useUpdateBadge(): string | null {
  const { t } = useI18n();
  const { open, isMobile } = useSidebar();
  return useUpdateOffered(true) && !open && !isMobile ? t("New version") : null;
}

/** The first entry of the account's menu while its picture has the badge; as it was when the menu opened, so none moves. */
export function UpdateItem() {
  const { t } = useI18n();
  const badge = useUpdateBadge();
  const [there] = React.useState(badge);
  const chosen = React.useRef(false);
  // Once the menu is closed and its button has the focus again, should the person stay for what is not saved: the menu gives
  // it back in a timer of its own, set as this goes.
  React.useEffect(
    () => () => {
      if (chosen.current) setTimeout(() => setTimeout(reload));
    },
    [],
  );
  if (!there) return null;
  return (
    <>
      <DropdownMenuSeparator />
      <DropdownMenuItem
        // Its name begins with the words in sight, in their order: who speaks them presses it.
        aria-label={`${there}. ${t("Reload")}. ${t("An updated version of the console is available.")}`}
        onSelect={() => {
          chosen.current = true;
        }}
      >
        <RefreshCw className="text-primary" aria-hidden="true" />
        {there} <span className="ms-auto text-muted-foreground">{t("Reload")}</span>
      </DropdownMenuItem>
    </>
  );
}

function UpdateEntry() {
  const { t } = useI18n();
  const name = t("New version");
  return (
    <li className="relative motion-safe:animate-in motion-safe:fade-in-0">
      <UpdateMenu side="right">
        <SidebarMenuButton
          type="button"
          data-slot="update-button"
          aria-label={name}
          tooltip={{ children: name, hidden: false }}
          className="relative w-auto justify-center pointer-coarse:min-w-(--target-touch)"
        >
          {ICON}
        </SidebarMenuButton>
      </UpdateMenu>
    </li>
  );
}

function UpdateRow() {
  const { t } = useI18n();
  const own = React.useRef<HTMLDivElement>(null);
  useFocusToPage(own);
  const sentence = t("An updated version of the console is available.");
  return (
    <div ref={own} data-update="row" className="motion-safe:animate-in motion-safe:fade-in-0">
      {/* A list of its own, not the kit's: the first of those in the footer is «Help»'s. */}
      <ul className="flex w-full min-w-0 items-stretch gap-px">
        <SidebarMenuItem className="min-w-0 grow">
          {/* Its name starts with the words in sight (WCAG 2.5.3) and goes on with the whole sentence. */}
          <SidebarMenuButton type="button" aria-label={`${t("New version")}. ${sentence}`} tooltip={{ children: sentence, hidden: false }} onClick={reload}>
            <span className="relative text-primary">{ICON}</span>
            <span className="text-primary">{t("New version")}</span>
          </SidebarMenuButton>
        </SidebarMenuItem>
        <SidebarMenuItem>
          <SidebarMenuButton type="button" aria-label={t("Later")} tooltip={{ children: t("Later"), hidden: false }} className="w-auto justify-center pointer-coarse:min-w-(--target-touch)" onClick={closeUpdate}>
            <X aria-hidden="true" />
          </SidebarMenuButton>
        </SidebarMenuItem>
      </ul>
    </div>
  );
}
