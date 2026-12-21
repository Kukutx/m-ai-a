/**
 * Pieces the Actions, MCP servers and Playbooks pages share: which assistants use an item, a search over a list with
 * its count said to screen readers, a list drawn as a table on computers and a card per item on phones, an item read
 * again before its window opens (a save or a removal made meanwhile shows), and the question before a removal.
 */
import * as React from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { Assistant } from "@m-ai-a/protocol";
import { Button } from "@m-ai-a/ui/components/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@m-ai-a/ui/components/dialog";
import { Input } from "@m-ai-a/ui/components/input";
import { InputGroup } from "@m-ai-a/ui/components/input-group";
import { Spinner } from "@m-ai-a/ui/components/spinner";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@m-ai-a/ui/components/table";
import { useI18n } from "@m-ai-a/ui/i18n";
import { Search } from "lucide-react";
import { ApiError, api } from "../../session/api";
import { useQueryKey } from "../../session/session";
import { ErrorNotice } from "../../shell/ErrorNotice";
import { listOf } from "../../words";

/** The list of assistants each page reads to say which ones use an item. */
export type UsedKind = "actionIds" | "mcpServerIds" | "playbookIds";

/** The names of the assistants that use an item; null while they are read or when they cannot be. */
export function useUsedBy(kind: UsedKind): (id: string) => string[] | null {
  const key = useQueryKey();
  const assistants = useQuery({ queryKey: key("assistants"), queryFn: ({ signal }) => api<Assistant[]>("/v1/admin/assistants", { signal }) });
  const data = assistants.data;
  return React.useCallback((id: string) => (data ? data.filter((a) => (a[kind] ?? []).includes(id)).map((a) => a.name) : null), [data, kind]);
}

/** The assistants that use an item, in words: up to three names, then how many more. */
export function UsedBy({ names }: { names: string[] | null }) {
  const { t, lang } = useI18n();
  if (names === null) return <span className="text-muted-foreground">—</span>;
  if (!names.length) return <span className="text-muted-foreground">{t("None yet")}</span>;
  const shown = names.length > 3 ? [...names.slice(0, 2), t("{0} more", names.length - 2)] : names;
  return (
    <span className="break-words" dir="auto">
      {listOf(lang, shown)}
    </span>
  );
}

/** Which assistants lose an item that is removed: said in the question before it goes. */
export function UsedByLine({ names }: { names: string[] | null }) {
  const { t, lang } = useI18n();
  if (!names?.length) return null;
  return (
    <p className="text-sm break-words" dir="auto">
      {t("Used by: {0}.", listOf(lang, names))}
    </p>
  );
}

/**
 * A search over a list: the field, and how many items match, said to screen readers as it changes. Shown above the
 * list when it has items; the list itself filters with `matches`.
 */
export function ListSearch({ id, label, placeholder, value, onChange, shown, total }: { id: string; label: string; placeholder: string; value: string; onChange: (v: string) => void; shown: number; total: number }) {
  const { t } = useI18n();
  return (
    <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
      <InputGroup icon={<Search />} className="w-full sm:max-w-sm">
        <Input id={id} type="search" aria-label={label} placeholder={placeholder} maxLength={200} value={value} onChange={(e) => onChange(e.target.value)} />
      </InputGroup>
      <p role="status" className="text-sm text-muted-foreground">
        {value.trim() ? t("{0} of {1} shown", shown, total) : null}
      </p>
    </div>
  );
}

/** Nothing in the list matches the search: says so, with a way back to the whole list. */
export function NoMatch({ query, clear }: { query: string; clear: () => void }) {
  const { t } = useI18n();
  return (
    <div className="flex flex-col items-start gap-2 rounded-lg border border-dashed p-6">
      <p>{t("Nothing matches “{0}”.", query.trim())}</p>
      <Button variant="outline" size="sm" onClick={clear}>
        {t("Clear the search")}
      </Button>
    </div>
  );
}

export interface ItemColumn<T> {
  head: string;
  cell: (row: T) => React.ReactNode;
  /** The width the table gives it on a computer (a layout class). */
  width?: string;
}

/**
 * Items as a card each on phones and narrow windows (the menu takes room up to lg), a table on computers. `name` is
 * the first column, `actions` the row's buttons (last column; on a card beside the name, under it when both do not fit).
 */
