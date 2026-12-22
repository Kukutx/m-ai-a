/**
 * Who is signed in, at the foot of the menu: the same card in every console, the classic one too (admin.js there). The
 * picture, the name, the role with the person's state for visitors, and the organisation. The card grows with them:
 * nothing is cut; and it is as tall whether they are available or away.
 */
import * as React from "react";
import { Avatar, AvatarFallback } from "@m-ai-a/ui/components/avatar";
import { SidebarMenuButton } from "@m-ai-a/ui/components/sidebar";
import { ChevronUp, UserRound } from "lucide-react";

interface Who {
  name: string;
  /** What the person is here: their role, already in the console's language. */
  role?: string | null;
  /** Their state for visitors, when it is not the usual one («Away»): on the role's line. */
  state?: string | null;
  /** Where: the organisation open now, when there is one to name. */
  place?: string | null;
}

/** A «·» goes to the next line with its word, never left at a line's end. */
export const DOT = " ·\u00a0";

/** The card's words beside the picture: the name with the arrow at its end; under them, as wide as both, the rest. */
function AccountText({ name, role, state, place }: Who) {
  return (
    <span className="grid min-w-0 flex-1 grid-cols-[minmax(0,1fr)_auto] gap-x-2.5 text-left wrap-anywhere">
      <span className="text-sm leading-(--sidebar-leading) font-semibold text-heading">{name}</span>
      <ChevronUp className="size-4.5 text-muted-foreground transition-transform group-data-[state=open]/card:rotate-180" aria-hidden="true" />
      {[[role, state].filter(Boolean).join(DOT), place].map((line, i) =>
        line ? (
          <span key={i} className="col-span-full text-xs font-normal text-muted-foreground" dir="auto">
            {line}
          </span>
        ) : null,
      )}
    </span>
  );
}

/** At the head of the account's menu: the name, and the e-mail beside a name of another form, whole. */
export function AccountDetails({ name, email }: { name: string; email?: string | null }) {
  return (
    <span className="grid leading-tight wrap-anywhere">
      <span>{name}</span>
      {email && email !== name ? <span className="text-xs font-normal text-muted-foreground">{email}</span> : null}
    </span>
  );
}

/** The card as the button of the account's menu: inside `<DropdownMenuTrigger asChild>`. `icon`: instead of the initial. */
export function AccountCard({ name, role, state, place, icon, ...props }: Who & { icon?: React.ReactNode } & Omit<React.ComponentProps<typeof SidebarMenuButton>, "name" | "role">) {
  return (
    <SidebarMenuButton size="lg" variant="card" {...props}>
      <Avatar aria-hidden="true" className="size-8">
        <AvatarFallback variant="soft">{icon ?? (name.trim().charAt(0).toUpperCase() || <UserRound className="size-4" />)}</AvatarFallback>
      </Avatar>
      <AccountText name={name} role={role} state={state} place={place} />
    </SidebarMenuButton>
  );
}
