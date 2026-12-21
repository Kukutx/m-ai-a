/**
 * Running a test set (views/evals.js, the Run card): one button with the usual choice said in a line (the set's
 * assistant as it is now, compared by an AI model), and the other choices folded: another assistant, a saved version,
 * no AI model. While a run is under way: how far it has come, and Stop. One run of a set at a time: a second start (from
 * another tab) is said, and the run under way shows.
 */
import * as React from "react";
import type { Assistant, EvalCase, EvalRun, EvalSuite } from "@m-ai-a/protocol";
import { Button } from "@m-ai-a/ui/components/button";
import { Card, CardContent } from "@m-ai-a/ui/components/card";
import { Field, FieldDescription, FieldLabel } from "@m-ai-a/ui/components/field";
import { Label } from "@m-ai-a/ui/components/label";
import { NativeSelect, NativeSelectOption } from "@m-ai-a/ui/components/native-select";
import { Spinner } from "@m-ai-a/ui/components/spinner";
import { Switch } from "@m-ai-a/ui/components/switch";
import { useI18n } from "@m-ai-a/ui/i18n";
import { ChevronDown, Play, Square } from "lucide-react";
import { formats } from "../../format";
import { api, ApiError } from "../../session/api";
import { ErrorNotice } from "../../shell/ErrorNotice";
import { dateTime, sentences } from "../../words";
import { useVersions } from "./data";
import { isActive, progress, runState } from "./evalWords";
import { Progress } from "./parts";

