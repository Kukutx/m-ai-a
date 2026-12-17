/**
 * Save a question and its answer as a verified answer (views/answers.js verifyAnswerDialog), from wherever a wrong or
 * missing answer shows: an assistant's reply ("Correct this answer"), a question the knowledge did not cover, one
 * rated not helpful. Opened by Conversations, Insights and the Inbox as they move to this console.
 *
 * The answer goes into an answers source (or a new one); a question that source already answers, in any wording,
 * gets its answer replaced instead of a second one. The assistants chosen read the source from then on, and a test
 * set can check the answer on every run. Trying again after a later step failed updates the answer saved the first
 * time, never a second one, and the dialog says what is saved and what is not yet. A save someone else's save overtook
 * (409 `changed`) keeps what was typed and offers to read the answer again.
 *
 * When the source already answers the question, the Answer starts from the saved answer, and the dialog says so: a save
 * replaces it, and nobody replaces what they did not see. From a visitor's conversation (`conversationId`), what the
 * visitor wrote about themselves (e-mail addresses, phone numbers, tax codes, IBANs, VAT and card numbers) is hidden in
 * the question and the answer before anything is saved, and the dialog says what was hidden and that names and postal
 * addresses are left for the person to check (e-mails and numbers too, when the conversation was too long to read in
 * full, or the assistant read pictures or results of actions, which cannot be compared); the server hides it again on
 * saving.
 */
import * as React from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { VERIFIED_ANSWER_MAX, VERIFIED_QUESTION_MAX, type Assistant, type KnowledgeSource, type PiiKind, type VerifiedAnswer, type VisitorDataMasked } from "@m-ai-a/protocol";
import { Alert, AlertDescription } from "@m-ai-a/ui/components/alert";
import { Button } from "@m-ai-a/ui/components/button";
import { Checkbox } from "@m-ai-a/ui/components/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@m-ai-a/ui/components/dialog";
import { FieldLegend, FieldSet } from "@m-ai-a/ui/components/field";
import { Label } from "@m-ai-a/ui/components/label";
import { Spinner } from "@m-ai-a/ui/components/spinner";
import { useI18n } from "@m-ai-a/ui/i18n";
import { AlertCircle, AlertTriangle, EyeOff, Info } from "lucide-react";
import { answerFor, firstQuestion, mergeLines, VISITOR_WORDS } from "../../../knowledge/answers";
import { api } from "../../../session/api";
import { useQueryKey, useSession } from "../../../session/session";
import { changedMeanwhile, ErrorNotice, errorWords, LoadError } from "../../../shell/ErrorNotice";
import { useUnsavedGuard } from "../../../shell/unsaved";
import { useTestSets } from "../../../testSets";
import { listOf, maskedText } from "../../../words";
import { AreaField, focusRefused, labelsIn, refusedOf, SelectField } from "../fields";

const FORM = "verify";
const NEW = "";
/** The server's marker of each kind of personal data, as maskedText puts it in words. */
const MARKER: Record<PiiKind, string> = { email: "[email]", taxId: "[tax id]", iban: "[iban]", vat: "[vat]", card: "[card]", phone: "[phone]" };
type Unchecked = VisitorDataMasked["unchecked"][number];

export interface VerifyAnswerProps {
  /** The question, as the visitor or the team asked it. */
  question: string;
  /** A starting point for the answer (an assistant's reply without its citation marks), or empty. */
  answer?: string;
  /** The assistant of the conversation, which then reads the answers source; none: every assistant, for a new one. */
  assistantId?: string | null;
  /** The question is a visitor's words: masked by the server, and marked until its first line is rewritten. */
  fromVisitor?: boolean;
  /** The visitor's conversation it comes from: what the visitor wrote about themselves is hidden before saving. */
  conversationId?: string;
  /** The answer is saved (then the dialog closes): the page that opened it says so where it was opened. */
  onSaved?: (saved: VerifiedAnswer) => void;
  onClose: () => void;
  onCloseAutoFocus?: (e: Event) => void;
}

