/**
 * The verified answers of one source (views/answers.js answersDialog): search them, add, change and delete one,
 * import a file of them and export them as a file, both read and written by the server. The list and the editor take
 * turns in the dialog, so each has the whole width on a phone, and each has its own buttons at the foot: Close for the
 * list, Cancel and Save for the editor (one place for a view's actions, as Linear's and GitHub's dialogs). Its title is
 * the source's name, which reads well whatever the name is; one line says what the answers do, the rest is behind
 * «?». Roles that only read see the answers and export them.
 */
import * as React from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ANSWERS_FILE_MAX_BYTES,
  ANSWERS_FILE_ROWS_MAX,
  VERIFIED_ANSWER_MAX,
  VERIFIED_QUESTION_MAX,
  type KnowledgeSource,
  type VerifiedAnswer,
  type VerifiedAnswerFileImportResult,
} from "@m-ai-a/protocol";
import { Alert, AlertDescription } from "@m-ai-a/ui/components/alert";
import { Badge } from "@m-ai-a/ui/components/badge";
import { Button } from "@m-ai-a/ui/components/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@m-ai-a/ui/components/dialog";
import { Input } from "@m-ai-a/ui/components/input";
import { InputGroup } from "@m-ai-a/ui/components/input-group";
import { RowAction, RowMenu } from "@m-ai-a/ui/components/row-actions";
import { Skeleton } from "@m-ai-a/ui/components/skeleton";
import { Spinner } from "@m-ai-a/ui/components/spinner";
import { useI18n } from "@m-ai-a/ui/i18n";
import { AlertTriangle, Download, Plus, Search, Upload } from "lucide-react";
import { csvSemicolon, formats } from "../../../format";
import { intoView } from "../../../inView";
import { firstQuestion, NOT_TEXT, rowPlace, skipReason } from "../../../knowledge/answers";
import { VisitorWords } from "../../../knowledge/VisitorWords";
import { useSupport } from "../../../links";
import { api, ApiError, download } from "../../../session/api";
import { useQueryKey } from "../../../session/session";
import { AnswerLines } from "../../../shell/AnswerText";
import { changedMeanwhile, ErrorNotice, errorWords, LoadError } from "../../../shell/ErrorNotice";
import { ListRow } from "../../../shell/ListRow";
import { useUnsavedGuard } from "../../../shell/unsaved";
import { dateTime, isOne, listOf, shortQuestion } from "../../../words";
import { FORM_STACK, HelpLine } from "../../../shell/form";
import { AreaField, focusRefused, labelsIn, refusedOf } from "../../../shell/formFields";
import { LongText } from "../../../shell/LongText";
import { useKnowledgeRights } from "../rights";
import { ANSWERS_FIRST, QUESTION_LINES, QUESTION_LINES_MORE } from "./words";

const FORM = "answer";
/** Rows of an import left out that are listed; the rest are counted. */
const SKIPS_SHOWN = 50;

interface Draft {
  question: string;
  answer: string;
}
const EMPTY: Draft = { question: "", answer: "" };
const revisionOf = (a: VerifiedAnswer | null): number | undefined => {
  const r = (a as { revision?: unknown } | null)?.revision;
  return typeof r === "number" ? r : undefined;
};

type View = { kind: "list" } | { kind: "edit"; answer: VerifiedAnswer | null };

/**
 * `answerId`: opened on one answer («See the answer», from Conversations and Insights, as the classic console's
 * openAnswer): in the editor for those who may change it, else the list searched for its first question; one deleted
 * meanwhile is said above the list.
 */
