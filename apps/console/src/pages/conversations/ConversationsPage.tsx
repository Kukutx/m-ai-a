/**
 * Conversations, as the classic console's (views/conversations.js): the list with its filters (words, site and
 * assistant in the address, so a filtered list can be shared and reloaded; the last activity among what is loaded),
 * each conversation's messages with the details of every answer (Transcript), the export of the last 30 days, and
 * deleting a conversation. An assistant's reply in the transcript has "Correct this answer", which saves the right
 * answer as a verified answer (VerifyAnswerDialog, design §9.2), with exactly the classic console's rules (correction).
 */
import * as React from "react";
import { keepPreviousData, useInfiniteQuery, useQueryClient, type InfiniteData, type QueryClient } from "@tanstack/react-query";
import { useNavigate, useSearch } from "@tanstack/react-router";
import type { AdminConversation } from "@m-ai-a/protocol";
import { Badge } from "@m-ai-a/ui/components/badge";
import { Button } from "@m-ai-a/ui/components/button";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@m-ai-a/ui/components/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@m-ai-a/ui/components/dropdown-menu";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia } from "@m-ai-a/ui/components/empty";
import { FieldDescription, FieldGroup, FieldLegend, FieldSet } from "@m-ai-a/ui/components/field";
import { Input } from "@m-ai-a/ui/components/input";
import { InputGroup } from "@m-ai-a/ui/components/input-group";
import { Label } from "@m-ai-a/ui/components/label";
import { NativeSelect, NativeSelectOption } from "@m-ai-a/ui/components/native-select";
import { RadioGroup, RadioGroupItem } from "@m-ai-a/ui/components/radio-group";
import { Skeleton } from "@m-ai-a/ui/components/skeleton";
import { Spinner } from "@m-ai-a/ui/components/spinner";
import { msg, useI18n } from "@m-ai-a/ui/i18n";
import { Download, Ellipsis, ListFilter, MessagesSquare, Search, Trash2, X } from "lucide-react";
import { csvSemicolon, formats } from "../../format";
import { cleanSearch, type PageSearch } from "../../period";
import { ApiError, api, download } from "../../session/api";
import { useQueryKey, useSession } from "../../session/session";
import { DataTable, type Column } from "../../shell/DataTable";
import { ErrorNotice, LoadError } from "../../shell/ErrorNotice";
import { IconTip, TOUCH_ICON } from "../../shell/IconTip";
import { PageHeading } from "../../shell/PageHeading";
import { FilterField, SourceFilters, fromText, useSources } from "../../sites";
import { dateTime, maskedText, sentences } from "../../words";
import { ACTIVITY_PERIODS, SUBJECT_KINDS, activitySince, endedText, loadedText } from "./conversationText";
import { Transcript } from "./Transcript";

export interface ConversationPage {
  items: AdminConversation[];
  nextCursor: string | null;
}

type Loaded = InfiniteData<ConversationPage, string | null>;

/**
 * A list without a deleted conversation. The server reads the next page on from its cursor, the last conversation of
 * the page before, which must still exist: a page that ended on the deleted one goes on from the last conversation
 * still above it. With none left above it, the cursor stays, and the list is read again (forgetConversation).
 */
export function withoutConversation(data: Loaded, id: string): Loaded {
  let above: string | null = null;
  const pages = data.pages.map((p) => {
    const items = p.items.filter((c) => c.id !== id);
    above = items.at(-1)?.id ?? above;
    return p.nextCursor === id && above !== null ? { ...p, items, nextCursor: above } : { ...p, items };
  });
  const pageParams = data.pageParams.map((at, i) => (i > 0 && at === id ? pages[i - 1]!.nextCursor : at));
  return { pages, pageParams };
}

/**
 * A deleted conversation leaves every list kept (each filter's) at once, without reading every page again; a list
 * that could only go on from it is read again.
 */
export function forgetConversation(client: QueryClient, key: (...parts: readonly unknown[]) => readonly unknown[], id: string): void {
  client.setQueriesData<Loaded>({ queryKey: key("conversations") }, (data) => (data?.pages ? withoutConversation(data, id) : data));
  void client.invalidateQueries({ queryKey: key("conversations"), predicate: (q) => Boolean((q.state.data as Loaded | undefined)?.pages?.some((p) => p.nextCursor === id)) });
}

