/**
 * Assistants (views/assistants.js): the list, and one assistant's editor in the page at its own address
 * (address.ts), so the editor can be bookmarked, linked from the readiness check with its category, and left with
 * Back. The list says for each assistant its model type, what it answers from, its knowledge sources and when it was
 * last changed; the version history is in the editor. Deleting one deletes its widgets and conversations: only an
 * Owner may, after a question that says so.
 */
import * as React from "react";
import { useQuery } from "@tanstack/react-query";
import type { Assistant, KnowledgeSource } from "@m-ai-a/protocol";
import { Button } from "@m-ai-a/ui/components/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@m-ai-a/ui/components/dropdown-menu";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@m-ai-a/ui/components/empty";
import { Skeleton } from "@m-ai-a/ui/components/skeleton";
import { useI18n } from "@m-ai-a/ui/i18n";
import { Bot, Ellipsis, Plus } from "lucide-react";
import { api } from "../../session/api";
import { useQueryKey, useSession } from "../../session/session";
import { LoadError } from "../../shell/ErrorNotice";
import { PageHeading } from "../../shell/PageHeading";
import { dateTime, listOf } from "../../words";
import { matches } from "../actions/formState";
import { ItemList, ListSearch, NoMatch, RemoveDialog, useReturnFocus } from "../actions/listParts";
import { useGoTo, useOpened } from "./address";
import { AssistantEditor } from "./AssistantEditor";
import { typeName } from "./assistantWords";

export function AssistantsPage() {
  const opened = useOpened();
  const goTo = useGoTo();
  // Between the list and an editor the address changes but not the page: the view starts at its top, the focus on
  // the new title, as a page change does (PageHeading).
  const first = React.useRef(true);
  const where = opened ? (opened.id ?? "new") : null;
  React.useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    window.scrollTo({ top: 0 });
    document.querySelector<HTMLElement>("main h1")?.focus({ preventScroll: true });
  }, [where]);
  if (opened)
    return (
      <AssistantEditor
        key={opened.id ?? "new"}
        assistantId={opened.id}
        section={opened.section}
        onClose={() => goTo(null)}
        onCreated={(a) => goTo({ id: a.id, section: null }, { replace: true })}
      />
    );
  return <AssistantList open={(id) => goTo({ id, section: null })} />;
}