export function AnswersDialog({
  source: s,
  answerId,
  onClose,
  onCloseAutoFocus,
}: {
  source: KnowledgeSource;
  answerId?: string;
  onClose: () => void;
  onCloseAutoFocus: (e: Event) => void;
}) {
  const { t, lang } = useI18n();
  const key = useQueryKey();
  const queryClient = useQueryClient();
  const rights = useKnowledgeRights();
  const answers = useQuery({ queryKey: key("sources", s.id, "answers"), queryFn: ({ signal }) => api<VerifiedAnswer[]>(`/v1/admin/sources/${s.id}/answers`, { signal }) });
  const [view, setView] = React.useState<View>({ kind: "list" });
  const [opened, setOpened] = React.useState<Draft>(EMPTY);
  const [draft, setDraft] = React.useState<Draft>(EMPTY);
  const [saved, setSaved] = React.useState(false);
  /** What takes the focus when the list shows again: the row's Edit button, by answer id, or Add. */
  const [focusNext, setFocusNext] = React.useState<string | null>(null);
  const body = React.useRef<HTMLDivElement>(null);
  const changed = React.useRef(false);
  const dirty = view.kind === "edit" && (draft.question !== opened.question || draft.answer !== opened.answer);
  /** The text in the editor now, for a save that ends after more was typed. */
  const latest = React.useRef(draft);
  latest.current = draft;
  const guard = useUnsavedGuard(dirty);
  /** The search, kept while the editor takes the list's place; null = not typed yet (see initialFilter). */
  const [search, setSearch] = React.useState<string | null>(null);
  /** The search it opens with: one answer's first question, for those who only read. */
  const initialFilter = answerId && !rights.edit ? firstQuestion(answers.data?.find((x) => x.id === answerId)?.question ?? "") : "";
  /** The answer it was opened on, once the answers are read: found (and opened in the editor if it may be changed), or gone. */
  const [onOne, setOnOne] = React.useState<{ answer: VerifiedAnswer | null } | null>(null);

  const finish = () => {
    // The list of sources counts the answers again.
    if (changed.current) void queryClient.invalidateQueries({ queryKey: key("sources") });
    onClose();
  };
  const edit = (a: VerifiedAnswer | null) => {
    const d = a ? { question: a.question, answer: a.answer } : EMPTY;
    setOpened(d);
    setDraft(d);
    setSaved(false);
    setView({ kind: "edit", answer: a });
  };
  const toList = (focus: string | null) => {
    setFocusNext(focus ?? "add");
    setView({ kind: "list" });
  };
  const refresh = async () => {
    changed.current = true;
    await queryClient.invalidateQueries({ queryKey: key("sources", s.id, "answers") });
  };

  React.useEffect(() => {
    if (!answerId || onOne || !answers.data) return;
    const a = answers.data.find((x) => x.id === answerId) ?? null;
    setOnOne({ answer: a });
    // Once, on the answers first read: a later refresh leaves the person where they are.
    if (a && rights.edit) edit(a);
  }, [answerId, answers.data]);

  React.useEffect(() => {
    if (view.kind !== "list" || !focusNext || !body.current) return;
    const el = body.current.querySelector<HTMLElement>(`[data-focus="${focusNext}"]`) ?? body.current.querySelector<HTMLElement>(`[data-focus="add"]`);
    if (el) {
      el.focus();
      setFocusNext(null);
    }
  }, [view, focusNext, answers.data]);

  return (
    <>
      <Dialog open onOpenChange={(o) => o || guard.leave(finish)}>
        <DialogContent size="reader" onCloseAutoFocus={onCloseAutoFocus} className="sm:max-w-3xl">
          <DialogHeader>
            <DialogTitle><LongText>{s.name}</LongText></DialogTitle>
            <HelpLine
              id="answers-about"
              line={DialogDescription}
              more={t(
                "When a person's question matches one of them, the assistants that read this source answer with it. Write other ways of asking as more lines of the question; with search by meaning, questions worded differently match too.",
              )}
            >
              {t(ANSWERS_FIRST)}
            </HelpLine>
          </DialogHeader>
          {view.kind === "edit" ? (
            <AnswerEditor
              source={s}
              answer={view.answer}
              draft={draft}
              setDraft={setDraft}
              onReloaded={(fresh, now) => {
                setOpened(now);
                setView({ kind: "edit", answer: fresh });
              }}
              onSaved={async (a, sent) => {
                await refresh();
                setSaved(true);
                // Still what was saved: back to the list, on its row. Changed while saving: the text stays, and later
                // saves change the answer just saved.
                if (latest.current.question === sent.question && latest.current.answer === sent.answer) toList(a.id);
                else {
                  setOpened(sent);
                  setView({ kind: "edit", answer: a });
                }
              }}
              onCancel={() => guard.leave(() => toList(view.answer?.id ?? null))}
            />
          ) : (
            <>
              <div ref={body} className="flex min-w-0 flex-col gap-4">
                {answers.isPending ? (
                  <div className="flex flex-col gap-2" role="status" aria-label={t("Loading")}>
                    {[0, 1, 2].map((i) => (
                      <Skeleton key={i} className="h-16 w-full" />
                    ))}
                  </div>
                ) : answers.isError && !answers.data ? (
                  <LoadError title={t("The answers could not be loaded")} error={answers.error} retry={() => void answers.refetch()} />
                ) : (
                  <AnswerList
                    source={s}
                    items={answers.data ?? []}
                    gone={!!onOne && !onOne.answer}
                    filter={search ?? initialFilter}
                    onFilter={setSearch}
                    write={rights.edit}
                    saved={saved}
                    onAdd={() => edit(null)}
                    onEdit={edit}
                    onDeleted={async (a) => {
                      await refresh();
                      setSaved(false);
                      setFocusNext(a.id);
                    }}
                    onImported={refresh}
                  />
                )}
              </div>
              <DialogFooter>
                <Button variant="outline" onClick={() => guard.leave(finish)}>
                  {t("Close")}
                </Button>
              </DialogFooter>
            </>
          )}
        </DialogContent>
      </Dialog>
      {guard.prompt}
    </>
  );
}

