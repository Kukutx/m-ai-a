/**
 * Operator hours (views/hours.js): when the team answers requests for a person. Always, or a weekly schedule in a time
 * zone with special days (holidays, other hours), and what a visitor who asks for a person outside the hours gets.
 *
 * Beside the form, a preview of what the hours on the form do before they are saved: open or closed now and until or
 * from when, the next seven days, and what a visitor is told, computed with the server's own clock. The form checks
 * what the server checks as it is filled in, and marks each refused value where it is. Saving sends the revision it
 * read: a save someone else's save overtook (409 `changed`) keeps what was typed and offers to read the hours again
 * with this person's changes put back on them. Roles without config:write see the hours and cannot change them.
 */
import * as React from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { isTimeZone, type OperatorHoursView } from "@m-ai-a/protocol";
import { Alert, AlertDescription } from "@m-ai-a/ui/components/alert";
import { Button } from "@m-ai-a/ui/components/button";
import { Card, CardContent } from "@m-ai-a/ui/components/card";
import { Label } from "@m-ai-a/ui/components/label";
import { RadioGroup, RadioGroupItem } from "@m-ai-a/ui/components/radio-group";
import { Skeleton } from "@m-ai-a/ui/components/skeleton";
import { Spinner } from "@m-ai-a/ui/components/spinner";
import { useI18n, type I18n } from "@m-ai-a/ui/i18n";
import { TriangleAlert } from "lucide-react";
import { api, ApiError } from "../../session/api";
import { useQueryKey, useSession } from "../../session/session";
import { changedMeanwhile, ErrorNotice, errorWords, LoadError } from "../../shell/ErrorNotice";
import { PageHeading } from "../../shell/PageHeading";
import { isOne } from "../../words";
import { useUnsavedGuard } from "../../shell/unsaved";
import { changed, DAY_KEYS, emptyField, formOf, issuesOf, keepMyChanges, previewOf, revisionOf, saveBody, type DayKey, type HoursForm, type Issue } from "./hoursForm";
import { HoursPreview } from "./HoursPreview";
import { dayIn, dayNames, stateWords, statusAt } from "./hoursWords";
import { OutsidePart, PartHeader, SpecialDaysPart, WeekPart, type ErrorAt } from "./parts";

const PATH = "/v1/admin/operator-hours";

export function HoursPage() {
  const { t } = useI18n();
  const key = useQueryKey();
  const query = useQuery({ queryKey: key("operator-hours"), queryFn: ({ signal }) => api<OperatorHoursView>(PATH, { signal }) });
  return (
    <>
      <PageHeading
        title={t("Operator hours")}
        description={t("When your team answers requests for a person, for every assistant with handoff to a person on. The chat tells visitors whether someone is available, and the Inbox says when it is outside hours.")}
      />
      {query.isPending ? (
        <div className="grid gap-6 lg:grid-cols-3" role="status" aria-label={t("Loading")}>
          <div className="flex flex-col gap-6 lg:col-span-2">
            <Skeleton className="h-32 w-full" />
            <Skeleton className="h-96 w-full" />
          </div>
          <Skeleton className="h-80 w-full" />
        </div>
      ) : query.isError ? (
        <LoadError title={t("The operator hours could not be loaded")} error={query.error} retry={() => void query.refetch()} />
      ) : (
        <HoursEditor view={query.data} />
      )}
    </>
  );
}

/** The viewer's time zone, as the browser gives it. */
const viewerZone = (): string => Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";

/** The time now, again every 30 seconds, so the preview follows the clock. */
function useNow(ms = 30_000): Date {
  const [now, setNow] = React.useState(() => new Date());
  React.useEffect(() => {
    const id = setInterval(() => setNow(new Date()), ms);
    return () => clearInterval(id);
  }, [ms]);
  return now;
}

/** The form's own names of its values, by the path the server names, for the sentences about refused ones. */
function labelOf(t: I18n["t"], names: string[], path: string): string | null {
  const day = (k: string) => names[DAY_KEYS.indexOf(k as DayKey)] ?? k;
  const n = (s: string) => Number(s) + 1;
  let m: RegExpExecArray | null;
  if (path === "hours.timeZone") return t("Time zone");
  if (path === "hours.message") return t("Message outside hours");
  if ((m = /^hours\.weekly\.(\w+)\.(\d+)\.(from|to)$/.exec(path))) return m[3] === "from" ? t("{0}, range {1}: from", day(m[1]!), n(m[2]!)) : t("{0}, range {1}: to", day(m[1]!), n(m[2]!));
  if ((m = /^hours\.weekly\.(\w+)\.(\d+)$/.exec(path))) return t("{0}, range {1}", day(m[1]!), n(m[2]!));
  if ((m = /^hours\.exceptions\.(\d+)\.date$/.exec(path))) return t("Special day {0}: date", n(m[1]!));
  if ((m = /^hours\.exceptions\.(\d+)\.note$/.exec(path))) return t("Special day {0}: note for the team", n(m[1]!));
  if ((m = /^hours\.exceptions\.(\d+)\.ranges\.(\d+)\.(from|to)$/.exec(path)))
    return m[3] === "from" ? t("{0}, range {1}: from", t("Special day {0}", n(m[1]!)), n(m[2]!)) : t("{0}, range {1}: to", t("Special day {0}", n(m[1]!)), n(m[2]!));
  if ((m = /^hours\.exceptions\.(\d+)\.ranges\.(\d+)$/.exec(path))) return t("{0}, range {1}", t("Special day {0}", n(m[1]!)), n(m[2]!));
  return null;
}

