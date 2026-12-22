/**
 * The topics of the questions, as the classic console's topicsCard (views/knowledge.js): visitors' questions grouped by
 * what people need, groups that go badly first, each with the article to write or fix. Starting an analysis needs
 * knowledge:write; while one runs the card reads it again every three seconds.
 */
import * as React from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { TopicReport } from "@m-ai-a/protocol";
import { Alert, AlertDescription, AlertTitle } from "@m-ai-a/ui/components/alert";
import { Badge } from "@m-ai-a/ui/components/badge";
import { Button } from "@m-ai-a/ui/components/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@m-ai-a/ui/components/card";
import { Skeleton } from "@m-ai-a/ui/components/skeleton";
import { Spinner } from "@m-ai-a/ui/components/spinner";
import { useI18n } from "@m-ai-a/ui/i18n";
import { AlertCircle, Info } from "lucide-react";
import { formats } from "../../format";
import { api } from "../../session/api";
import { useQueryKey, useSession } from "../../session/session";
import { DataTable } from "../../shell/DataTable";
import { ErrorNotice, LoadError, TechnicalDetails } from "../../shell/ErrorNotice";
import { isOne } from "../../words";
import { ShowAll, useFirstRows } from "./firstRows";
import { problemTone, reportLine, topicName, topicProblems } from "./insightsText";

const running = (r: TopicReport | undefined) => r?.status === "queued" || r?.status === "running";

export function Topics({ days }: { days: number }) {
  const { t } = useI18n();
  const key = useQueryKey();
  const queryClient = useQueryClient();
  const { can } = useSession();
  const title = React.useRef<HTMLDivElement>(null);
  const start = React.useRef<HTMLButtonElement>(null);
  const reports = useQuery({
    queryKey: key("insights", "topics"),
    queryFn: ({ signal }) => api<{ items: TopicReport[] }>("/v1/admin/insights/topics", { signal }),
    refetchInterval: (q) => (running(q.state.data?.items[0]) ? 3000 : false),
  });
  const analyze = useMutation({
    mutationFn: () => api("/v1/admin/insights/topics", { method: "POST", body: { days } }),
    onSettled: () => queryClient.invalidateQueries({ queryKey: key("insights", "topics") }),
  });
  const latest = reports.data?.items[0];
  const busy = running(latest) || analyze.isPending;
  const done = reports.data?.items.find((r) => r.status === "completed");
  // The button switched off while it has the focus (pressed): the card's title takes it, not the page's body.
  React.useLayoutEffect(() => {
    if (busy && document.activeElement === start.current) title.current?.focus();
  }, [busy]);

  return (
    <Card>
      <CardHeader>
        {/* The button beside the title, or under it when the line is too short (a phone, larger text). */}
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
          <CardTitle ref={title} role="heading" aria-level={2} tabIndex={-1}>
            {t("Topics")}
          </CardTitle>
          {can("knowledge:write") ? (
            <Button ref={start} type="button" disabled={busy || reports.isPending} onClick={() => analyze.mutate()}>
              {busy ? <Spinner aria-hidden="true" /> : null}
              {busy ? t("Analyzing…") : t("Analyze the last {0} days", days)}
            </Button>
          ) : busy ? (
            <span className="text-sm text-muted-foreground">{t("Analyzing…")}</span>
          ) : null}
        </div>
        <CardDescription>{t("Visitor questions grouped by what people need, with how each group went. Groups that go badly come first, with the article to write or fix.")}</CardDescription>
      </CardHeader>
      <CardContent>
        <div className="flex flex-col gap-4">
          {analyze.isError ? <ErrorNotice error={analyze.error} /> : null}
          {reports.isPending ? (
            <Skeleton className="h-32 w-full" />
          ) : reports.isError ? (
            <LoadError title={t("The topics could not be loaded")} error={reports.error} retry={() => void reports.refetch()} />
          ) : done ? (
            <Report report={done} />
          ) : (
            <p className="text-muted-foreground">{busy ? t("The first analysis is running…") : t("No analysis yet.")}</p>
          )}
          {latest?.status === "failed" ? (
            <Alert variant="destructive">
              <AlertCircle />
              <AlertTitle>{t("The last analysis failed.")}</AlertTitle>
              <AlertDescription>
                <TechnicalDetails text={latest.error} />
              </AlertDescription>
            </Alert>
          ) : null}
        </div>
      </CardContent>
    </Card>
  );
}

