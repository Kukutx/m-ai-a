/**
 * Playbooks: steps the assistant follows for one kind of request (views/playbooks.js), with everything the classic
 * page does: add, change and delete one, and look at one with a role that only reads. Built better here: which
 * assistants use each one (also in the question before a deletion), and a search.
 */
import * as React from "react";
import { useQuery } from "@tanstack/react-query";
import type { Playbook } from "@m-ai-a/protocol";
import { Badge } from "@m-ai-a/ui/components/badge";
import { Button } from "@m-ai-a/ui/components/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@m-ai-a/ui/components/dropdown-menu";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@m-ai-a/ui/components/empty";
import { Skeleton } from "@m-ai-a/ui/components/skeleton";
import { Spinner } from "@m-ai-a/ui/components/spinner";
import { useI18n } from "@m-ai-a/ui/i18n";
import { Ellipsis, ListChecks, Plus } from "lucide-react";
import { api } from "../../session/api";
import { useQueryKey, useSession } from "../../session/session";
import { LoadError } from "../../shell/ErrorNotice";
import { PageHeading } from "../../shell/PageHeading";
import { matches } from "../actions/formState";
import { FreshNotice, ItemList, ListSearch, NoMatch, RemoveDialog, UsedBy, UsedByLine, useOpenFresh, useReturnFocus, useUsedBy } from "../actions/listParts";
import { PlaybookDialog } from "./PlaybookDialog";
import { stepCount } from "./playbookForm";

type Open = { kind: "new" } | { kind: "edit" | "delete"; playbook: Playbook } | null;

