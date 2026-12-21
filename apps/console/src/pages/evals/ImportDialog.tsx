/**
 * Many questions at once (views/evals.js importCases): pasted or read from a file, as plain questions one per line,
 * JSON Lines or a JSON list. A mistake in the JSON is placed by its line; questions already in the test set, or listed
 * twice, are named first, and only the others go in when the person agrees. A value the server refuses is named by
 * its question.
 */
import * as React from "react";
import type { EvalCaseInput } from "@m-ai-a/protocol";
import { Alert, AlertDescription, AlertTitle } from "@m-ai-a/ui/components/alert";
import { Button } from "@m-ai-a/ui/components/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@m-ai-a/ui/components/dialog";
import { Field, FieldDescription, FieldError, FieldLabel } from "@m-ai-a/ui/components/field";
import { Input } from "@m-ai-a/ui/components/input";
import { Spinner } from "@m-ai-a/ui/components/spinner";
import { Textarea } from "@m-ai-a/ui/components/textarea";
import { useI18n, type I18n } from "@m-ai-a/ui/i18n";
import { AlertTriangle } from "lucide-react";
import { formats } from "../../format";
import { ApiError, api } from "../../session/api";
import { ErrorNotice } from "../../shell/ErrorNotice";
import { useUnsavedGuard } from "../../shell/unsaved";
import { ImportProblem, MAX_CASES, parseCases, repeatedCases, shortened } from "./evalWords";

/** A problem with the pasted text, in words. */
function problemText(t: I18n["t"], p: ImportProblem): string {
  if (p.kind === "empty") return t("Nothing to import: paste or choose the questions first.");
  if (p.kind === "no_question") return p.line ? t("Line {0}: each question needs a \"question\" field.", p.line) : t("Each question needs a \"question\" field.");
  if (p.line && p.column) return t("The JSON has a mistake on line {0}, column {1}.", p.line, p.column);
  return p.line ? t("The JSON has a mistake on line {0}.", p.line) : t("The JSON has a mistake.");
}

/** A refusal whose values the server names by place (cases.2.expectedOutcome), with each named by its question. */
function namedByQuestion(t: I18n["t"], err: unknown, cases: readonly EvalCaseInput[]): unknown {
  if (!(err instanceof ApiError) || !Array.isArray(err.details)) return err;
  const details = (err.details as { path?: string }[]).map((x) => {
    const m = /^cases\.(\d+)(?:\.(.+))?$/.exec(x.path ?? "");
    const c = m ? cases[Number(m[1])] : undefined;
    return c ? { ...x, label: `${t("Question “{0}”", shortened(c.question, 60))}${m![2] ? ` (${m![2]})` : ""}` } : x;
  });
  return new ApiError(err.status, err.code, err.reason, details as unknown as Record<string, unknown>, err.message);
}

