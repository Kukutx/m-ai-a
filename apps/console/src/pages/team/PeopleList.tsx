/**
 * The team, one row per person (views/team.js): who they are, their role and sites, their state, how they sign in and
 * when they last did. The classic page put up to five buttons and a role menu in each row, so names and addresses
 * wrapped and a phone scrolled sideways; here each row has one menu, the dangerous actions last and apart, and the one
 * action its state asks for (Unlock) beside that state. A search finds a person by name or address.
 */
import * as React from "react";
import { Link } from "@tanstack/react-router";
import type { ConsoleUser, Me } from "@m-ai-a/protocol";
import { Badge, BadgeDot } from "@m-ai-a/ui/components/badge";
import { Button } from "@m-ai-a/ui/components/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@m-ai-a/ui/components/dropdown-menu";
import { Input } from "@m-ai-a/ui/components/input";
import { InputGroup } from "@m-ai-a/ui/components/input-group";
import { Spinner } from "@m-ai-a/ui/components/spinner";
import { useI18n } from "@m-ai-a/ui/i18n";
import { Ellipsis, Search } from "lucide-react";
import { DataTable, type Column } from "../../shell/DataTable";
import { dateTime } from "../../words";
import {
  linkFromOwner,
  linkOffered,
  matches,
  personName,
  rightsOver,
  ROLE_NAMES,
  SCOPED_ROLES,
  openLinkText,
  secondFactorText,
  showsSites,
  signInWay,
  sitesText,
  statusOf,
} from "./people";

export type PersonAction = "role" | "sites" | "link" | "reset" | "unlock" | "disable" | "enable" | "remove";

/** From this many people, the list has a search. */
const SEARCH_FROM = 6;

export function PeopleList({
  users,
  me,
  passwords,
  sites,
  busy,
  onAction,
}: {
  users: readonly ConsoleUser[];
  me: Pick<Me, "type" | "id" | "role">;
  /** The organization allows passwords. */
  passwords: boolean;
  /** How many sites the organization has. */
  sites: number;
  /** The person an action is running for (Unlock, Enable): their row's control waits. */
  busy: string | null;
  onAction: (action: PersonAction, user: ConsoleUser, from: HTMLElement | null) => void;
}) {
  const { t, plural, lang } = useI18n();
  const [query, setQuery] = React.useState("");
  const shown = query.trim() ? users.filter((u) => matches(u, query, lang)) : users;

  const columns: Column<ConsoleUser>[] = [
    {
      head: t("Person"),
      cell: (u) => (
        <div className="flex min-w-0 flex-col gap-0.5">
          <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span className="font-medium wrap-anywhere text-heading" dir="auto">
              {personName(u)}
            </span>
            {rightsOver(me, u).self ? <Badge variant="neutral">{t("you")}</Badge> : null}
          </span>
          {u.name?.trim() ? (
            <span className="text-sm wrap-anywhere text-muted-foreground" dir="ltr">
              {u.email}
            </span>
          ) : null}
        </div>
      ),
    },
    {
      head: t("Role"),
      cell: (u) => (
        <div className="flex flex-col gap-0.5">
          <span>{t(ROLE_NAMES[u.role])}</span>
          {showsSites(u, sites) ? <span className="text-sm text-muted-foreground">{SCOPED_ROLES.has(u.role) ? sitesText({ t, plural }, u.widgetScope) : t("All sites")}</span> : null}
        </div>
      ),
    },
    {
      head: t("Status"),
      stack: true,
      cell: (u) => <StatusCell user={u} me={me} busy={busy === u.id} onAction={onAction} />,
    },
    {
      head: t("Sign-in"),
      stack: true,
      cell: (u) => {
        const factor = secondFactorText({ t, lang }, u);
        const link = openLinkText({ t, lang }, u);
        return (
          <div className="flex flex-col gap-0.5 text-sm">
            <span>{signInWay(t, u)}</span>
            {factor ? <span className="text-muted-foreground">{factor}</span> : null}
            {link ? <span className="text-muted-foreground">{link}</span> : null}
            {linkFromOwner(passwords, u, rightsOver(me, u)) ? <span className="text-muted-foreground">{t("An Owner sends the set-password link.")}</span> : null}
          </div>
        );
      },
    },
    {
      head: t("Last sign-in"),
      cell: (u) => <span className="text-sm whitespace-nowrap">{u.lastLoginAt ? dateTime(lang, u.lastLoginAt) : t("never")}</span>,
    },
    {
      head: t("Actions"),
      corner: true,
      cell: (u) => <RowMenu user={u} me={me} passwords={passwords} sites={sites} onAction={onAction} />,
    },
  ];

  return (
    <div className="flex flex-col gap-3">
      {users.length >= SEARCH_FROM ? (
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <InputGroup icon={<Search />} className="w-full sm:w-80">
            <Input type="search" aria-label={t("Search the team")} placeholder={t("Name or e-mail")} value={query} onChange={(e) => setQuery(e.target.value)} />
          </InputGroup>
          <p className="text-sm text-muted-foreground" aria-live="polite">
            {query.trim() ? t("{0} of {1}", shown.length, plural(users.length, "{0} person", "{0} people")) : plural(users.length, "{0} person", "{0} people")}
          </p>
        </div>
      ) : null}
      {shown.length ? (
        <DataTable label={t("People")} rows={shown} rowKey={(u) => u.id} columns={columns} />
      ) : (
        <p className="rounded-lg border bg-card p-4 text-sm text-muted-foreground">{users.length ? t("Nobody matches this search.") : t("No console users yet.")}</p>
      )}
    </div>
  );
}

