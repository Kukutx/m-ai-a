/**
 * Who is signed in, at the foot of the menu: the same card in every console, the classic one too (admin.js there). The
 * picture, the name, and the role with the organisation. The card grows with them: nothing is cut.
 */
import * as React from "react";
import { Avatar, AvatarFallback } from "@m-ai-a/ui/components/avatar";
import { SidebarMenuButton } from "@m-ai-a/ui/components/sidebar";
import { ChevronUp, UserRound } from "lucide-react";

interface Who {
  name: string;
  /** What the person is here: their role, already in the console's language. */
  role?: string | null;
  /** Where: the organisation open now, when there is one to name. */
  place?: string | null;
}

/** The card's words beside the picture: the name, and under it the role with the organisation. */
export function AccountText({ name, role, place }: Who) {
  const line = [role, place].filter(Boolean).join(" · ");
  return (
    <span className="grid min-w-0 flex-1 text-left wrap-anywhere">
      <span className="text-sm leading-(--sidebar-leading) font-semibold text-heading">{name}</span>
      {line ? (
        <span className="text-xs font-normal text-muted-foreground" dir="auto">
          {line}
        </span>
      ) : null}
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
export function AccountCard({ name, role, place, icon, ...props }: Who & { icon?: React.ReactNode } & Omit<React.ComponentProps<typeof SidebarMenuButton>, "name" | "role">) {
  return (
    <SidebarMenuButton size="lg" variant="card" {...props}>
      <Avatar aria-hidden="true" className="size-8">
        <AvatarFallback variant="soft">{icon ?? (name.trim().charAt(0).toUpperCase() || <UserRound className="size-4" />)}</AvatarFallback>
      </Avatar>
      <AccountText name={name} role={role} place={place} />
      <ChevronUp className="ml-auto" aria-hidden="true" />
    </SidebarMenuButton>
  );
}