function AnswerList({
  source: s,
  items,
  gone,
  filter,
  onFilter,
  write,
  saved,
  onAdd,
  onEdit,
  onDeleted,
  onImported,
}: {
  source: KnowledgeSource;
  items: VerifiedAnswer[];
  /** The answer the window was opened on was deleted meanwhile. */
  gone: boolean;
  filter: string;
  onFilter: (text: string) => void;
  write: boolean;
  saved: boolean;
  onAdd: () => void;
  onEdit: (a: VerifiedAnswer) => void;
  onDeleted: (a: VerifiedAnswer) => Promise<void>;
  onImported: () => Promise<void>;
}) {
  const { t, lang } = useI18n();
  const [deleting, setDeleting] = React.useState<VerifiedAnswer | null>(null);
  const q = filter.trim().toLowerCase();
  const shown = q ? items.filter((a) => `${a.question}\n${a.answer}`.toLowerCase().includes(q)) : items;
  const num = formats(lang).num;
  const file = useExport(s, !items.length);
  return (
    <>
      {gone ? (
        <Alert variant="warning">
          <AlertTriangle aria-hidden="true" />
          <AlertDescription>{t("This answer was deleted meanwhile.")}</AlertDescription>
        </Alert>
      ) : null}
      {/* One line from sm up: the search takes what the buttons leave, so a phone held sideways keeps its room for the list. */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        {/* The search of a list, as Conversations' (GitHub's and Linear's lists): a magnifier, no label above it. */}
        <InputGroup icon={<Search />} className="min-w-0 sm:max-w-72 sm:flex-1">
          <Input type="search" aria-label={t("Search the answers")} placeholder={t("Search…")} value={filter} onChange={(e) => onFilter(e.target.value)} />
        </InputGroup>
        <div className="flex flex-wrap gap-2 sm:shrink-0 sm:flex-nowrap">
          {write ? (
            <Button data-focus="add" onClick={onAdd}>
              <Plus aria-hidden="true" />
              {t("Add an answer")}
            </Button>
          ) : null}
          {file.button}
        </div>
      </div>
      {file.failed}
      <p className="text-sm text-muted-foreground" aria-live="polite">
        {q
          ? t("{0} of {1} answers match.", num(shown.length), num(items.length))
          : isOne(lang, items.length)
            ? t("{0} answer", num(items.length))
            : t("{0} answers", num(items.length))}
        {saved ? <span className="ms-2 font-medium text-foreground">{t("Saved.")}</span> : null}
      </p>
      {shown.length ? (
        <ul className="flex flex-col divide-y rounded-lg border" aria-label={t("Verified answers")}>
          {shown.map((a) => {
            const [main = "", ...more] = a.question.split("\n");
            return (
              <ListRow
                key={a.id}
                className="px-3 py-3"
                name={
                  <div className="flex flex-wrap items-center gap-2">
                    {/* A visitor's words, maybe: a long one (an address) breaks within the window. */}
                    <span className="line-clamp-3 min-w-0 font-medium wrap-anywhere @sm/row:line-clamp-2 text-heading" dir="auto">
                      <LongText>{main}</LongText>
                    </span>
                    {a.questionFromVisitor ? <Badge variant="warning">{t("A visitor's words")}</Badge> : null}
                  </div>
                }
                actions={
                  write ? (
                    <>
                      <RowAction action="edit" name={t("Edit")} data-focus={a.id} aria-label={t("Edit the answer to {0}", main)} onClick={() => onEdit(a)} />
                      <RowAction action="delete" name={t("Delete")} danger aria-label={t("Delete the answer to {0}", main)} onClick={() => setDeleting(a)} />
                      <RowMenu
                        touchOnly
                        label={t("More actions for {0}", shortQuestion(main))}
                        actions={[
                          { id: "edit", action: "edit", name: t("Edit"), onSelect: () => onEdit(a) },
                          { id: "delete", action: "delete", name: t("Delete"), danger: true, onSelect: () => setDeleting(a) },
                        ]}
                      />
                    </>
                  ) : null
                }
              >
                {more.length ? (
                  <p className="text-sm wrap-anywhere text-muted-foreground" dir="auto">
                    <LongText>{t("Also asked as: {0}", more.join(" · "))}</LongText>
                  </p>
                ) : null}
                {/* Beside the actions if it fits there, else as wide as the row: its two lines never show less of it. */}
                <p className="line-clamp-2 w-max max-w-full text-sm wrap-anywhere" dir="auto">
                  <AnswerLines>{a.answer}</AnswerLines>
                </p>
                <p className="text-sm text-muted-foreground">
                  {a.updatedBy ? t("Updated {0} by {1}", dateTime(lang, a.updatedAt), a.updatedBy) : t("Updated {0}", dateTime(lang, a.updatedAt))}
                </p>
              </ListRow>
            );
          })}
        </ul>
      ) : (
        <p className="text-muted-foreground">{items.length ? t("No answer matches.") : t("No verified answers yet.")}</p>
      )}
      {write ? <ImportFile source={s} onImported={onImported} /> : null}
      {deleting ? (
        <DeleteAnswer
          source={s}
          answer={deleting}
          onClose={() => setDeleting(null)}
          onDeleted={async () => {
            const gone = deleting;
            setDeleting(null);
            await onDeleted(gone);
          }}
        />
      ) : null}
    </>
  );
}

/**
 * The answers as a CSV file the server writes, with the separator and column names of the console's language: its button,
 * and why the last one could not be downloaded, which has the window's width under the buttons.
 */
function useExport(s: KnowledgeSource, disabled: boolean): { button: React.ReactNode; failed: React.ReactNode } {
  const { t, lang } = useI18n();
  const save = useMutation({
    mutationFn: () => {
      const query = new URLSearchParams({ separator: csvSemicolon(lang) ? "semicolon" : "comma", question: t("question"), answer: t("answer") });
      return download(`/v1/admin/sources/${s.id}/answers/export?${query}`, "answers.csv");
    },
  });
  // The provider's support access saves no file.
  const support = useSupport();
  return {
    button: support ? null : (
      <Button variant="outline" disabled={disabled || save.isPending} onClick={() => save.mutate()}>
        {save.isPending ? <Spinner aria-hidden="true" /> : <Download aria-hidden="true" />}
        {t("Export CSV")}
      </Button>
    ),
    // Stopped because the person changed: nothing failed for them to read.
    failed: save.isError && (save.error as Error).name !== "AbortError" ? <ErrorNotice title={t("The file could not be downloaded")} error={save.error} /> : null,
  };
}

/** A file of answers, read by the server: what it saved, and each row it left out with its place and why. */
function ImportFile({ source: s, onImported }: { source: KnowledgeSource; onImported: () => Promise<void> }) {
  const { t, lang } = useI18n();
  const input = React.useRef<HTMLInputElement>(null);
  const num = formats(lang).num;
  const load = useMutation({
    mutationFn: (file: File) => {
      const body = new FormData();
      body.append("file", file);
      return api<VerifiedAnswerFileImportResult>(`/v1/admin/sources/${s.id}/answers/import-file`, { method: "POST", body });
    },
    onSuccess: async (r) => {
      if (r.created || r.updated) await onImported();
    },
    // Stopped after some batches were saved: the list shows them.
    onError: async (err) => {
      const d = incomplete(err);
      if (d && (d.created || d.updated)) await onImported();
    },
  });
  const r = load.data;
  const saved = r ? r.created + r.updated + r.unchanged : 0;
  const parts = r
    ? [
        isOne(lang, r.created) ? t("{0} new answer", num(r.created)) : t("{0} new answers", num(r.created)),
        r.updated ? (isOne(lang, r.updated) ? t("{0} answer updated", num(r.updated)) : t("{0} answers updated", num(r.updated))) : null,
        r.unchanged ? (isOne(lang, r.unchanged) ? t("{0} answer unchanged", num(r.unchanged)) : t("{0} answers unchanged", num(r.unchanged))) : null,
        r.skippedCount ? (isOne(lang, r.skippedCount) ? t("{0} row skipped", num(r.skippedCount)) : t("{0} rows skipped", num(r.skippedCount))) : null,
      ].filter((x): x is string => x !== null)
    : [];
  return (
    <section aria-labelledby="answers-import-title" className="flex flex-col gap-2 rounded-lg border p-3">
      <h3 id="answers-import-title" className="font-heading font-semibold text-heading">
        {t("Import a file")}
      </h3>
      <HelpLine
        id="answers-import-hint"
        helpName={t("Import a file")}
        more={t("More ways to ask a question go on extra lines of its cell. A row with a question that already exists replaces its answer.")}
      >
        {t("CSV or TSV with two columns, question and answer: up to {0} and {1} rows.", formats(lang).bytes(ANSWERS_FILE_MAX_BYTES), num(ANSWERS_FILE_ROWS_MAX))}
      </HelpLine>
      <input
        ref={input}
        type="file"
        accept=".csv,.tsv,.txt,text/csv"
        hidden
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = "";
          if (file) load.mutate(file);
        }}
      />
      <div>
        <Button variant="outline" aria-describedby="answers-import-hint" disabled={load.isPending} aria-busy={load.isPending || undefined} onClick={() => input.current?.click()}>
          {load.isPending ? <Spinner aria-hidden="true" /> : <Upload aria-hidden="true" />}
          {t("Import CSV")}
        </Button>
      </div>
      <div aria-live="polite" className="flex flex-col gap-2">
        {load.isPending ? <p className="text-sm text-muted-foreground">{t("Importing…")}</p> : null}
        {load.isError ? (
          <div ref={intoView} className="flex flex-col gap-2">
            <ImportRefused error={load.error} />
          </div>
        ) : null}
        {r ? (
          <div ref={intoView} className="flex flex-col gap-2">
            <p className="text-sm">{saved ? t("Import finished: {0}.", listOf(lang, parts)) : t("No rows with a question and an answer were found.")}</p>
            {r.skipped.length ? (
              <Alert>
                <AlertTriangle />
                <AlertDescription>
                  <p>{isOne(lang, r.skippedCount) ? t("{0} row was not imported:", num(r.skippedCount)) : t("{0} rows were not imported:", num(r.skippedCount))}</p>
                  <ul className="list-disc ps-5">
                    {r.skipped.slice(0, SKIPS_SHOWN).map((x, i) => (
                      <li key={i}>{t("{0}: {1}", rowPlace({ t, lang }, x), skipReason({ t, lang }, x))}</li>
                    ))}
                  </ul>
                  {r.skippedCount > SKIPS_SHOWN ? <p>{t("…and {0} more.", num(r.skippedCount - SKIPS_SHOWN))}</p> : null}
                </AlertDescription>
              </Alert>
            ) : null}
          </div>
        ) : null}
      </div>
    </section>
  );
}

