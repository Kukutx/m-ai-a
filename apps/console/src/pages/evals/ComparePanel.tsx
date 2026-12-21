/**
 * Two runs of a test set side by side: which questions got worse, which pass now, which still fail, and those only one
 * of the two asked (added or deleted between them). Any two finished runs, the latest two first, so a change to the
 * assistant, its model or its knowledge can be judged question by question.
 */
import * as React from "react";
import type { EvalRun } from "@m-ai-a/protocol";
import { Card } from "@m-ai-a/ui/components/card";
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "@m-ai-a/ui/components/empty";
import { Label } from "@m-ai-a/ui/components/label";
import { NativeSelect, NativeSelectOption } from "@m-ai-a/ui/components/native-select";
import { Skeleton } from "@m-ai-a/ui/components/skeleton";
import { useI18n } from "@m-ai-a/ui/i18n";
import { ArrowRight } from "lucide-react";
import { formats } from "../../format";
import { LoadError } from "../../shell/ErrorNotice";
import { dateTime } from "../../words";
import { useRun } from "./data";
import { compareResults, resultWords, runState, scoreText, type Compared } from "./evalWords";
import { StateBadge } from "./parts";

export function ComparePanel({ suiteId, runs, assistantName }: { suiteId: string; runs: readonly EvalRun[]; assistantName: (id: string) => string }) {
  const { t, lang } = useI18n();
  const f = formats(lang);
  const id = React.useId();
  const done = runs.filter((r) => r.status === "completed");
  const [earlier, setEarlier] = React.useState<string | null>(null);
  const [later, setLater] = React.useState<string | null>(null);
  const laterId = later ?? done[0]?.id ?? null;
  const earlierId = earlier ?? done.find((r) => r.id !== laterId)?.id ?? null;
  const a = useRun(suiteId, done.length >= 2 ? earlierId : null);
  const b = useRun(suiteId, done.length >= 2 ? laterId : null);

  if (done.length < 2)
    return (
      <Empty variant="outline">
        <EmptyHeader>
          <EmptyTitle>{t("Nothing to compare yet")}</EmptyTitle>
          <EmptyDescription>{t("Two finished runs are needed: run the tests again after a change.")}</EmptyDescription>
        </EmptyHeader>
      </Empty>
    );

  const label = (r: EvalRun) => `${dateTime(lang, r.createdAt)} · ${assistantName(r.assistantId)} ${t("version {0}", r.assistantVersion)} · ${runState({ t, lang }, f, r).text}`;
  const pick = (which: "earlier" | "later", value: string) => (which === "earlier" ? setEarlier(value) : setLater(value));

  const both = a.data && b.data ? compareResults(a.data.results, b.data.results) : null;
  const groups: { key: keyof NonNullable<typeof both>; title: string; tone: "attention" | "success" | "warning" | "neutral" }[] = [
    { key: "worse", title: t("Questions that got worse"), tone: "attention" },
    { key: "better", title: t("Questions that pass now"), tone: "success" },
    { key: "stillFailing", title: t("Questions still not passing"), tone: "warning" },
    { key: "onlyAfter", title: t("Only in the later run"), tone: "neutral" },
    { key: "onlyBefore", title: t("Only in the earlier run"), tone: "neutral" },
  ];

  return (
    <div className="flex flex-col gap-5">
      <div className="grid gap-4 md:grid-cols-2">
        {(
          [
            ["earlier", t("Earlier run"), earlierId],
            ["later", t("Later run"), laterId],
          ] as const
        ).map(([which, name, value]) => (
          <div key={which} className="flex min-w-0 flex-col gap-1.5">
            <Label htmlFor={`${id}-${which}`}>{name}</Label>
            <NativeSelect id={`${id}-${which}`} className="w-full" value={value ?? ""} onChange={(e) => pick(which, e.target.value)}>
              {done.map((r) => (
                <NativeSelectOption key={r.id} value={r.id}>
                  {label(r)}
                </NativeSelectOption>
              ))}
            </NativeSelect>
          </div>
        ))}
      </div>
      {earlierId === laterId ? <p className="text-sm text-muted-foreground">{t("Choose two different runs.")}</p> : null}
      {a.isPending || b.isPending ? (
        <Skeleton className="h-40 w-full" />
      ) : a.isError || b.isError ? (
        <LoadError title={t("The results could not be loaded")} error={a.error ?? b.error} retry={() => void (a.isError ? a.refetch() : b.refetch())} />
      ) : both && a.data && b.data ? (
        <>
          <ul className="grid grid-cols-2 gap-3 lg:grid-cols-4" aria-label={t("Summary")}>
            <li>
              <Card size="sm" className="h-full">
                <div className="flex flex-col gap-1 px-4">
                  <p className="flex items-center gap-2 font-heading text-xl leading-tight font-bold text-heading tabular-nums">
                    <FromTo from={f.num(a.data.passed)} to={f.num(b.data.passed)} />
                  </p>
                  <p className="text-sm text-muted-foreground">{t("questions passed")}</p>
                </div>
              </Card>
            </li>
            {(
              [
                [both.worse.length, t("got worse")],
                [both.better.length, t("pass now")],
                [null, t("average score")],
              ] as const
            ).map(([n, l]) => (
              <li key={l}>
                <Card size="sm" className="h-full">
                  <div className="flex flex-col gap-1 px-4">
                    <p className="flex items-center gap-2 font-heading text-xl leading-tight font-bold text-heading tabular-nums">
                      {n === null ? (
                        <FromTo from={scoreText(f, a.data!.score)} to={scoreText(f, b.data!.score)} />
                      ) : (
                        f.num(n)
                      )}
                    </p>
                    <p className="text-sm text-muted-foreground">{l}</p>
                  </div>
                </Card>
              </li>
            ))}
          </ul>
          {groups.every((g) => !both[g.key].length) ? (
            <p className="rounded-lg border border-dashed p-6 text-center text-muted-foreground">{t("Every question passed in both runs.")}</p>
          ) : (
            groups
              .filter((g) => both[g.key].length)
              .map((g) => (
                <section key={g.key} aria-labelledby={`${id}-${g.key}`} className="flex flex-col gap-2">
                  <h3 id={`${id}-${g.key}`} className="flex items-center gap-2 font-heading font-semibold text-heading">
                    <StateBadge tone={g.tone}>{f.num(both[g.key].length)}</StateBadge>
                    {g.title}
                  </h3>
                  <ul className="flex flex-col divide-y rounded-lg border bg-card text-card-foreground">
                    {both[g.key].map((c) => (
                      <CompareRow key={c.caseId} row={c} />
                    ))}
                  </ul>
                </section>
              ))
          )}
          {both.stillPassing.length ? <p className="text-sm text-muted-foreground">{both.stillPassing.length === 1 ? t("1 question passed in both runs.") : t("{0} questions passed in both runs.", f.num(both.stillPassing.length))}</p> : null}
        </>
      ) : null}
    </div>
  );
}

