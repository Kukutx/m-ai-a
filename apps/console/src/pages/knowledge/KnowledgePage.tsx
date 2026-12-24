/**
 * Knowledge: the sources assistants answer from, their state and their last sync, and everything the classic page
 * does with them (views/knowledge.js): add and change each kind of source, sync it and follow the sync, accept a
 * much shorter list, read and delete its documents, upload files, open its verified answers, try a search. The
 * designer's look (her knowledge-sources screen): figures on top, then the sources (a table, a list on phones).
 */
import * as React from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { Assistant, KnowledgeSource } from "@m-ai-a/protocol";
import { Badge, BadgeDot } from "@m-ai-a/ui/components/badge";
import { Button } from "@m-ai-a/ui/components/button";
import { Card } from "@m-ai-a/ui/components/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@m-ai-a/ui/components/dialog";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@m-ai-a/ui/components/empty";
import { RowAction, RowActions, RowMenu, type RowMenuAction } from "@m-ai-a/ui/components/row-actions";
import { Skeleton } from "@m-ai-a/ui/components/skeleton";
import { Spinner } from "@m-ai-a/ui/components/spinner";
import { msg, useI18n, type I18n } from "@m-ai-a/ui/i18n";
import { BookOpen, Check, FileText, Globe, Lock, Plus, RefreshCw, Search, Users } from "lucide-react";
import { formats } from "../../format";
import { intoView } from "../../inView";
import { partialRead, listWords } from "../../knowledge/syncWords";
import { useSupport } from "../../links";
import { api } from "../../session/api";
import { useQueryKey } from "../../session/session";
import { loadRenderer } from "../../shell/AnswerText";
import { DataTable } from "../../shell/DataTable";
import { ErrorNotice, LoadError, TechnicalDetails } from "../../shell/ErrorNotice";
import { ExampleBadge } from "../../shell/ExampleBadge";
import { MomentText } from "../../shell/MomentText";
import { HeadingAction, PageHeading } from "../../shell/PageHeading";
import { LongText } from "../../shell/LongText";
import { actionName, dateTime, sentences } from "../../words";
import { AnswersDialog } from "./answers/AnswersDialog";
import { AcceptListDialog } from "./AcceptListDialog";
import { DocumentsDialog } from "./DocumentsDialog";
import { useKnowledgeRights } from "./rights";
import { SearchDialog } from "./SearchDialog";
import { SourceDialog } from "./SourceDialog";
import { UploadDialog } from "./UploadDialog";
import { accessChoice, accessText, busy, isFeed, isPushed, readsWithHeaders, shortWhen, statusBadge, syncInterval, syncProblem, typeLabel } from "./sourceWords";

/** How often a list with a sync under way is read again (the classic page's 3 seconds). */
const POLL_MS = 3000;

type Open =
  | { kind: "add" }
  | { kind: "edit" | "accept" | "documents" | "upload" | "answers" | "delete"; source: KnowledgeSource }
  | { kind: "search" }
  | null;

