/**
 * Usage, read-only: what the organisation's assistants used in a period, the daily token budgets, who answered
 * and the attachments stored; the figures as a spreadsheet. The same figures and words as the classic console's
 * overview ("Usage and performance", "Health and forecast"), from GET /usage, /capacity and /usage/export.
 */
import * as React from "react";
import { useQuery } from "@tanstack/react-query";
import { useNavigate, useSearch } from "@tanstack/react-router";
import { USAGE_EXPORT_MAX_DAYS, type CapacityBudget, type CapacityCeiling, type CapacityDeployment, type CapacityReport, type ModelKind, type UsageBucket, type UsageGroup, type UsageSummary } from "@m-ai-a/protocol";
import { Badge } from "@m-ai-a/ui/components/badge";
import { Button } from "@m-ai-a/ui/components/button";
import { Card, CardDescription, CardFooter, CardHeader, CardTitle } from "@m-ai-a/ui/components/card";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@m-ai-a/ui/components/dialog";
import { FieldDescription, FieldGroup, FieldLegend, FieldSet } from "@m-ai-a/ui/components/field";
import { Label } from "@m-ai-a/ui/components/label";
import { RadioGroup, RadioGroupItem } from "@m-ai-a/ui/components/radio-group";
import { Skeleton } from "@m-ai-a/ui/components/skeleton";
import { Spinner } from "@m-ai-a/ui/components/spinner";
import { msg, useI18n } from "@m-ai-a/ui/i18n";
import { Download } from "lucide-react";
import { compact, csvSemicolon, dayInZone, formats, type Formats } from "../../format";
import { DEFAULT_PERIOD, type Period } from "../../period";
import { useSupport } from "../../links";
import { useLastShown } from "../../live/keep";
import { api, download } from "../../session/api";
import { coming, useHeld, useOnce } from "../../session/held";
import { useQueryKey } from "../../session/session";
import { DataTable, type Column } from "../../shell/DataTable";
import { ErrorNotice, LoadError } from "../../shell/ErrorNotice";
import { HeadingAction, PageHeading } from "../../shell/PageHeading";
import { PeriodRow, UPDATING } from "../../shell/PeriodRow";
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
  const lastShown = useLastShown();
  const usage = useQuery({
    queryKey: key("usage", days),
    queryFn: ({ signal }) => api<UsageSummary>(`/v1/admin/usage?days=${days}`, { signal }),
    placeholderData: lastShown,
  });
  const capacity = useQuery({
    queryKey: key("capacity", days),
    queryFn: ({ signal }) => withZone((tz) => api<CapacityReport>(`/v1/admin/capacity?days=${days}&tz=${encodeURIComponent(tz)}`, { signal })),
    placeholderData: lastShown,
  });
  const updating = usage.isPlaceholderData || capacity.isPlaceholderData;
  // The cost, the last of the figures, is in the health report; and what follows the figures is drawn with them or after
  // them, also when one of the two reads fails: nothing on the page moves when the other comes. Drawn once, neither goes
  // while the other is read again.
  const figures = useHeld(coming(capacity), !usage.isPending) || usage.isPending;
  const drawn = useOnce(!figures);

  return (
    <>
      <PageHeading
        title={t("Usage")}
        description={t("What your assistants used: answers, tokens, speed, daily budgets and estimated cost.")}
        aside={<ExportDialog days={days} />}
      />
      <div className="flex flex-col gap-8">
        <PeriodRow days={days} updating={updating} onChange={(d) => void navigate({ to: "/$pageId", params: { pageId: "usage" }, search: { days: d } })} />

        <div aria-busy={updating} className={`flex flex-col gap-8 ${UPDATING}`}>
          {figures ? (
            <Loading />
          ) : usage.isError && !usage.data ? (
            <LoadError title={t("The usage could not be loaded")} error={usage.error} retry={() => void usage.refetch()} />
          ) : (
            <Figures usage={usage.data} cost={capacity.data?.cost ?? null} f={f} />
          )}

          {!drawn || capacity.isPending ? (
            <Loading />
          ) : capacity.isError && !capacity.data ? (
            <LoadError title={t("The health report could not be loaded.")} error={capacity.error} retry={() => void capacity.refetch()} />
          ) : (
            <>
              <Budgets budgets={capacity.data.budgets} ceiling={capacity.data.ceiling} f={f} />
              <WhoAnswered report={capacity.data} days={days} f={f} />
              <Storage storage={capacity.data.storage} f={f} />
            </>
          )}
        </div>
      </div>
    </>
  );
}

function Loading() {
  const { t } = useI18n();
  return (
    <TileGrid role="status" aria-label={t("Loading")}>
      {[0, 1, 2, 3].map((i) => (
        <Skeleton key={i} className="h-36 w-full" />
      ))}
    </TileGrid>
  );
}