/** A figure in the earlier run, then in the later one: an arrow between them, read as words. */
function FromTo({ from, to }: { from: string; to: string }) {
  const { t } = useI18n();
  return (
    <>
      {from}
      <ArrowRight aria-hidden="true" className="size-4 text-muted-foreground" />
      <span className="sr-only">{t("then")}</span>
      {to}
    </>
  );
}

/** A question in both runs: before and after, and why it fails in the later one. */
function CompareRow({ row }: { row: Compared }) {
  const { t, lang } = useI18n();
  const f = formats(lang);
  const status = (r: Compared["before"]) => (r === null ? t("not asked") : r.error ? t("Error") : r.passed ? t("Passed") : t("Not passed"));
  const why = row.after && !row.after.passed ? resultWords({ t, lang }, f, row.after).failed[0]?.said : null;
  return (
    <li className="flex flex-col gap-1 p-3 text-sm">
      <p className="font-medium break-words text-heading" dir="auto">
        {row.question}
      </p>
      <p className="flex flex-wrap items-center gap-x-2 text-muted-foreground">
        <span>{t("Before: {0}", status(row.before))}</span>
        <ArrowRight aria-hidden="true" className="size-3.5" />
        <span>{t("After: {0}", status(row.after))}</span>
      </p>
      {why ? <p>{why}</p> : null}
    </li>
  );
}
