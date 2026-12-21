/**
 * A run's results (views/evals.js evalRunDialog), for a person who has to fix what failed: the questions to look at
 * first, each with what went wrong in words, the AI model's own reason when it gave one, what to change and where,
 * the answer given beside the expected one, and the two ways to act on it (write the right answer, change the
 * question). The figures above count what passed, what to look at, and what got worse since the run before.
 */
import * as React from "react";
import type { EvalCase, EvalResult, EvalRun, EvalRunDetail } from "@m-ai-a/protocol";
import { Alert, AlertDescription, AlertTitle } from "@m-ai-a/ui/components/alert";
import { Button } from "@m-ai-a/ui/components/button";
import { Card } from "@m-ai-a/ui/components/card";
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "@m-ai-a/ui/components/empty";
import { Input } from "@m-ai-a/ui/components/input";
import { InputGroup } from "@m-ai-a/ui/components/input-group";
import { Label } from "@m-ai-a/ui/components/label";
import { NativeSelect, NativeSelectOption } from "@m-ai-a/ui/components/native-select";
import { Skeleton } from "@m-ai-a/ui/components/skeleton";
import { ToggleGroup, ToggleGroupItem } from "@m-ai-a/ui/components/toggle-group";
import { msg, useI18n } from "@m-ai-a/ui/i18n";
import { AlertCircle, Check, Info, PencilLine, Search, X } from "lucide-react";
import { formats } from "../../format";
import { withoutCitations } from "../../knowledge/answers";
import { PageLink } from "../../links";
import { LoadError, TechnicalDetails } from "../../shell/ErrorNotice";
import { actionName, dateTime } from "../../words";
import { changeSince, needsLook, resultWords, runState, scoreText, type Finding, type FixPage } from "./evalWords";
import { StateBadge } from "./parts";

/** Results shown at first, and added by each «Show more». */
const PAGE = 50;

type Filter = "look" | "worse" | "all";

const PAGE_NAMES: Readonly<Record<FixPage, string>> = { knowledge: msg("Knowledge"), assistants: msg("Assistants"), models: msg("AI models") };

export interface ResultActions {
  /** Change the question (its case), when it is still in the test set and the person may. */
  editCase?: (c: EvalCase, from: HTMLElement) => void;
  /** Save the right answer as a checked answer in Knowledge, when the person may. */
  correct?: (r: EvalResult, expected: string | null, from: HTMLElement) => void;
}