function Report({ report: r }: { report: TopicReport }) {
  const { t, lang } = useI18n();
  const f = React.useMemo(() => formats(lang), [lang]);
  const day = (iso: string) => new Date(iso).toLocaleDateString(lang);
  const pct = (x: number) => f.share(x, 1);
  const left = r.summary?.leftOutQuestions ?? 0;
  // The first topics, the worst ones, in sight; the rest one click away, as the lists below.
  const list = useFirstRows(r.topics.map((topic, i) => ({ topic, i })));
  return (
    <div className="flex flex-col items-start gap-3">
      <p className="text-sm text-muted-foreground">{reportLine(t, lang, f, day, r)}</p>
      {left ? (
        <Alert role="status">
          <Info />
          <AlertDescription>
            {isOne(lang, left)
              ? t("1 question was grouped by shared words only, with no suggestion: it comes from an assistant that keeps the data on your network, and no model there could analyse it.")
              : t("{0} questions were grouped by shared words only, with no suggestions: they come from assistants that keep the data on your network, and no model there could analyse them.", f.num(left))}
          </AlertDescription>
        </Alert>
      ) : null}
      {r.quotesWithheld && r.topics.some((x) => !x.name) ? (
        <p className="text-sm text-muted-foreground">{t("Names that may quote a visitor's question are not shown, nor the articles suggested from them.")}</p>
      ) : null}
      {r.topics.length ? (
        <div id={list.id} className="w-full">
          <DataTable
            label={t("Topics")}
            rows={list.rows}
            rowKey={({ i }) => String(i)}
            columns={[
              {
                head: t("Topic"),
                cell: ({ topic, i }) => (
                  <div className="flex min-w-0 flex-col gap-1">
                    {/* No name for roles that cannot read conversations when the name is a visitor's question. Visitors'
                        words break a long one (an address) anywhere, so it never sets the table's width. */}
                    <strong dir="auto" className={topic.name ? "font-semibold wrap-anywhere" : "font-semibold wrap-anywhere text-muted-foreground"}>
                      {topicName(t, topic, i)}
                    </strong>
                    {topic.examples.length ? (
                      <p dir="auto" className="text-sm wrap-anywhere text-muted-foreground">
                        {topic.examples
                          .slice(0, 3)
                          .map((e) => `“${e}”`)
                          .join(" · ")}
                      </p>
                    ) : null}
                    {topic.relatedDocuments.length ? <p className="text-sm">{t("Closest docs: {0}", topic.relatedDocuments.map((d) => d.title).join(", "))}</p> : null}
                  </div>
                ),
              },
              { head: t("Questions"), numeric: true, glance: "label", cell: ({ topic }) => f.num(topic.questions) },
              {
                head: t("Problems"),
                stack: true,
                glance: ({ topic }) => (
                  <>
                    {t("Problems")}: <Badge variant={problemTone(topic.problemRate)}>{pct(topic.problemRate)}</Badge>
                  </>
                ),
                cell: ({ topic }) => (
                  <div className="flex flex-col items-start gap-1">
                    <Badge variant={problemTone(topic.problemRate)}>{pct(topic.problemRate)}</Badge>
                    {topicProblems(t, lang, f, topic) ? <p className="text-sm text-muted-foreground">{topicProblems(t, lang, f, topic)}</p> : null}
                  </div>
                ),
              },
              {
                head: t("Suggested article"),
                stack: true,
                cell: ({ topic }) =>
                  topic.suggestion ? (
                    <div dir="auto" className="flex flex-col gap-1">
                      <strong className="font-semibold">{`${topic.suggestion.action === "update" ? t("Update") : t("Write")}: ${topic.suggestion.title}`}</strong>
                      {topic.suggestion.outline.length ? (
                        <ul className="list-disc ps-5 text-sm">
                          {topic.suggestion.outline.map((o, j) => (
                            <li key={j}>{o}</li>
                          ))}
                        </ul>
                      ) : null}
                    </div>
                  ) : (
                    <span className="text-sm text-muted-foreground">—</span>
                  ),
              },
            ]}
          />
        </div>
      ) : (
        <p className="text-muted-foreground">{t("No questions in this period.")}</p>
      )}
      <ShowAll list={list} label={t("Show all topics ({0})", f.num(r.topics.length))} />
    </div>
  );
}