export function ImportDialog({
  suiteId,
  existing,
  onImported,
  onClose,
  onCloseAutoFocus,
}: {
  suiteId: string;
  /** The questions already in the test set. */
  existing: readonly string[];
  onImported: (count: number) => void | Promise<void>;
  onClose: () => void;
  onCloseAutoFocus?: (e: Event) => void;
}) {
  const { t, lang } = useI18n();
  const f = formats(lang);
  const id = React.useId();
  const [text, setText] = React.useState("");
  const [problem, setProblem] = React.useState<string | null>(null);
  const [repeated, setRepeated] = React.useState<{ all: EvalCaseInput[]; others: EvalCaseInput[]; repeated: EvalCaseInput[] } | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [failed, setFailed] = React.useState<unknown>(null);
  const area = React.useRef<HTMLTextAreaElement>(null);
  const guard = useUnsavedGuard(text.trim() !== "");
  const room = MAX_CASES - existing.length;

  const close = () => (busy ? undefined : guard.leave(onClose));
  const send = async (cases: EvalCaseInput[]) => {
    if (cases.length > room) {
      setProblem(t("A test set holds at most {0} questions. This one has {1}, so {2} more can be added.", f.num(MAX_CASES), f.num(existing.length), f.num(Math.max(0, room))));
      area.current?.focus();
      return;
    }
    setBusy(true);
    setFailed(null);
    try {
      await api(`/v1/admin/evals/${encodeURIComponent(suiteId)}/cases`, { method: "POST", body: { cases } });
      guard.allowNextMove();
      await onImported(cases.length);
    } catch (err) {
      setFailed(namedByQuestion(t, err, cases));
    } finally {
      setBusy(false);
    }
  };
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setProblem(null);
    setFailed(null);
    setRepeated(null);
    let cases: EvalCaseInput[];
    try {
      cases = parseCases(text);
    } catch (err) {
      setProblem(err instanceof ImportProblem ? problemText(t, err) : t("Nothing to import: paste or choose the questions first."));
      area.current?.focus();
      return;
    }
    const again = repeatedCases(cases, existing);
    if (again.length) {
      setRepeated({ all: cases, others: cases.filter((c) => !again.includes(c)), repeated: again });
      return;
    }
    void send(cases);
  };
  const readFile = async (file: File | undefined) => {
    if (!file) return;
    setText(await file.text());
    setProblem(null);
    setRepeated(null);
  };

  return (
    <Dialog open onOpenChange={(o) => o || close()}>
      <DialogContent onCloseAutoFocus={onCloseAutoFocus} className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{t("Import questions")}</DialogTitle>
          <DialogDescription>{t("One question per line, or JSON with the fields of a question (question, expectedAnswer, mustInclude, mustNotInclude, expectedSources, expectedOutcome, access, tags).")}</DialogDescription>
        </DialogHeader>
        <form id={`${id}-form`} className="flex flex-col gap-4" onSubmit={submit} noValidate>
          <Field data-invalid={problem ? true : undefined}>
            <FieldLabel htmlFor={`${id}-text`}>{t("Questions")}</FieldLabel>
            <Textarea
              ref={area}
              id={`${id}-text`}
              rows={10}
              dir="auto"
              value={text}
              placeholder={t("When is the registry office open?\n{\"question\": \"How do I pay the waste tax?\", \"mustInclude\": [\"online\"]}")}
              aria-invalid={problem ? true : undefined}
              aria-describedby={`${id}-hint${problem ? ` ${id}-problem` : ""}`}
              onChange={(e) => {
                setText(e.target.value);
                setProblem(null);
                setRepeated(null);
              }}
            />
            <FieldDescription id={`${id}-hint`}>{t("At most {0} questions in a test set; this one has {1}.", f.num(MAX_CASES), f.num(existing.length))}</FieldDescription>
            {problem ? <FieldError id={`${id}-problem`}>{problem}</FieldError> : null}
          </Field>
          <Field>
            <FieldLabel htmlFor={`${id}-file`}>{t("Or read them from a file")}</FieldLabel>
            <Input id={`${id}-file`} type="file" accept=".json,.jsonl,.txt,application/json,text/plain" onChange={(e) => void readFile(e.target.files?.[0])} />
          </Field>
        </form>
        {repeated ? (
          <Alert variant="warning">
            <AlertTriangle />
            <AlertTitle>
              {repeated.repeated.length === 1
                ? t("1 question is already in this test set or listed twice.")
                : t("{0} questions are already in this test set or listed twice.", f.num(repeated.repeated.length))}
            </AlertTitle>
            <AlertDescription>
              <ul className="list-disc ps-5">
                {repeated.repeated.slice(0, 5).map((c, i) => (
                  <li key={i} dir="auto">
                    {shortened(c.question)}
                  </li>
                ))}
                {repeated.repeated.length > 5 ? <li>{t("and {0} other questions", f.num(repeated.repeated.length - 5))}</li> : null}
              </ul>
              {repeated.others.length ? (
                <Button variant="outline" size="sm" wrap className="mt-2" disabled={busy} onClick={() => void send(repeated.others)}>
                  {t("Import only the other {0}", f.num(repeated.others.length))}
                </Button>
              ) : (
                <p>{t("There is nothing else to import.")}</p>
              )}
            </AlertDescription>
          </Alert>
        ) : null}
        <div aria-live="polite" className="empty:hidden">
          {failed ? <ErrorNotice error={failed} /> : null}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={close} disabled={busy}>
            {t("Cancel")}
          </Button>
          <Button type="submit" form={`${id}-form`} disabled={busy}>
            {busy ? <Spinner aria-hidden="true" /> : null}
            {t("Import")}
          </Button>
        </DialogFooter>
      </DialogContent>
      {guard.prompt}
    </Dialog>
  );
}