export function ResultsPanel({
  runs,
  shown,
  onShow,
  detail,
  cases,
  assistantName,
  actions,
}: {
  runs: readonly EvalRun[];
  /** The run whose results are shown. */
  shown: EvalRun | null;
  onShow: (runId: string) => void;
  detail: { data?: EvalRunDetail; isPending: boolean; isError: boolean; error: unknown; refetch: () => unknown };
  cases: ReadonlyMap<string, EvalCase>;
  assistantName: (id: string) => string;
  actions: ResultActions;
}) {
  const { t, lang } = useI18n();
  const f = formats(lang);
  const id = React.useId();
  const [filter, setFilter] = React.useState<Filter | null>(null);
  const [query, setQuery] = React.useState("");
  const [limit, setLimit] = React.useState(PAGE);
  React.useEffect(() => {
    setFilter(null);
    setLimit(PAGE);
  }, [shown?.id]);

  if (!shown)
    return (
      <Empty variant="outline">
        <EmptyHeader>
          <EmptyTitle>{t("No runs yet")}</EmptyTitle>
          <EmptyDescription>{t("Run the tests to see how the assistant answers each question.")}</EmptyDescription>
        </EmptyHeader>
      </Empty>
    );

  const run = detail.data;
  const results = run?.results ?? [];
  const look = results.filter(needsLook);
  const worse = results.filter((r) => r.previous?.passed && !r.passed);
  const chosen: Filter = filter ?? (look.length ? "look" : "all");
  const q = query.trim().toLocaleLowerCase(lang);
  const inFilter = chosen === "look" ? look : chosen === "worse" ? worse : [...results].sort((a, b) => Number(a.passed) - Number(b.passed));
  const listed = q ? inFilter.filter((r) => r.question.toLocaleLowerCase(lang).includes(q)) : inFilter;

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-end sm:justify-between">
        <div className="flex min-w-0 flex-col gap-1.5">
          <Label htmlFor={`${id}-run`}>{t("Run")}</Label>
          <NativeSelect id={`${id}-run`} className="w-full sm:w-96" value={shown.id} onChange={(e) => onShow(e.target.value)}>
            {runs.map((r) => (
              <NativeSelectOption key={r.id} value={r.id}>
                {`${dateTime(lang, r.createdAt)} · ${runState({ t, lang }, f, r).text}`}
              </NativeSelectOption>
            ))}
          </NativeSelect>
        </div>
        <p className="text-sm text-muted-foreground" dir="auto">
          {[
            `${assistantName(shown.assistantId)} · ${shown.pinnedVersion ? t("saved version {0}", shown.assistantVersion) : t("version {0}", shown.assistantVersion)}`,
            shown.createdBy ? t("started by {0}", shown.createdBy) : null,
            shown.judge ? t("compared by an AI model") : t("key words only"),
          ]
            .filter(Boolean)
            .join(" · ")}
        </p>
      </div>

      {shown.status === "failed" ? (
        <Alert variant="destructive">
          <AlertCircle />
          <AlertTitle>{t("This run stopped because of an error.")}</AlertTitle>
          <AlertDescription>
            <p>{t("The questions answered before it keep their results. Run the tests again; if it happens again, check AI models.")}</p>
            <TechnicalDetails text={shown.error} />
          </AlertDescription>
        </Alert>
      ) : shown.status === "cancelled" ? (
        <Alert variant="info">
          <Info />
          <AlertDescription>{t("This run was stopped: only the questions answered before keep a result.")}</AlertDescription>
        </Alert>
      ) : null}

      {detail.isPending ? (
        <div className="flex flex-col gap-3" role="status" aria-label={t("Loading")}>
          <Skeleton className="h-24 w-full" />
          <Skeleton className="h-40 w-full" />
        </div>
      ) : detail.isError ? (
        <LoadError title={t("The results could not be loaded")} error={detail.error} retry={() => void detail.refetch()} />
      ) : (
        <>
          <ul className="grid grid-cols-2 gap-3 lg:grid-cols-4" aria-label={t("Summary")}>
            <Figure value={`${f.num(run!.passed)} / ${f.num(run!.total)}`} label={t("passed")} />
            <Figure value={f.num(look.length)} label={look.length === 1 ? t("question to look at") : t("questions to look at")} />
            <Figure value={run!.previousRunId ? f.num(worse.length) : "—"} label={run!.previousRunId ? t("got worse since the run before") : t("no run before to compare")} />
            <Figure value={scoreText(f, run!.score)} label={t("average score")} />
          </ul>

          <div className="flex flex-col gap-3 md:flex-row md:flex-wrap md:items-center md:justify-between">
            <ToggleGroup type="single" variant="outline" value={chosen} onValueChange={(v) => v && setFilter(v as Filter)} aria-label={t("Show")}>
              <ToggleGroupItem value="look">{t("To look at ({0})", f.num(look.length))}</ToggleGroupItem>
              {run!.previousRunId ? <ToggleGroupItem value="worse">{t("Got worse ({0})", f.num(worse.length))}</ToggleGroupItem> : null}
              <ToggleGroupItem value="all">{t("All ({0})", f.num(results.length))}</ToggleGroupItem>
            </ToggleGroup>
            {results.length > 8 ? (
              <InputGroup icon={<Search />} className="w-full md:w-72">
                <Input type="search" value={query} aria-label={t("Search the questions")} placeholder={t("Words of the question")} maxLength={200} onChange={(e) => setQuery(e.target.value)} />
              </InputGroup>
            ) : null}
          </div>

          {listed.length === 0 ? (
            <p className="rounded-lg border border-dashed p-6 text-center text-muted-foreground" role="status">
              {q ? t("No question matches these words.") : chosen === "look" ? t("Nothing to look at: every question passed.") : chosen === "worse" ? t("No question got worse.") : t("No results yet.")}
            </p>
          ) : (
            <ul className="flex flex-col gap-3" aria-label={t("Results")}>
              {listed.slice(0, limit).map((r) => (
                <li key={r.caseId}>
                  <ResultItem result={r} current={cases.get(r.caseId) ?? null} actions={actions} />
                </li>
              ))}
            </ul>
          )}
          {listed.length > limit ? (
            <Button variant="outline" className="self-center" onClick={() => setLimit((n) => n + PAGE)}>
              {t("Show more")}
            </Button>
          ) : null}
        </>
      )}
    </div>
  );
}

