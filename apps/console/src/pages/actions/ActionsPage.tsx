/**
 * Actions: the services an assistant can call (views/actions.js), with everything the classic page does: add, change,
 * test and delete an action, and look at one with a role that only reads. Built better here: which actions only read
 * and which can change data, and whether the visitor is asked first, on every row (rule 9: an action that writes asks
 * by default, and running one without asking is a choice that shows); which assistants use each one; a search.
 */
import * as React from "react";
import { useQuery } from "@tanstack/react-query";
import type { Action } from "@m-ai-a/protocol";
import { Alert, AlertDescription, AlertTitle } from "@m-ai-a/ui/components/alert";
import { Badge, BadgeDot } from "@m-ai-a/ui/components/badge";
import { Button } from "@m-ai-a/ui/components/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@m-ai-a/ui/components/dropdown-menu";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@m-ai-a/ui/components/empty";
import { Skeleton } from "@m-ai-a/ui/components/skeleton";
import { Spinner } from "@m-ai-a/ui/components/spinner";
import { useI18n } from "@m-ai-a/ui/i18n";
import { Ellipsis, Plus, TriangleAlert, Zap } from "lucide-react";
import { api } from "../../session/api";
import { useQueryKey, useSession } from "../../session/session";
import { LoadError } from "../../shell/ErrorNotice";
import { PageHeading } from "../../shell/PageHeading";
import { listOf } from "../../words";
import { ActionDialog } from "./ActionDialog";
import { ActionTestDialog } from "./ActionTestDialog";
import { writes } from "./actionForm";
import { matches } from "./formState";
import { FreshNotice, ItemList, ListSearch, NoMatch, RemoveDialog, UsedBy, UsedByLine, useOpenFresh, useReturnFocus, useUsedBy } from "./listParts";

type Open = { kind: "new" } | { kind: "edit" | "test" | "delete"; action: Action } | null;

export function ActionsPage() {
  const { t, lang } = useI18n();
  const key = useQueryKey();
  const { can } = useSession();
  const write = can("config:write");
  const list = useQuery({ queryKey: key("actions"), queryFn: ({ signal }) => api<Action[]>("/v1/admin/actions", { signal }) });
  const usedBy = useUsedBy("actionIds");
  const [query, setQuery] = React.useState("");
  const [open, setOpen] = React.useState<Open>(null);
  const { remember, returnFocus } = useReturnFocus();
  const fresh = useOpenFresh<Action>("actions", (id) => `/v1/admin/actions/${id}`, (title) => t("The action “{0}” was deleted meanwhile.", title));
  const show = (next: Open, from?: HTMLElement | null) => {
    remember(from);
    setOpen(next);
  };
  const close = () => setOpen(null);
  const edit = (a: Action, from: HTMLElement) => {
    remember(from);
    void fresh.open(a.id, a.title, (now) => setOpen({ kind: "edit", action: now }));
  };

  const all = list.data ?? [];
  const rows = all.filter((a) => matches(query, a.title, a.name, a.description, a.url, a.method));
  // Rule 9: what changes data without the visitor's OK is said above the list, by name.
  const unasked = all.filter((a) => a.enabled && writes(a.method) && !a.confirm);

  return (
    <>
      <PageHeading
        title={t("Actions")}
        description={t("Services the assistant can call, for example to look up an order or book an appointment. Attach them to assistants in Assistants.")}
        actions={
          write ? (
            <Button onClick={(e) => show({ kind: "new" }, e.currentTarget)}>
              <Plus aria-hidden="true" />
              {t("New action")}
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
        <LoadError title={t("The actions could not be loaded")} error={list.error} retry={() => void list.refetch()} />
      ) : all.length === 0 ? (
        <Empty variant="outline">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <Zap aria-hidden="true" />
            </EmptyMedia>
            <EmptyTitle>{t("No actions yet")}</EmptyTitle>
            <EmptyDescription>{t("An action lets the assistant call one of your services: an address, a method and the values it needs.")}</EmptyDescription>
          </EmptyHeader>
          {write ? (
            <EmptyContent>
              <Button onClick={(e) => show({ kind: "new" }, e.currentTarget)}>
                <Plus aria-hidden="true" />
                {t("New action")}
              </Button>
            </EmptyContent>
          ) : null}
        </Empty>
      ) : (
        <div className="flex flex-col gap-4">
          <FreshNotice notice={fresh.notice} />
          {unasked.length ? (
            <Alert variant="warning">
              <TriangleAlert />
              <AlertTitle>{t("Changes data without asking the visitor")}</AlertTitle>
              <AlertDescription>
                <p>
                  {listOf(
                    lang,
                    unasked.map((a) => a.title),
                  )}
                </p>
                <p>{t("These actions use a method that can change data, and run without the visitor's OK. Keep it so only for a call that changes nothing, such as a search sent with POST.")}</p>
              </AlertDescription>
            </Alert>
          ) : null}
          <ListSearch id="actions-search" label={t("Search actions")} placeholder={t("Name, address or description")} value={query} onChange={setQuery} shown={rows.length} total={all.length} />
          {rows.length === 0 ? (
            <NoMatch query={query} clear={() => setQuery("")} />
          ) : (
            <ItemList
              label={t("Actions")}
              rows={rows}
              rowKey={(a) => a.id}
              nameHead={t("Action")}
              name={(a) => <ActionName action={a} />}
              columns={[
                { head: t("Request"), cell: (a) => <RequestCell action={a} />, width: "max-w-sm" },
                { head: t("Before each call"), cell: (a) => <CallCell action={a} />, width: "max-w-xs" },
                { head: t("Assistants"), cell: (a) => <UsedBy names={usedBy(a.id)} />, width: "max-w-56" },
              ]}
              actions={(a) => (
                <RowActions
                  action={a}
                  write={write}
                  reading={fresh.reading === a.id}
                  edit={(from) => edit(a, from)}
                  test={(from) => show({ kind: "test", action: a }, from)}
                  remove={(from) => show({ kind: "delete", action: a }, from)}
                />
              )}
            />
          )}
        </div>
      )}

      {open?.kind === "new" || open?.kind === "edit" ? (
        <ActionDialog action={open.kind === "edit" ? open.action : null} write={write} onClose={close} onCloseAutoFocus={returnFocus} />
      ) : null}
      {open?.kind === "test" ? <ActionTestDialog action={open.action} onClose={close} onCloseAutoFocus={returnFocus} /> : null}
      {open?.kind === "delete" ? (
        <RemoveDialog
          description={t("Delete the action “{0}”? Assistants stop calling it at once.", open.action.title)}
          details={<UsedByLine names={usedBy(open.action.id)} />}
          confirm={t("Delete")}
          remove={() => api(`/v1/admin/actions/${open.action.id}`, { method: "DELETE" })}
          listKey="actions"
          onClose={close}
          onCloseAutoFocus={returnFocus}
        />
      ) : null}
    </>
  );
}

