/**
 * Who is signed in, at the foot of the menu: the same card in every console, the classic one too (admin.js there). The
 * picture, the name, the role with the person's state for visitors, and the organisation. The card grows with them:
 * nothing is cut in a menu of the usual width; and it is as tall whether they are available or away.
 */
import * as React from "react";
import { Avatar, AvatarFallback } from "@m-ai-a/ui/components/avatar";
import { SidebarMenuButton, SidebarWords } from "@m-ai-a/ui/components/sidebar";
import { ChevronUp, RefreshCw, UserRound } from "lucide-react";
import { LongText } from "./LongText";

interface Who {
  name: string;
  /** What the person is here: their role, already in the console's language. */
  role?: string | null;
  /** Their state for visitors, when it is not the usual one («Away»): on the role's line. */
  state?: string | null;
  /** Where: the organisation open now, when there is one to name. */
  place?: string | null;
  /** What the picture says of the console itself, in the folded menu («New version»): a badge, and the last of its words. */
  notice?: string | null;
}

/** The words beside a mark or a picture in the menu: they fade as it folds to its icons, and stay for screen readers. */
export const MENU_WORDS =
  "opacity-(--menu-words,1) motion-safe:transition-opacity motion-safe:duration-150 in-data-pulling:transition-none! group-data-[collapsible=icon]:flex-[1_1_0] group-data-[collapsible=icon]:overflow-x-clip group-data-[collapsible=icon]:whitespace-nowrap group-data-[collapsible=icon]:opacity-0";

/** A «·» goes to the next line with its word, never left at a line's end. */
export const DOT = " ·\u00a0";

/** The card's words beside the picture: the name with the arrow at its end; under them, as wide as both, the rest. */
function AccountText({ name, role, state, place, notice }: Who) {
  return (
    <span className="grid min-w-0 flex-1 grid-cols-[minmax(0,1fr)_auto] gap-x-2.5 text-left wrap-anywhere [--words-room:calc(var(--sidebar-usual)-(--spacing(21.25)))]">
      <span className="text-sm leading-(--sidebar-leading) font-semibold text-heading [--words-room:calc(var(--sidebar-usual)-(--spacing(28.25)))]" title={name}>
        <SidebarWords>{name}</SidebarWords>
      </span>
      <ChevronUp className="size-4.5 text-muted-foreground transition-transform group-data-[state=open]/card:rotate-180" aria-hidden="true" />
      {[[role, state].filter(Boolean).join(DOT), place].map((line, i) =>
        line ? (
          <span key={i} className="col-span-full text-xs font-normal text-muted-foreground" dir="auto" title={line}>
            <SidebarWords>{line}</SidebarWords>
          </span>
        ) : null,
      )}
      {notice ? <span className="sr-only">{`${DOT}${notice}`}</span> : null}
    </span>
  );
}

/** At the head of the account's menu: the name, and the e-mail beside a name of another form, whole. */
export function AccountDetails({ name, email }: { name: string; email?: string | null }) {
  return (
    <span className="grid leading-tight wrap-anywhere">
      <span>{name}</span>
      {email && email !== name ? <span className="text-xs font-normal text-muted-foreground"><LongText>{email}</LongText></span> : null}
    </span>
  );
}

/**
 * The card as the button of the account's menu: inside `<DropdownMenuTrigger asChild>`. `icon`: instead of the initial. In
 * the menu folded to its icons it is the picture, with a dot for the person's state at its lower corner and a badge for a
 * newer version at its upper one, and its words show beside it.
 */
export function AccountCard({ name, role, state, place, notice, icon, ...props }: Who & { icon?: React.ReactNode } & Omit<React.ComponentProps<typeof SidebarMenuButton>, "name" | "role">) {
  return (
    <SidebarMenuButton size="lg" variant="card" tooltip={[name, [role, state].filter(Boolean).join(DOT), place, notice].filter(Boolean).join("\n")} {...props}>
      {/* Folded, the button has a tint under the pointer and while its menu is open: the marks' rings have it too. */}
      <span
        className="relative shrink-0 [--mark-ground:var(--menu-ground)] group-hover/card:[--mark-ground:color-mix(in_srgb,var(--foreground)_6%,var(--menu-ground))] group-data-[state=open]/card:[--mark-ground:color-mix(in_srgb,var(--foreground)_6%,var(--menu-ground))]"
        aria-hidden="true"
      >
        <Avatar className="size-8">
          <AvatarFallback variant="soft">{icon ?? (name.trim().charAt(0).toUpperCase() || <UserRound className="size-4" />)}</AvatarFallback>
        </Avatar>
        {state ? <span data-slot="state-dot" className="absolute -right-px -bottom-px hidden size-2.5 rounded-pill bg-warning ring-2 ring-(--mark-ground) group-data-[collapsible=icon]:block" /> : null}
        {notice ? (
          <span
            data-slot="update-badge"
            className="absolute -end-1 -top-1 hidden size-4 items-center justify-center rounded-pill bg-primary text-primary-foreground ring-2 ring-(--mark-ground) group-data-[collapsible=icon]:flex forced-colors:bg-[CanvasText] forced-colors:text-[Canvas] forced-colors:ring-[Canvas] forced-colors:forced-color-adjust-none motion-safe:animate-in motion-safe:fade-in-0"
          >
            <RefreshCw className="size-2.5" strokeWidth={2.5} />
          </span>
        ) : null}
      </span>
      <AccountText name={name} role={role} state={state} place={place} notice={notice} />
    </SidebarMenuButton>
  );
}
