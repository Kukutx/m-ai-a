/**
 * Who is signed in, at the foot of the menu: the same card in every console, the classic one too (admin.js there). The
 * picture, then two lines: the name, and the role with the organisation. Each is cut at the card's edge: the whole of them
 * is in the card's tip, in the menu it opens (AccountDetails), and read out.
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

/** The card's words, two lines, beside the picture. */
export function AccountText({ name, role, place }: Who) {
  const line = [role, place].filter(Boolean).join(" · ");
  return (
    <span className="grid min-w-0 flex-1 text-left">
      <span className="truncate text-sm leading-[1.3] font-semibold text-heading" title={name}>
        {name}
      </span>
      {line ? (
        <span className="truncate text-xs leading-[1.3] font-normal text-muted-foreground" dir="auto" title={line}>
          {line}
        </span>
      ) : null}
    </span>
  );
}

/** The same words whole, a line each, at the head of the account's menu; the e-mail beside a name of another form. */
export function AccountDetails({ name, email, role, place }: Who & { email?: string | null }) {
  return (
    <span className="grid leading-tight wrap-anywhere">
      <span>{name}</span>
      {[email === name ? null : email, role, place].map((line, i) =>
        line ? (
          <span key={i} className="text-xs font-normal text-muted-foreground" dir="auto">
            {line}
          </span>
        ) : null,
      )}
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
