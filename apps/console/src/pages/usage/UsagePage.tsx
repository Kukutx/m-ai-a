/**
 * Usage, read-only: what the organisation's assistants used in a period, the daily token budgets, who answered
 * and the attachments stored; the figures as a spreadsheet. The same figures and words as the classic console's
 * overview ("Usage and performance", "Health and forecast"), from GET /usage, /capacity and /usage/export.
 */
import * as React from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useNavigate, useSearch } from "@tanstack/react-router";
import { USAGE_EXPORT_MAX_DAYS, type CapacityBudget, type CapacityDeployment, type CapacityReport, type ModelKind, type UsageBucket, type UsageGroup, type UsageSummary } from "@m-ai-a/protocol";
import { Alert, AlertDescription, AlertTitle } from "@m-ai-a/ui/components/alert";
import { Badge } from "@m-ai-a/ui/components/badge";
import { Button } from "@m-ai-a/ui/components/button";
import { Card, CardDescription, CardFooter, CardHeader, CardTitle } from "@m-ai-a/ui/components/card";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@m-ai-a/ui/components/dialog";
import { FieldDescription, FieldGroup, FieldLegend, FieldSet } from "@m-ai-a/ui/components/field";
import { Label } from "@m-ai-a/ui/components/label";
import { RadioGroup, RadioGroupItem } from "@m-ai-a/ui/components/radio-group";
import { Skeleton } from "@m-ai-a/ui/components/skeleton";
import { Spinner } from "@m-ai-a/ui/components/spinner";
import { ToggleGroup, ToggleGroupItem } from "@m-ai-a/ui/components/toggle-group";
import { msg, useI18n } from "@m-ai-a/ui/i18n";
import { AlertCircle, Download } from "lucide-react";
import { csvSemicolon, dayInZone, formats, type Formats } from "../../format";
import { DEFAULT_PERIOD, PERIODS, type Period } from "../../period";
import { api, download } from "../../session/api";
import { useQueryKey } from "../../session/session";
import { DataTable, type Column } from "../../shell/DataTable";
import { PageHeading } from "../../shell/PageHeading";
import { Section } from "../../shell/Section";
import { TileGrid } from "../../shell/TileGrid";
import { withZone } from "../../zone";

const KIND: Record<ModelKind, string> = { cloud: msg("Cloud model"), local: msg("Local model"), extractive: msg("Quotes only"), other: msg("No longer configured") };
const BUCKETS: readonly [UsageBucket, string][] = [
  ["hour", msg("Hour")],
  ["day", msg("Day")],
  ["month", msg("Month")],
];
const GROUPS: readonly [UsageGroup, string][] = [
  ["organisation", msg("For the whole organization")],
  ["assistant", msg("Per assistant")],
  ["widget", msg("Per widget")],
  ["connection", msg("Per AI model")],
];