/** The checks the form fails, as the server would refuse them (a 400 with its details). */
const refusalOf = (issues: Issue[]) => new ApiError(400, "bad_request", undefined, issues as unknown as Record<string, unknown>, "invalid body");

function HoursEditor({ view }: { view: OperatorHoursView }) {
  const { t, lang } = useI18n();
  const { can } = useSession();
  const write = can("config:write");
  const key = useQueryKey();
  const queryClient = useQueryClient();
  const now = useNow();
  const viewer = React.useMemo(viewerZone, []);
  const names = dayNames(lang);
  const startOf = (v: OperatorHoursView) => formOf(v.hours, viewer, dayIn(new Date(), v.hours?.timeZone ?? (isTimeZone(viewer) ? viewer : "UTC")));
  const [opened, setOpened] = React.useState<HoursForm>(() => startOf(view));
  const [form, setForm] = React.useState<HoursForm>(opened);
  const [revision, setRevision] = React.useState(() => revisionOf(view));
  /** Save was pressed: fields left empty are marked too. */
  const [submitted, setSubmitted] = React.useState(false);
  /** The last thing done, said in the status line (and read by screen readers). */
  const [notice, setNotice] = React.useState("");
  const [reloaded, setReloaded] = React.useState(false);
  const [filter, setFilter] = React.useState("");
  const formRef = React.useRef<HTMLFormElement>(null);
  const focusInvalid = React.useRef(false);
  const dirty = write && changed(opened, form);
  const guard = useUnsavedGuard(dirty);

  const zone = form.timeZone.trim();
  const zoneValid = zone !== "" && isTimeZone(zone);
  const today = dayIn(now, zoneValid ? zone : isTimeZone(viewer) ? viewer : "UTC");
  const issues = React.useMemo(() => (form.always ? [] : issuesOf(form)), [form]);
  const shownIssues = submitted ? issues : issues.filter((i) => !emptyField(form, i));
  const labels = React.useMemo(() => Object.fromEntries(issues.map((i) => [i.path, labelOf(t, names, i.path)]).filter((x): x is [string, string] => Boolean(x[1]))), [issues, t, names]);
  const fieldWords = React.useMemo(
    () => (shownIssues.length ? new Map(errorWords({ t, lang }, refusalOf(shownIssues), labels).fields.map((f) => [f.path, f.text])) : new Map<string, string>()),
    [shownIssues, t, lang, labels],
  );
  const errorAt: ErrorAt = (path) => fieldWords.get(path);
  const preview = React.useMemo(() => previewOf(form), [form]);

  const set = (patch: Partial<HoursForm>) => {
    setForm((f) => ({ ...f, ...patch }));
    setNotice("");
  };

  // The hours read again while nothing was changed here (another tab saved, a sign-in again): the form shows them.
  React.useEffect(() => {
    const r = revisionOf(view);
    if (dirty || r === undefined || r === revision) return;
    const fresh = startOf(view);
    setOpened(fresh);
    setForm(fresh);
    setRevision(r);
    // Only when the hours read change.
  }, [view]);

  const save = useMutation({
    mutationFn: (f: HoursForm) => api<OperatorHoursView>(PATH, { method: "PUT", body: saveBody(f, revision) }),
    onSuccess: (saved) => {
      const next = startOf(saved);
      guard.allowNextMove();
      setOpened(next);
      setForm(next);
      setRevision(revisionOf(saved));
      setSubmitted(false);
      setReloaded(false);
      queryClient.setQueryData(key("operator-hours"), saved);
      setNotice(t("Saved."));
    },
    onError: () => setNotice(""),
  });

  // Someone else saved the hours meanwhile: read them again and put this person's changes back on them.
  const reload = useMutation({
    mutationFn: () => api<OperatorHoursView>(PATH),
    onSuccess: (fresh) => {
      const now_ = startOf(fresh);
      setForm((mine) => keepMyChanges(opened, mine, now_));
      setOpened(now_);
      setRevision(revisionOf(fresh));
      setReloaded(true);
      save.reset();
      queryClient.setQueryData(key("operator-hours"), fresh);
    },
  });

  // After a refused Save, the first marked value takes focus, in the order of the form.
  React.useEffect(() => {
    if (!focusInvalid.current) return;
    focusInvalid.current = false;
    formRef.current?.querySelector<HTMLElement>("[aria-invalid=true]")?.focus();
  });

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!write || save.isPending) return;
    setSubmitted(true);
    setReloaded(false);
    setNotice("");
    if (issues.length) {
      setFilter("");
      focusInvalid.current = true;
      return;
    }
    save.mutate(form);
  };

  const refusal = save.error;
  const quick = !form.always && preview.hours ? stateWords({ t, lang }, statusAt(preview.hours, now), preview.hours.timeZone, now) : null;

  return (
    <>
      <div className="grid gap-6 lg:grid-cols-3">
        <form ref={formRef} noValidate onSubmit={submit} className="flex min-w-0 flex-col gap-6 lg:col-span-2" aria-label={t("Operator hours")}>
          {write ? null : <p className="text-sm text-muted-foreground">{t("Your role can see the operator hours but not change them.")}</p>}
          <fieldset disabled={!write} className="flex min-w-0 flex-col gap-6">
            <Card>
              <PartHeader id="hours-mode-title" title={t("When requests for a person are answered")} />
              <CardContent>
                <div className="flex flex-col gap-4">
                  <RadioGroup value={form.always ? "always" : "schedule"} onValueChange={(v) => set({ always: v === "always" })} aria-labelledby="hours-mode-title">
                    {(
                      [
                        ["always", t("At any time"), t("Requests come in at any hour.")],
                        ["schedule", t("On a weekly schedule"), t("Outside these hours people are told that nobody is available and when you are back.")],
                      ] as const
                    ).map(([value, title, hint]) => (
                      <div key={value} className="flex items-start gap-3">
                        <RadioGroupItem id={`hours-mode-${value}`} value={value} aria-describedby={`hours-mode-${value}-hint`} className="mt-0.5" />
                        <div className="flex flex-col gap-1">
                          <Label htmlFor={`hours-mode-${value}`}>{title}</Label>
                          <p id={`hours-mode-${value}-hint`} className="text-sm text-muted-foreground">
                            {hint}
                          </p>
                        </div>
                      </div>
                    ))}
                  </RadioGroup>
                  {form.always && !opened.always ? (
                    <Alert variant="warning" role="status">
                      <TriangleAlert />
                      <AlertDescription>{t("Saving removes the weekly hours and the special days: requests for a person then come in at any hour.")}</AlertDescription>
                    </Alert>
                  ) : null}
                </div>
              </CardContent>
            </Card>
            {form.always ? null : (
              <>
                <WeekPart form={form} set={set} errorAt={errorAt} zoneValid={zoneValid} now={now} announce={setNotice} />
                <SpecialDaysPart form={form} set={set} errorAt={errorAt} today={today} announce={setNotice} filter={filter} setFilter={setFilter} />
                <OutsidePart form={form} set={set} errorAt={errorAt} />
              </>
            )}
          </fieldset>
          {write ? (
            <div className="sticky bottom-0 z-10 flex flex-col gap-3 rounded-xl border bg-card px-4 py-3 shadow-md">
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div className="min-w-0 text-sm">
                  <p role="status" className="font-medium empty:hidden">
                    {notice}
                  </p>
                  {dirty && !notice ? <p className="font-medium">{t("Changes not saved yet.")}</p> : null}
                  {dirty && quick ? (
                    <p className="text-muted-foreground lg:hidden">
                      {t("With your changes: {0}. {1}", quick.title, quick.detail)}
                    </p>
                  ) : null}
                </div>
                <Button type="submit" disabled={save.isPending} className="sm:shrink-0">
                  {save.isPending ? <Spinner aria-hidden="true" /> : null}
                  {t("Save")}
                </Button>
              </div>
              {reloaded ? <p className="text-sm">{t("Reloaded as saved by the other person, with your changes kept. Check them, then save.")}</p> : null}
              {submitted && fieldWords.size ? (
                <p className="text-sm font-medium text-destructive">
                  {isOne(lang, fieldWords.size) ? t("1 value to correct, marked on the form.") : t("{0} values to correct, marked on the form.", fieldWords.size)}
                </p>
              ) : null}
              {refusal ? (
                changedMeanwhile(refusal) ? (
                  <div className="flex flex-col items-start gap-2">
                    <ErrorNotice error={refusal} />
                    <Button type="button" variant="outline" disabled={reload.isPending} onClick={() => reload.mutate()}>
                      {reload.isPending ? <Spinner aria-hidden="true" /> : null}
                      {t("Reload and keep my changes")}
                    </Button>
                    {reload.isError ? <ErrorNotice error={reload.error} /> : null}
                  </div>
                ) : (
                  <ErrorNotice error={refusal} labels={labels} />
                )
              ) : null}
            </div>
          ) : null}
        </form>
        <aside className="min-w-0 lg:sticky lg:top-6 lg:self-start" aria-labelledby="hours-preview-title">
          <HoursPreview form={form} hours={preview.hours} blocked={preview.issues.length > 0} dirty={dirty} now={now} />
        </aside>
      </div>
      {guard.prompt}
    </>
  );
}