export function KnowledgePage() {
  const { t } = useI18n();
  const key = useQueryKey();
  const rights = useKnowledgeRights();
  // The test search answers as a visitor: the provider's support access does not run it.
  const support = useSupport();
  const sources = useQuery({
    queryKey: key("sources"),
    queryFn: ({ signal }) => api<KnowledgeSource[]>("/v1/admin/sources", { signal }),
    // A sync under way is followed until it ends.
    refetchInterval: (q) => (q.state.data?.some(busy) ? POLL_MS : false),
  });
  const assistants = useQuery({ queryKey: key("assistants"), queryFn: ({ signal }) => api<Assistant[]>("/v1/admin/assistants", { signal }) });
  // The window of the verified answers opens with their words, not their signs first.
  React.useEffect(() => void loadRenderer(), []);
  const [open, setOpen] = React.useState<Open>(null);
  /** The control a dialog was opened from, which gets focus back when it closes (a menu entry is gone by then). */
  const opener = React.useRef<HTMLElement | null>(null);
  const show = (next: Open, from?: HTMLElement | null) => {
    opener.current = from ?? (document.activeElement as HTMLElement | null);
    setOpen(next);
  };
  const close = () => setOpen(null);
  const returnFocus = (e: Event) => {
    e.preventDefault();
    const el = opener.current;
    // A row deleted took its button with it: the page's title takes the focus.
    if (el?.isConnected) el.focus();
    else document.querySelector<HTMLElement>("main h1")?.focus();
  };

  return (
    <>
      <PageHeading
        title={t("Knowledge")}
        description={t("What your assistants answer from: websites, files, APIs and the answers your team checked.")}
        // Both in one row, on a phone too: an icon beside the title would break the title in two.
        actions={
          <>
            {assistants.data?.length && !support ? <HeadingAction icon={Search} name={t("Test search")} onClick={(e) => show({ kind: "search" }, e.currentTarget)} /> : null}
            {rights.edit ? (
              // Its words wrap where the screen is narrower than they are (a phone at 200 % text): never wider than the page.
              <Button wrap className="max-w-full" onClick={(e) => show({ kind: "add" }, e.currentTarget)}>
                <Plus aria-hidden="true" />
                {t("Add knowledge")}
              </Button>
            ) : null}
          </>
        }
      />
      {sources.isPending ? (
        <div className="flex flex-col gap-3" role="status" aria-label={t("Loading")}>
          <Skeleton className="h-24 w-full" />
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} className="h-16 w-full" />
          ))}
        </div>
      ) : sources.isError && !sources.data ? (
        <LoadError title={t("The knowledge sources could not be loaded")} error={sources.error} retry={() => void sources.refetch()} />
      ) : sources.data.length === 0 ? (
        <Empty variant="outline">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <BookOpen aria-hidden="true" />
            </EmptyMedia>
            <EmptyTitle>{t("No knowledge yet")}</EmptyTitle>
            <EmptyDescription>{t("No knowledge yet. Add a website, a sitemap, or push documents through the API.")}</EmptyDescription>
          </EmptyHeader>
          {rights.edit ? (
            <EmptyContent>
              <Button wrap className="max-w-full" onClick={(e) => show({ kind: "add" }, e.currentTarget)}>
                <Plus aria-hidden="true" />
                {t("Add knowledge")}
              </Button>
            </EmptyContent>
          ) : null}
        </Empty>
      ) : (
        <div className="flex flex-col gap-6">
          <Figures sources={sources.data} />
          <SourceList sources={sources.data} show={show} />
        </div>
      )}

      {open?.kind === "add" || open?.kind === "edit" ? (
        <SourceDialog
          source={open.kind === "edit" ? open.source : null}
          onClose={close}
          onCloseAutoFocus={returnFocus}
          onCreated={(s) => {
            // A new answers source opens straight on its (empty) list of answers.
            if (s.type === "answers") setOpen({ kind: "answers", source: s });
            else close();
          }}
        />
      ) : null}
      {open?.kind === "accept" ? <AcceptListDialog source={open.source} onClose={close} onCloseAutoFocus={returnFocus} /> : null}
      {open?.kind === "documents" ? <DocumentsDialog source={open.source} onClose={close} onCloseAutoFocus={returnFocus} /> : null}
      {open?.kind === "upload" ? <UploadDialog source={open.source} onClose={close} onCloseAutoFocus={returnFocus} /> : null}
      {open?.kind === "answers" ? <AnswersDialog source={open.source} onClose={close} onCloseAutoFocus={returnFocus} /> : null}
      {open?.kind === "delete" ? <DeleteDialog source={open.source} onClose={close} onCloseAutoFocus={returnFocus} /> : null}
      {open?.kind === "search" && assistants.data ? <SearchDialog assistants={assistants.data} onClose={close} onCloseAutoFocus={returnFocus} /> : null}
    </>
  );
}

