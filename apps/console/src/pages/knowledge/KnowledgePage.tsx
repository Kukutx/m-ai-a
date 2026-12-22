/**
 * Knowledge: the sources assistants answer from, their state and their last sync, and everything the classic page
 * does with them (views/knowledge.js): add and change each kind of source, sync it and follow the sync, accept a
 * much shorter list, read and delete its documents, upload files, open its verified answers, try a search. The
 * designer's look (her knowledge-sources screen): figures on top, a table on computers, a card per source on phones.
 */
import * as React from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { Assistant, KnowledgeSource } from "@m-ai-a/protocol";
import { Badge, BadgeDot } from "@m-ai-a/ui/components/badge";
import { Button } from "@m-ai-a/ui/components/button";
import { Card } from "@m-ai-a/ui/components/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@m-ai-a/ui/components/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@m-ai-a/ui/components/dropdown-menu";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@m-ai-a/ui/components/empty";
import { Skeleton } from "@m-ai-a/ui/components/skeleton";
import { Spinner } from "@m-ai-a/ui/components/spinner";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@m-ai-a/ui/components/table";
import { useI18n } from "@m-ai-a/ui/i18n";
import { BookOpen, Check, Ellipsis, FileText, Globe, Lock, Plus, RefreshCw, Search, Users } from "lucide-react";
import { formats } from "../../format";
import { intoView } from "../../inView";
import { partialRead, listWords } from "../../knowledge/syncWords";
import { api } from "../../session/api";
import { useQueryKey } from "../../session/session";
import { ErrorNotice, LoadError, TechnicalDetails } from "../../shell/ErrorNotice";
import { IconTip, TOUCH_ICON } from "../../shell/IconTip";
import { PageHeading } from "../../shell/PageHeading";
import { dateTime, sentences } from "../../words";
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
  const sources = useQuery({
    queryKey: key("sources"),
    queryFn: ({ signal }) => api<KnowledgeSource[]>("/v1/admin/sources", { signal }),
    // A sync under way is followed until it ends.
    refetchInterval: (q) => (q.state.data?.some(busy) ? POLL_MS : false),
  });
  const assistants = useQuery({ queryKey: key("assistants"), queryFn: ({ signal }) => api<Assistant[]>("/v1/admin/assistants", { signal }) });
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
        actions={
          <>
            {/* Their words wrap where the screen is narrower than one (a phone at 200 % text): never wider than the page. */}
            {assistants.data?.length ? (
              <Button variant="outline" wrap className="max-w-full" onClick={(e) => show({ kind: "search" }, e.currentTarget)}>
                <Search aria-hidden="true" />
                {t("Test search")}
              </Button>
            ) : null}
            {rights.edit ? (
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
      ) : sources.isError ? (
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
    // Two by two up to a wide screen, so a phone shows the four figures without a long scroll; one under the other
    // where two would not hold their words (a phone at 150 % text or more: the page under 16rem, @3xs).
    <div className="@container">
      <ul className="grid grid-cols-1 gap-3 @3xs:grid-cols-2 xl:grid-cols-4" aria-label={t("Summary")}>
        {items.map((it) => (
          <li key={it.label} className="@container/figure">
            <Card size="sm" className="h-full">
              <div className="flex flex-col gap-3 px-4 sm:flex-row sm:items-center sm:px-4.5">
                <span aria-hidden="true" className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-accent text-primary">
                  <it.icon className="size-5" />
                </span>
                <div className="min-w-0">
                  <p className="font-heading text-xl leading-tight font-bold break-words text-heading tabular-nums">{it.value}</p>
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
 * The sources: a table where the page has room for one, a card each where it has not (phones, tablets, beside the side
 * menu on a narrow screen). The page's own width decides (a container query), not the screen's: the table needs about
 * 48rem at its narrowest (Italian, 100 % text) and reads without squeezing from 56rem (@4xl).
 */
function SourceList({ sources, show }: { sources: KnowledgeSource[]; show: Show }) {
  const { t } = useI18n();
  return (
    <div className="@container/sources">
      <ul className="flex flex-col gap-3 @4xl/sources:hidden" aria-label={t("Knowledge sources")}>
        {sources.map((s) => (
          <li key={s.id} className="rounded-lg border bg-card p-4 text-card-foreground">
            {/* The actions go under the name when both do not fit (large text on a phone). */}
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0 grow basis-48">
                <SourceName source={s} />
              </div>
              <RowActions source={s} show={show} />
            </div>
            <dl className="mt-3 grid gap-2 text-sm">
              <div className="flex flex-col gap-1">
                <dt className="sr-only">{t("Status")}</dt>
                <dd>
                  <StatusCell source={s} show={show} />
                </dd>
              </div>
              <div className="flex flex-wrap justify-between gap-x-4">
                <dt className="text-muted-foreground">{t("Documents")}</dt>
                <dd className="text-right">
                  <DocumentCount source={s} />
                </dd>
              </div>
              <div className="flex flex-wrap justify-between gap-x-4">
                <dt className="text-muted-foreground">{t("Last update")}</dt>
                <dd>
                  <LastUpdate source={s} />
                </dd>
              </div>
              <div className="flex flex-wrap justify-between gap-x-4">
                <dt className="text-muted-foreground">{t("Frequency")}</dt>
                <dd>
                  <Frequency source={s} />
                </dd>
              </div>
            </dl>
          </li>
        ))}
      </ul>
      <div className="hidden rounded-lg border bg-card @4xl/sources:block">
        <Table aria-label={t("Knowledge sources")}>
          <TableHeader>
            <TableRow>
              <TableHead>{t("Source")}</TableHead>
              <TableHead>{t("Status")}</TableHead>
              <TableHead>{t("Documents")}</TableHead>
              <TableHead>{t("Last update")}</TableHead>
              <TableHead>{t("Frequency")}</TableHead>
              <TableHead>
                <span className="sr-only">{t("Actions")}</span>
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {sources.map((s) => (
              <TableRow key={s.id}>
                <TableCell className="max-w-80">
                  <SourceName source={s} />
                </TableCell>
                <TableCell className="max-w-96">
                  <StatusCell source={s} show={show} />
                </TableCell>
                <TableCell>
                  <DocumentCount source={s} />
                </TableCell>
                <TableCell>
                  <LastUpdate source={s} />
                </TableCell>
                <TableCell>
                  <Frequency source={s} />
                </TableCell>
                <TableCell className="text-right">
                  <RowActions source={s} show={show} />
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
    </div>
  );
}

/** "https://www.example.com/help/" → "www.example.com/help/". */
const shortAddress = (url: string) => url.replace(/^https?:\/\//, "");

function SourceName({ source: s }: { source: KnowledgeSource }) {
  const { t } = useI18n();
  const rights = useKnowledgeRights();
  const access = accessChoice(s.access);
  const settings = s.config ?? s.feed;
  return (
    // The name is the address until someone writes one: a long word breaks anywhere, so it never sets the table's width.
    <div className="flex min-w-0 flex-col gap-0.5">
      <span className="font-medium wrap-anywhere text-heading" dir="auto">
        {s.name}
      </span>
      <span className="text-sm wrap-anywhere text-muted-foreground">
        {s.url ? `${typeLabel(t, s.type)} · ${shortAddress(s.url)}` : typeLabel(t, s.type)}
      </span>
      {isFeed(s.type) ? null : (
        <span className="flex items-center gap-1.5 text-sm text-muted-foreground">
          {access === "public" ? <Globe aria-hidden="true" className="size-3.5 shrink-0" /> : access === "users" ? <Lock aria-hidden="true" className="size-3.5 shrink-0" /> : <Users aria-hidden="true" className="size-3.5 shrink-0" />}
          <span className="break-words">{accessText(t, s.access)}</span>
        </span>
      )}
      {readsWithHeaders(s.type) && rights.edit && !rights.editApi ? <span className="text-sm text-muted-foreground">{t("Only the Owner and Admin roles can change it.")}</span> : null}
      {settings?.headersUnreadable ? <span className="text-sm text-destructive">{t("Headers not readable: enter them again.")}</span> : null}
    </div>
  );
}

function DocumentCount({ source: s }: { source: KnowledgeSource }) {
  const { t, lang } = useI18n();
  return (
    <span className="font-semibold text-heading tabular-nums">
      {formats(lang).num(s.documentCount)}
      {isFeed(s.type) ? <span className="block text-sm text-muted-foreground">{t("suggested questions")}</span> : null}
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

/** The state of a source and, under it, what its last sync did not do and why, in words, with what to do. */
function StatusCell({ source: s, show }: { source: KnowledgeSource; show: Show }) {
  const { t, lang } = useI18n();
  const rights = useKnowledgeRights();
  const badge = statusBadge(t, s);
  const problem = s.status === "failed" ? syncProblem({ t, lang }, s.syncError, s.type) : null;
  const notes = s.syncNotes ?? [];
  const goneRemoved = notes.some((n) => n.code === "gone_removed");
  const lines = notes.map((n) => partialRead({ t, lang }, n.code, s.type, n.params, goneRemoved)).filter((l) => l !== null);
  const list = s.shorterList && !busy(s) ? s.shorterList : null;
  return (
    <div className="flex flex-col items-start gap-1.5">
      <Badge variant={badge.tone}>
        {busy(s) ? <Spinner aria-hidden="true" /> : <BadgeDot />}
        {badge.text}
      </Badge>
      {s.status === "failed" ? (
        <div className="text-sm">
          {problem ? <p>{sentences(lang, problem.said, problem.todo)}</p> : null}
          {problem?.url ? <p className="break-all text-muted-foreground">{problem.url}</p> : null}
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
            <p className="break-all text-muted-foreground">
              {l.urlLabel ? `${l.urlLabel}${l.urlLabel.endsWith("：") ? "" : " "}` : null}
              {l.url}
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
 * One visible action per source, the one used most (her screen: "Sync" for sources the server reads; their answers or
 * documents for the others and for those who only read), and the rest in a "More" menu, dangerous ones last (plan §6).
 */
function RowActions({ source: s, show }: { source: KnowledgeSource; show: Show }) {
  const { t } = useI18n();
  const rights = useKnowledgeRights();
  const key = useQueryKey();
  const queryClient = useQueryClient();
  const trigger = React.useRef<HTMLButtonElement>(null);
  const syncButton = React.useRef<HTMLButtonElement>(null);
  const sync = useMutation({
    mutationFn: () => api(`/v1/admin/sources/${s.id}/sync`, { method: "POST" }),
    onSettled: () => queryClient.invalidateQueries({ queryKey: key("sources") }),
  });
  const crawled = !isPushed(s.type);
  const canSync = crawled && rights.edit;
  const documents = s.type !== "answers" && !isFeed(s.type);
  const main = canSync ? "sync" : s.type === "answers" ? "answers" : documents ? "documents" : null;
  const syncOff = busy(s) || sync.isPending;
  // Sync switched off while it has the focus (pressed, or a sync seen under way): the row's other control takes it.
  React.useLayoutEffect(() => {
    if (syncOff && document.activeElement === syncButton.current) trigger.current?.focus();
  }, [syncOff]);
  const menu: { id: string; label: string; danger?: boolean; run: () => void }[] = [
    ...(main !== "documents" && documents ? [{ id: "documents", label: t("Documents"), run: () => show({ kind: "documents", source: s }, trigger.current) }] : []),
    ...(s.type === "manual" && rights.edit ? [{ id: "upload", label: t("Upload files"), run: () => show({ kind: "upload", source: s }, trigger.current) }] : []),
    ...(rights.editSource(s) ? [{ id: "edit", label: t("Edit"), run: () => show({ kind: "edit", source: s }, trigger.current) }] : []),
    ...(rights.edit ? [{ id: "delete", label: t("Delete"), danger: true, run: () => show({ kind: "delete", source: s }, trigger.current) }] : []),
  ];
  return (
    <div className="flex shrink-0 flex-col items-end gap-1">
      <div className="flex items-center justify-end gap-1">
        {main === "sync" ? (
          <Button ref={syncButton} variant="outline" size="sm" disabled={syncOff} onClick={() => sync.mutate()}>
            {sync.isPending ? <Spinner aria-hidden="true" /> : null}
            {t("Sync")}
          </Button>
        ) : main === "answers" ? (
          <Button variant="outline" size="sm" onClick={(e) => show({ kind: "answers", source: s }, e.currentTarget)}>
            {t("Answers")}
          </Button>
        ) : main === "documents" ? (
          <Button variant="outline" size="sm" onClick={(e) => show({ kind: "documents", source: s }, e.currentTarget)}>
            {t("Documents")}
          </Button>
        ) : null}
        {menu.length ? (
          <DropdownMenu>
            <IconTip name={t("More actions for {0}", s.name)}>
              <DropdownMenuTrigger asChild>
                <Button ref={trigger} variant="ghost" size="icon-sm" aria-label={t("More actions for {0}", s.name)} className={TOUCH_ICON}>
                  <Ellipsis aria-hidden="true" />
                </Button>
              </DropdownMenuTrigger>
            </IconTip>
            <DropdownMenuContent align="end">
              {menu.map((m, i) => (
                <React.Fragment key={m.id}>
                  {m.danger && i > 0 ? <DropdownMenuSeparator /> : null}
                  <DropdownMenuItem variant={m.danger ? "destructive" : "default"} onSelect={m.run}>
                    {m.label}
                  </DropdownMenuItem>
                </React.Fragment>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        ) : null}
      </div>
      {sync.isError ? (
        <div className="max-w-72 text-left">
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
          <DialogDescription>{t("Delete \"{0}\" and all its documents?", s.name)}</DialogDescription>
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