export function VerifyAnswerDialog({ question: asked, answer: suggested = "", assistantId = null, fromVisitor = false, conversationId, onSaved, onClose, onCloseAutoFocus }: VerifyAnswerProps) {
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
  // What the visitor wrote about themselves, hidden before the fields are shown (and before saving, below).
  const shown = useQuery({
    queryKey: key("conversation", conversationId, "without-visitor-data", asked, suggested),
    enabled: Boolean(conversationId),
    staleTime: Infinity,
    queryFn: ({ signal }) =>
      api<VisitorDataMasked>(`/v1/admin/conversations/${conversationId}/without-visitor-data`, { method: "POST", body: { texts: [asked, suggested] }, signal }),
  });
  const [hiddenLater, setHiddenLater] = React.useState<PiiKind[]>([]);
  const hidden = [...new Set([...(shown.data?.masked ?? []), ...hiddenLater])];
  /** More details than the server compares: every one was hidden, whoever wrote it. */
  const [everyLater, setEveryLater] = React.useState(false);
  const everyDetail = Boolean(shown.data?.everyDetail) || everyLater;
  /** The conversation was too long to read in full: what was not read is not hidden either. */
  const [partialLater, setPartialLater] = React.useState(false);
  const partial = Boolean(shown.data?.partial) || partialLater;
  /** The assistant read pictures or results of actions, which are not kept to compare with. */
  const [uncheckedLater, setUncheckedLater] = React.useState<Unchecked[]>([]);
  const unchecked = [...new Set([...(shown.data?.unchecked ?? []), ...uncheckedLater])];
  const startQuestion = shown.data ? maskedText(t, shown.data.texts[0]) : asked;
  // The source's answers: a question it already answers starts from the saved answer.
  const answersHere = useQuery({
    queryKey: key("sources", sourceId, "answers"),
    enabled: sourceId !== NEW,
    queryFn: ({ signal }) => api<VerifiedAnswer[]>(`/v1/admin/sources/${sourceId}/answers`, { signal }),
  });
  /** What was typed, by field; null: the field still shows what it starts from. */
  const [typedQuestion, setQuestion] = React.useState<string | null>(null);
  const [typedAnswer, setAnswer] = React.useState<string | null>(null);
  const question = typedQuestion ?? startQuestion;
  const existing = sourceId !== NEW && answersHere.data ? (answerFor(answersHere.data, question) ?? null) : null;
  const startAnswer = existing ? existing.answer : shown.data ? maskedText(t, shown.data.texts[1]) : suggested;
  const answer = typedAnswer ?? startAnswer;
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
  /** Steps not done when a later step failed after the answer was saved. */
  const [unfinished, setUnfinished] = React.useState<string[] | null>(null);
  const box = React.useRef<HTMLFormElement>(null);
  const content = React.useRef<HTMLDivElement>(null);
  const failure = React.useRef<HTMLDivElement>(null);
  const hiddenNote = React.useRef<HTMLParagraphElement>(null);
  const partialNote = React.useRef<HTMLParagraphElement>(null);
  const uncheckedNote = React.useRef<HTMLParagraphElement>(null);
  /** The line a save stopped to show, focused as soon as it is in the page (it may be new). */
  const [noteToFocus, setNoteToFocus] = React.useState<"hidden" | "partial" | "unchecked" | null>(null);
  React.useLayoutEffect(() => {
    if (!noteToFocus) return;
    ({ hidden: hiddenNote, partial: partialNote, unchecked: uncheckedNote })[noteToFocus].current?.focus();
    setNoteToFocus(null);
  }, [noteToFocus]);
  const existingNote = React.useRef<HTMLParagraphElement>(null);
  /** The first field has had the focus once the form showed. */
  const started = React.useRef(false);
  const dirty = (typedQuestion !== null && typedQuestion !== startQuestion) || (typedAnswer !== null && typedAnswer !== startAnswer);
  const guard = useUnsavedGuard(dirty && !saving);

  const reads = (a: Assistant) => (added.current.get(a.id) ?? a.sourceIds).includes(sourceId);
  // Assistants that should use the answer: those already reading the source, plus this conversation's assistant (or
  // every assistant, for a new source with no conversation behind it).
  const uses = (a: Assistant) => reads(a) || (chosen[a.id] ?? (assistantId ? a.id === assistantId : sourceId === NEW));
  const visitors = fromVisitor && firstQuestion(question) === firstQuestion(startQuestion);

  const words = error ? (error instanceof TooLong ? { text: error.message, technical: null, fields: [] } : errorWords({ t, lang }, error, labels)) : null;
  const refused = refusedOf(words);
  React.useEffect(() => {
    if (!error) return;
    // A refused field gets the focus; otherwise the reason (or its retry): announced, scrolled into view above the
    // actions, and the focus is not lost with the Save button.
    if (refused.size) focusRefused(box.current, FORM, refused);
    else ((overtaken ? failure.current?.querySelector<HTMLElement>("button") : null) ?? failure.current)?.focus();
    // Only when a save ends refused.
  }, [error]);

  const reload = useMutation({
    mutationFn: (o: { sourceId: string; id: string }) =>
      api<VerifiedAnswer[]>(`/v1/admin/sources/${o.sourceId}/answers`).then((list) => {
        // The source's answers as read now: the next save compares with these.
        queryClient.setQueryData(key("sources", o.sourceId, "answers"), list);
        return list.find((a) => a.id === o.id) ?? null;
      }),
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
    /** The saved answer the person saw in the Answer field (or was told about). */
    const seen = existing;
    // The assistants as ticked now: a source made below is then picked, and the ticks stay as they are.
    const wanted = Object.fromEntries((assistants.data ?? []).map((a) => [a.id, uses(a)]));
    setSaving(true);
    setError(null);
    setUnfinished(null);
    let savedNow = false;
    let target = sourceId;
    try {
      if (conversationId) {
        // What the visitor wrote about themselves, typed or pasted since: hidden and shown first, saved on the next try;
        // so is a conversation grown meanwhile too long to read in full, or with pictures or actions it did not have.
        const check = await api<VisitorDataMasked>(`/v1/admin/conversations/${conversationId}/without-visitor-data`, { method: "POST", body: { texts: [q, text] } });
        const grown = check.partial && !partial;
        const newlyUnchecked = check.unchecked.filter((u) => !unchecked.includes(u));
        if (grown) setPartialLater(true);
        if (newlyUnchecked.length) setUncheckedLater((was) => [...was, ...newlyUnchecked]);
        if (check.masked.length || grown || newlyUnchecked.length) {
          if (check.masked.length) {
            setQuestion(maskedText(t, check.texts[0]));
            setAnswer(maskedText(t, check.texts[1]));
            setHiddenLater((was) => [...new Set([...was, ...check.masked])]);
            if (check.everyDetail) setEveryLater(true);
          }
          setSaving(false);
          setNoteToFocus(check.masked.length ? "hidden" : grown ? "partial" : "unchecked");
          return;
        }
      }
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
      const list = again ? null : await api<VerifiedAnswer[]>(`/v1/admin/sources/${target}/answers`);
      const found = again?.saved ?? answerFor(list ?? [], q);
      if (list && found && found.id !== seen?.id) {
        // Saved meanwhile, or not read yet: shown first, since saving replaces it.
        queryClient.setQueryData(key("sources", target, "answers"), list);
        setSaving(false);
        requestAnimationFrame(() => existingNote.current?.focus());
        return;
      }
      // As it was seen, at that revision: a change since then is refused (409) and read again below, not written over.
      const existing = found && seen && found.id === seen.id && !again ? seen : found;
      // The one an earlier try made is saved as written now, its first line and mark too.
      const own = Boolean(again?.made);
      const merged = existing && !own ? mergeLines(existing.question, q) : q;
      if (merged.length > VERIFIED_QUESTION_MAX) throw new TooLong(t("The question lines are too long together ({0} of {1} characters): remove some.", merged.length.toLocaleString(lang), VERIFIED_QUESTION_MAX.toLocaleString(lang)));
      // Added to an answer the source has: its first line stays, and so does its mark.
      const mark = fromVisitor && (own || !existing) ? { questionFromVisitor: fromVisitor && firstQuestion(q) === firstQuestion(startQuestion) } : {};
      writing = existing ? { sourceId: target, id: existing.id } : null;
      // With the revision it was read at: a save of someone else's since then is not written over.
      const saved = await api<VerifiedAnswer>(`/v1/admin/sources/${target}/answers`, {
        method: "PUT",
        body: { ...(existing ? { id: existing.id, revision: existing.revision } : {}), question: merged, answer: text, ...(fromVisitor ? { fromVisitor } : {}), ...(conversationId ? { conversationId } : {}), ...mark },
      });
      writing = null;
      savedNow = true;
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
          body: {
            cases: [
              {
                question: firstQuestion(q),
                expectedAnswer: text.trim(),
                expectedSources: saved.documentId ? [saved.documentId] : [],
                ...(fromVisitor ? { fromVisitor } : {}),
                ...(conversationId ? { conversationId } : {}),
              },
            ],
          },
        });
      }
      await Promise.all([queryClient.invalidateQueries({ queryKey: key("sources") }), queryClient.invalidateQueries({ queryKey: key("assistants") })]);
      setSaving(false);
      onSaved?.(saved);
      onClose();
    } catch (err) {
      // Saved, but a later step failed: what is not done yet, which saving again finishes (the answer is updated, not
      // saved twice; the assistants already added are skipped; the test case is the last step, so it was not added).
      if (savedNow) {
        const missing = (assistants.data ?? []).filter((a) => wanted[a.id] && !(added.current.get(a.id) ?? a.sourceIds).includes(target)).map((a) => t("used by {0}", a.name));
        const set = suites.data?.find((x) => x.id === suite);
        if (set) missing.push(t("added to the test set {0}", set.name));
        if (missing.length) setUnfinished(missing);
      }
      setOvertaken(changedMeanwhile(err) ? writing : null);
      setLabels(labelsIn(box.current));
      setError(err);
      setSaving(false);
    }
  };

  // The saved answer and what is hidden are read before the fields show, so neither changes under the person's eyes.
  const loading =
    sources.isPending || (config && assistants.isPending) || (Boolean(conversationId) && shown.isPending) || (pick === null && sourceId !== NEW && answersHere.isPending);
  /** The first field, once the form shows: not Cancel, the first thing that can take the focus while it loads. */
  const toFirstField = () => {
    const first = box.current?.querySelector<HTMLElement>("select, textarea, input");
    if (!first || started.current) return Boolean(first);
    started.current = true;
    first.focus();
    return true;
  };
  React.useEffect(() => {
    if (!loading && content.current?.contains(document.activeElement)) toFirstField();
    // When loading ends with the focus still on the dialog itself.
  }, [loading]);
  // Closing after the answer was saved but a later step failed: the page shows it as saved.
  const close = () => {
    if (earlier.current) onSaved?.(earlier.current.saved);
    onClose();
  };
  return (
    <>
      <Dialog open onOpenChange={(o) => o || saving || guard.leave(close)}>
        <DialogContent
          ref={content}
          onOpenAutoFocus={(e) => {
            e.preventDefault();
            if (!toFirstField()) content.current?.focus();
          }}
          onCloseAutoFocus={onCloseAutoFocus}
          className="sm:max-w-2xl"
        >
          <DialogHeader>
            <DialogTitle>{t("Save as verified answer")}</DialogTitle>
            <DialogDescription>{t("Assistants that read the answers follow this answer over other sources the next time someone asks.")}</DialogDescription>
          </DialogHeader>
          {sources.isError ? (
            <LoadError title={t("The knowledge sources could not be loaded")} error={sources.error} retry={() => void sources.refetch()} />
          ) : shown.isError ? (
            <LoadError title={t("The conversation could not be loaded")} error={shown.error} retry={() => void shown.refetch()} />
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
              {hidden.length ? (
                <p ref={hiddenNote} tabIndex={-1} role="status" className="flex items-start gap-2 text-sm outline-none">
                  <EyeOff aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
                  {/* A tax code or a card number is hidden whoever wrote it (a picture the assistant read, say), and so is every
                      detail of texts that hold many: no reason given. */}
                  {everyDetail || hidden.some((k) => k === "taxId" || k === "card")
                    ? t("Hidden: {0}. It stays hidden when saved.", listOf(lang, hidden.map((k) => maskedText(t, MARKER[k]))))
                    : t("Hidden because the visitor wrote it about themselves: {0}. It stays hidden when saved.", listOf(lang, hidden.map((k) => maskedText(t, MARKER[k]))))}
                </p>
              ) : null}
              {conversationId ? (
                <p className="text-sm text-muted-foreground">
                  {t("Only e-mails, phone numbers, tax codes, IBANs, VAT and card numbers are hidden. Check names, addresses, birth dates and ID numbers yourself.")}
                </p>
              ) : null}
              {conversationId && partial ? (
                <p ref={partialNote} tabIndex={-1} role="status" className="flex items-start gap-2 text-sm font-medium outline-none">
                  <AlertTriangle aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-warning" />
                  {t("The conversation is too long to check in full: check e-mails and numbers too.")}
                </p>
              ) : null}
              {conversationId && unchecked.length ? (
                <p ref={uncheckedNote} tabIndex={-1} role="status" className="flex items-start gap-2 text-sm font-medium outline-none">
                  <AlertTriangle aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-warning" />
                  {unchecked.length > 1
                    ? t("The visitor sent pictures and the assistant used actions, which are not checked: check e-mails and numbers too.")
                    : unchecked[0] === "images"
                      ? t("The visitor sent pictures, which are not checked: check e-mails and numbers too.")
                      : t("The assistant used actions, whose results are not checked: check e-mails and numbers too.")}
                </p>
              ) : null}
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
              {existing ? (
                <p ref={existingNote} tabIndex={-1} role="status" className="flex items-start gap-2 text-sm outline-none">
                  <Info aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
                  {t("This question already has a verified answer here: the Answer shows it, and saving replaces it.")}
                </p>
              ) : null}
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
              {/* What failed, at the foot of the form just above the actions; it takes the focus, so it scrolls into view. */}
              <div ref={failure} tabIndex={-1} className="flex flex-col items-start gap-2 outline-none empty:hidden">
                {unfinished ? (
                  <p className="flex items-start gap-2 text-sm font-medium">
                    <AlertTriangle aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-warning" />
                    {t("The answer is saved, but it is not yet {0}. Saving again finishes this, without saving anything twice.", listOf(lang, unfinished))}
                  </p>
                ) : null}
                {overtaken && changedMeanwhile(error) ? (
                  <>
                    <ErrorNotice error={error} />
                    <Button type="button" variant="outline" disabled={reload.isPending} onClick={() => reload.mutate(overtaken)}>
                      {reload.isPending ? <Spinner aria-hidden="true" /> : null}
                      {t("Reload and keep my changes")}
                    </Button>
                    {reload.isError ? <ErrorNotice error={reload.error} /> : null}
                  </>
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
              </div>
            </form>
          )}
          <DialogFooter>
            <Button variant="outline" disabled={saving} onClick={() => guard.leave(close)}>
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