export function UsagePage() {
  const { t, lang } = useI18n();
  const f = React.useMemo(() => formats(lang), [lang]);
  const days: Period = useSearch({ strict: false }).days ?? DEFAULT_PERIOD;
  const navigate = useNavigate();
  const key = useQueryKey();
  // Another period keeps the figures shown until its own arrive, so the page does not jump.
  const usage = useQuery({
    queryKey: key("usage", days),
    queryFn: ({ signal }) => api<UsageSummary>(`/v1/admin/usage?days=${days}`, { signal }),
    placeholderData: keepPreviousData,
  });
  const capacity = useQuery({
    queryKey: key("capacity", days),
    queryFn: ({ signal }) => withZone((tz) => api<CapacityReport>(`/v1/admin/capacity?days=${days}&tz=${encodeURIComponent(tz)}`, { signal })),
    placeholderData: keepPreviousData,
  });
  const updating = usage.isPlaceholderData || capacity.isPlaceholderData;

  return (
    <>
      <PageHeading
        title={t("Usage")}
        description={t("What your assistants used: answers, tokens, speed, daily budgets and estimated cost.")}
        actions={<ExportDialog days={days} />}
      />
      <div className="flex flex-col gap-8">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <ToggleGroup
            type="single"
            variant="outline"
            value={String(days)}
            onValueChange={(v) => {
              // A second click on the chosen period would clear it: the period stays.
              if (v) void navigate({ to: "/$pageId", params: { pageId: "usage" }, search: { days: Number(v) as Period } });
            }}
            aria-label={t("Period")}
          >
            {PERIODS.map((d) => (
              <ToggleGroupItem key={d} value={String(d)}>
                {t("{0} days", d)}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
          <p className="flex items-center gap-2 text-sm text-muted-foreground" role="status">
            {updating ? (
              <>
                <Spinner aria-hidden="true" />
                {t("Updating…")}
              </>
            ) : null}
          </p>
        </div>

        {usage.isPending ? (
          <Loading />
        ) : usage.isError ? (
          <LoadError title={t("The usage could not be loaded")} retry={() => void usage.refetch()} />
        ) : (
          <Figures usage={usage.data} cost={capacity.data?.cost ?? null} f={f} />
        )}

        {capacity.isPending ? (
          <Loading />
        ) : capacity.isError ? (
          <LoadError title={t("The health report could not be loaded.")} retry={() => void capacity.refetch()} />
        ) : (
          <>
            <Budgets budgets={capacity.data.budgets} f={f} />
            <WhoAnswered report={capacity.data} days={days} f={f} />
            <Storage storage={capacity.data.storage} f={f} />
          </>
        )}
      </div>
    </>
  );
}

function Loading() {
  const { t } = useI18n();
  return (
    <TileGrid role="status" aria-label={t("Loading")}>
      {[0, 1, 2, 3].map((i) => (
        <Skeleton key={i} className="h-32 w-full" />
      ))}
    </TileGrid>
  );
}

function LoadError({ title, retry }: { title: string; retry: () => void }) {
  const { t } = useI18n();
  return (
    <Alert variant="destructive">
      <AlertCircle />
      <AlertTitle>{title}</AlertTitle>
      <AlertDescription>
        <p>{t("Check the connection and try again.")}</p>
        <Button variant="outline" size="sm" className="mt-2" onClick={retry}>
          {t("Try again")}
        </Button>
      </AlertDescription>
    </Alert>
  );
}

/** One figure of the period, with a line or two that explain it; a long one (`fit`) stays on one line. */
function Figure({ title, value, lines, fit = false }: { title: string; value: React.ReactNode; lines?: (string | null)[]; fit?: boolean }) {
  const shown = (lines ?? []).filter((l): l is string => Boolean(l));
  return (
    <div className="@container/figure">
      <Card size="sm" className="h-full">
        <CardHeader>
          <CardDescription>{title}</CardDescription>
          <CardTitle variant={fit ? "figure-fit" : "figure"}>{value}</CardTitle>
        </CardHeader>
        {shown.length ? (
          <CardFooter>
            <div className="flex flex-col gap-1 text-sm text-muted-foreground">
              {shown.map((l) => (
                <p key={l}>{l}</p>
              ))}
            </div>
          </CardFooter>
        ) : null}
      </Card>
    </div>
  );
}

function Figures({ usage: u, cost, f }: { usage: UsageSummary; cost: CapacityReport["cost"]; f: Formats }) {
  const { t } = useI18n();
  return (
    <TileGrid>
      {/* From the usage ledger: answers of deleted conversations count too. */}
      <Figure title={t("Answers (deleted ones too)")} value={f.num(u.runs)} lines={[u.runs ? t("Failed: {0} ({1})", f.num(u.failedRuns), f.share(u.failedRuns, u.runs)) : null]} />
      <Figure
        title={t("Tokens in / out")}
        value={
          // Each number whole; only a figure too long for any size breaks, and then at the slash.
          <>
            <span className="whitespace-nowrap">{f.num(u.inputTokens)}</span> / <span className="whitespace-nowrap">{f.num(u.outputTokens)}</span>
          </>
        }
        fit
      />
      <Figure
        title={t("Time to the first words")}
        value={u.p50FirstTokenMs === null ? "—" : f.duration(u.p50FirstTokenMs)}
        lines={[t("typical wait"), u.p95FirstTokenMs === null ? null : t("{0} for the slowest 5%", f.duration(u.p95FirstTokenMs))]}
      />
      {cost ? (
        <Figure
          title={t("Estimated cost")}
          value={f.money(cost.period)}
          lines={[
            t("About {0} a day · about {1} in the next 30 days", f.money(cost.dailyAverage), f.money(cost.next30Days)),
            cost.partial ? t("Some answers came from models without a price: the real cost is higher.") : t("In the currency of the prices you entered."),
          ]}
        />
      ) : null}
    </TileGrid>
  );
}

/** Each widget's daily token budget: used today, where today's pace leads, and the last week's average. */
function Budgets({ budgets, f }: { budgets: CapacityBudget[]; f: Formats }) {
  const { t } = useI18n();
  const limited = budgets.filter((b): b is CapacityBudget & { budget: number } => b.budget !== null);
  const columns: Column<CapacityBudget & { budget: number }>[] = [
    { head: t("Widget"), cell: (b) => <span className="font-medium">{b.widgetName}</span> },
    { head: t("Used today"), numeric: true, glance: "label", cell: (b) => t("{0} of {1} ({2})", f.num(b.usedToday), f.num(b.budget), f.share(b.usedToday, b.budget)) },
    {
      head: t("At this pace"),
      glance: (b) => (b.usedUp ? <span className="font-medium text-destructive">{t("Used up until {0}", f.when(b.resetsAt))}</span> : null),
      cell: (b) =>
        b.usedUp ? (
          <span className="font-medium text-destructive">{t("Used up until {0}", f.when(b.resetsAt))}</span>
        ) : b.runsOutAt ? (
          t("Runs out at about {0}", f.clock(b.runsOutAt))
        ) : (
          t("Lasts the day")
        ),
    },
    { head: t("Last 7 days, on average"), numeric: true, cell: (b) => `${f.num(Math.round(b.averageDaily))} (${f.share(b.averageDaily, b.budget)})` },
  ];
  return (
    <Section
      title={t("Daily token budget by widget")}
      description={limited.length ? t("The count starts again every day at {0}.", f.clock(limited[0]!.resetsAt)) : t("No daily limit.")}
    >
      {limited.length ? <DataTable label={t("Daily token budget by widget")} rows={limited} rowKey={(b) => b.widgetId} columns={columns} /> : null}
    </Section>
  );
}

/** Which models wrote the answers, how often another took over, their speed and cost. */
function WhoAnswered({ report, days, f }: { report: CapacityReport; days: Period; f: Formats }) {
  const { t } = useI18n();
  const cur = report.current;
  const notes = [
    cur.extractiveNoModel ? t("Quotes only because no model could answer: {0}", f.num(cur.extractiveNoModel)) : null,
    cur.extractiveBudget ? t("Quotes only because the budget was used up: {0}", f.num(cur.extractiveBudget)) : null,
    cur.helperFailovers ? t("Background tasks moved to a backup model: {0} (answers not affected)", f.num(cur.helperFailovers)) : null,
  ].filter((n): n is string => n !== null);
  const columns: Column<CapacityDeployment>[] = [
    {
      head: t("Model"),
      cell: (d) => (
        <>
          {/* Quotes only: no model wrote these answers; the kind says so, the name does not repeat it. */}
          <span className="font-medium">{d.kind === "extractive" ? t("No model") : d.name}</span>
          {d.model && d.kind !== "extractive" ? <span className="block font-mono text-xs text-muted-foreground">{d.model}</span> : null}
        </>
      ),
    },
    { head: t("Kind"), cell: (d) => <Badge variant="outline">{t(KIND[d.kind])}</Badge> },
    { head: t("Answers"), numeric: true, glance: "label", cell: (d) => f.num(d.answers) },
    {
      head: t("Failed over"),
      numeric: true,
      cell: (d) => (
        <>
          {f.num(d.failedOver)}
          {d.helperFailedOver ? <span className="block text-xs text-muted-foreground">{t("background tasks: {0}", f.num(d.helperFailedOver))}</span> : null}
        </>
      ),
    },
    { head: t("First words (slowest 5%)"), numeric: true, cell: (d) => (d.p95FirstTokenMs === null ? "—" : f.duration(d.p95FirstTokenMs)) },
    ...(report.cost ? [{ head: t("Estimated cost"), numeric: true, cell: (d: CapacityDeployment) => (d.cost === null ? "—" : f.money(d.cost)) }] : []),
  ];
  return (
    <Section
      title={t("Who answered")}
      description={
        <>
          <p>{t("Failed over: answers where a model failed and the next one took over.")}</p>
          {notes.map((n) => (
            <p key={n}>{n}</p>
          ))}
        </>
      }
    >
      {report.deployments.length ? (
        <DataTable label={t("Who answered")} rows={report.deployments} rowKey={(d) => d.id} columns={columns} />
      ) : (
        <p className="text-sm text-muted-foreground">{t("No answers in these {0} days.", days)}</p>
      )}
    </Section>
  );
}

function Storage({ storage: st, f }: { storage: CapacityReport["storage"]; f: Formats }) {
  const { t } = useI18n();
  return (
    <Section title={t("Attachments stored")}>
      <div className="flex flex-col gap-1 text-sm">
        <p>
          <span className="font-medium">{st.attachmentCap ? t("{0} of {1}", f.bytes(st.attachmentBytes), f.bytes(st.attachmentCap)) : f.bytes(st.attachmentBytes)}</span>
          {st.attachmentCap ? ` (${f.share(st.attachmentBytes, st.attachmentCap)})` : null}
        </p>
        {st.attachmentCap ? null : <p className="text-muted-foreground">{t("No storage limit.")}</p>}
        <p className="text-muted-foreground">{t("Sources: {0} · documents: {1} · passages: {2}", f.num(st.sources), f.num(st.documents), f.num(st.chunks))}</p>
      </div>
    </Section>
  );
}

/** The period's figures as a CSV file, one row per hour, day or month, split as chosen. */
export function ExportDialog({ days }: { days: Period }) {
  const { t, lang } = useI18n();
  const [open, setOpen] = React.useState(false);
  const [bucket, setBucket] = React.useState<UsageBucket>("day");
  const [by, setBy] = React.useState<UsageGroup>("organisation");
  const [busy, setBusy] = React.useState(false);
  const [failed, setFailed] = React.useState(false);
  // The server refuses hourly rows over a longer range.
  const hourly = days <= USAGE_EXPORT_MAX_DAYS.hour;
  const rows = bucket === "hour" && !hourly ? "day" : bucket;
  const id = React.useId();

  const save = async () => {
    setBusy(true);
    setFailed(false);
    try {
      await withZone((tz) => {
        const query = new URLSearchParams({ format: "csv", ...(csvSemicolon(lang) ? { separator: "semicolon" } : {}), from: dayInZone(tz, days - 1), tz, bucket: rows, by });
        return download(`/v1/admin/usage/export?${query}`, "usage.csv");
      });
      setOpen(false);
    } catch (err) {
      // Stopped because the person changed: nothing failed for them to read.
      if ((err as Error).name !== "AbortError") setFailed(true);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (next) setFailed(false);
      }}
    >
      <DialogTrigger asChild>
        <Button variant="outline">
          <Download aria-hidden="true" />
          {t("Export")}
        </Button>
      </DialogTrigger>
      <DialogContent size="reader">
        <DialogHeader>
          <DialogTitle>{t("Export")}</DialogTitle>
          <DialogDescription>{t("Download the figures of these {0} days as a spreadsheet (CSV): conversations, questions, tokens and estimated cost.", days)}</DialogDescription>
        </DialogHeader>
        <FieldGroup>
          <FieldSet>
            <FieldLegend variant="label">{t("One row per")}</FieldLegend>
            {/* Three short words: one row, so the chosen one is in sight when the window opens on a low screen too. */}
            <RadioGroup value={rows} onValueChange={(v) => setBucket(v as UsageBucket)} className="flex flex-wrap gap-x-6">
              {BUCKETS.map(([value, label]) => {
                const off = value === "hour" && !hourly;
                return (
                  <div key={value} className="group touch-option flex items-center gap-2" data-disabled={off || undefined}>
                    <RadioGroupItem id={`${id}-bucket-${value}`} value={value} disabled={off} aria-describedby={off ? `${id}-hourly` : undefined} />
                    <Label htmlFor={`${id}-bucket-${value}`} variant="option">
                      {t(label)}
                    </Label>
                  </div>
                );
              })}
            </RadioGroup>
            {hourly ? null : <FieldDescription id={`${id}-hourly`}>{t("Rows per hour cover at most {0} days: choose a shorter period for them.", USAGE_EXPORT_MAX_DAYS.hour)}</FieldDescription>}
          </FieldSet>
          <FieldSet>
            <FieldLegend variant="label">{t("Split by")}</FieldLegend>
            <RadioGroup value={by} onValueChange={(v) => setBy(v as UsageGroup)}>
              {GROUPS.map(([value, label]) => (
                <div key={value} className="touch-option flex items-center gap-2">
                  <RadioGroupItem id={`${id}-by-${value}`} value={value} />
                  <Label htmlFor={`${id}-by-${value}`} variant="option">
                    {t(label)}
                  </Label>
                </div>
              ))}
            </RadioGroup>
          </FieldSet>
        </FieldGroup>
        {failed ? (
          <Alert variant="destructive">
            <AlertCircle />
            <AlertTitle>{t("The file could not be downloaded")}</AlertTitle>
            <AlertDescription>{t("Check the connection and try again.")}</AlertDescription>
          </Alert>
        ) : null}
        <DialogFooter>
          <DialogClose asChild>
            <Button variant="outline">{t("Cancel")}</Button>
          </DialogClose>
          <Button onClick={() => void save()} disabled={busy}>
            {busy ? <Spinner /> : <Download aria-hidden="true" />}
            {t("Download")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