function Figure({ value, label }: { value: string; label: string }) {
  return (
    <li className="@container/figure">
      <Card size="sm" className="h-full">
        <div className="flex flex-col gap-1 px-4">
          <p className="font-heading text-xl leading-tight font-bold text-heading tabular-nums">{value}</p>
          <p className="text-sm text-muted-foreground">{label}</p>
        </div>
      </Card>
    </li>
  );
}

/** One thing that went wrong: what happened, the AI model's words, what to change and where. */
function FindingLine({ finding: x, tone }: { finding: Finding; tone: "fail" | "note" }) {
  const { t } = useI18n();
  return (
    <li className="flex gap-2">
      {tone === "fail" ? <X aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-destructive" /> : <Info aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-muted-foreground" />}
      <div className="flex min-w-0 flex-col gap-1">
        <p>{x.said}</p>
        {x.quote ? (
          <blockquote className="border-s-2 ps-3 text-muted-foreground italic" dir="auto">
            {t("“{0}”", x.quote)}
          </blockquote>
        ) : null}
        {x.todo ? (
          <p className="text-muted-foreground">
            <span className="font-semibold text-foreground">{t("What to do:")}</span> {x.todo}
            {x.page ? (
              <>
                {" "}
                <PageLink pageId={x.page} className="font-medium text-primary underline underline-offset-4">
                  {t("Open {0}", t(PAGE_NAMES[x.page]))}
                </PageLink>
              </>
            ) : null}
          </p>
        ) : null}
        <TechnicalDetails text={x.technical} />
      </div>
    </li>
  );
}

/** A long text folded to a few lines, with a button to read it all. */
function LongText({ label, text, tone }: { label: string; text: string; tone: "given" | "expected" }) {
  const { t } = useI18n();
  const [open, setOpen] = React.useState(false);
  const long = text.length > 420 || text.split("\n").length > 6;
  return (
    <div className={tone === "expected" ? "flex min-w-0 flex-col gap-1 rounded-md border border-dashed p-3" : "flex min-w-0 flex-col gap-1 rounded-md border p-3"}>
      <p className="text-xs font-semibold tracking-label text-muted-foreground uppercase">{label}</p>
      {text.trim() ? (
        <p dir="auto" className={open || !long ? "text-sm break-words whitespace-pre-wrap" : "line-clamp-6 text-sm break-words whitespace-pre-wrap"}>
          {text}
        </p>
      ) : (
        <p className="text-sm text-muted-foreground">{t("No answer.")}</p>
      )}
      {long ? (
        <Button variant="link" size="sm" className="self-start" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
          {open ? t("Show less") : t("Show it all")}
        </Button>
      ) : null}
    </div>
  );
}

