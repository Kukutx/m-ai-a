/**
 * Conversations, as the classic console's (views/conversations.js): the list with its filters (words, site and
 * assistant in the address, so a filtered list can be shared and reloaded; the last activity among what is loaded),
 * each conversation's messages with the details of every answer (Transcript), the export of a period, and deleting a
 * conversation. An assistant's reply in the transcript has "Correct this answer", which saves the right
 * answer as a verified answer (VerifyAnswerDialog, design §9.2), with exactly the classic console's rules (correction).
 */
import * as React from "react";
import { useInfiniteQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { useNavigate, useSearch } from "@tanstack/react-router";
import type { AdminConversation } from "@m-ai-a/protocol";
import { Badge } from "@m-ai-a/ui/components/badge";
import { Button } from "@m-ai-a/ui/components/button";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@m-ai-a/ui/components/dialog";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia } from "@m-ai-a/ui/components/empty";
import { FieldDescription, FieldLegend, FieldSet } from "@m-ai-a/ui/components/field";
import { Input } from "@m-ai-a/ui/components/input";
import { InputGroup } from "@m-ai-a/ui/components/input-group";
import { Label } from "@m-ai-a/ui/components/label";
import { NativeSelect, NativeSelectOption } from "@m-ai-a/ui/components/native-select";
import { RadioGroup, RadioGroupItem } from "@m-ai-a/ui/components/radio-group";
import { RowMenu } from "@m-ai-a/ui/components/row-actions";
import { Skeleton } from "@m-ai-a/ui/components/skeleton";
import { Spinner } from "@m-ai-a/ui/components/spinner";
import { msg, useI18n } from "@m-ai-a/ui/i18n";
import { cn } from "@m-ai-a/ui/lib/utils";
import { ArrowUp, Download, MessagesSquare, Search, Trash2 } from "lucide-react";
import { csvSemicolon, formats } from "../../format";
import { intoView } from "../../inView";
import { standingOf, useLastShown } from "../../live/keep";
import { cleanSearch, type PageSearch } from "../../period";
import { ApiError, api, download } from "../../session/api";
import { useHeld } from "../../session/held";
import { useQueryKey, useSession } from "../../session/session";
import { DataTable, WHOLE_ROW, type Column } from "../../shell/DataTable";
import { ErrorNotice, LoadError } from "../../shell/ErrorNotice";
import { FORM_STACK, FormField } from "../../shell/form";
import { LongText } from "../../shell/LongText";
import { loadRenderer } from "../../shell/AnswerText";
import { HeadingAction, PageHeading } from "../../shell/PageHeading";
import { When } from "../../shell/When";
import { FilterBar, fromText, useSourceFilters, useSources } from "../../sites";
import { isOne, maskedText, sentences, shortTime } from "../../words";
import { ACTIVITY_PERIODS, EXPORT_PERIODS, activitySince, exportDays, loadedText, numberText, requestState, visitorKind } from "./conversationText";
import { PAGE, type ConversationPage, type Loaded } from "./listKeeps";
import { Transcript } from "./Transcript";
import { useLiveList } from "./useLiveList";

export type { ConversationPage };

/** A deleted conversation leaves every list kept (each filter's) at once, without reading them again: Load more goes on from where each page ended. */
export function forgetConversation(client: QueryClient, key: (...parts: readonly unknown[]) => readonly unknown[], id: string): void {
  client.setQueriesData<Loaded>({ queryKey: key("conversations") }, (data) =>
    data?.pages ? { ...data, pages: data.pages.map((p) => ({ ...p, items: p.items.filter((c) => c.id !== id) })) } : data,
  );
}

/** The filters the server applies, by the API's names for them. */
function listQuery(f: { site: string; assistant: string; q: string }, cursor: string | null, limit = PAGE): string {
  const p = new URLSearchParams({ limit: String(limit) });
  if (f.site) p.set("widgetId", f.site);
  if (f.assistant) p.set("assistantId", f.assistant);
  if (f.q) p.set("q", f.q);
  if (cursor) p.set("cursor", cursor);
  return p.toString();
}

export function ConversationsPage() {
  const { t, lang } = useI18n();
  const f = React.useMemo(() => formats(lang), [lang]);
  const { can } = useSession();
  const key = useQueryKey();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const search = useSearch({ strict: false }) as PageSearch;
  const { site = "", assistant = "", q = "" } = search;
  const filters = React.useMemo(() => ({ site, assistant, q }), [site, assistant, q]);
  const sources = useSources();
  const [days, setDays] = React.useState(0);
  const [reading, setReading] = React.useState<AdminConversation | null>(null);
  const [deleting, setDeleting] = React.useState<AdminConversation | null>(null);
  React.useEffect(() => void loadRenderer(), []);
  // What the last delete did, said under the filters (and to screen readers) until the list is filtered again.
  const [deleted, setDeleted] = React.useState(false);
  React.useEffect(() => setDeleted(false), [filters.site, filters.assistant, filters.q, days]);

  // Other filters keep the list shown until their own arrive, so the page does not jump while the person types.
  const lastShown = useLastShown();
  const list = useInfiniteQuery({
    queryKey: key("conversations", filters),
    queryFn: ({ pageParam, signal }) => api<ConversationPage>(`/v1/admin/conversations?${listQuery(filters, pageParam)}`, { signal }),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
    placeholderData: lastShown,
  });

  // What comes in, changes and goes shows by itself, and the list stays as the person left it.
  const rowsAt = React.useRef<HTMLDivElement>(null);
  const live = useLiveList({
    filters,
    data: list.data,
    on: standingOf(list),
    askedAt: list.data ? list.dataUpdatedAt : list.errorUpdatedAt,
    read: (cursor, limit, signal) => api<ConversationPage>(`/v1/admin/conversations?${listQuery(filters, cursor, limit ?? undefined)}`, { signal }),
    box: rowsAt,
  });
  const n = live.waiting?.n ?? 0;
  const comeIn = !n ? null : isOne(lang, n) && !live.waiting?.more ? t("{0} new conversation", f.num(n)) : t("{0} new conversations", `${f.num(n)}${live.waiting?.more ? "+" : ""}`);

  const go = (change: PageSearch, replace = false) =>
    void navigate({ to: "/$pageId", params: { pageId: "conversations" }, search: (prev: PageSearch) => cleanSearch({ ...prev, ...change }), replace });

  // The rows say each conversation's site by name: drawn with the names, no column changes its width afterwards.
  const naming = useHeld(sources.loading, list.isSuccess);

  const loaded = React.useMemo(() => list.data?.pages.flatMap((p) => p.items) ?? [], [list.data]);
  // Every conversation loaded was deleted while there are more: the next ones are read at once.
  const { hasNextPage, isFetchingNextPage, isFetchNextPageError, isPlaceholderData, fetchNextPage } = list;
  const goesOn = !loaded.length && hasNextPage;
  React.useEffect(() => {
    if (goesOn && !isFetchingNextPage && !isFetchNextPageError && !isPlaceholderData) void fetchNextPage();
  }, [goesOn, isFetchingNextPage, isFetchNextPageError, isPlaceholderData, fetchNextPage]);
  /** Every filter and the search, as the panel's button and the line's both say. */
  const clear = () => {
    setDays(0);
    go({ site: undefined, assistant: undefined, q: undefined });
  };
  const since = activitySince(days);
  const shown = since ? loaded.filter((c) => Date.parse(c.updatedAt) >= since) : loaded;
  const filtered = Boolean(filters.site || filters.assistant || filters.q);
  const sourceFilters = useSourceFilters(sources, filters.site, filters.assistant, go);
  const toolbar = [
    ...sourceFilters,
    { key: "days", label: t("Last activity"), value: String(days), options: ACTIVITY_PERIODS.map(([d, label]) => [String(d), t(label)] as const), onChange: (d: string) => setDays(Number(d)) },
  ];

  const forget = (id: string) => {
    forgetConversation(queryClient, key, id);
    live.forget(id);
  };

  const columns: Column<AdminConversation>[] = [
    {
      head: t("Conversation"),
      cell: (c) => (
        <div className="flex min-w-0 flex-col gap-1">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <Button wrap type="button" variant="name" size="inline" className={`max-w-full text-left ${WHOLE_ROW}`} title={c.title ? maskedText(t, c.title).slice(0, 500) : undefined} onClick={() => setReading(c)}>
              {/* A visitor's words: cut to its lines, whole on hover; a long one (an address) breaks anywhere, so it
                  never sets the table's width. On a phone a row is three lines at most: the title, the site, and when
                  with how a request for a person stands; a line cut ends where the room does, not at its last whole
                  word, so titles that start alike differ as far as they can. */}
              <span dir="auto" className="line-clamp-2 wrap-anywhere @max-lg/rows:line-clamp-1 @max-lg/rows:break-all">
                {c.title ? <LongText>{maskedText(t, c.title)}</LongText> : t("(untitled)")}
              </span>
            </Button>
            {c.requestNumber ? <span className="text-sm text-muted-foreground @max-lg/rows:hidden">{numberText(t, c)}</span> : null}
            <RequestBadge conversation={c} className="@max-lg/rows:hidden" />
          </div>
          {/* Who wrote, when it says something: an anonymous visitor's number is in the conversation. */}
          {visitorKind(t, c) ? (
            <p className="truncate text-sm text-muted-foreground @max-lg/rows:hidden" dir="ltr" title={c.subjectId}>
              {visitorKind(t, c)} · {c.subjectId}
            </p>
          ) : null}
        </div>
      ),
    },
    {
      head: t("Site"),
      stack: true,
      wide: true,
      glance: (c) => (
        <>
          <span className="sr-only">{t("Site")}: </span>
          <span dir="auto" className="line-clamp-1 break-all">
            {sources.siteName.get(c.widgetId) || fromText(sources, c) || "—"}
          </span>
        </>
      ),
      cell: (c) => <span dir="auto">{fromText(sources, c) || "—"}</span>,
    },
    { head: t("Messages"), numeric: true, wide: true, cell: (c) => f.num(c.messageCount) },
    {
      head: t("Last activity"),
      wide: true,
      // A long state (who handles it) gives way to the time, on one line.
      glance: (c) => (
        <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <RequestBadge conversation={c} className="max-w-fit min-w-0 grow basis-36" />
          <span className="sr-only">{t("Last activity")}: </span>
          {shortTime(lang, c.updatedAt)}
        </span>
      ),
      cell: (c) => <When at={c.updatedAt} />,
    },
    // One action in sight, the title, which opens the conversation; the rest in a menu, Delete last and apart, so a
    // conversation is not deleted by a click meant for it (as the Knowledge page's sources).
    ...(can("conversations:delete")
      ? [
          {
            head: t("Actions"),
            corner: true,
            cell: (c: AdminConversation) => (
              <RowMenu
                label={t("More actions for {0}", c.title ? maskedText(t, c.title) : t("(untitled)"))}
                actions={[
                  { id: "open", action: "open", name: t("Open"), onSelect: () => setReading(c) },
                  { id: "delete", action: "delete", name: t("Delete"), danger: true, onSelect: () => setDeleting(c) },
                ]}
              />
            ),
          },
        ]
      : []),
  ];

  return (
    <>
      <PageHeading
        title={t("Conversations")}
        description={t("What visitors and your assistants said, with the details of each answer.")}
        aside={can("conversations:export") ? <ExportDialog listed={days} /> : null}
      />
      <div className="flex flex-col gap-4">
        {/* The search takes the first row on a tablet, the filters sharing the second; the period alone (one site, one
            assistant) stays beside it, as GitHub's and Linear's single filter. Wide, all in one row, the search up to
            48rem. Under them, what is shown and «Clear filters» while any is on, as GitHub's issue list says it. */}
        <FilterBar
          lead={<SearchField value={filters.q} onSearch={(q) => go({ q }, true)} own={sourceFilters.length > 0 || sources.loading} />}
          filters={toolbar}
          loading={sources.loading}
          clear={clear}
        >
          {/* Its own line under the filters; with nothing to say and no filter on, it takes no room. On a touch screen
              «Clear filters» answers a finger over --target-touch at the same look, so the line keeps a step clear of the
              fields above it (the toolbar's rows are 1rem apart on a phone; a little more on a tablet). */}
          {(covered) => (
            <div className="hidden basis-full flex-wrap items-center gap-x-3 gap-y-1 has-[>:not(:empty)]:flex @lg/filters:pointer-coarse:mt-2">
              <p className="flex items-center gap-2 text-sm text-muted-foreground empty:hidden" role="status">
                {list.isPlaceholderData ? (
                  <>
                    <Spinner aria-hidden="true" />
                    {t("Loading…")}
                  </>
                ) : (
                  sentences(
                    lang,
                    deleted && t("Conversation deleted."),
                    // How many of those loaded are in the period; none loaded: the list's own words say it, not «0 of 0».
                    Boolean(days && loaded.length) && loadedText({ t, lang }, f, shown.length, loaded.length, list.hasNextPage),
                  ) || null
                )}
              </p>
              {filtered || days ? (
                <Button
                  type="button"
                  variant="link"
                  size="inline"
                  // On a touch screen as tall as a finger's target, the negative margins giving the line its height
                  // back: the text stays where it was, in line with what is shown.
                  className="pointer-coarse:-my-3 pointer-coarse:min-h-(--target-touch)"
                  // Behind the open panel, which has its own.
                  inert={covered}
                  onClick={clear}
                >
                  {t("Clear filters")}
                </Button>
              ) : null}
            </div>
          )}
        </FilterBar>

        {list.isPending || naming || (goesOn && !isFetchNextPageError) ? (
          <div className="flex flex-col gap-3" role="status" aria-label={t("Loading")}>
            {[0, 1, 2, 3].map((i) => (
              <Skeleton key={i} className="h-14 w-full" />
            ))}
          </div>
        ) : list.isError && !list.data ? (
          <LoadError title={t("The conversations could not be loaded")} error={list.error} retry={() => void list.refetch()} />
        ) : (
          <>
            {shown.length ? (
              <div ref={rowsAt} className="relative">
                {/* New ones wait above while somebody is at the rows: over them, taking no room, in sight further down too
                    (under the phone's bar). */}
                <div className="sticky top-18 z-10 flex h-0 justify-center side-menu:top-4" role="status">
                  {comeIn ? (
                    <span className="-mt-3.5 h-fit rounded-md shadow-md">
                      <Button type="button" variant="flat" size="sm" onClick={live.bringIn}>
                        <ArrowUp aria-hidden="true" />
                        {comeIn}
                      </Button>
                    </span>
                  ) : null}
                </div>
                <DataTable label={t("Conversations")} rows={shown} rowKey={(c) => c.id} columns={columns} titles />
              </div>
            ) : goesOn ? null : (
              <Empty variant="outline">
                <EmptyHeader>
                  <EmptyMedia variant="icon">
                    <MessagesSquare aria-hidden="true" />
                  </EmptyMedia>
                  <EmptyDescription>{loaded.length || filtered ? t("No conversation matches.") : t("No conversations yet.")}</EmptyDescription>
                </EmptyHeader>
              </Empty>
            )}
            {list.isFetchNextPageError ? <ErrorNotice error={list.error} retry={() => void list.fetchNextPage()} /> : null}
            {list.hasNextPage ? (
              <div>
                <Button type="button" variant="outline" disabled={list.isFetchingNextPage} onClick={() => void list.fetchNextPage()}>
                  {list.isFetchingNextPage ? <Spinner aria-hidden="true" /> : null}
                  {t("Load more")}
                </Button>
              </div>
            ) : null}
          </>
        )}
      </div>
      {reading ? <Transcript conversation={reading} sources={sources} onClose={() => setReading(null)} onChanged={live.changed} /> : null}
      {deleting ? (
        <DeleteDialog
          conversation={deleting}
          onClose={() => setDeleting(null)}
          onDeleted={() => {
            forget(deleting.id);
            setDeleting(null);
            setDeleted(true);
          }}
        />
      ) : null}
    </>
  );
}

/** A request for a person beside the title: how it stands. A long name of who handles it is cut, whole on hover. */
function RequestBadge({ conversation, className }: { conversation: AdminConversation; className?: string }) {
  const { t } = useI18n();
  const request = requestState(t, conversation);
  if (!request) return null;
  return (
    <Badge variant={request.tone} className={cn("max-w-full", className)} title={request.text}>
      <span dir="auto" className="truncate">
        {request.text}
      </span>
    </Badge>
  );
}

/**
 * Words in titles and visitors: sent once typing pauses (half a second) or on Enter, as the classic console. `own`: on
 * a tablet the field has the toolbar's first row to itself, the filters sharing the second.
 */
function SearchField({ value, onSearch, own }: { value: string; onSearch: (q: string) => void; own: boolean }) {
  const { t } = useI18n();
  const [text, setText] = React.useState(value);
  const typed = React.useRef(text);
  typed.current = text;
  const timer = React.useRef<ReturnType<typeof setTimeout>>(undefined);
  // The address changed elsewhere (Back, Clear filters): the field shows it, unless it is what is being typed.
  React.useEffect(() => {
    if (value !== typed.current.trim()) setText(value);
  }, [value]);
  React.useEffect(() => () => clearTimeout(timer.current), []);
  const send = (q: string) => {
    clearTimeout(timer.current);
    if (q.trim() !== value) onSearch(q.trim());
  };
  return (
    // At least 10rem, so the filter button with its count stays beside it on a phone with a large text (a 14rem basis
    // put the button on a row of its own); it takes the room left, which keeps its placeholder whole, up to 48rem.
    <InputGroup icon={<Search />} className={`min-w-0 grow-8 basis-40 ${own ? "@lg/filters:basis-full @4xl/filters:max-w-3xl @4xl/filters:basis-40" : "@4xl/filters:max-w-3xl"}`}>
      <Input
        type="search"
        value={text}
        aria-label={t("Search titles and visitors")}
        placeholder={t("Title or visitor")}
        maxLength={200}
        onChange={(e) => {
          const q = e.target.value;
          setText(q);
          clearTimeout(timer.current);
          timer.current = setTimeout(() => send(q), 500);
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter") send(text);
        }}
      />
    </InputGroup>
  );
}

/** Asks before a conversation is deleted for good; a refusal is said in the dialog, which stays. */
function DeleteDialog({ conversation, onClose, onDeleted }: { conversation: AdminConversation; onClose: () => void; onDeleted: () => void }) {
  const { t } = useI18n();
  const [busy, setBusy] = React.useState(false);
  const [failed, setFailed] = React.useState<unknown>(null);
  const remove = async () => {
    setBusy(true);
    setFailed(null);
    try {
      await api(`/v1/admin/conversations/${encodeURIComponent(conversation.id)}`, { method: "DELETE" });
      onDeleted();
    } catch (err) {
      // Deleted meanwhile (another tab, a colleague): it is gone, as asked.
      if (err instanceof ApiError && err.status === 404) onDeleted();
      else setFailed(err);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog open onOpenChange={(open) => (open || busy ? undefined : onClose())}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("Delete this conversation permanently?")}</DialogTitle>
          <DialogDescription dir="auto">{conversation.title ? <LongText>{maskedText(t, conversation.title)}</LongText> : t("(untitled)")}</DialogDescription>
        </DialogHeader>
        {failed ? (
          <div ref={intoView}>
            <ErrorNotice error={failed} />
          </div>
        ) : null}
        <DialogFooter>
          <DialogClose asChild>
            <Button variant="outline" disabled={busy}>
              {t("Cancel")}
            </Button>
          </DialogClose>
          <Button variant="destructive" disabled={busy} onClick={() => void remove()}>
            {busy ? <Spinner aria-hidden="true" /> : <Trash2 aria-hidden="true" />}
            {t("Delete")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

const FORMATS = [
  ["csv", "CSV", msg("One row per message, for a spreadsheet.")],
  ["ndjson", "NDJSON", msg("One JSON object per line, with every message: for developers and data requests.")],
] as const;

/**
 * The conversations of a period, every message: one row per message (CSV, made by the server), or one JSON object per
 * conversation. The period starts as the list's (`listed`, in days; see exportDays) each time the window opens; the
 * site, the assistant and the search are not followed (the API has no such filters), which the window says.
 */
export function ExportDialog({ listed }: { listed: number }) {
  const { t, lang } = useI18n();
  const [open, setOpen] = React.useState(false);
  const [days, setDays] = React.useState(() => exportDays(listed));
  const [format, setFormat] = React.useState<"csv" | "ndjson">("csv");
  const [busy, setBusy] = React.useState(false);
  const [failed, setFailed] = React.useState<unknown>(null);
  const id = React.useId();

  const save = async () => {
    setBusy(true);
    setFailed(null);
    try {
      const query = new URLSearchParams({ days: String(days), ...(format === "csv" ? { format: "csv", ...(csvSemicolon(lang) ? { separator: "semicolon" } : {}) } : {}) });
      await download(`/v1/admin/conversations/export?${query}`, `conversations.${format}`);
      setOpen(false);
    } catch (err) {
      // Stopped because the person changed: nothing failed for them to read.
      if ((err as Error).name !== "AbortError") setFailed(err);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (busy) return;
        setOpen(next);
        if (next) {
          setFailed(null);
          setDays(exportDays(listed));
        }
      }}
    >
      <DialogTrigger asChild>
        <HeadingAction icon={Download} name={t("Export")} />
      </DialogTrigger>
      <DialogContent size="reader">
        <DialogHeader>
          <DialogTitle>{t("Export")}</DialogTitle>
          <DialogDescription>{t("The file has every site and assistant you can see, even when the list is filtered by site, assistant or search.")}</DialogDescription>
        </DialogHeader>
        <div className={FORM_STACK}>
          <FormField id={`${id}-period`} label={t("Period")} hint={t("Conversations with activity in this period, with every message.")}>
            {(p) => (
              <NativeSelect {...p} value={String(days)} onChange={(e) => setDays(Number(e.target.value))} className="w-full">
                {EXPORT_PERIODS.map((d) => (
                  <NativeSelectOption key={d} value={String(d)}>
                    {d === 1 ? t("Last 24 hours") : t("Last {0} days", d)}
                  </NativeSelectOption>
                ))}
              </NativeSelect>
            )}
          </FormField>
          <FieldSet>
            <FieldLegend variant="label">{t("Format")}</FieldLegend>
            <RadioGroup value={format} onValueChange={(v) => setFormat(v as "csv" | "ndjson")}>
              {FORMATS.map(([value, label, about]) => (
                <div key={value} className="touch-option flex items-start gap-2">
                  <RadioGroupItem id={`${id}-${value}`} value={value} aria-describedby={`${id}-${value}-about`} className="mt-0.5" />
                  <div className="flex flex-col gap-0.5">
                    <Label htmlFor={`${id}-${value}`} variant="option">
                      {label}
                    </Label>
                    <FieldDescription id={`${id}-${value}-about`}>{t(about)}</FieldDescription>
                  </div>
                </div>
              ))}
            </RadioGroup>
          </FieldSet>
        </div>
        {failed ? (
          <div ref={intoView}>
            <ErrorNotice title={t("The file could not be downloaded")} error={failed} />
          </div>
        ) : null}
        <DialogFooter>
          <DialogClose asChild>
            <Button variant="outline" disabled={busy}>
              {t("Cancel")}
            </Button>
          </DialogClose>
          <Button onClick={() => void save()} disabled={busy}>
            {busy ? <Spinner aria-hidden="true" /> : <Download aria-hidden="true" />}
            {t("Download")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