export function RunCard({
  suite,
  cases,
  active,
  assistants,
  write,
  onStarted,
  onStop,
}: {
  suite: EvalSuite;
  cases: readonly EvalCase[];
  /** The run under way, if any. */
  active: EvalRun | null;
  assistants: readonly Assistant[];
  write: boolean;
  /** A run was started here (null: one was already under way, started elsewhere). */
  onStarted: (run: EvalRun | null) => void | Promise<void>;
  onStop: (run: EvalRun, from: HTMLElement) => void;
}) {
  const { t, lang } = useI18n();
  const f = formats(lang);
  const id = React.useId();
  const [options, setOptions] = React.useState(false);
  const [assistantId, setAssistantId] = React.useState(suite.assistantId);
  const [version, setVersion] = React.useState("");
  const [judge, setJudge] = React.useState(true);
  const [busy, setBusy] = React.useState(false);
  const [failed, setFailed] = React.useState<unknown>(null);
  const versions = useVersions(assistantId, write && options);
  const runButton = React.useRef<HTMLButtonElement>(null);
  const stopButton = React.useRef<HTMLButtonElement>(null);
  const assistant = assistants.find((a) => a.id === assistantId);
  const references = cases.filter((c) => c.expectedAnswer).length;
  // The saved versions before the current one (the list starts with it).
  const saved = (versions.data ?? []).slice(1);

  // The button the focus was on goes away while a run is under way (and comes back after it): Stop takes the focus, then Run.
  const running = isActive(active);
  React.useLayoutEffect(() => {
    if (running && document.activeElement === runButton.current) stopButton.current?.focus();
    if (!running && (document.activeElement === stopButton.current || document.activeElement === document.body)) runButton.current?.focus({ preventScroll: true });
    // A refusal said before the run (another tab started one) no longer holds once it shows.
    if (running) setFailed(null);
    // Only when a run starts or ends.
  }, [running]);

  const start = async () => {
    if (busy) return;
    setBusy(true);
    setFailed(null);
    try {
      const run = await api<EvalRun>(`/v1/admin/evals/${encodeURIComponent(suite.id)}/runs`, {
        method: "POST",
        body: { judge, ...(assistantId !== suite.assistantId ? { assistantId } : {}), ...(version ? { version: Number(version) } : {}) },
      });
      await onStarted(run);
    } catch (err) {
      setFailed(err);
      // Started meanwhile from another tab: the run under way is read, and shows here.
      if (err instanceof ApiError && err.status === 409 && err.reason === "already_running") await onStarted(null);
    } finally {
      setBusy(false);
    }
  };

  const plan = sentences(
    lang,
    cases.length === 1 ? t("1 question, answered by {0}", assistant?.name ?? t("Deleted assistant")) : t("{0} questions, answered by {1}", f.num(cases.length), assistant?.name ?? t("Deleted assistant")),
    version ? t("(saved version {0}).", version) : t("(as it is now)."),
    references ? (judge ? t("An AI model compares the answers with the expected ones.") : t("Only key words of the expected answers are compared.")) : "",
  );

  return (
    <Card size="sm">
      <CardContent>
        <section aria-labelledby={`${id}-title`} className="flex flex-col gap-3">
          <h2 id={`${id}-title`} className="font-heading text-lg font-semibold text-heading">
            {running ? t("Run under way") : t("Run the tests")}
          </h2>
          {active && running ? (
            <div className="flex flex-col gap-2">
              <p className="text-sm" aria-live="polite">
                {runState({ t, lang }, f, active).text}
                {active.startedAt ? <span className="text-muted-foreground"> · {t("started at {0}", dateTime(lang, active.startedAt))}</span> : null}
              </p>
              <Progress value={progress(active)} label={t("Questions answered")} />
              {write ? (
                <Button ref={stopButton} variant="outline" className="self-start" onClick={(e) => onStop(active, e.currentTarget)}>
                  <Square aria-hidden="true" />
                  {t("Stop the run")}
                </Button>
              ) : null}
            </div>
          ) : write ? (
            <>
              <p className="max-w-prose text-sm" dir="auto">
                {plan}
              </p>
              <div className="flex flex-wrap items-center gap-2">
                <Button ref={runButton} disabled={busy || !cases.length || !assistant} onClick={() => void start()}>
                  {busy ? <Spinner aria-hidden="true" /> : <Play aria-hidden="true" />}
                  {t("Run the tests")}
                </Button>
                <Button variant="ghost" aria-expanded={options} aria-controls={`${id}-options`} onClick={() => setOptions((o) => !o)}>
                  <ChevronDown aria-hidden="true" className={options ? "rotate-180" : undefined} />
                  {t("Options")}
                </Button>
              </div>
              {!cases.length ? <p className="text-sm text-muted-foreground">{t("Add a question first.")}</p> : null}
              <div id={`${id}-options`} hidden={!options} className="grid gap-4 md:grid-cols-3">
                <Field>
                  <FieldLabel htmlFor={`${id}-assistant`}>{t("Assistant")}</FieldLabel>
                  <NativeSelect
                    id={`${id}-assistant`}
                    className="w-full"
                    value={assistantId}
                    onChange={(e) => {
                      setAssistantId(e.target.value);
                      setVersion("");
                    }}
                    aria-describedby={`${id}-assistant-hint`}
                  >
                    {assistants.map((a) => (
                      <NativeSelectOption key={a.id} value={a.id}>
                        {a.id === suite.assistantId ? t("{0} (the test set's)", a.name) : a.name}
                      </NativeSelectOption>
                    ))}
                  </NativeSelect>
                  <FieldDescription id={`${id}-assistant-hint`}>{t("Another assistant, to compare a changed copy on the same questions.")}</FieldDescription>
                </Field>
                <Field>
                  <FieldLabel htmlFor={`${id}-version`}>{t("Version")}</FieldLabel>
                  <NativeSelect id={`${id}-version`} className="w-full" value={version} onChange={(e) => setVersion(e.target.value)} aria-describedby={`${id}-version-hint`}>
                    <NativeSelectOption value="">{t("As it is now")}</NativeSelectOption>
                    {saved.map((v) => (
                      <NativeSelectOption key={v.version} value={String(v.version)}>
                        {[t("Version {0}", v.version), dateTime(lang, v.createdAt), v.note ? v.note.slice(0, 40) : ""].filter(Boolean).join(" · ")}
                      </NativeSelectOption>
                    ))}
                  </NativeSelect>
                  <FieldDescription id={`${id}-version-hint`}>{t("An earlier version, to see whether a change helped.")}</FieldDescription>
                </Field>
                <Field orientation="horizontal" className="items-start md:mt-6">
                  <Switch id={`${id}-judge`} checked={judge} onCheckedChange={setJudge} aria-describedby={`${id}-judge-hint`} />
                  <div className="flex flex-col gap-1">
                    <Label htmlFor={`${id}-judge`} variant="option">
                      {t("Compare with an AI model")}
                    </Label>
                    <p id={`${id}-judge-hint`} className="text-sm text-muted-foreground">
                      {t("For questions with an expected answer. Off: only key words are compared.")}
                    </p>
                  </div>
                </Field>
              </div>
              <p className="max-w-prose text-sm text-muted-foreground">{t("Each run uses model tokens. No conversation is saved, and no action or tool runs.")}</p>
              <div aria-live="polite" className="empty:hidden">
                {failed ? <ErrorNotice error={failed} /> : null}
              </div>
            </>
          ) : (
            <p className="text-sm text-muted-foreground">{t("Only roles that can change the configuration can run the tests.")}</p>
          )}
        </section>
      </CardContent>
    </Card>
  );
}