/** The filters the server applies, by the API's names for them. */
function listQuery(f: { site: string; assistant: string; q: string }, cursor: string | null): string {
  const p = new URLSearchParams({ limit: "50" });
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
  const filters = { site: search.site ?? "", assistant: search.assistant ?? "", q: search.q ?? "" };
  const sources = useSources();
  const [days, setDays] = React.useState(0);
  // The filters folded under «Filters» on a narrow page: open or not.
  const [folded, setFolded] = React.useState(false);
  const id = React.useId();
  const [reading, setReading] = React.useState<AdminConversation | null>(null);
  const [deleting, setDeleting] = React.useState<AdminConversation | null>(null);
  // What the last delete did, said under the filters (and to screen readers) until the list is filtered again.
  const [deleted, setDeleted] = React.useState(false);
  React.useEffect(() => setDeleted(false), [filters.site, filters.assistant, filters.q, days]);

  // Other filters keep the list shown until their own arrive, so the page does not jump while the person types.
  const list = useInfiniteQuery({
    queryKey: key("conversations", filters),
    queryFn: ({ pageParam, signal }) => api<ConversationPage>(`/v1/admin/conversations?${listQuery(filters, pageParam)}`, { signal }),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
    placeholderData: keepPreviousData,
  });

  const go = (change: PageSearch, replace = false) =>
    void navigate({ to: "/$pageId", params: { pageId: "conversations" }, search: (prev: PageSearch) => cleanSearch({ ...prev, ...change }), replace });

  const loaded = React.useMemo(() => list.data?.pages.flatMap((p) => p.items) ?? [], [list.data]);
  const since = activitySince(days);
  const shown = since ? loaded.filter((c) => Date.parse(c.updatedAt) >= since) : loaded;
  const filtered = Boolean(filters.site || filters.assistant || filters.q);
  // How many of the folded filters are on (the search is in sight).
  const on = [filters.site, filters.assistant, days].filter(Boolean).length;
  // More than the period to filter by (a second site or assistant, or not known yet): they share a row of their own at
  // middle width. The period alone keeps its own width beside the search, as GitHub's and Linear's single filter.
  const shared = sources.loading || sources.widgets.length > 1 || sources.assistants.length > 1;
  const filterButton = React.useRef<HTMLButtonElement>(null);
  // The filters on, said under the search on a phone while folded: each a chip that takes it off (Material's input
  // chips, GitHub's and Gmail's on a phone); the button gets the focus the removed chip had.
  const period = ACTIVITY_PERIODS.find(([d]) => d === days);
  const chips = [
    filters.site && { key: "site", text: `${t("Site")}: ${sources.siteName.get(filters.site) ?? filters.site}`, off: () => go({ site: undefined }) },
    filters.assistant && {
      key: "assistant",
      text: `${t("Assistant")}: ${sources.assistantName.get(filters.assistant) ?? filters.assistant}`,
      off: () => go({ assistant: undefined }),
    },
    days && period && { key: "days", text: t(period[1]), off: () => setDays(0) },
  ].filter((c): c is { key: string; text: string; off: () => void } => Boolean(c));

  const forget = (id: string) => forgetConversation(queryClient, key, id);

  const columns: Column<AdminConversation>[] = [
    {
      head: t("Conversation"),
      cell: (c) => (
        <div className="flex min-w-0 flex-col gap-1">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <Button wrap type="button" variant="link" size="inline" className="max-w-full text-left" onClick={() => setReading(c)}>
              {/* A visitor's words: a long one (an address) breaks anywhere, so it never sets the table's width. */}
              <span dir="auto" className="line-clamp-2 wrap-anywhere">
                {c.title ? maskedText(t, c.title) : t("(untitled)")}
              </span>
            </Button>
            {c.handoffRequestedAt ? <Badge variant={c.handoffEnded === "cancelled" ? "neutral" : "warning"}>{endedText(t, c) ?? t("Handoff requested")}</Badge> : null}
          </div>
          <p className="truncate text-sm text-muted-foreground" dir="ltr" title={c.subjectId}>
            {SUBJECT_KINDS[c.subjectKind] ? t(SUBJECT_KINDS[c.subjectKind]!) : c.subjectKind} · <span className="font-mono">{c.subjectId}</span>
          </p>
        </div>
      ),
    },
    { head: t("Site"), stack: true, cell: (c) => <span dir="auto">{fromText(sources, c) || "—"}</span> },
    { head: t("Messages"), numeric: true, cell: (c) => f.num(c.messageCount) },
    { head: t("Last activity"), cell: (c) => <span className="whitespace-nowrap">{dateTime(lang, c.updatedAt)}</span> },
    // One action in sight, the title, which opens the conversation; the rest in a menu, Delete last and apart, so a
    // conversation is not deleted by a click meant for it (as the Knowledge page's sources).
    ...(can("conversations:delete")
      ? [
          {
            head: t("Actions"),
            corner: true,
            cell: (c: AdminConversation) => {
              const more = t("More actions for {0}", c.title ? maskedText(t, c.title) : t("(untitled)"));
              return (
                <DropdownMenu>
                  <IconTip name={more}>
                    <DropdownMenuTrigger asChild>
                      <Button type="button" variant="ghost" size="icon-sm" aria-label={more} className={TOUCH_ICON}>
                        <Ellipsis aria-hidden="true" />
                      </Button>
                    </DropdownMenuTrigger>
                  </IconTip>
                  <DropdownMenuContent align="end">
                    <DropdownMenuItem onSelect={() => setReading(c)}>{t("Open")}</DropdownMenuItem>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem variant="destructive" onSelect={() => setDeleting(c)}>
                      {t("Delete")}
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              );
            },
          },
        ]
      : []),
  ];

  return (
    <>
      <PageHeading
        title={t("Conversations")}
        description={t("What visitors and your assistants said, with the details of each answer.")}
        actions={can("conversations:export") ? <ExportDialog /> : null}
      />
      <div className="flex flex-col gap-4">
        {/* By the page's own width (a container query, so the side menu and the text size count). Narrow (a phone):
            the search, and beside it a filter button with how many are on, which folds out the site, the assistant and
            the period, each with its name (GitHub's and Gmail's on a phone; the classic console's «Filters (n)»),
            a step further from the search than from each other, so a name reads with its own field; folded, the
            filters on are chips under the search. Middle (a tablet): the search across the first row, the filters
            sharing the second in equal parts, so both rows end at the same edge; the period alone stays beside the
            search. Wide: all in one row, the search taking the room left (GitHub's issue list). Under them, what is
            shown and «Clear filters» while any is on, as GitHub's issue list says it above the list. */}
        <div className="@container/filters flex flex-wrap items-center gap-x-3 gap-y-4 @lg/filters:gap-y-2">
          <SearchField value={filters.q} onSearch={(q) => go({ q }, true)} />
          <Button
            ref={filterButton}
            type="button"
            // Open, it is on the accent tone (the outline button's open state: a selected icon button in Material 3).
            variant="outline"
            size={on ? "default" : "icon"}
            className={`${on ? "h-9" : "size-9"} @lg/filters:hidden`}
            aria-label={on ? t("Filters ({0})", f.num(on)) : t("Filters")}
            aria-expanded={folded}
            aria-controls={`${id}-filters`}
            onClick={() => setFolded((open) => !open)}
          >
            <ListFilter aria-hidden="true" />
            {/* How many are on, beside the icon and inside the button (GitHub's «Filters 2»): information, not an alarm. */}
            {on ? (
              <Badge variant="tally" aria-hidden="true">
                {f.num(on)}
              </Badge>
            ) : null}
          </Button>
          {!folded && chips.length ? (
            <ul aria-label={t("Filters on")} className="flex basis-full flex-wrap gap-2 @lg/filters:hidden">
              {chips.map((c) => (
                <li key={c.key} className="max-w-full">
                  <Button
                    type="button"
                    variant="field"
                    size="sm"
                    className="max-w-full"
                    aria-label={t("Remove the filter «{0}»", c.text)}
                    onClick={() => {
                      c.off();
                      filterButton.current?.focus();
                    }}
                  >
                    <span dir="auto" className="min-w-0 truncate">
                      {c.text}
                    </span>
                    <X aria-hidden="true" />
                  </Button>
                </li>
              ))}
            </ul>
          ) : null}
          <div
            id={`${id}-filters`}
            className={`${folded ? "flex" : "hidden"} w-full flex-col gap-3 @lg/filters:flex @lg/filters:flex-row @lg/filters:flex-wrap @lg/filters:items-center @lg/filters:gap-x-3 @lg/filters:gap-y-2 ${shared ? "@4xl/filters:w-auto" : "@lg/filters:w-auto"}`}
          >
            <SourceFilters sources={sources} site={filters.site} assistant={filters.assistant} onChange={(change) => go(change)} folds />
            <FilterField label={t("Last activity")}>
              {(field) => (
                <NativeSelect
                  id={field}
                  value={String(days)}
                  onChange={(e) => setDays(Number(e.target.value))}
                  className={
                    shared
                      ? "w-full @lg/filters:w-auto @lg/filters:min-w-40 @lg/filters:basis-0 @lg/filters:grow @4xl/filters:max-w-56 @4xl/filters:basis-auto @4xl/filters:grow-0"
                      : "w-full @lg/filters:w-auto @lg/filters:max-w-56"
                  }
                >
                  {ACTIVITY_PERIODS.map(([d, label]) => (
                    <NativeSelectOption key={d} value={String(d)}>
                      {t(label)}
                    </NativeSelectOption>
                  ))}
                </NativeSelect>
              )}
            </FilterField>
          </div>
          {/* Its own line under the filters; with nothing to say and no filter on, it takes no room. On a touch screen
              «Clear filters» answers a finger in a 2.75rem band at the same look, so the line keeps a step clear of the
              fields above it (the toolbar's rows are 1rem apart on a phone; a little more on a tablet). */}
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
                  Boolean(days && list.data) && loadedText({ t, lang }, f, shown.length, loaded.length),
                  Boolean(days && list.data) && list.hasNextPage && t("Use Load more to search older ones."),
                ) || null
              )}
            </p>
            {filtered || days ? (
              <Button
                type="button"
                variant="link"
                size="inline"
                // On a touch screen 2.75rem tall (a finger's target), the negative margins giving the line its height
                // back: the text stays where it was, in line with what is shown.
                className="pointer-coarse:-my-3 pointer-coarse:min-h-(--target-touch)"
                onClick={() => {
                  setDays(0);
                  go({ site: undefined, assistant: undefined, q: undefined });
                }}
              >
                {t("Clear filters")}
              </Button>
            ) : null}
          </div>
        </div>

        {list.isPending ? (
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
              <DataTable label={t("Conversations")} rows={shown} rowKey={(c) => c.id} columns={columns} wide fill />
            ) : (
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
      {reading ? <Transcript conversation={reading} sources={sources} onClose={() => setReading(null)} /> : null}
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

/** Words in titles and visitors: sent once typing pauses (half a second) or on Enter, as the classic console. */
function SearchField({ value, onSearch }: { value: string; onSearch: (q: string) => void }) {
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
    // put the button on a row of its own); it takes the room left, which keeps its placeholder whole.
    <InputGroup icon={<Search />} className="min-w-0 grow basis-40">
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
          <DialogDescription dir="auto">{conversation.title ? maskedText(t, conversation.title) : t("(untitled)")}</DialogDescription>
        </DialogHeader>
        {failed ? <ErrorNotice error={failed} /> : null}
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

/** The last 30 days, every message: one row per message (CSV, made by the server), or one JSON object per conversation. */
function ExportDialog() {
  const { t, lang } = useI18n();
  const [open, setOpen] = React.useState(false);
  const [format, setFormat] = React.useState<"csv" | "ndjson">("csv");
  const [busy, setBusy] = React.useState(false);
  const [failed, setFailed] = React.useState<unknown>(null);
  const id = React.useId();

  const save = async () => {
    setBusy(true);
    setFailed(null);
    try {
      const query = new URLSearchParams({ days: "30", ...(format === "csv" ? { format: "csv", ...(csvSemicolon(lang) ? { separator: "semicolon" } : {}) } : {}) });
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
        if (next) setFailed(null);
      }}
    >
      <DialogTrigger asChild>
        <Button variant="outline">
          <Download aria-hidden="true" />
          {t("Export")}
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("Export")}</DialogTitle>
          <DialogDescription>{t("Download the conversations of the last 30 days, with every message.")}</DialogDescription>
        </DialogHeader>
        <FieldGroup>
          <FieldSet>
            <FieldLegend variant="label">{t("Format")}</FieldLegend>
            <RadioGroup value={format} onValueChange={(v) => setFormat(v as "csv" | "ndjson")}>
              {FORMATS.map(([value, label, about]) => (
                <div key={value} className="flex items-start gap-2">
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
        </FieldGroup>
        {failed ? <ErrorNotice title={t("The file could not be downloaded")} error={failed} /> : null}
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