function StatusCell({ user: u, me, busy, onAction }: { user: ConsoleUser; me: Pick<Me, "type" | "id" | "role">; busy: boolean; onAction: (a: PersonAction, u: ConsoleUser, from: HTMLElement | null) => void }) {
  const { t } = useI18n();
  const status = statusOf(t, u);
  const rights = rightsOver(me, u);
  return (
    <div className="flex flex-col items-start gap-1.5">
      <Badge variant={status.tone}>
        <BadgeDot />
        {status.text}
      </Badge>
      {u.signInHeld ? (
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant="attention">{t("Sign-in held")}</Badge>
          {rights.manage ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={busy}
              aria-label={t("Unlock the sign-in of {0}", personName(u))}
              onClick={(e) => onAction("unlock", u, e.currentTarget)}
            >
              {busy ? <Spinner aria-hidden="true" /> : null}
              {t("Unlock")}
            </Button>
          ) : null}
        </div>
      ) : null}
      {u.signInHeld ? <span className="text-sm text-muted-foreground">{t("Too many wrong attempts: Unlock lets them try again at once.")}</span> : null}
    </div>
  );
}

/** One menu per person: what the person looking may do to them, the ones that remove or switch off last. */
function RowMenu({
  user: u,
  me,
  passwords,
  sites,
  onAction,
}: {
  user: ConsoleUser;
  me: Pick<Me, "type" | "id" | "role">;
  passwords: boolean;
  sites: number;
  onAction: (a: PersonAction, u: ConsoleUser, from: HTMLElement | null) => void;
}) {
  const { t } = useI18n();
  const trigger = React.useRef<HTMLButtonElement>(null);
  const rights = rightsOver(me, u);
  const who = personName(u);
  if (rights.self)
    return (
      <Button variant="outline" size="sm" asChild>
        <Link to="/$pageId" params={{ pageId: "account" }}>
          {t("My account")}
        </Link>
      </Button>
    );
  if (!rights.manage) return null;
  const items: { id: PersonAction; label: string; danger?: boolean }[] = [
    { id: "role", label: t("Change role…") },
    ...(SCOPED_ROLES.has(u.role) && sites > 1 ? [{ id: "sites" as const, label: t("Choose sites…") }] : []),
    ...(linkOffered(passwords, u, rights) ? [{ id: "link" as const, label: u.password ? t("New password link…") : t("Invitation link…") }] : []),
    ...(rights.signInReset && u.secondFactors?.length ? [{ id: "reset" as const, label: t("Reset two-step verification…") }] : []),
    ...(u.signInHeld ? [{ id: "unlock" as const, label: t("Unlock sign-in") }] : []),
    u.disabled ? { id: "enable" as const, label: t("Enable") } : { id: "disable" as const, label: t("Disable…"), danger: true },
    { id: "remove", label: t("Remove…"), danger: true },
  ];
  const firstDanger = items.findIndex((i) => i.danger);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button ref={trigger} type="button" variant="ghost" size="icon-sm" aria-label={t("More actions for {0}", who)}>
          <Ellipsis aria-hidden="true" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {items.map((i, n) => (
          <React.Fragment key={i.id}>
            {n === firstDanger && n > 0 ? <DropdownMenuSeparator /> : null}
            <DropdownMenuItem variant={i.danger ? "destructive" : "default"} onSelect={() => onAction(i.id, u, trigger.current)}>
              {i.label}
            </DropdownMenuItem>
          </React.Fragment>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