/** What an import that stopped after some batches saved (`import_incomplete`), else null. */
function incomplete(error: unknown): { created: number; updated: number; unchanged: number } | null {
  if (!(error instanceof ApiError) || error.code !== "import_incomplete") return null;
  const d = (error.details ?? {}) as Record<string, unknown>;
  const n = (v: unknown) => (typeof v === "number" ? v : 0);
  return { created: n(d.created), updated: n(d.updated), unchanged: n(d.unchanged) };
}

/** A file refused whole: a spreadsheet or binary file, too many rows, an import stopped midway, or the console's words for the error. */
function ImportRefused({ error }: { error: unknown }) {
  const { t, lang } = useI18n();
  if (error instanceof ApiError && (error.code === "file_spreadsheet" || error.code === "file_binary")) {
    return (
      <Alert variant="destructive">
        <AlertTriangle />
        <AlertDescription>{t(NOT_TEXT)}</AlertDescription>
      </Alert>
    );
  }
  if (error instanceof ApiError && error.code === "file_too_many_rows") {
    const d = (error.details ?? {}) as { limit?: number; rows?: number };
    const num = formats(lang).num;
    return (
      <Alert variant="destructive">
        <AlertTriangle />
        <AlertDescription>{t("The file has {0} rows to import: one file holds at most {1}. Split it into smaller files.", num(d.rows ?? 0), num(d.limit ?? ANSWERS_FILE_ROWS_MAX))}</AlertDescription>
      </Alert>
    );
  }
  const d = incomplete(error);
  if (d) {
    const saved = d.created + d.updated + d.unchanged;
    const num = formats(lang).num;
    return (
      <Alert variant="destructive">
        <AlertTriangle />
        <AlertDescription>
          {isOne(lang, saved)
            ? t("{0} row saved, then the import stopped. Import the same file again to finish: its rows replace those answers, with no doubles.", num(saved))
            : t("{0} rows saved, then the import stopped. Import the same file again to finish: its rows replace those answers, with no doubles.", num(saved))}
        </AlertDescription>
      </Alert>
    );
  }
  // Refused whole (4xx): nothing was saved. Otherwise it may have stopped between two batches, with the earlier ones saved.
  const midway = !(error instanceof ApiError) || error.status >= 500;
  return (
    <>
      <ErrorNotice error={error} />
      {midway ? <p className="text-sm">{t("Rows saved before the stop are kept. Import the same file again to finish: its rows replace those answers, with no doubles.")}</p> : null}
    </>
  );
}

