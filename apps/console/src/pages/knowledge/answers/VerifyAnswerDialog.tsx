/**
 * Save a question and its answer as a verified answer (views/answers.js verifyAnswerDialog), from wherever a wrong or
 * missing answer shows: an assistant's reply ("Correct this answer"), a question the knowledge did not cover, one
 * rated not helpful. Opened by Conversations, Insights and the Inbox as they move to this console.
 *
 * The answer goes into an answers source (or a new one); a question that source already answers, in any wording,
 * gets its answer replaced instead of a second one. The assistants chosen read the source from then on, and a test
 * set can check the answer on every run. Trying again after a later step failed updates the answer saved the first
 * time, never a second one. A save someone else's save overtook (409 `changed`) keeps what was typed and offers to read
 * the answer again.
 */
import * as React from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { VERIFIED_ANSWER_MAX, VERIFIED_QUESTION_MAX, type Assistant, type KnowledgeSource, type VerifiedAnswer } from "@m-ai-a/protocol";
import { Alert, AlertDescription } from "@m-ai-a/ui/components/alert";
import { Button } from "@m-ai-a/ui/components/button";
import { Checkbox } from "@m-ai-a/ui/components/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@m-ai-a/ui/components/dialog";
import { FieldLegend, FieldSet } from "@m-ai-a/ui/components/field";
import { Label } from "@m-ai-a/ui/components/label";
import { Spinner } from "@m-ai-a/ui/components/spinner";
import { useI18n } from "@m-ai-a/ui/i18n";
import { AlertCircle, AlertTriangle } from "lucide-react";
import { answerFor, firstQuestion, mergeLines, VISITOR_WORDS } from "../../../knowledge/answers";
import { api } from "../../../session/api";
import { useQueryKey, useSession } from "../../../session/session";
import { changedMeanwhile, ErrorNotice, errorWords, LoadError } from "../../../shell/ErrorNotice";
import { useUnsavedGuard } from "../../../shell/unsaved";
import { useTestSets } from "../../../testSets";
import { AreaField, focusRefused, labelsIn, refusedOf, SelectField } from "../fields";

const FORM = "verify";
const NEW = "";

export interface VerifyAnswerProps {
  /** The question, as the visitor or the team asked it. */
  question: string;
  /** A starting point for the answer (an assistant's reply without its citation marks), or empty. */
  answer?: string;
  /** The assistant of the conversation, which then reads the answers source; none: every assistant, for a new one. */
  assistantId?: string | null;
  /** The question is a visitor's words: masked by the server, and marked until its first line is rewritten. */
  fromVisitor?: boolean;
  /** The answer is saved (then the dialog closes): the page that opened it says so where it was opened. */
  onSaved?: (saved: VerifiedAnswer) => void;
  onClose: () => void;
  onCloseAutoFocus?: (e: Event) => void;
}

