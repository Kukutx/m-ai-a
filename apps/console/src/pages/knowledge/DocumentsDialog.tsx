/**
 * The documents of a source, 500 at a time, with a search by title, and a way to delete one (views/knowledge.js
 * documentsDialog). A source filled by hand also takes a document written here: one with the same title replaces it.
 * Named by the source, as its answers are; like them, two views, each with one place for its actions (the footer): the
 * list, and the document being written.
 */
import * as React from "react";
import { useInfiniteQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import type { KnowledgeDocument, KnowledgeSource } from "@m-ai-a/protocol";
import { Button } from "@m-ai-a/ui/components/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@m-ai-a/ui/components/dialog";
import { Input } from "@m-ai-a/ui/components/input";
import { InputGroup } from "@m-ai-a/ui/components/input-group";
import { RowAction } from "@m-ai-a/ui/components/row-actions";
import { Skeleton } from "@m-ai-a/ui/components/skeleton";
import { Spinner } from "@m-ai-a/ui/components/spinner";
import { useI18n } from "@m-ai-a/ui/i18n";
import { ExternalLink, Plus, Search } from "lucide-react";
import { formats } from "../../format";
import { intoView } from "../../inView";
import { api } from "../../session/api";
import { useQueryKey } from "../../session/session";
import { ErrorNotice, errorWords, LoadError } from "../../shell/ErrorNotice";
import { ListRow } from "../../shell/ListRow";
import { useUnsavedGuard } from "../../shell/unsaved";
import { dateTime, isOne } from "../../words";
import { FORM_STACK, FormRow } from "../../shell/form";
import { AreaField, focusRefused, labelsIn, refusedOf, TextField } from "../../shell/formFields";
import { LongText } from "../../shell/LongText";
import { useKnowledgeRights } from "./rights";

const PAGE = 500;
const FORM = "document";

export function DocumentsDialog({ source: s, onClose, onCloseAutoFocus }: { source: KnowledgeSource; onClose: () => void; onCloseAutoFocus: (e: Event) => void }) {
  const { t, lang } = useI18n();
  const key = useQueryKey();
  const queryClient = useQueryClient();
  const rights = useKnowledgeRights();
  const f = formats(lang);
  const docs = useInfiniteQuery({
    queryKey: key("sources", s.id, "documents"),
    queryFn: ({ pageParam, signal }) => api<KnowledgeDocument[]>(`/v1/admin/sources/${s.id}/documents?limit=${PAGE}&offset=${pageParam}`, { signal }),
    initialPageParam: 0,
    getNextPageParam: (last, pages) => (last.length === PAGE ? pages.reduce((n, p) => n + p.length, 0) : undefined),
  });
  const [filter, setFilter] = React.useState("");
  const [deleting, setDeleting] = React.useState<KnowledgeDocument | null>(null);
  const [writing, setWriting] = React.useState(false);
  const [pushDirty, setPushDirty] = React.useState(false);
  const [saved, setSaved] = React.useState(false);
  const guard = useUnsavedGuard(writing && pushDirty);
  const title = React.useRef<HTMLHeadingElement>(null);
  const add = React.useRef<HTMLButtonElement>(null);
  /** Back on the list from the form: «Add a document» takes the focus again. */
  const [backToList, setBackToList] = React.useState(false);
  // Only a source filled by hand takes documents: the others are kept in sync by the server.
  const writable = s.type === "manual" && rights.edit;
  /** Something changed here: the list of sources counts the documents again when this closes. */
  const changed = React.useRef(false);

  const all = React.useMemo(() => docs.data?.pages.flat() ?? [], [docs.data]);
  const more = docs.hasNextPage;
  const q = filter.trim().toLowerCase();
  const shown = q ? all.filter((d) => d.title.toLowerCase().includes(q)) : all;
  // As listed on the page (it may be older than the documents), while the server has more.
  const total = more ? Math.max(s.documentCount, all.length) : all.length;
  const count = more
    ? total > all.length
      ? t("Showing {0} of {1} documents; the search looks only at the ones shown.", f.num(all.length), f.num(total))
      : t("Showing the first {0} documents; the search looks only at the ones shown.", f.num(all.length))
    : q
      ? t("{0} of {1} documents match.", f.num(shown.length), f.num(all.length))
      : "";

  const finish = () => {
    if (changed.current) void queryClient.invalidateQueries({ queryKey: key("sources") });
    onClose();
  };
  const close = () => guard.leave(finish);
  const refresh = async () => {
    changed.current = true;
    await queryClient.invalidateQueries({ queryKey: key("sources", s.id, "documents") });
  };
  const toList = () => {
    setWriting(false);
    setPushDirty(false);
    setBackToList(true);
  };
  React.useEffect(() => {
    if (!backToList || writing) return;
    add.current?.focus();
    setBackToList(false);
  }, [backToList, writing]);

  return (
    <>
      <Dialog open onOpenChange={(o) => o || close()}>
        <DialogContent size="reader" opensOn="title" onCloseAutoFocus={onCloseAutoFocus} className="sm:max-w-3xl">
          <DialogHeader>
            <DialogTitle ref={title} tabIndex={-1}>
              <LongText>{s.name}</LongText>
            </DialogTitle>
            <DialogDescription>
              {s.type === "manual" ? t("Files uploaded and documents pushed through the API or written here.") : t("The pages and items read at the last sync.")}
            </DialogDescription>
          </DialogHeader>
          {writing ? (
            <PushForm
              source={s}
              onDirty={setPushDirty}
              onSaved={async () => {
                await refresh();
                setSaved(true);
                toList();
              }}
              onCancel={() => guard.leave(toList)}
            />
          ) : docs.isPending ? (
            <div className="flex flex-col gap-2" role="status" aria-label={t("Loading")}>
              {[0, 1, 2].map((i) => (
                <Skeleton key={i} className="h-12 w-full" />
              ))}
            </div>
          ) : docs.isError && !docs.data ? (
            <LoadError title={t("The documents could not be loaded")} error={docs.error} retry={() => void docs.refetch()} />
          ) : (
            <div className="flex flex-col gap-3">
              <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
                {all.length ? (
                  // The search of a list, as Conversations' and the answers' (GitHub's and Linear's lists): a magnifier.
                  <InputGroup icon={<Search />} className="sm:w-72">
                    <Input type="search" aria-label={t("Search by title")} placeholder={t("Search…")} value={filter} onChange={(e) => setFilter(e.target.value)} />
                  </InputGroup>
                ) : (
                  <p className="text-muted-foreground">{t("No documents.")}</p>
                )}
                {writable ? (
                  <div>
                    <Button
                      ref={add}
                      onClick={() => {
                        setSaved(false);
                        setWriting(true);
                      }}
                    >
                      <Plus aria-hidden="true" />
                      {t("Add a document")}
                    </Button>
                  </div>
                ) : null}
              </div>
              <p className="text-sm text-muted-foreground" aria-live="polite">
                {count}
                {saved ? <span className={count ? "ms-2 font-medium text-foreground" : "font-medium text-foreground"}>{t("Saved.")}</span> : null}
              </p>
              {shown.length ? (
                <ul className="flex flex-col divide-y rounded-lg border" aria-label={t("Documents")}>
                  {shown.map((d) => (
                    <ListRow
                      key={d.id}
                      className="px-3 py-3"
                      name={
                        d.url ? (
                          <a href={d.url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 font-medium wrap-anywhere text-primary underline-offset-4 hover:underline" dir="auto">
                            <span>
                              <LongText>{d.title}</LongText>
                            </span>
                            <ExternalLink aria-hidden="true" className="size-3.5 shrink-0" />
                            <span className="sr-only">{t("(opens in a new tab)")}</span>
                          </a>
                        ) : (
                          <span className="font-medium wrap-anywhere" dir="auto">
                            <LongText>{d.title}</LongText>
                          </span>
                        )
                      }
                      actions={rights.edit ? <RowAction action="delete" name={t("Delete")} danger aria-label={t("Delete {0}", d.title)} onClick={() => setDeleting(d)} /> : null}
                    >
                      <p className="text-sm text-muted-foreground">
                        {t("{0} · updated {1}", isOne(lang, d.chunkCount) ? t("1 passage") : t("{0} passages", f.num(d.chunkCount)), dateTime(lang, d.updatedAt))}
                      </p>
                    </ListRow>
                  ))}
                </ul>
              ) : null}
              {docs.isError ? (
                <div ref={intoView}>
                  <ErrorNotice error={docs.error} />
                </div>
              ) : null}
              {more ? (
                <div>
                  <Button variant="outline" disabled={docs.isFetchingNextPage} onClick={() => void docs.fetchNextPage()}>
                    {docs.isFetchingNextPage ? <Spinner aria-hidden="true" /> : null}
                    {t("Show more")}
                  </Button>
                </div>
              ) : null}
            </div>
          )}
          {writing ? null : (
            <DialogFooter>
              <Button variant="outline" onClick={close}>
                {t("Close")}
              </Button>
            </DialogFooter>
          )}
        </DialogContent>
      </Dialog>
      {deleting ? (
        <DeleteDocument
          source={s}
          doc={deleting}
          onClose={() => setDeleting(null)}
          onDeleted={async () => {
            await refresh();
            setDeleting(null);
          }}
          // The row is gone: the dialog's title takes the focus, as a page's does after a row is deleted.
          focusAfter={() => title.current}
        />
      ) : null}
      {guard.prompt}
    </>
  );
}

function DeleteDocument({
  source: s,
  doc: d,
  onClose,
  onDeleted,
  focusAfter,
}: {
  source: KnowledgeSource;
  doc: KnowledgeDocument;
  onClose: () => void;
  onDeleted: () => Promise<void>;
  focusAfter: () => HTMLElement | null;
}) {
  const { t } = useI18n();
  const done = React.useRef(false);
  const remove = useMutation({
    mutationFn: () => api(`/v1/admin/sources/${s.id}/documents/${d.id}`, { method: "DELETE" }),
    onSuccess: async () => {
      done.current = true;
      await onDeleted();
    },
  });
  return (
    <Dialog open onOpenChange={(o) => o || remove.isPending || onClose()}>
      <DialogContent
        className="sm:max-w-md"
        onCloseAutoFocus={(e) => {
          if (!done.current) return;
          e.preventDefault();
          focusAfter()?.focus();
        }}
      >
        <DialogHeader>
          <DialogTitle>{t("Please confirm")}</DialogTitle>
          <DialogDescription>
            {/* An uploaded file is gone for good; a page read from a site comes back at the next sync. */}
            <LongText>
              {s.type === "manual"
                ? t("Delete \"{0}\"? The uploaded file cannot be recovered: to have it again, upload it again.", d.title)
                : t("Delete \"{0}\"? Answers stop using it. If it is still at its source, it may come back at a later sync.", d.title)}
            </LongText>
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

interface Pushed {
  title: string;
  url: string;
  content: string;
}
const EMPTY: Pushed = { title: "", url: "", content: "" };

/**
 * Add or replace a document of a source filled by hand: the same title replaces the one there. Its actions are in the
 * dialog's footer, as every form's: Cancel goes back to the list, and so does a save.
 */
function PushForm({ source: s, onDirty, onSaved, onCancel }: { source: KnowledgeSource; onDirty: (dirty: boolean) => void; onSaved: () => Promise<void>; onCancel: () => void }) {
  const { t, lang } = useI18n();
  const [form, setForm] = React.useState<Pushed>(EMPTY);
  const [labels, setLabels] = React.useState<Record<string, string>>({});
  const box = React.useRef<HTMLFormElement>(null);
  const dirty = form.title !== "" || form.url !== "" || form.content !== "";
  React.useEffect(() => onDirty(dirty), [dirty, onDirty]);
  const save = useMutation({
    mutationFn: (p: Pushed) => api(`/v1/admin/sources/${s.id}/documents`, { method: "PUT", body: { title: p.title.trim(), url: p.url.trim() || null, content: p.content } }),
    onSuccess: () => onSaved(),
    onError: () => setLabels(labelsIn(box.current)),
  });
  const words = save.error ? errorWords({ t, lang }, save.error, labels) : null;
  const refused = refusedOf(words);
  React.useEffect(() => {
    if (save.error) focusRefused(box.current, FORM, refused);
    // Only when a save ends refused.
  }, [save.error]);
  const set = (patch: Partial<Pushed>) => setForm((f) => ({ ...f, ...patch }));
  return (
    <>
      <form
        id="document-form"
        ref={box}
        className={FORM_STACK}
        aria-labelledby="document-form-title"
        onSubmit={(e) => {
          e.preventDefault();
          if (!save.isPending) save.mutate(form);
        }}
      >
        <h3 id="document-form-title" className="font-heading font-semibold text-heading">
          {t("Add or replace a document")}
        </h3>
        <FormRow>
          <TextField form={FORM} path="title" label={t("Title")} required autoFocus maxLength={500} dir="auto" value={form.title} onChange={(title) => set({ title })} refused={refused} />
          <TextField form={FORM} path="url" label={t("URL (optional)")} type="url" maxLength={2048} value={form.url} onChange={(url) => set({ url })} refused={refused} />
        </FormRow>
        <AreaField
          form={FORM}
          path="content"
          label={t("Content")}
          required
          rows={8}
          dir="auto"
          value={form.content}
          onChange={(content) => set({ content })}
          hint={t("Markdown or plain text. A document with the same title replaces the one there.")}
          refused={refused}
        />
        {save.error ? (
          <div ref={intoView}>
            <ErrorNotice error={save.error} labels={labels} />
          </div>
        ) : null}
      </form>
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onCancel}>
          {t("Cancel")}
        </Button>
        <Button type="submit" form="document-form" disabled={save.isPending}>
          {save.isPending ? <Spinner aria-hidden="true" /> : null}
          {t("Save")}
        </Button>
      </DialogFooter>
    </>
  );
}