function AssistantList({ open }: { open: (id: string | null) => void }) {
  const { t, lang } = useI18n();
  const key = useQueryKey();
  const { state, can } = useSession();
  const write = can("config:write");
  // Deleting an assistant deletes its widgets and conversations: only an Owner may.
  const owner = write && state.status === "signed-in" && state.me.role === "owner";
  const list = useQuery({ queryKey: key("assistants"), queryFn: ({ signal }) => api<Assistant[]>("/v1/admin/assistants", { signal }) });
  const sources = useQuery({ queryKey: key("sources"), queryFn: ({ signal }) => api<KnowledgeSource[]>("/v1/admin/sources", { signal }) });
  const [query, setQuery] = React.useState("");
  const [removing, setRemoving] = React.useState<Assistant | null>(null);
  const { remember, returnFocus } = useReturnFocus();

  const sourceNames = (a: Assistant): string[] => a.sourceIds.map((id) => sources.data?.find((s) => s.id === id)?.name ?? id);
  const all = list.data ?? [];
  const rows = all.filter((a) => matches(query, a.name, typeName(t, a.modelAlias), ...sourceNames(a)));
  const newButton = write ? (
    <Button onClick={() => open(null)}>
      <Plus aria-hidden="true" />
      {t("New assistant")}
    </Button>
  ) : null;

  return (
    <>
      <PageHeading title={t("Assistants")} description={t("What each assistant knows, how it answers and when it hands over to a person.")} actions={newButton} />
      {list.isPending ? (
        <div className="flex flex-col gap-3" role="status" aria-label={t("Loading")}>
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} className="h-16 w-full" />
          ))}
        </div>
      ) : list.isError ? (
        <LoadError title={t("The assistants could not be loaded")} error={list.error} retry={() => void list.refetch()} />
      ) : all.length === 0 ? (
        <Empty variant="outline">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <Bot aria-hidden="true" />
            </EmptyMedia>
            <EmptyTitle>{t("No assistants yet")}</EmptyTitle>
            <EmptyDescription>{t("An assistant answers visitors from your knowledge sources, on your widgets and channels.")}</EmptyDescription>
          </EmptyHeader>
          {newButton ? <EmptyContent>{newButton}</EmptyContent> : null}
        </Empty>
      ) : (
        <div className="flex flex-col gap-4">
          <ListSearch id="assistants-search" label={t("Search assistants")} placeholder={t("Name, model type or source")} value={query} onChange={setQuery} shown={rows.length} total={all.length} />
          {rows.length === 0 ? (
            <NoMatch query={query} clear={() => setQuery("")} />
          ) : (
            <ItemList
              label={t("Assistants")}
              rows={rows}
              rowKey={(a) => a.id}
              nameHead={t("Assistant")}
              name={(a) => (
                <div className="flex min-w-0 flex-col gap-0.5">
                  <span className="font-medium break-words text-heading" dir="auto">
                    {a.name}
                  </span>
                  <span className="text-sm text-muted-foreground" title={a.id}>
                    {t("Version {0}", a.version)}
                  </span>
                </div>
              )}
              columns={[
                { head: t("Model type"), cell: (a) => typeName(t, a.modelAlias), width: "max-w-48" },
                { head: t("Answers from"), cell: (a) => (a.groundedOnly ? t("Sources only") : t("Sources + general")), width: "max-w-48" },
                {
                  head: t("Knowledge sources"),
                  cell: (a) => (a.sourceIds.length ? <span dir="auto">{listOf(lang, sourceNames(a))}</span> : <span className="text-muted-foreground">{t("None")}</span>),
                  width: "max-w-sm",
                },
                { head: t("Updated"), cell: (a) => dateTime(lang, a.updatedAt), width: "max-w-40" },
              ]}
              actions={(a) => (
                <RowActions
                  assistant={a}
                  write={write}
                  owner={owner}
                  edit={() => open(a.id)}
                  remove={(from) => {
                    remember(from);
                    setRemoving(a);
                  }}
                />
              )}
            />
          )}
          {write && !owner ? <p className="text-sm text-muted-foreground">{t("Only an Owner can delete an assistant: its widgets and all their conversations are deleted with it.")}</p> : null}
        </div>
      )}
      {removing ? (
        <RemoveDialog
          description={t(
            "Delete the assistant “{0}”? Its widgets (the chat disappears from every site that uses them), all their conversations, its quality tests and its version history are deleted too. This cannot be undone.",
            removing.name,
          )}
          confirm={t("Delete")}
          remove={() => api(`/v1/admin/assistants/${removing.id}`, { method: "DELETE" })}
          listKey="assistants"
          onClose={() => setRemoving(null)}
          onCloseAutoFocus={returnFocus}
        />
      ) : null}
    </>
  );
}

function RowActions({ assistant: a, write, owner, edit, remove }: { assistant: Assistant; write: boolean; owner: boolean; edit: () => void; remove: (from: HTMLElement) => void }) {
  const { t } = useI18n();
  const trigger = React.useRef<HTMLButtonElement>(null);
  return (
    <div className="flex shrink-0 flex-wrap items-center justify-end gap-1">
      <Button variant="outline" size="sm" aria-label={write ? t("Edit {0}", a.name) : t("View {0}", a.name)} onClick={edit}>
        {write ? t("Edit") : t("View")}
      </Button>
      {owner ? (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button ref={trigger} variant="ghost" size="icon-sm" aria-label={t("More actions for {0}", a.name)}>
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