/** The four figures of the designer's screen: sources, documents, how they keep in sync, the last update. */
function Figures({ sources }: { sources: KnowledgeSource[] }) {
  const { t, plural, lang } = useI18n();
  const f = formats(lang);
  // A feed's items are suggested questions, not documents.
  const documents = sources.filter((s) => !isFeed(s.type)).reduce((n, s) => n + s.documentCount, 0);
  const crawled = sources.filter((s) => !isPushed(s.type));
  const intervals = [...new Set(crawled.map((s) => s.syncIntervalHours ?? 0))];
  const sync =
    crawled.length === 0 ? t("Manual") : intervals.length === 1 ? syncInterval({ t, lang }, intervals[0]) : t("Varies by source");
  const last = sources.map((s) => s.lastIngestedAt).filter((x): x is string => Boolean(x)).sort().at(-1) ?? null;
  const lastText = shortWhen(lang, last);
  const items: { icon: typeof BookOpen; value: string; label: string }[] = [
    { icon: BookOpen, value: f.num(sources.length), label: plural(sources.length, "source", "sources") },
    { icon: FileText, value: f.num(documents), label: plural(documents, "document", "documents") },
    { icon: RefreshCw, value: sync, label: t("update") },
    // A figure starts with a capital, as in her screen ("Oggi, 09:45").
    { icon: Check, value: lastText.charAt(0).toLocaleUpperCase(lang) + lastText.slice(1), label: t("last update") },
  ];
  return (
    // By the page's own width: four across where each keeps its words on one line (a laptop beside the side menu, @5xl),
    // else two by two, so a phone shows them without a long scroll. Where two would not hold their longest word
    // («aggiornamento»: a phone at 125 % text, under @xs) they are one under the other, each a line with its icon beside
    // its words, as on a wider screen.
    <div className="@container/summary">
      <ul className="grid grid-cols-1 gap-3 @xs/summary:grid-cols-2 @5xl/summary:grid-cols-4" aria-label={t("Summary")}>
        {items.map((it) => (
          <li key={it.label} className="@container/figure">
            <Card size="sm" className="h-full">
              <div className="flex items-center gap-3 px-4 @xs/summary:max-sm:flex-col @xs/summary:max-sm:items-stretch sm:px-4.5">
                <span aria-hidden="true" className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-accent text-primary">
                  <it.icon className="size-5" />
                </span>
                <div className="min-w-0">
                  <p className="font-heading text-xl leading-tight font-bold break-words text-heading tabular-nums">
                    <MomentText>{it.value}</MomentText>
                  </p>
                  <p className="text-sm text-muted-foreground">{it.label}</p>
                </div>
              </div>
            </Card>
          </li>
        ))}
      </ul>
    </div>
  );
}

type Show = (next: Open, from?: HTMLElement | null) => void;

/**
 * The sources, by the room they have (shell/DataTable.tsx). On a phone a row says the source's name, its state and when it
 * was last read; a tap opens the rest: what its last sync did not do and why, how much it holds, its actions.
 */
function SourceList({ sources, show }: { sources: KnowledgeSource[]; show: Show }) {
  const i18n = useI18n();
  const { t } = i18n;
  return (
    <DataTable
      titles
      label={t("Knowledge sources")}
      rows={sources}
      rowKey={(s) => s.id}
      columns={[
        {
          head: t("Source"),
          cell: (s) => <SourceName source={s} />,
          // The one warning of the name's own lines.
          glance: (s) => (headersUnreadable(s) ? <HeadersUnreadable /> : null),
        },
        {
          head: t("Status"),
          line: true,
          glance: (s) => (
            <>
              <span className="sr-only">{t("Status")}: </span>
              <StatusBadge source={s} />
            </>
          ),
          cell: (s) => <StatusBadge source={s} />,
          under: (s) => (s.status === "failed" || partRead(i18n, s).length || s.lastError || shorterList(s) ? <SyncWords source={s} show={show} /> : null),
        },
        { head: t("Documents"), cell: (s) => <DocumentCount source={s} /> },
        {
          head: t("Last update"),
          // Beside «up to date» the time says itself; beside a sync that failed it is the last one that did not.
          glance: (s) =>
            s.lastIngestedAt && !busy(s) ? (
              <>
                <span className={s.status === "succeeded" ? "sr-only" : undefined}>{t("Last update")}: </span>
                <LastUpdate source={s} />
              </>
            ) : null,
          cell: (s) => <LastUpdate source={s} />,
        },
        { head: t("Frequency"), cell: (s) => <Frequency source={s} /> },
        { head: t("Actions"), corner: true, cell: (s) => <SourceActions source={s} show={show} /> },
      ]}
    />
  );
}

