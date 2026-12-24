/**
 * Save a question and its answer as a verified answer (views/answers.js verifyAnswerDialog), from wherever a wrong or
 * missing answer shows: an assistant's reply ("Correct this answer"), a question the knowledge did not cover, one
 * rated not helpful. Opened by Conversations, Insights and the Inbox as they move to this console.
 *
 * The answer goes into an answers source (or a new one); a question that source already answers, in any wording,
 * gets its answer replaced instead of a second one, never unseen: the window opens on the answer that is there, and
 * asks before it replaces one it did not show (another wording typed here, one saved meanwhile). The assistants chosen
 * read the source from then on, and a test set can check the answer on every run. Trying again after a later step
 * failed updates the answer saved the first time, never a second one. A save someone else's save overtook (409
 * `changed`) keeps what was typed and offers to read the answer again.
 *
 * What the answer is written for goes with the save (`origin`), so the gap or the reply counts as answered though the
 * question is rewritten here; it does only once every assistant concerned reads the answer, so the window says it
 * when one will not.
 */
import * as React from "react";
import { useMutation, useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  VERIFIED_ANSWER_MAX,
  VERIFIED_QUESTION_MAX,
  type AnswerWritten,
  type Assistant,
  type KnowledgeSource,
  type VerifiedAnswer,
  type VerifiedAnswerInput,
  type VerifiedAnswerSaved,
} from "@m-ai-a/protocol";
import { Alert, AlertDescription } from "@m-ai-a/ui/components/alert";
import { Button } from "@m-ai-a/ui/components/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@m-ai-a/ui/components/dialog";
import { FieldLegend, FieldSet } from "@m-ai-a/ui/components/field";
import { Spinner } from "@m-ai-a/ui/components/spinner";
import { useI18n } from "@m-ai-a/ui/i18n";
import { AlertCircle } from "lucide-react";
import { answerFor, firstQuestion, mergeLines } from "../../../knowledge/answers";
import { VisitorWords } from "../../../knowledge/VisitorWords";
import { intoView } from "../../../inView";
import { api } from "../../../session/api";
import { useQueryKey, useSession } from "../../../session/session";
import { changedMeanwhile, ErrorNotice, errorWords, LoadError } from "../../../shell/ErrorNotice";
import { CheckField, FORM_STACK, Note } from "../../../shell/form";
import { useUnsavedGuard } from "../../../shell/unsaved";
import { useTestSets } from "../../../testSets";
import { AreaField, focusRefused, labelsIn, refusedOf, SelectField } from "../../../shell/formFields";
import { listOf, maskedText, maskedWords, sentences } from "../../../words";
import { ANSWERS_FIRST, QUESTION_LINES, QUESTION_LINES_MORE } from "./words";

const FORM = "verify";
const NEW = "";

export interface VerifyAnswerProps {
  /** The question, as the visitor or the team asked it. */
  question: string;
  /** A starting point for the answer (an assistant's reply without its citation marks), or empty. */
  answer?: string;
  /** The assistant of the conversation, which then reads the answers source. */
  assistantId?: string | null;
  /**
   * A gap's question: the assistants it was asked in, which then read the source. With neither: every assistant, for a
   * new source.
   */
  askedIn?: readonly string[];
  /** What the answer is written for: the reply it corrects, or the gap it closes. */
  origin?: VerifiedAnswerInput["origin"];
  /**
   * The answer is a colleague's reply to one person (1.0.60): the window says what to take out before anybody else reads it.
   * `hidden`: some of it is masked, and it is not saved while the words for that are in it.
   */
  colleague?: { hidden: boolean } | null;
  /** The question is a visitor's words: masked by the server, and marked until its first line is rewritten. */
  fromVisitor?: boolean;
  /**
   * The answer is saved: the page that opened the window says so where it was opened. `inUse`: whether every assistant
   * concerned reads it, so the gap or the reply counts as answered; null when this console cannot tell.
   */
  onSaved?: (written: AnswerWritten, state: { inUse: boolean | null }) => void;
  onClose: () => void;
  onCloseAutoFocus?: (e: Event) => void;
}

const NOBODY: readonly string[] = [];