function DeleteAnswer({ source: s, answer: a, onClose, onDeleted }: { source: KnowledgeSource; answer: VerifiedAnswer; onClose: () => void; onDeleted: () => Promise<void> }) {
  const { t } = useI18n();
  const done = React.useRef(false);
  const remove = useMutation({
    mutationFn: () => api(`/v1/admin/sources/${s.id}/answers/${a.id}`, { method: "DELETE" }),
    onSuccess: async () => {
      done.current = true;
      await onDeleted();
    },
  });
  return (
    <Dialog open onOpenChange={(o) => o || remove.isPending || onClose()}>
      {/* Deleted: the focus goes where the list puts it (Add); else back to the row's Delete. */}
      <DialogContent className="sm:max-w-md" onCloseAutoFocus={(e) => done.current && e.preventDefault()}>
        <DialogHeader>
          <DialogTitle>{t("Please confirm")}</DialogTitle>
          <DialogDescription>
            <LongText>{t("Delete the answer to \"{0}\"?", firstQuestion(a.question))}</LongText>
          </DialogDescription>
        </DialogHeader>
        {remove.isError ? (
          <div ref={intoView}>
            <ErrorNotice error={remove.error} />
          </div>
        ) : null}
        <DialogFooter>
          <Button variant="outline" aria-disabled={remove.isPending || undefined} onClick={() => remove.isPending || onClose()} autoFocus>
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

/**
 * One answer: its question lines and the answer. A save someone else's save overtook (409 `changed`) keeps what was
 * typed and offers to read the answer again, with the fields this person changed kept.
 */
function AnswerEditor({
  source: s,
  answer,
  draft,
  setDraft,
  onReloaded,
  onSaved,
  onCancel,
}: {
  source: KnowledgeSource;
  answer: VerifiedAnswer | null;
  draft: Draft;
  setDraft: React.Dispatch<React.SetStateAction<Draft>>;
  onReloaded: (fresh: VerifiedAnswer | null, now: Draft) => void;
  onSaved: (a: VerifiedAnswer, sent: Draft) => Promise<void>;
  onCancel: () => void;
}) {
  const { t, lang } = useI18n();
  const form = React.useRef<HTMLFormElement>(null);
  const [labels, setLabels] = React.useState<Record<string, string>>({});
  const [reloaded, setReloaded] = React.useState<"kept" | "gone" | null>(null);
  const save = useMutation({
    mutationFn: (sent: Draft) => {
      const revision = revisionOf(answer);
      return api<VerifiedAnswer>(`/v1/admin/sources/${s.id}/answers`, {
        method: "PUT",
        body: { ...(answer ? { id: answer.id } : {}), question: sent.question, answer: sent.answer, ...(revision !== undefined ? { revision } : {}) },
      });
    },
    onSuccess: (a, sent) => onSaved(a, sent),
    onError: () => setLabels(labelsIn(form.current)),
  });
  const reload = useMutation({
    mutationFn: () => api<VerifiedAnswer[]>(`/v1/admin/sources/${s.id}/answers`),
    onSuccess: (list) => {
      const fresh = list.find((x) => x.id === answer?.id) ?? null;
      const opened = answer ? { question: answer.question, answer: answer.answer } : EMPTY;
      const now = fresh ? { question: fresh.question, answer: fresh.answer } : EMPTY;
      // The fields this person changed keep their text; the others show the saved one.
      setDraft((mine) => ({
        question: mine.question !== opened.question ? mine.question : now.question,
        answer: mine.answer !== opened.answer ? mine.answer : now.answer,
      }));
      onReloaded(fresh, now);
      setReloaded(fresh ? "kept" : "gone");
      save.reset();
    },
  });
  const words = save.error && !changedMeanwhile(save.error) ? errorWords({ t, lang }, save.error, labels) : null;
  const refused = refusedOf(words);
  React.useEffect(() => {
    if (save.error) focusRefused(form.current, FORM, refused);
    // Only when a save ends refused.
  }, [save.error]);
  // A visitor's words stay marked until the first line is rewritten.
  const visitors = Boolean(answer?.questionFromVisitor) && firstQuestion(draft.question) === firstQuestion(answer?.question ?? "");

  return (
    <>
      <form
        id="answer-form"
        ref={form}
        className={FORM_STACK}
        aria-labelledby="answer-form-title"
        onSubmit={(e) => {
          e.preventDefault();
          if (save.isPending) return;
          setReloaded(null);
          save.mutate(draft);
        }}
      >
        <h3 id="answer-form-title" className="font-heading font-semibold text-heading">
          {answer ? t("Edit the answer") : t("Add an answer")}
        </h3>
        {/* The note on visitors' words belongs to the question: no gap of its own while it is empty. */}
        <div className="flex flex-col">
          <AreaField
            form={FORM}
            path="question"
            label={t("Question")}
            required
            autoFocus
            rows={3}
            maxLength={VERIFIED_QUESTION_MAX}
            dir="auto"
            placeholder={t("e.g. {0}", t("How do I reset my password?"))}
            value={draft.question}
            onChange={(question) => setDraft((d) => ({ ...d, question }))}
            hint={t(QUESTION_LINES)}
            more={t(QUESTION_LINES_MORE)}
            refused={refused}
          />
          <VisitorWords shown={visitors} />
        </div>
        <AreaField
          form={FORM}
          path="answer"
          label={t("Answer")}
          required
          rows={8}
          maxLength={VERIFIED_ANSWER_MAX}
          dir="auto"
          hint={t("As the assistant should give it. Markdown is fine.")}
          value={draft.answer}
          onChange={(text) => setDraft((d) => ({ ...d, answer: text }))}
          refused={refused}
        />
        {reloaded ? (
          <p role="status" className="text-sm">
            {reloaded === "kept"
              ? t("Reloaded as saved by the other person, with your changes kept. Check them, then save.")
              : t("Someone else deleted this answer meanwhile: saving adds it again.")}
          </p>
        ) : null}
        {save.isError && changedMeanwhile(save.error) ? (
          <div ref={intoView} className="flex flex-col items-start gap-2">
            <ErrorNotice error={save.error} />
            <Button type="button" variant="outline" disabled={reload.isPending} onClick={() => reload.mutate()}>
              {reload.isPending ? <Spinner aria-hidden="true" /> : null}
              {t("Reload and keep my changes")}
            </Button>
            {reload.isError ? (
              <div ref={intoView}>
                <ErrorNotice error={reload.error} />
              </div>
            ) : null}
          </div>
        ) : words ? (
          <div ref={intoView}>
            <ErrorNotice error={save.error} labels={labels} />
          </div>
        ) : null}
      </form>
      {/* The editor's actions in the dialog's footer, where every form has them: Cancel goes back to the list. */}
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onCancel}>
          {t("Cancel")}
        </Button>
        <Button type="submit" form="answer-form" disabled={save.isPending}>
          {save.isPending ? <Spinner aria-hidden="true" /> : null}
          {t("Save")}
        </Button>
      </DialogFooter>
    </>
  );
}