export function PlaybooksPage() {
  const { t, plural } = useI18n();
  const key = useQueryKey();
  const { can } = useSession();
  const write = can("config:write");
  const list = useQuery({ queryKey: key("playbooks"), queryFn: async ({ signal }) => (await api<{ items: Playbook[] }>("/v1/admin/playbooks", { signal })).items });
  const usedBy = useUsedBy("playbookIds");
  const [query, setQuery] = React.useState("");
  const [open, setOpen] = React.useState<Open>(null);
  const { remember, returnFocus } = useReturnFocus();
  const fresh = useOpenFresh<Playbook>("playbooks", (id) => `/v1/admin/playbooks/${id}`, (title) => t("The playbook “{0}” was deleted meanwhile.", title));
  const show = (next: Open, from?: HTMLElement | null) => {
    remember(from);
    setOpen(next);
  };
  const close = () => setOpen(null);
  const edit = (p: Playbook, from: HTMLElement) => {
    remember(from);
    void fresh.open(p.id, p.title, (now) => setOpen({ kind: "edit", playbook: now }));
  };

  const all = list.data ?? [];
  const rows = all.filter((p) => matches(query, p.title, p.name, p.description, p.instructions));

  return (
    <>
      <PageHeading
        title={t("Playbooks")}
        description={t("Steps the assistant follows for one kind of request. It reads each playbook's title and when to use it, and opens the steps when a request matches. Attach playbooks to assistants in Assistants.")}
        actions={
          write ? (
            <Button onClick={(e) => show({ kind: "new" }, e.currentTarget)}>
              <Plus aria-hidden="true" />
              {t("New playbook")}
            </Button>
          ) : null
        }
      />
      {list.isPending ? (
        <div className="flex flex-col gap-3" role="status" aria-label={t("Loading")}>
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} className="h-16 w-full" />
          ))}
        </div>
      ) : list.isError ? (
        <LoadError title={t("The playbooks could not be loaded")} error={list.error} retry={() => void list.refetch()} />
      ) : all.length === 0 ? (
        <Empty variant="outline">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <ListChecks aria-hidden="true" />
            </EmptyMedia>
            <EmptyTitle>{t("No playbooks yet")}</EmptyTitle>
            <EmptyDescription>{t("A playbook says, step by step, how to handle one kind of request: what to ask, which actions to use, when to hand over to a person.")}</EmptyDescription>
          </EmptyHeader>
          {write ? (
            <EmptyContent>
              <Button onClick={(e) => show({ kind: "new" }, e.currentTarget)}>
                <Plus aria-hidden="true" />
                {t("New playbook")}
              </Button>
            </EmptyContent>
          ) : null}
        </Empty>
      ) : (
        <div className="flex flex-col gap-4">
          <FreshNotice notice={fresh.notice} />
          <ListSearch id="playbooks-search" label={t("Search playbooks")} placeholder={t("Title, name or steps")} value={query} onChange={setQuery} shown={rows.length} total={all.length} />
          {rows.length === 0 ? (
            <NoMatch query={query} clear={() => setQuery("")} />
          ) : (
            <ItemList
              label={t("Playbooks")}
              rows={rows}
              rowKey={(p) => p.id}
              nameHead={t("Playbook")}
              name={(p) => (
                <div className="flex min-w-0 flex-col gap-0.5">
                  <span className="font-medium break-words text-heading" dir="auto">
                    {p.title}
                  </span>
                  <code className="font-mono text-sm break-all text-muted-foreground">{p.name}</code>
                  {p.enabled ? null : (
                    <Badge variant="neutral" className="mt-1">
                      {t("Off")}
                    </Badge>
                  )}
                </div>
              )}
              columns={[
                {
                  head: t("When to use"),
                  cell: (p) => (
                    <span className="line-clamp-3 text-sm break-words" dir="auto" title={p.description}>
                      {p.description}
                    </span>
                  ),
                  width: "max-w-xl",
                },
                { head: t("Steps"), cell: (p) => <span className="text-sm whitespace-nowrap">{plural(stepCount(p.instructions), "{0} line", "{0} lines")}</span> },
                { head: t("Assistants"), cell: (p) => <UsedBy names={usedBy(p.id)} />, width: "max-w-56" },
              ]}
              actions={(p) => (
                <RowActions
                  playbook={p}
                  write={write}
                  reading={fresh.reading === p.id}
                  edit={(from) => edit(p, from)}
                  remove={(from) => show({ kind: "delete", playbook: p }, from)}
                />
              )}
            />
          )}
        </div>
      )}

      {open?.kind === "new" || open?.kind === "edit" ? (
        <PlaybookDialog playbook={open.kind === "edit" ? open.playbook : null} write={write} onClose={close} onCloseAutoFocus={returnFocus} />
      ) : null}
      {open?.kind === "delete" ? (
        <RemoveDialog
          description={t("Delete the playbook “{0}”? It is removed from every assistant.", open.playbook.title)}
          details={<UsedByLine names={usedBy(open.playbook.id)} />}
          confirm={t("Delete")}
          remove={() => api(`/v1/admin/playbooks/${open.playbook.id}`, { method: "DELETE" })}
          listKey="playbooks"
          onClose={close}
          onCloseAutoFocus={returnFocus}
        />
      ) : null}
    </>
  );
}

function RowActions({ playbook: p, write, reading, edit, remove }: { playbook: Playbook; write: boolean; reading: boolean; edit: (from: HTMLElement) => void; remove: (from: HTMLElement) => void }) {
  const { t } = useI18n();
  const trigger = React.useRef<HTMLButtonElement>(null);
  return (
    <div className="flex shrink-0 items-center justify-end gap-1">
      <Button variant="outline" size="sm" disabled={reading} aria-label={write ? t("Edit {0}", p.title) : t("View {0}", p.title)} onClick={(e) => edit(e.currentTarget)}>
        {reading ? <Spinner aria-hidden="true" /> : null}
        {write ? t("Edit") : t("View")}
      </Button>
      {write ? (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button ref={trigger} variant="ghost" size="icon-sm" aria-label={t("More actions for {0}", p.title)}>
              <Ellipsis aria-hidden="true" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem variant="destructive" onSelect={() => remove(trigger.current!)}>
              {t("Delete")}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      ) : null}
    </div>
  );
}