export function VerifyAnswerDialog({
  question: asked,
  answer: suggested = "",
  assistantId = null,
  askedIn = NOBODY,
  origin,
  colleague = null,
  fromVisitor = false,
  onSaved,
  onClose,
  onCloseAutoFocus,
}: VerifyAnswerProps) {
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
  // Each source's answers, for the one the question already has. A list that cannot be read counts as empty here: the
  // save reads it again.
  const lists = useQueries({
    queries: answerSources.map((s) => ({
      queryKey: key("sources", s.id, "answers"),
      queryFn: ({ signal }: { signal: AbortSignal }) => api<VerifiedAnswer[]>(`/v1/admin/sources/${s.id}/answers`, { signal }),
    })),
  });
  const answerIn = (list: readonly VerifiedAnswer[] | undefined, text: string) => answerFor(list ?? [], text, (line) => maskedText(t, line));
  // A visitor's message is one question, whatever its lines (a greeting on the first): one line here, as the server
  // compares it, so it neither opens on another question's answer nor adds to it.
  const [prefill] = React.useState(() => (fromVisitor ? mergeLines(asked, "").replaceAll("\n", " ") : asked));
  const [question, setQuestion] = React.useState(prefill);
  /** The question whose answer the window shows: as it opened, then as it is when another source is picked. */
  const [lookup, setLookup] = React.useState(prefill);
  const had = answerSources.map((s, i) => ({ sourceId: s.id, answer: answerIn(lists[i]?.data, lookup) }));
  const [pick, setPick] = React.useState<string | null>(null);
  const sourceId = pick ?? had.find((x) => x.answer)?.sourceId ?? answerSources[0]?.id ?? NEW;
  /** The answer the question already has in that source: its text is in the field until the person types. */
  const shown = had.find((x) => x.sourceId === sourceId)?.answer;
  const filled = shown?.answer ?? suggested;
  const [typed, setTyped] = React.useState<string | null>(null);
  const answer = typed ?? filled;
  /**
   * The answers whose text this window showed, or that the person agreed to replace, each with the revision it had then:
   * a save goes over no other, and one saved since by someone else is refused (409 `changed`).
   */
  const seen = React.useRef(new Map<string, number>());
  React.useEffect(() => {
    if (typed === null && shown) seen.current.set(shown.id, shown.revision);
  }, [typed, shown]);
  /** An answer the question has that this window did not show: replaced only once the person agrees, its text in view. */
  const [replacing, setReplacing] = React.useState<{ answer: VerifiedAnswer; source: string } | null>(null);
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
  /** The test set an earlier try added the question to, so trying again does not add it twice. */
  const caseIn = React.useRef(NEW);
  /** The texts as last saved here: with an answer saved and the window still open, only what changed since is unsaved. */
  const [kept, setKept] = React.useState<{ question: string; answer: string } | null>(null);
  /** Saved, with something still to say: not marked as written for the question, or not read by the reply's assistant. */
  const [after, setAfter] = React.useState<{ kind: "unmarked" | "unread"; at: string; source: string } | null>(null);
  const noticeRef = React.useRef<HTMLDivElement>(null);
  const closeRef = React.useRef<HTMLButtonElement>(null);
  /** The answer a save found saved by someone else meanwhile (409 `changed`), to read again. */
  const [overtaken, setOvertaken] = React.useState<{ sourceId: string; id: string } | null>(null);
  const [reloaded, setReloaded] = React.useState<"kept" | "gone" | null>(null);
  const box = React.useRef<HTMLFormElement>(null);
  const dirty = question !== (kept?.question ?? prefill) || answer !== (kept?.answer ?? filled);
  const guard = useUnsavedGuard(dirty && !saving);

  const reads = (a: Assistant) => (added.current.get(a.id) ?? a.sourceIds).includes(sourceId);
  // The assistants concerned: the one that gave the reply, or those the question was asked in (less any deleted since).
  const concerned = (assistants.data ?? []).filter((a) => (assistantId ? a.id === assistantId : askedIn.includes(a.id)));
  // Assistants that should use the answer: those already reading the source, plus those concerned (with none, every
  // assistant for a new source).
  const uses = (a: Assistant) => reads(a) || (chosen[a.id] ?? (concerned.length ? concerned.includes(a) : sourceId === NEW));
  const left = concerned.filter((a) => !uses(a)).map((a) => a.name);
  const visitors = fromVisitor && firstQuestion(question) === firstQuestion(prefill);

  const words = error ? (error instanceof NotSent ? { text: error.message, technical: null, fields: [] } : errorWords({ t, lang }, error, labels)) : null;
  const refused = refusedOf(words);
  React.useEffect(() => {
    if (error) focusRefused(box.current, FORM, refused);
    // Only when a save ends refused.
  }, [error]);
  React.useEffect(() => {
    // The form gives way to the note: the focus goes to the button left.
    if (after?.kind === "unread") closeRef.current?.focus();
    else if (after || replacing) noticeRef.current?.scrollIntoView?.({ block: "center" });
  }, [after, replacing]);

  const reload = useMutation({
    mutationFn: (o: { sourceId: string; id: string }) =>
      api<VerifiedAnswer[]>(`/v1/admin/sources/${o.sourceId}/answers`).then((list) => list.find((a) => a.id === o.id) ?? null),
    onSuccess: (fresh, o) => {
      // An answer an earlier try saved is someone else's too now: the next save adds these question lines to it, as to
      // an answer the source had. Any other is read again when saving.
      if (earlier.current?.saved.id === o.id) earlier.current = fresh ? { saved: fresh, made: false } : null;
      if (fresh) seen.current.set(fresh.id, fresh.revision);
      setReloaded(fresh ? "kept" : "gone");
      setError(null);
    },
  });

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving) return;
    setReloaded(null);
    setReplacing(null);
    reload.reset();
    let writing: { sourceId: string; id: string } | null = null;
    // What was submitted, even if the fields change while the requests run.
    const q = question;
    const text = answer;
    setTyped(text);
    // The assistants as ticked now: a source made below is then picked, and the ticks stay as they are.
    const wanted = Object.fromEntries((assistants.data ?? []).map((a) => [a.id, uses(a)]));
    setSaving(true);
    setError(null);
    setAfter(null);
    try {
      // Every visitor would read «[phone number hidden]».
      const still = colleague ? maskedWords(t, text) : undefined;
      if (still) throw new NotSent(t("The answer still says “{0}”: write what everyone may read, or take it out.", still));
      let target = sourceId;
      if (target === NEW) {
        // Kept, so trying again after a later step failed reuses it.
        made.current ??= await api<KnowledgeSource>("/v1/admin/sources", {
          method: "POST",
          body: { name: t("Verified answers"), type: "answers", url: null, access: ["public"], maxPages: 1 },
        });
        target = made.current.id;
        setChosen(wanted);
      }
      setPick(target);
      const source = made.current?.id === target ? made.current.name : (answerSources.find((s) => s.id === target)?.name ?? "");
      const again = earlier.current?.saved.sourceId === target ? earlier.current : null;
      const existing = again?.saved ?? answerIn(await api<VerifiedAnswer[]>(`/v1/admin/sources/${target}/answers`), q);
      if (existing && !again && !seen.current.has(existing.id) && existing.answer.trim() !== text.trim()) {
        setSaving(false);
        return setReplacing({ answer: existing, source });
      }
      const revision = existing && !again ? (seen.current.get(existing.id) ?? existing.revision) : existing?.revision;
      // The one an earlier try made is saved as written now, its first line and mark too.
      const own = Boolean(again?.made);
      const merged = existing && !own ? mergeLines(existing.question, q) : q;
      if (merged.length > VERIFIED_QUESTION_MAX) throw new NotSent(t("The question lines are too long together ({0} of {1} characters): remove some.", merged.length.toLocaleString(lang), VERIFIED_QUESTION_MAX.toLocaleString(lang)));
      // Added to an answer the source has: its first line stays, and so does its mark.
      const mark = fromVisitor && (own || !existing) ? { questionFromVisitor: firstQuestion(q) === firstQuestion(prefill) } : {};
      writing = existing ? { sourceId: target, id: existing.id } : null;
      // With the revision it was shown at: a save of someone else's since then is not written over.
      const saved = await api<VerifiedAnswerSaved>(`/v1/admin/sources/${target}/answers`, {
        method: "PUT",
        body: {
          ...(existing ? { id: existing.id, revision } : {}),
          question: merged,
          answer: text,
          ...(fromVisitor ? { fromVisitor } : {}),
          ...mark,
          ...(origin ? { origin } : {}),
        },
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
      if (suite !== NEW && caseIn.current !== suite) {
        // The visitor's wording as the question; the saved answer's document as the source to cite.
        await api(`/v1/admin/evals/${suite}/cases`, {
          method: "POST",
          body: { cases: [{ question: firstQuestion(q), expectedAnswer: text.trim(), expectedSources: saved.documentId ? [saved.documentId] : [], ...(fromVisitor ? { fromVisitor } : {}) }] },
        });
        caseIn.current = suite;
      }
      await Promise.all([queryClient.invalidateQueries({ queryKey: key("sources") }), queryClient.invalidateQueries({ queryKey: key("assistants") })]);
      setSaving(false);
      setKept({ question: q, answer: text });
      const said = { at: new Date(saved.updatedAt).toLocaleTimeString(lang, { hour: "2-digit", minute: "2-digit" }), source };
      // Saved, but not linked to the reply or the gap: the window stays, and Save sends the same answer again, which
      // links it.
      if (saved.origin?.linked === false) return setAfter({ kind: "unmarked", ...said });
      // Whether every assistant concerned reads it; a role that cannot read the assistants has the server's word, which
      // it gives for a reply.
      const known = assistants.data;
      const ids = assistantId ? [assistantId] : askedIn;
      const now = (id: string) => known?.some((a) => a.id === id && (added.current.get(id) ?? a.sourceIds).includes(target)) ?? false;
      const inUse = known ? (ids.length ? ids.every(now) : known.some((a) => now(a.id))) : (saved.origin?.corrected ?? null);
      onSaved?.({ sourceId: target, answerId: saved.id, at: saved.updatedAt }, { inUse });
      // They could not see it before saving: said here, before the window closes.
      if (!known && inUse === false) return setAfter({ kind: "unread", ...said });
      onClose();
    } catch (err) {
      setOvertaken(changedMeanwhile(err) ? writing : null);
      setLabels(labelsIn(box.current));
      setError(err);
      setSaving(false);
    }
  };

  // The answers only as the window opens: a list read after a save leaves the form where it is.
  const loading = sources.isPending || (config && assistants.isPending) || (!saving && !kept && lists.some((l) => l.isPending));
  return (
    <>
      <Dialog open onOpenChange={(o) => o || saving || guard.leave(onClose)}>
        {/* A form with a long answer: the whole screen on a phone, so «Save in» shows its choice whole (also with large
            text); from sm a dialog. */}
        <DialogContent size="reader" onCloseAutoFocus={onCloseAutoFocus} className="sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>{t("Save as verified answer")}</DialogTitle>
            <DialogDescription>{t(ANSWERS_FIRST)}</DialogDescription>
          </DialogHeader>
          {sources.isError ? (
            <LoadError title={t("The knowledge sources could not be loaded")} error={sources.error} retry={() => void sources.refetch()} />
          ) : loading ? (
            <div role="status" className="flex items-center gap-2 text-sm text-muted-foreground">
              <Spinner aria-hidden="true" />
              {t("Loading…")}
            </div>
          ) : after?.kind === "unread" ? (
            <div role="status">
              <Note id="verify-after">
                {t("Verified answer saved at {0}, but the assistant that gave this reply does not read “{1}”: an admin can add it to that assistant's knowledge.", after.at, after.source)}
              </Note>
            </div>
          ) : (
            <form id="verify-form" ref={box} className={FORM_STACK} onSubmit={(e) => void submit(e)}>
              <SelectField
                form={FORM}
                path="sourceId"
                label={t("Save in")}
                value={sourceId}
                onChange={(id) => {
                  // Another source: its answer to the question as it is now, unless the text here was edited.
                  if (typed === filled) setTyped(null);
                  setLookup(question);
                  setPick(id);
                }}
                options={[...answerSources.map((s) => [s.id, s.name] as const), [NEW, t("New: {0}", t("Verified answers"))] as const]}
              />
              {colleague ? (
                <Note id="verify-colleague">
                  {sentences(
                    lang,
                    t("A colleague wrote this to one person: take out names and whatever concerns only them. The assistant will give it to anyone who asks."),
                    colleague.hidden && t("Phone numbers, e-mail addresses and the like are hidden: write back only the office's."),
                  )}
                </Note>
              ) : null}
              {/* The note on visitors' words belongs to the question: no gap of its own while it is empty. */}
              <div className="flex flex-col">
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
                value={answer}
                onChange={setTyped}
                refused={refused}
              />
              {/* The question has an answer already, and that one shows: the colleague's, one press away. */}
              {colleague && shown && typed === null ? (
                <div className="flex flex-wrap items-center gap-x-3 gap-y-2 text-sm">
                  <span>{t("This question already has a verified answer: it is the one above.")}</span>
                  <Button type="button" variant="outline" size="sm" onClick={() => setTyped(suggested)}>
                    {t("Use the colleague's reply")}
                  </Button>
                </div>
              ) : null}
              {assistants.data?.length ? (
                <FieldSet>
                  <FieldLegend variant="label">{t("Used by")}</FieldLegend>
                  <div className="flex flex-col">
                    <div className="flex flex-col gap-3">
                      {assistants.data.map((a) => (
                        <CheckField
                          key={a.id}
                          id={`verify-use-${a.id}`}
                          label={a.name}
                          checked={uses(a)}
                          disabled={reads(a)}
                          reason={reads(a) ? t("It already reads these answers.") : undefined}
                          onChange={(v) => setChosen((c) => ({ ...c, [a.id]: v }))}
                        />
                      ))}
                    </div>
                    {/* An assistant concerned without its tick: what that means, said as it is unticked. */}
                    <div role="status" className="not-empty:mt-3">
                      {left.length ? (
                        <Note id="verify-left">
                          {assistantId
                            ? t("{0} gave this reply: without the tick it goes on answering as before.", listOf(lang, left))
                            : t("The question was asked to {0}: without the tick it stays open there.", listOf(lang, left))}
                        </Note>
                      ) : null}
                    </div>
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
                <div ref={intoView} className="flex flex-col items-start gap-2">
                  <ErrorNotice error={error} />
                  <Button type="button" variant="outline" disabled={reload.isPending} onClick={() => reload.mutate(overtaken)}>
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
                  {error instanceof NotSent ? (
                    <Alert variant="destructive">
                      <AlertCircle />
                      <AlertDescription>{words.text}</AlertDescription>
                    </Alert>
                  ) : (
                    <ErrorNotice error={error} labels={labels} />
                  )}
                </div>
              ) : null}
              {replacing ? (
                <div ref={noticeRef} role="alert" className="flex flex-col items-start gap-3">
                  <Note id="verify-replace">{t("Replace the answer this question already has? It is in “{0}”: yours takes its place.", replacing.source)}</Note>
                  <p dir="auto" className="line-clamp-6 border-s-2 ps-3 text-sm wrap-anywhere whitespace-pre-wrap text-muted-foreground">
                    {replacing.answer.answer}
                  </p>
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => {
                      seen.current.set(replacing.answer.id, replacing.answer.revision);
                      box.current?.requestSubmit();
                    }}
                  >
                    {t("Replace")}
                  </Button>
                </div>
              ) : null}
              {after ? (
                <div ref={noticeRef} role="alert">
                  <Note id="verify-after">
                    {t("Verified answer saved at {0}, but it could not be marked as written for this question: save it again to mark it.", after.at)}
                  </Note>
                </div>
              ) : null}
            </form>
          )}
          {after?.kind === "unread" ? (
            <DialogFooter>
              <Button ref={closeRef} variant="outline" onClick={onClose}>
                {t("Close")}
              </Button>
            </DialogFooter>
          ) : (
            <DialogFooter>
              <Button variant="outline" disabled={saving} onClick={() => guard.leave(onClose)}>
                {after ? t("Close") : t("Cancel")}
              </Button>
              <Button type="submit" form="verify-form" disabled={saving || loading || sources.isError}>
                {saving ? <Spinner aria-hidden="true" /> : null}
                {t("Save")}
              </Button>
            </DialogFooter>
          )}
        </DialogContent>
      </Dialog>
      {guard.prompt}
    </>
  );
}

/** What was typed cannot be saved as it is (too long together, or data still hidden in it): nothing was sent. */
class NotSent extends Error {}