function ActionName({ action: a }: { action: Action }) {
  const { t } = useI18n();
  return (
    <div className="flex min-w-0 flex-col gap-0.5">
      <span className="font-medium break-words text-heading" dir="auto">
        {a.title}
      </span>
      <code className="font-mono text-sm break-all text-muted-foreground">{a.name}</code>
      {a.description ? (
        <span className="line-clamp-2 text-sm break-words text-muted-foreground" dir="auto" title={a.description}>
          {a.description}
        </span>
      ) : null}
      {a.enabled ? null : (
        <Badge variant="neutral" className="mt-1">
          {t("Off")}
        </Badge>
      )}
    </div>
  );
}

function RequestCell({ action: a }: { action: Action }) {
  const { t } = useI18n();
  return (
    <div className="flex min-w-0 flex-col items-start gap-1 text-sm">
      <span className="font-mono font-semibold">{a.method}</span>
      <span className="font-mono break-all text-muted-foreground">{a.url}</span>
      {a.headerNames.length ? <span className="text-muted-foreground">{t("Headers: {0}", a.headerNames.join(", "))}</span> : null}
      {a.headersUnreadable ? <span className="text-destructive">{t("Headers not readable: enter them again.")}</span> : null}
    </div>
  );
}

/** Rule 9 on each row: whether the call reads or can change data, and whether the visitor is asked first. */
function CallCell({ action: a }: { action: Action }) {
  const { t } = useI18n();
  const w = writes(a.method);
  return (
    <div className="flex flex-col items-start gap-1.5">
      <Badge variant={w ? "attention" : "neutral"}>{w ? t("Can change data") : t("Only reads")}</Badge>
      {a.confirm ? (
        <Badge variant="success">
          <BadgeDot />
          {t("Asks the visitor first")}
        </Badge>
      ) : (
        <Badge variant={w ? "warning" : "neutral"}>
          <BadgeDot />
          {t("Runs without asking")}
        </Badge>
      )}
      {a.requireUser ? <span className="text-sm text-muted-foreground">{t("Signed-in visitors only")}</span> : null}
    </div>
  );
}

function RowActions({
  action: a,
  write,
  reading,
  edit,
  test,
  remove,
}: {
  action: Action;
  write: boolean;
  reading: boolean;
  edit: (from: HTMLElement) => void;
  test: (from: HTMLElement) => void;
  remove: (from: HTMLElement) => void;
}) {
  const { t } = useI18n();
  const trigger = React.useRef<HTMLButtonElement>(null);
  return (
    <div className="flex shrink-0 flex-wrap items-center justify-end gap-1">
      <Button variant="outline" size="sm" disabled={reading} aria-label={write ? t("Edit {0}", a.title) : t("View {0}", a.title)} onClick={(e) => edit(e.currentTarget)}>
        {reading ? <Spinner aria-hidden="true" /> : null}
        {write ? t("Edit") : t("View")}
      </Button>
      {write ? (
        <Button variant="outline" size="sm" aria-label={t("Test {0}", a.title)} onClick={(e) => test(e.currentTarget)}>
          {t("Test")}
        </Button>
      ) : null}
      {write ? (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button ref={trigger} variant="ghost" size="icon-sm" aria-label={t("More actions for {0}", a.title)}>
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