/** "https://www.example.com/help/" → "www.example.com/help/". */
const shortAddress = (url: string) => url.replace(/^https?:\/\//, "");

function SourceName({ source: s }: { source: KnowledgeSource }) {
  const { t } = useI18n();
  const rights = useKnowledgeRights();
  const access = accessChoice(s.access);
  return (
    // The name is the address until someone writes one: a long word breaks, so it never sets the table's width.
    <div className="flex min-w-0 flex-col gap-0.5">
      <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <span className="min-w-0 font-medium wrap-anywhere text-heading" dir="auto">
          <LongText>{s.name}</LongText>
        </span>
        <ExampleBadge item={s} />
      </span>
      <span className="text-sm wrap-anywhere text-muted-foreground">
        <LongText>{s.url ? `${typeLabel(t, s.type)} · ${shortAddress(s.url)}` : typeLabel(t, s.type)}</LongText>
      </span>
      {isFeed(s.type) ? null : (
        <span className="flex items-center gap-1.5 text-sm text-muted-foreground">
          {access === "public" ? <Globe aria-hidden="true" className="size-3.5 shrink-0" /> : access === "users" ? <Lock aria-hidden="true" className="size-3.5 shrink-0" /> : <Users aria-hidden="true" className="size-3.5 shrink-0" />}
          <span className="break-words">{accessText(t, s.access)}</span>
        </span>
      )}
      {readsWithHeaders(s.type) && rights.edit && !rights.editApi ? <span className="text-sm text-muted-foreground">{t(rights.apiReason(msg("Only the Owner and Admin roles can change it.")))}</span> : null}
      {headersUnreadable(s) ? <HeadersUnreadable /> : null}
    </div>
  );
}

const headersUnreadable = (s: KnowledgeSource) => Boolean((s.config ?? s.feed)?.headersUnreadable);

function HeadersUnreadable() {
  const { t } = useI18n();
  const words = t("Headers not readable: enter them again.");
  return <span className="text-sm text-destructive">{useSupport() ? t("For the customer's own people: {0}", words) : words}</span>;
}

function DocumentCount({ source: s }: { source: KnowledgeSource }) {
  const { t, lang } = useI18n();
  return (
    <span className="font-semibold text-heading tabular-nums">
      {formats(lang).num(s.documentCount)}
      {isFeed(s.type) ? <span className="block text-sm whitespace-normal text-muted-foreground">{t("suggested questions")}</span> : null}
    </span>
  );
}

function LastUpdate({ source: s }: { source: KnowledgeSource }) {
  const { t, lang } = useI18n();
  return <span className="whitespace-nowrap" title={s.lastIngestedAt ? dateTime(lang, s.lastIngestedAt) : undefined}>{busy(s) ? t("under way") : shortWhen(lang, s.lastIngestedAt)}</span>;
}

function Frequency({ source: s }: { source: KnowledgeSource }) {
  const { t, lang } = useI18n();
  return <>{isPushed(s.type) ? t("Manual") : syncInterval({ t, lang }, s.syncIntervalHours)}</>;
}

function StatusBadge({ source: s }: { source: KnowledgeSource }) {
  const { t } = useI18n();
  const badge = statusBadge(t, s);
  return (
    <Badge variant={badge.tone}>
      {busy(s) ? <Spinner aria-hidden="true" /> : <BadgeDot />}
      {badge.text}
    </Badge>
  );
}

/** What a source's last sync left out, in words. */
function partRead(w: Pick<I18n, "t" | "lang">, s: KnowledgeSource) {
  const notes = s.syncNotes ?? [];
  const goneRemoved = notes.some((n) => n.code === "gone_removed");
  return notes.map((n) => partialRead(w, n.code, s.type, n.params, goneRemoved)).filter((l) => l !== null);
}

/** The shorter list a source waits to have accepted; none while it is read again. */
const shorterList = (s: KnowledgeSource) => (s.shorterList && !busy(s) ? s.shorterList : null);

/** What a source's last sync did not do and why, in words, with what to do. */
function SyncWords({ source: s, show }: { source: KnowledgeSource; show: Show }) {
  const { t, lang } = useI18n();
  const rights = useKnowledgeRights();
  const problem = s.status === "failed" ? syncProblem({ t, lang }, s.syncError, s.type) : null;
  const lines = partRead({ t, lang }, s);
  const list = shorterList(s);
  return (
    <div className="flex flex-col items-start gap-1.5">
      {s.status === "failed" ? (
        <div className="text-sm">
          {problem ? <p>{sentences(lang, problem.said, problem.todo)}</p> : null}
          {problem?.url ? <p className="wrap-anywhere text-muted-foreground"><LongText>{problem.url}</LongText></p> : null}
          <p className="text-muted-foreground">
            {s.lastIngestedAt
              ? t("Assistants use the copy read on {0}.", dateTime(lang, s.lastIngestedAt))
              : t("Nothing has been read from this source yet: assistants have no content from it.")}
          </p>
        </div>
      ) : null}
      {lines.map((l) => (
        <div key={l.said} className="text-sm">
          <p>{sentences(lang, l.said, l.todo)}</p>
          {l.url ? (
            <p className="wrap-anywhere text-muted-foreground">
              {l.urlLabel ? `${l.urlLabel}${l.urlLabel.endsWith("：") ? "" : " "}` : null}
              <LongText>{l.url}</LongText>
            </p>
          ) : null}
        </div>
      ))}
      {list ? (
        <div className="flex flex-col items-start gap-1.5 text-sm">
          <p>{list.items ? listWords({ t, lang }, list).lists() : listWords({ t, lang }, list).none()}</p>
          {rights.edit ? (
            <Button variant="outline" size="sm" wrap onClick={(e) => show({ kind: "accept", source: s }, e.currentTarget)}>
              {t("Accept the shorter list")}
            </Button>
          ) : null}
        </div>
      ) : null}
      <TechnicalDetails text={s.lastError} />
    </div>
  );
}

/**
 * One icon per source, for what is used most (her screen: "Sync" for sources the server reads; their answers or documents
 * for the others and for those who only read), and a menu that names all that can be done, dangerous ones last (plan §6).
 */
function SourceActions({ source: s, show }: { source: KnowledgeSource; show: Show }) {
  const { t } = useI18n();
  const rights = useKnowledgeRights();
  const key = useQueryKey();
  const queryClient = useQueryClient();
  const trigger = React.useRef<HTMLButtonElement>(null);
  const sync = useMutation({
    mutationFn: () => api(`/v1/admin/sources/${s.id}/sync`, { method: "POST" }),
    onSettled: () => queryClient.invalidateQueries({ queryKey: key("sources") }),
  });
  const syncOff = busy(s) || sync.isPending ? t("A sync is already under way") : null;
  const fromMenu = (kind: "documents" | "answers" | "upload" | "edit" | "delete") => show({ kind, source: s }, trigger.current);
  // What reads the source comes first: it is the icon outside.
  const actions: RowMenuAction[] = [
    ...(!isPushed(s.type) && rights.edit ? [{ id: "sync", action: "sync" as const, name: t("Sync"), off: syncOff, onSelect: () => sync.mutate() }] : []),
    ...(s.type === "answers" ? [{ id: "answers", action: "answers" as const, name: t("Answers"), onSelect: () => fromMenu("answers") }] : []),
    ...(s.type !== "answers" && !isFeed(s.type) ? [{ id: "documents", action: "documents" as const, name: t("Documents"), onSelect: () => fromMenu("documents") }] : []),
    ...(s.type === "manual" && rights.edit ? [{ id: "upload", action: "upload" as const, name: t("Upload files"), onSelect: () => fromMenu("upload") }] : []),
    ...(rights.editSource(s) ? [{ id: "edit", action: "edit" as const, name: t("Edit"), onSelect: () => fromMenu("edit") }] : []),
    ...(rights.edit ? [{ id: "delete", action: "delete" as const, name: t("Delete"), danger: true, onSelect: () => fromMenu("delete") }] : []),
  ];
  const main = ["sync", "answers", "documents"].includes(actions[0]?.id ?? "") ? actions[0] : undefined;
  return (
    <div className="flex shrink-0 flex-col items-end gap-1">
      <RowActions className="justify-end">
        {main ? (
          <RowAction
            action={main.action}
            name={main.name}
            aria-label={actionName(main.name, s.name)}
            off={main.off}
            busy={main.id === "sync" && sync.isPending}
            onClick={(e) => (main.id === "sync" ? sync.mutate() : show({ kind: main.id as "answers" | "documents", source: s }, e.currentTarget))}
          />
        ) : null}
        <RowMenu ref={trigger} touchOnly={Boolean(main) && actions.length === 1} label={t("More actions for {0}", s.name)} actions={actions} />
      </RowActions>
      {sync.isError ? (
        <div className="max-w-72 text-left whitespace-normal">
          <ErrorNotice error={sync.error} />
        </div>
      ) : null}
    </div>
  );
}

/** Asks before a source and all its documents go. */
function DeleteDialog({ source: s, onClose, onCloseAutoFocus }: { source: KnowledgeSource; onClose: () => void; onCloseAutoFocus: (e: Event) => void }) {
  const { t } = useI18n();
  const key = useQueryKey();
  const queryClient = useQueryClient();
  const remove = useMutation({
    mutationFn: () => api(`/v1/admin/sources/${s.id}`, { method: "DELETE" }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: key("sources") });
      onClose();
    },
  });
  return (
    <Dialog open onOpenChange={(o) => o || remove.isPending || onClose()}>
      <DialogContent onCloseAutoFocus={onCloseAutoFocus} className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t("Please confirm")}</DialogTitle>
          <DialogDescription>
            <LongText>{t("Delete \"{0}\" and all its documents?", s.name)}</LongText>
          </DialogDescription>
        </DialogHeader>
        {remove.isError ? (
          <div ref={intoView}>
            <ErrorNotice error={remove.error} />
          </div>
        ) : null}
        <DialogFooter>
          <Button variant="outline" onClick={onClose} autoFocus>
            {t("Cancel")}
          </Button>
          <Button variant="destructive" disabled={remove.isPending} onClick={() => remove.mutate()}>
            {remove.isPending ? <Spinner aria-hidden="true" /> : null}
            {t("Delete")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
