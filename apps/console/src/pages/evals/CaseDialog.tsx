/**
 * A question of a test set, added or changed (views/evals.js caseForm): the question and what its answer must do. The
 * checks most people use come first; the others (words it must not use, sources to cite, an earlier conversation,
 * access groups, tags) are under «More checks», open by themselves when the question uses one. A change sends only
 * the fields this person changed, so a colleague's change to another field of the same question stays.
 */
import * as React from "react";
import type { EvalCase } from "@m-ai-a/protocol";
import { Button } from "@m-ai-a/ui/components/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@m-ai-a/ui/components/dialog";
import { Spinner } from "@m-ai-a/ui/components/spinner";
import { useI18n } from "@m-ai-a/ui/i18n";
import { ChevronDown } from "lucide-react";
import { api } from "../../session/api";
import { ErrorNotice, errorWords } from "../../shell/ErrorNotice";
import { useUnsavedGuard } from "../../shell/unsaved";
import { AreaField, focusRefused, labelsIn, refusedOf, SelectField, TextField } from "../../shell/formFields";
import { caseBody, caseChanged, caseFormOf, casePatch, casePath, hasMore, OUTCOMES, turnWords, type CaseForm } from "./evalWords";

const FORM = "case";

export function CaseDialog({
  suiteId,
  existing,
  onSaved,
  onClose,
  onCloseAutoFocus,
}: {
  suiteId: string;
  /** The question to change; null for a new one. */
  existing: EvalCase | null;
  onSaved: () => void | Promise<void>;
  onClose: () => void;
  onCloseAutoFocus?: (e: Event) => void;
}) {
  const { t, lang } = useI18n();
  const words = React.useMemo(() => turnWords(t), [t]);
  const opened = React.useMemo(() => caseFormOf(t, existing), [t, existing]);
  const [form, setForm] = React.useState<CaseForm>(opened);
  const [more, setMore] = React.useState(() => hasMore(opened));
  const [busy, setBusy] = React.useState(false);
  const [failed, setFailed] = React.useState<unknown>(null);
  const [labels, setLabels] = React.useState<Record<string, string>>({});
  const [questionMissing, setQuestionMissing] = React.useState(false);
  const box = React.useRef<HTMLDivElement>(null);
  const moreId = React.useId();
  const dirty = caseChanged(opened, form, words);
  const guard = useUnsavedGuard(dirty);
  const set = (patch: Partial<CaseForm>) => setForm((f) => ({ ...f, ...patch }));

  // A new question is refused as cases.0.…: its fields have the same names as a change's.
  const said = failed ? errorWords({ t, lang }, failed, labels) : null;
  const refused = new Map([...refusedOf(said)].map(([path, text]) => [casePath(path), text]));
  if (questionMissing && !refused.has("question")) refused.set("question", t("Write the question."));

  React.useEffect(() => {
    if (!failed) return;
    // A refused field under «More checks» is shown before it takes the focus.
    if ([...refused.keys()].some((p) => /^(mustNotInclude|expectedSources|history|access|tags)/.test(p))) setMore(true);
    requestAnimationFrame(() => focusRefused(box.current, FORM, refused));
    // Only when a save ends refused.
  }, [failed]);

  const close = () => (busy ? undefined : guard.leave(onClose));
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    if (!form.question.trim()) {
      setQuestionMissing(true);
      document.getElementById(`${FORM}-question`)?.focus();
      return;
    }
    if (existing && !dirty) {
      onClose();
      return;
    }
    setBusy(true);
    setFailed(null);
    try {
      if (existing) await api(`/v1/admin/evals/${encodeURIComponent(suiteId)}/cases/${encodeURIComponent(existing.id)}`, { method: "PATCH", body: casePatch(opened, form, words) });
      else await api(`/v1/admin/evals/${encodeURIComponent(suiteId)}/cases`, { method: "POST", body: { cases: [caseBody(form, words)] } });
      guard.allowNextMove();
      await onSaved();
    } catch (err) {
      const own = labelsIn(box.current);
      // The same names under a new question's path.
      setLabels({ ...own, ...Object.fromEntries(Object.entries(own).map(([k, v]) => [`cases.0.${k}`, v])) });
      setFailed(err);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open onOpenChange={(o) => o || close()}>
      <DialogContent onCloseAutoFocus={onCloseAutoFocus} className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{existing ? t("Edit the question") : t("Add a question")}</DialogTitle>
          <DialogDescription>{t("Each run asks the question again and checks the answer against what you write here.")}</DialogDescription>
        </DialogHeader>
        <div ref={box}>
          <form id={`${FORM}-form`} className="flex flex-col gap-5" onSubmit={(e) => void submit(e)} noValidate>
            <AreaField
              form={FORM}
              path="question"
              label={t("Question")}
              rows={2}
              maxLength={4000}
              required
              autoFocus
              dir="auto"
              value={form.question}
              onChange={(question) => {
                setQuestionMissing(false);
                set({ question });
              }}
              refused={refused}
            />
            <AreaField
              form={FORM}
              path="expectedAnswer"
              label={t("Expected answer (optional)")}
              hint={t("An AI model compares the answer with it and gives a score from 1 to 5.")}
              rows={3}
              maxLength={8000}
              dir="auto"
              value={form.expectedAnswer}
              onChange={(expectedAnswer) => set({ expectedAnswer })}
              refused={refused}
            />
            <div className="grid gap-5 sm:grid-cols-2">
              <AreaField form={FORM} path="mustInclude" label={t("Must include (optional)")} hint={t("One phrase per line.")} rows={2} dir="auto" value={form.mustInclude} onChange={(mustInclude) => set({ mustInclude })} refused={refused} />
              <SelectField
                form={FORM}
                path="expectedOutcome"
                label={t("Expected behaviour")}
                hint={t("Declines: a guardrail or the assistant refuses. Hands over: an operator takes the conversation.")}
                value={form.expectedOutcome}
                onChange={(expectedOutcome) => set({ expectedOutcome })}
                options={[["", t("Not checked")] as const, ...(Object.entries(OUTCOMES) as [CaseForm["expectedOutcome"], string][]).map(([v, l]) => [v, t(l)] as const)]}
                refused={refused}
              />
            </div>
            <div className="flex flex-col gap-4">
              <Button type="button" variant="ghost" size="sm" className="self-start" aria-expanded={more} aria-controls={moreId} onClick={() => setMore((m) => !m)}>
                <ChevronDown aria-hidden="true" className={more ? "rotate-180" : undefined} />
                {t("More checks")}
              </Button>
              <div id={moreId} hidden={!more} className="flex flex-col gap-5">
                <div className="grid gap-5 sm:grid-cols-2">
                  <AreaField form={FORM} path="mustNotInclude" label={t("Must not include (optional)")} hint={t("One phrase per line.")} rows={2} dir="auto" value={form.mustNotInclude} onChange={(mustNotInclude) => set({ mustNotInclude })} refused={refused} />
                  <AreaField
                    form={FORM}
                    path="expectedSources"
                    label={t("Must cite (optional)")}
                    hint={t("An address, a document ID or part of a title, one per line.")}
                    rows={2}
                    value={form.expectedSources}
                    onChange={(expectedSources) => set({ expectedSources })}
                    refused={refused}
                  />
                </div>
                <AreaField
                  form={FORM}
                  path="history"
                  label={t("Earlier conversation (optional)")}
                  hint={t("For a follow-up question: lines starting with User: or Assistant:.")}
                  rows={3}
                  dir="auto"
                  placeholder={t("User: Is the registry office open on Saturday?\nAssistant: Yes, from 9 to 12")}
                  value={form.history}
                  onChange={(history) => set({ history })}
                  refused={refused}
                />
                <div className="grid gap-5 sm:grid-cols-2">
                  <TextField form={FORM} path="access" label={t("Access groups (optional)")} hint={t("Besides everyone: for knowledge only some groups may read. Separated by commas.")} value={form.access} onChange={(access) => set({ access })} refused={refused} />
                  <TextField form={FORM} path="tags" label={t("Tags (optional)")} hint={t("Separated by commas.")} value={form.tags} onChange={(tags) => set({ tags })} refused={refused} />
                </div>
              </div>
            </div>
          </form>
          <div aria-live="polite" className="mt-4 empty:hidden">
            {failed ? <ErrorNotice error={failed} labels={labels} /> : null}
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={close} disabled={busy}>
            {t("Cancel")}
          </Button>
          <Button type="submit" form={`${FORM}-form`} disabled={busy}>
            {busy ? <Spinner aria-hidden="true" /> : null}
            {existing ? t("Save") : t("Add")}
          </Button>
        </DialogFooter>
      </DialogContent>
      {guard.prompt}
    </Dialog>
  );
}