/** One figure of the period, with a line or two that explain it. */
function Figure({ title, value, lines }: { title: string; value: React.ReactNode; lines?: (string | null)[] }) {
  const shown = (lines ?? []).filter((l): l is string => Boolean(l));
  return (
    <div className="@container/figure">
      <Card size="sm" className="h-full">
        <CardHeader>
          <CardDescription>{title}</CardDescription>
          <CardTitle variant="figure">{value}</CardTitle>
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
  const { t, lang } = useI18n();
  return (
    <TileGrid>
      {/* From the usage ledger: answers of deleted conversations count too. */}
      <Figure title={t("Answers (deleted ones too)")} value={f.num(u.runs)} lines={[u.runs ? t("Failed: {0} ({1})", f.num(u.failedRuns), f.share(u.failedRuns, u.runs)) : null]} />
      {/* The total short, as in the provider's page of a customer; what it is made of whole, in sight of everyone. */}
      <Figure title={t("Tokens")} value={compact(lang, u.inputTokens + u.outputTokens)} lines={[t("{0} in", f.num(u.inputTokens)), t("{0} out", f.num(u.outputTokens))]} />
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

/** One row of the budgets: a widget's own, or the ceiling the provider set for them all (its figures null for a person limited to some sites). */
type Limit = Pick<CapacityBudget, "usedUp" | "resetsAt" | "runsOutAt"> & { id: string; name: string; limit: number | null; usedToday: number | null; averageDaily: number | null };

/** Each daily token budget, the organization's ceiling first: used today, where today's pace leads, and the last week's average. */
export function Budgets({ budgets, ceiling, f }: { budgets: CapacityBudget[]; ceiling: CapacityCeiling | null; f: Formats }) {
  const { t } = useI18n();
  const limited: Limit[] = budgets.filter((b) => b.budget !== null).map((b) => ({ ...b, id: b.widgetId, name: b.widgetName, limit: b.budget }));
  if (ceiling) limited.unshift({ ...ceiling, id: "", name: t("For the whole organization") });
  const usedUp = (b: Limit) =>
    b.usedUp ? (
      <span className="font-medium text-destructive">{t("Used up until {0}", f.when(b.resetsAt))}</span>
    ) : ceiling?.usedUp ? (
      // Past the ceiling, a widget with tokens left answers with quotes too.
      <span className="font-medium text-destructive">{t("Quotes only until {0}", f.when(b.resetsAt))}</span>
    ) : null;
  const columns: Column<Limit>[] = [
    { head: t("Widget"), cell: (b) => <span className="font-medium">{b.name}</span> },
    {
      head: t("Used today"),
      numeric: true,
      glance: "label",
      cell: (b) => (b.limit === null || b.usedToday === null ? "—" : t("{0} of {1} ({2})", f.num(b.usedToday), f.num(b.limit), f.share(b.usedToday, b.limit))),
    },
    {
      head: t("At this pace"),
      glance: usedUp,
      cell: (b) =>
        usedUp(b) ??
        (b.runsOutAt ? (
          t("Runs out at about {0}", f.clock(b.runsOutAt))
        ) : (
          t("Lasts the day")
        )),
    },
    {
      head: t("Last 7 days, on average"),
      numeric: true,
      cell: (b) => (b.limit === null || b.averageDaily === null ? "—" : `${f.num(Math.round(b.averageDaily))} (${f.share(b.averageDaily, b.limit)})`),
    },
  ];
  return (
    <Section
      title={t("Daily token budget by widget")}
      description={limited.length ? t("The count starts again every day at {0}.", f.clock(limited[0]!.resetsAt)) : t("No daily limit.")}
    >
      {limited.length ? <DataTable label={t("Daily token budget by widget")} rows={limited} rowKey={(b) => b.id} columns={columns} /> : null}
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

/** The period's figures as a CSV file, one row per hour, day or month, split as chosen; its button goes beside the title (PageHeading's `aside`). */
export function ExportDialog({ days }: { days: Period }) {
  const { t, lang } = useI18n();
  const [open, setOpen] = React.useState(false);
  const [bucket, setBucket] = React.useState<UsageBucket>("day");
  const [by, setBy] = React.useState<UsageGroup>("organisation");
  const [busy, setBusy] = React.useState(false);
  const [failed, setFailed] = React.useState<unknown>(null);
  // The server refuses hourly rows over a longer range.
  const hourly = days <= USAGE_EXPORT_MAX_DAYS.hour;
  const rows = bucket === "hour" && !hourly ? "day" : bucket;
  const id = React.useId();
  const support = useSupport();

  const save = async () => {
    setBusy(true);
    setFailed(null);
    try {
      await withZone((tz) => {
        const query = new URLSearchParams({ format: "csv", ...(csvSemicolon(lang) ? { separator: "semicolon" } : {}), from: dayInZone(tz, days - 1), tz, bucket: rows, by });
        return download(`/v1/admin/usage/export?${query}`, "usage.csv");
      });
      setOpen(false);
    } catch (err) {
      // Stopped because the person changed: nothing failed for them to read.
      if ((err as Error).name !== "AbortError") setFailed(err);
    } finally {
      setBusy(false);
    }
  };

  // The provider's support access saves no file.
  if (support) return null;
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (next) setFailed(null);
      }}
    >
      <DialogTrigger asChild>
        <HeadingAction icon={Download} name={t("Export")} />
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
            <RadioGroup value={rows} onValueChange={(v) => setBucket(v as UsageBucket)} inline>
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
        {failed ? <ErrorNotice title={t("The file could not be downloaded")} error={failed} /> : null}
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