function ResultItem({ result: r, current, actions }: { result: EvalResult; current: EvalCase | null; actions: ResultActions }) {
  const { t, lang } = useI18n();
  const f = formats(lang);
  const words = resultWords({ t, lang }, f, r);
  const change = changeSince({ t, lang }, r);
  const expected = current?.expectedAnswer ?? null;
  const status = r.error ? { tone: "attention" as const, text: t("Error") } : r.passed ? { tone: "success" as const, text: t("Passed") } : { tone: "attention" as const, text: t("Not passed") };
  return (
    <article className="flex flex-col gap-3 rounded-lg border bg-card p-4 text-card-foreground" aria-label={r.question}>
      <div className="flex flex-wrap items-center gap-2">
        <StateBadge tone={status.tone}>{status.text}</StateBadge>
        {change ? <StateBadge tone={change.tone}>{change.text}</StateBadge> : null}
        <span className="ms-auto text-sm text-muted-foreground tabular-nums">{`${f.duration(r.latencyMs)} · ${t("score {0}", scoreText(f, r.score))}`}</span>
      </div>
      <h3 className="font-medium break-words text-heading" dir="auto">
        {r.question}
      </h3>
      {words.failed.length || words.notes.length || words.guardrail ? (
        <ul className="flex flex-col gap-2 text-sm">
          {words.failed.map((x, i) => (
            <FindingLine key={`f${i}`} finding={x} tone="fail" />
          ))}
          {words.notes.map((x, i) => (
            <FindingLine key={`n${i}`} finding={x} tone="note" />
          ))}
          {words.guardrail ? <FindingLine finding={{ said: words.guardrail, todo: null }} tone="note" /> : null}
        </ul>
      ) : null}
      {words.passed.length ? (
        <ul className="flex flex-wrap gap-x-4 gap-y-1 text-sm text-muted-foreground" aria-label={t("Checks passed")}>
          {words.passed.map((p) => (
            <li key={p} className="flex items-center gap-1.5">
              <Check aria-hidden="true" className="size-4 shrink-0 text-success" />
              {p}
            </li>
          ))}
        </ul>
      ) : null}
      {r.error && !r.answer.trim() ? null : (
        <div className="grid gap-3 xl:grid-cols-2">
          <LongText label={t("Answer given")} text={r.answer} tone="given" />
          {expected ? <LongText label={t("Expected answer")} text={expected} tone="expected" /> : null}
        </div>
      )}
      {r.citations.length ? (
        <p className="text-sm text-muted-foreground">
          <span className="font-semibold text-foreground">{t("Sources cited:")}</span>{" "}
          {r.citations.map((c, i) => (
            <React.Fragment key={`${c.index}-${c.documentId}`}>
              {i ? ", " : ""}
              {c.url && /^https?:\/\//i.test(c.url) ? (
                <a href={c.url} target="_blank" rel="noopener noreferrer" className="text-primary underline underline-offset-4" dir="auto">
                  {c.title || c.url}
                </a>
              ) : (
                <span dir="auto">{c.title || c.documentId}</span>
              )}
            </React.Fragment>
          ))}
        </p>
      ) : null}
      {!r.passed && (actions.correct || (actions.editCase && current)) ? (
        <div className="flex flex-wrap gap-2">
          {actions.correct ? (
            <Button variant="outline" size="sm" wrap aria-label={actionName(t("Write the right answer"), r.question)} onClick={(e) => actions.correct!(r, expected, e.currentTarget)}>
              <PencilLine aria-hidden="true" />
              {t("Write the right answer")}
            </Button>
          ) : null}
          {actions.editCase && current ? (
            <Button variant="ghost" size="sm" wrap aria-label={actionName(t("Edit the question"), r.question)} onClick={(e) => actions.editCase!(current, e.currentTarget)}>
              {t("Edit the question")}
            </Button>
          ) : null}
        </div>
      ) : null}
    </article>
  );
}

/** The starting point of the right answer: the expected one when the question has it, else the answer given. */
export const answerToCorrect = (r: Pick<EvalResult, "answer">, expected: string | null): string => expected ?? withoutCitations(r.answer);
