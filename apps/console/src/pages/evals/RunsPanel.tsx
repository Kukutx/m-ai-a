/**
 * A test set's runs (views/evals.js, the Runs card): when, with which assistant and version, how it went, the score
 * and the tokens used; each opens its results. Below, two runs side by side: what got worse, what passes now.
 */
import * as React from "react";
import type { EvalRun } from "@m-ai-a/protocol";
import { Button } from "@m-ai-a/ui/components/button";
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "@m-ai-a/ui/components/empty";
import { useI18n } from "@m-ai-a/ui/i18n";
import { formats } from "../../format";
import { DataTable, type Column } from "../../shell/DataTable";
import { TechnicalDetails } from "../../shell/ErrorNotice";
import { actionName, dateTime } from "../../words";
import { ComparePanel } from "./ComparePanel";
import { runState, scoreText } from "./evalWords";
import { StateBadge } from "./parts";

export function RunsPanel({
  suiteId,
  runs,
  assistantName,
  onShow,
}: {
  suiteId: string;
  /** Newest first, as the server lists them. */
  runs: readonly EvalRun[];
  assistantName: (id: string) => string;
  onShow: (runId: string) => void;
}) {
  const { t, lang } = useI18n();
  const f = formats(lang);
  const id = React.useId();
  if (!runs.length)
    return (
      <Empty variant="outline">
        <EmptyHeader>
          <EmptyTitle>{t("No runs yet")}</EmptyTitle>
          <EmptyDescription>{t("Run the tests to see how the assistant answers each question.")}</EmptyDescription>
        </EmptyHeader>
      </Empty>
    );
  const columns: Column<EvalRun>[] = [
    {
      head: t("When"),
      cell: (r) => (
        <div className="flex flex-col">
          <span className="font-medium text-heading">{dateTime(lang, r.createdAt)}</span>
          {r.createdBy ? <span className="text-sm text-muted-foreground">{t("started by {0}", r.createdBy)}</span> : null}
        </div>
      ),
    },
    {
      head: t("Result"),
      stack: true,
      cell: (r) => {
        const state = runState({ t, lang }, f, r);
        return (
          <div className="flex flex-col items-start gap-1">
            <StateBadge tone={state.tone}>{state.text}</StateBadge>
            <TechnicalDetails text={r.error} />
          </div>
        );
      },
    },
    {
      head: t("Assistant"),
      cell: (r) => (
        <span dir="auto">{`${assistantName(r.assistantId)} · ${r.pinnedVersion ? t("saved version {0}", r.assistantVersion) : t("version {0}", r.assistantVersion)}`}</span>
      ),
    },
    { head: t("Compared by"), cell: (r) => (r.judge ? t("AI model") : t("Key words")) },
    { head: t("Score"), numeric: true, cell: (r) => scoreText(f, r.score) },
    { head: t("Tokens"), numeric: true, cell: (r) => f.num(r.inputTokens + r.outputTokens) },
    {
      head: t("Actions"),
      corner: true,
      cell: (r) => (
        <Button variant="outline" size="sm" aria-label={actionName(t("See the results"), dateTime(lang, r.createdAt))} onClick={() => onShow(r.id)}>
          {t("See the results")}
        </Button>
      ),
    },
  ];
  return (
    <div className="flex flex-col gap-8">
      <DataTable label={t("Runs")} rows={runs} rowKey={(r) => r.id} columns={columns} />
      <section aria-labelledby={`${id}-compare`} className="flex flex-col gap-3">
        <div className="flex flex-col gap-1">
          <h2 id={`${id}-compare`} className="font-heading text-lg font-semibold text-heading">
            {t("Compare two runs")}
          </h2>
          <p className="max-w-prose text-sm text-muted-foreground">{t("To see what a change did: the questions that got worse come first.")}</p>
        </div>
        <ComparePanel suiteId={suiteId} runs={runs} assistantName={assistantName} />
      </section>
    </div>
  );
}