export function ItemList<T>({
  label,
  rows,
  rowKey,
  nameHead,
  name,
  columns,
  actions,
}: {
  label: string;
  rows: readonly T[];
  rowKey: (row: T) => string;
  nameHead: string;
  name: (row: T) => React.ReactNode;
  columns: readonly ItemColumn<T>[];
  actions: (row: T) => React.ReactNode;
}) {
  const { t } = useI18n();
  return (
    <>
      <ul className="flex flex-col gap-3 lg:hidden" aria-label={label}>
        {rows.map((r) => (
          <li key={rowKey(r)} className="rounded-lg border bg-card p-4 text-card-foreground">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0 grow basis-48">{name(r)}</div>
              {actions(r)}
            </div>
            <dl className="mt-3 grid gap-2 text-sm">
              {columns.map((c) => (
                <div key={c.head} className="flex flex-col gap-1">
                  <dt className="text-muted-foreground">{c.head}</dt>
                  <dd className="min-w-0">{c.cell(r)}</dd>
                </div>
              ))}
            </dl>
          </li>
        ))}
      </ul>
      <div className="hidden rounded-lg border bg-card lg:block">
        <Table aria-label={label}>
          <TableHeader>
            <TableRow>
              <TableHead>{nameHead}</TableHead>
              {columns.map((c) => (
                <TableHead key={c.head}>{c.head}</TableHead>
              ))}
              <TableHead>
                <span className="sr-only">{t("Actions")}</span>
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((r) => (
              <TableRow key={rowKey(r)}>
                <TableCell className="max-w-md min-w-56">{name(r)}</TableCell>
                {columns.map((c) => (
                  <TableCell key={c.head} className={c.width}>
                    {c.cell(r)}
                  </TableCell>
                ))}
                <TableCell className="text-right">{actions(r)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
    </>
  );
}

/** Whether a call was refused because the item is not there (any more). */
export const isGone = (err: unknown): boolean => err instanceof ApiError && err.status === 404;

/**
 * Opens an item's window with the item as saved now, not as the list read it: a save made meanwhile shows in the form,
 * and an item removed meanwhile is said, with the list read again. While it is read, `reading` names the item.
 */
export function useOpenFresh<T>(listKey: string, path: (id: string) => string, goneText: (title: string) => string) {
  const key = useQueryKey();
  const queryClient = useQueryClient();
  const [reading, setReading] = React.useState<string | null>(null);
  const [notice, setNotice] = React.useState<{ text?: string; error?: unknown } | null>(null);
  const open = React.useCallback(
    async (id: string, title: string, then: (fresh: T) => void) => {
      setReading(id);
      setNotice(null);
      try {
        const fresh = await api<T>(path(id));
        then(fresh);
      } catch (err) {
        if (isGone(err)) {
          setNotice({ text: goneText(title) });
          await queryClient.invalidateQueries({ queryKey: key(listKey) });
        } else setNotice({ error: err });
      } finally {
        setReading(null);
      }
    },
    [key, listKey, path, goneText, queryClient],
  );
  return { open, reading, notice, clearNotice: () => setNotice(null) };
}

/** What `useOpenFresh` has to say (an item removed meanwhile, a read that failed), where the list starts. */
export function FreshNotice({ notice }: { notice: { text?: string; error?: unknown } | null }) {
  const ref = React.useRef<HTMLDivElement>(null);
  // The button that was pressed may be gone with its row: the notice takes the focus.
  React.useEffect(() => {
    if (notice) ref.current?.focus();
  }, [notice]);
  if (!notice) return null;
  return (
    <div ref={ref} tabIndex={-1} className="outline-none">
      {notice.error ? (
        <ErrorNotice error={notice.error} />
      ) : (
        <p role="status" className="rounded-lg border p-4">
          {notice.text}
        </p>
      )}
    </div>
  );
}

/**
 * The question before a removal: what goes and what follows, Cancel first (and focused), the removal in the
 * destructive colour. An item already removed meanwhile counts as removed.
 */
export function RemoveDialog({
  description,
  details,
  confirm,
  remove,
  listKey,
  onClose,
  onCloseAutoFocus,
}: {
  description: string;
  details?: React.ReactNode;
  confirm: string;
  remove: () => Promise<unknown>;
  listKey: string;
  onClose: () => void;
  onCloseAutoFocus: (e: Event) => void;
}) {
  const { t } = useI18n();
  const key = useQueryKey();
  const queryClient = useQueryClient();
  const mutation = useMutation({
    mutationFn: async () => {
      try {
        await remove();
      } catch (err) {
        if (!isGone(err)) throw err;
      }
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: key(listKey) });
      await queryClient.invalidateQueries({ queryKey: key("assistants") });
      onClose();
    },
  });
  return (
    <Dialog open onOpenChange={(o) => o || mutation.isPending || onClose()}>
      <DialogContent onCloseAutoFocus={onCloseAutoFocus} className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t("Please confirm")}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        {details}
        {mutation.isError ? <ErrorNotice error={mutation.error} /> : null}
        <DialogFooter>
          <Button variant="outline" onClick={onClose} autoFocus>
            {t("Cancel")}
          </Button>
          <Button variant="destructive" disabled={mutation.isPending} onClick={() => mutation.mutate()}>
            {mutation.isPending ? <Spinner aria-hidden="true" /> : null}
            {confirm}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Where a closed window gives the focus back: the control it was opened from, or the page's title when that is gone. */
export function useReturnFocus() {
  const opener = React.useRef<HTMLElement | null>(null);
  const remember = React.useCallback((from?: HTMLElement | null) => {
    opener.current = from ?? (document.activeElement as HTMLElement | null);
  }, []);
  const returnFocus = React.useCallback((e: Event) => {
    e.preventDefault();
    const el = opener.current;
    if (el?.isConnected) el.focus();
    else document.querySelector<HTMLElement>("main h1")?.focus();
  }, []);
  return { remember, returnFocus };
}