export function VerifyAnswerDialog({ question: asked, answer: suggested = "", assistantId = null, fromVisitor = false, onSaved, onClose, onCloseAutoFocus }: VerifyAnswerProps) {
  const { t, lang } = useI18n();
  const key = useQueryKey();
  const queryClient = useQueryClient();
  const { can } = useSession();
  const config = can("config:write");
  const sources = useQuery({ queryKey: key("sources"), queryFn: ({ signal }) => api<KnowledgeSource[]>("/v1/admin/sources", { signal }) });
  const assistants = useQuery({ queryKey: key("assistants"), enabled: config, queryFn: ({ signal }) => api<Assistant[]>("/v1/admin/assistants", { signal }) });
  // The test sets are optional here: without them the choice is simply not offered.
  const suites = useTestSets(config);

  const answerSources = React.useMemo(() => (sources.data ?? []).filter((s) => s.type === "answers"), [sources.data]);
  const [pick, setPick] = React.useState<string | null>(null);
  const sourceId = pick ?? answerSources[0]?.id ?? NEW;
  const [question, setQuestion] = React.useState(asked);
  const [answer, setAnswer] = React.useState(suggested);
  /** The assistants chosen by hand, by id; the others follow the default for the source picked. */
  const [chosen, setChosen] = React.useState<Record<string, boolean>>({});
  const [suite, setSuite] = React.useState(NEW);
  const [error, setError] = React.useState<unknown>(null);
  const [labels, setLabels] = React.useState<Record<string, string>>({});
  const [saving, setSaving] = React.useState(false);
  /** The answer an earlier try saved, and whether that try made it (else it added the question to an answer there). */
  const earlier = React.useRef<{ saved: VerifiedAnswer; made: boolean } | null>(null);
  /** The source an earlier try made, and the assistants it added the source to, so trying again does not repeat them. */
  const made = React.useRef<KnowledgeSource | null>(null);
  const added = React.useRef(new Map<string, string[]>());
  /** The answer a save found saved by someone else meanwhile (409 `changed`), to read again. */
  const [overtaken, setOvertaken] = React.useState<{ sourceId: string; id: string } | null>(null);
  const [reloaded, setReloaded] = React.useState<"kept" | "gone" | null>(null);
  const box = React.useRef<HTMLFormElement>(null);
  const dirty = question !== asked || answer !== suggested;
  const guard = useUnsavedGuard(dirty && !saving);

  const reads = (a: Assistant) => (added.current.get(a.id) ?? a.sourceIds).includes(sourceId);
  // Assistants that should use the answer: those already reading the source, plus this conversation's assistant (or
  // every assistant, for a new source with no conversation behind it).
  const uses = (a: Assistant) => reads(a) || (chosen[a.id] ?? (assistantId ? a.id === assistantId : sourceId === NEW));
  const visitors = fromVisitor && firstQuestion(question) === firstQuestion(asked);

  const words = error ? (error instanceof TooLong ? { text: error.message, technical: null, fields: [] } : errorWords({ t, lang }, error, labels)) : null;
  const refused = refusedOf(words);
  React.useEffect(() => {
    if (error) focusRefused(box.current, FORM, refused);
    // Only when a save ends refused.
  }, [error]);

  const reload = useMutation({
    mutationFn: (o: { sourceId: string; id: string }) =>
      api<VerifiedAnswer[]>(`/v1/admin/sources/${o.sourceId}/answers`).then((list) => list.find((a) => a.id === o.id) ?? null),
    onSuccess: (fresh, o) => {
      // An answer an earlier try saved is someone else's too now: the next save adds these question lines to it, as to
      // an answer the source had. Any other is read again when saving.
      if (earlier.current?.saved.id === o.id) earlier.current = fresh ? { saved: fresh, made: false } : null;
      setReloaded(fresh ? "kept" : "gone");
      setError(null);
    },
  });

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving) return;
    setReloaded(null);
    reload.reset();
    let writing: { sourceId: string; id: string } | null = null;
    // What was submitted, even if the fields change while the requests run.
    const q = question;
    const text = answer;
    // The assistants as ticked now: a source made below is then picked, and the ticks stay as they are.
    const wanted = Object.fromEntries((assistants.data ?? []).map((a) => [a.id, uses(a)]));
    setSaving(true);
    setError(null);
    try {
      let target = sourceId;
      if (target === NEW) {
        // Kept, so trying again after a later step failed reuses it.
        made.current ??= await api<KnowledgeSource>("/v1/admin/sources", {
          method: "POST",
          body: { name: t("Verified answers"), type: "answers", url: null, access: ["public"], maxPages: 1 },
        });
        target = made.current.id;
        setChosen(wanted);
        setPick(target);
      }
      const again = earlier.current?.saved.sourceId === target ? earlier.current : null;
      const existing = again?.saved ?? answerFor(await api<VerifiedAnswer[]>(`/v1/admin/sources/${target}/answers`), q);
      // The one an earlier try made is saved as written now, its first line and mark too.
      const own = Boolean(again?.made);
      const merged = existing && !own ? mergeLines(existing.question, q) : q;
      if (merged.length > VERIFIED_QUESTION_MAX) throw new TooLong(t("The question lines are too long together ({0} of {1} characters): remove some.", merged.length.toLocaleString(lang), VERIFIED_QUESTION_MAX.toLocaleString(lang)));
      // Added to an answer the source has: its first line stays, and so does its mark.
      const mark = fromVisitor && (own || !existing) ? { questionFromVisitor: fromVisitor && firstQuestion(q) === firstQuestion(asked) } : {};
      writing = existing ? { sourceId: target, id: existing.id } : null;
      // With the revision it was read at: a save of someone else's since then is not written over.
      const saved = await api<VerifiedAnswer>(`/v1/admin/sources/${target}/answers`, {
        method: "PUT",
        body: { ...(existing ? { id: existing.id, revision: existing.revision } : {}), question: merged, answer: text, ...(fromVisitor ? { fromVisitor } : {}), ...mark },
      });
      writing = null;
      earlier.current = { saved, made: again ? again.made : !existing };
      for (const a of assistants.data ?? []) {
        const now = added.current.get(a.id) ?? a.sourceIds;
        if (now.includes(target) || !wanted[a.id]) continue;
        // Added on the server, so changes others made to the assistant meanwhile stay.
        const r = await api<Assistant>(`/v1/admin/assistants/${a.id}/sources`, { method: "POST", body: { sourceId: target, changeNote: t("Added verified answers") } });
        added.current.set(a.id, r.sourceIds);
      }
      if (suite !== NEW) {
        // The visitor's wording as the question; the saved answer's document as the source to cite.
        await api(`/v1/admin/evals/${suite}/cases`, {
          method: "POST",
          body: { cases: [{ question: firstQuestion(q), expectedAnswer: text.trim(), expectedSources: saved.documentId ? [saved.documentId] : [], ...(fromVisitor ? { fromVisitor } : {}) }] },
        });
      }
      await Promise.all([queryClient.invalidateQueries({ queryKey: key("sources") }), queryClient.invalidateQueries({ queryKey: key("assistants") })]);
      setSaving(false);
      onSaved?.(saved);
      onClose();
    } catch (err) {
      setOvertaken(changedMeanwhile(err) ? writing : null);
      setLabels(labelsIn(box.current));
      setError(err);
      setSaving(false);
    }
  };

  const loading = sources.isPending || (config && assistants.isPending);
  return (
    <>
      <Dialog open onOpenChange={(o) => o || saving || guard.leave(onClose)}>
        {/* A form with a long answer: the whole screen on a phone, so «Save in» shows its choice whole (also with large
            text); from sm a dialog, its footer in view as in every dialog (the kit's default size). */}
        <DialogContent
          size="reader"
          onCloseAutoFocus={onCloseAutoFocus}
          className="[container-type:scroll-state] tall:has-[>[data-slot=dialog-footer]]:scroll-pb-32 sm:max-w-2xl sm:tall:has-[>[data-slot=dialog-footer]]:scroll-pb-21"
        >
          <DialogHeader>
            <DialogTitle>{t("Save as verified answer")}</DialogTitle>
            <DialogDescription>{t("Assistants that read the answers follow this answer over other sources the next time someone asks.")}</DialogDescription>
          </DialogHeader>
          {sources.isError ? (
            <LoadError title={t("The knowledge sources could not be loaded")} error={sources.error} retry={() => void sources.refetch()} />
          ) : loading ? (
            <div role="status" className="flex items-center gap-2 text-sm text-muted-foreground">
              <Spinner aria-hidden="true" />
              {t("Loading…")}
            </div>
          ) : (
            <form id="verify-form" ref={box} className="flex flex-col gap-4" onSubmit={(e) => void submit(e)}>
              <SelectField
                form={FORM}
                path="sourceId"
                label={t("Save in")}
                value={sourceId}
                onChange={setPick}
                options={[...answerSources.map((s) => [s.id, s.name] as const), [NEW, t("New: {0}", t("Verified answers"))] as const]}
              />
              <AreaField
                form={FORM}
                path="question"
                label={t("Question")}
                required
                rows={2}
                maxLength={VERIFIED_QUESTION_MAX}
                dir="auto"
                value={question}
                onChange={setQuestion}
                hint={t("One question per line: the first is shown, the others are more ways visitors ask it.")}
                refused={refused}
              />
              <p role="status" className="flex items-start gap-2 text-sm font-medium">
                {visitors ? (
                  <>
                    <AlertTriangle aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-warning" />
                    {t(VISITOR_WORDS)}
                  </>
                ) : null}
              </p>
              <AreaField
                form={FORM}
                path="answer"
                label={t("Answer")}
                required
                rows={8}
                maxLength={VERIFIED_ANSWER_MAX}
                dir="auto"
                placeholder={t("The answer, as the assistant should give it. Markdown is fine.")}
                value={answer}
                onChange={setAnswer}
                refused={refused}
              />
              {assistants.data?.length ? (
                <FieldSet>
                  <FieldLegend variant="label">{t("Used by")}</FieldLegend>
                  <div className="flex flex-col gap-2">
                    {assistants.data.map((a) => (
                      <div key={a.id} className="flex items-center gap-2">
                        <Checkbox
                          id={`verify-use-${a.id}`}
                          checked={uses(a)}
                          disabled={reads(a)}
                          onCheckedChange={(v) => setChosen((c) => ({ ...c, [a.id]: v === true }))}
                        />
                        <Label variant="option" htmlFor={`verify-use-${a.id}`}>
                          {a.name}
                        </Label>
                      </div>
                    ))}
                  </div>
                </FieldSet>
              ) : null}
              {suites.data?.length ? (
                <SelectField
                  form={FORM}
                  path="suite"
                  label={t("Also add to a test set")}
                  value={suite}
                  onChange={setSuite}
                  options={[[NEW, t("No")] as const, ...suites.data.map((x) => [x.id, x.name] as const)]}
                  hint={t("Checks on every run that the assistant still gives this answer.")}
                />
              ) : null}
              {reloaded ? (
                <p role="status" className="text-sm">
                  {reloaded === "kept"
                    ? t("Reloaded as saved by the other person, with your changes kept. Check them, then save.")
                    : t("Someone else deleted this answer meanwhile: saving adds it again.")}
                </p>
              ) : null}
              {overtaken && changedMeanwhile(error) ? (
                <div className="flex flex-col items-start gap-2">
                  <ErrorNotice error={error} />
                  <Button type="button" variant="outline" disabled={reload.isPending} onClick={() => reload.mutate(overtaken)}>
                    {reload.isPending ? <Spinner aria-hidden="true" /> : null}
                    {t("Reload and keep my changes")}
                  </Button>
                  {reload.isError ? <ErrorNotice error={reload.error} /> : null}
                </div>
              ) : words ? (
                error instanceof TooLong ? (
                  <Alert variant="destructive">
                    <AlertCircle />
                    <AlertDescription>{words.text}</AlertDescription>
                  </Alert>
                ) : (
                  <ErrorNotice error={error} labels={labels} />
                )
              ) : null}
            </form>
          )}
          {/* On a phone the dialog's padding is 4, not 6: the footer still reaches its edges. */}
          <DialogFooter className="max-sm:-bottom-4 max-sm:-mx-4 max-sm:-mb-4 max-sm:px-4 max-sm:pb-4">
            <Button variant="outline" disabled={saving} onClick={() => guard.leave(onClose)}>
              {t("Cancel")}
            </Button>
            <Button type="submit" form="verify-form" disabled={saving || loading || sources.isError}>
              {saving ? <Spinner aria-hidden="true" /> : null}
              {t("Save")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      {guard.prompt}
    </>
  );
}

/** The question lines together are longer than an answer takes: nothing was sent. */
class TooLong extends Error {}
