/**
 * Overview: how the assistants are doing for the organisation in a period, against the one before, and what needs a
 * person. The same items as the classic console's overview (views/overview.js): getting started, five figures with
 * their change, conversations per day, what needs attention (one line per kind of problem, C18), the health report's
 * alerts and the model aliases; the figures of usage and health are on the Usage page. From GET /overview,
 * /capacity, /readiness, /mcp-servers, /models (and for getting started /sources, /assistants, /widgets, /usage).
 */
import * as React from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useNavigate, useSearch } from "@tanstack/react-router";
import type { CapacityAlert, CapacityReport, McpServer, ModelAliasInfo, Overview, SetupState, WidgetReadiness } from "@m-ai-a/protocol";
import { Badge } from "@m-ai-a/ui/components/badge";
import { Button } from "@m-ai-a/ui/components/button";
import { Card, CardAction, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@m-ai-a/ui/components/card";
import { ProgressRing, Sparkline, TrendChart, TrendLegend } from "@m-ai-a/ui/components/chart";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@m-ai-a/ui/components/dialog";
import { Skeleton } from "@m-ai-a/ui/components/skeleton";
import { Spinner } from "@m-ai-a/ui/components/spinner";
import { ToggleGroup, ToggleGroupItem } from "@m-ai-a/ui/components/toggle-group";
import { msg, useI18n } from "@m-ai-a/ui/i18n";
import { ArrowDown, ArrowUp, CircleCheck, Minus } from "lucide-react";
import { formats, type Formats } from "../../format";
import { PageLink, type PageRef } from "../../links";
import { PERIODS, type Period } from "../../period";
import { ReadinessList, useReadinessList } from "../../readiness/ReadinessList";
import { api, ApiError } from "../../session/api";
import { useQueryKey, useSession } from "../../session/session";
import { ErrorNotice, TechnicalDetails } from "../../shell/ErrorNotice";
import { PageHeading } from "../../shell/PageHeading";
import { Section } from "../../shell/Section";
import { DataTable } from "../../shell/DataTable";
import { calendarDay, channelOffText, isOne, modelTypeName, pauseText, sentences } from "../../words";
import { withZone } from "../../zone";
import { ExportDialog } from "../usage/UsagePage";
import { alertText } from "./alertText";
import { attentionLines, channelsOnly, delta, helpful, rate, unansweredText, withAnswerText, type AttentionLine, type Delta } from "./figures";
import { SetupCard, accountLeft, stepsLeft, useSetup } from "./SetupCard";
import { TileGrid } from "../../shell/TileGrid";

/** The classic Overview opens on a week. */
const OVERVIEW_PERIOD: Period = 7;

export function OverviewPage() {
  const { t, lang } = useI18n();
  const f = React.useMemo(() => formats(lang), [lang]);
  const days: Period = useSearch({ strict: false }).days ?? OVERVIEW_PERIOD;
  const navigate = useNavigate();
  const key = useQueryKey();
  const { can } = useSession();
  const config = can("config:read");

  // Another period keeps the figures shown until its own arrive, so the page does not jump.
  const overview = useQuery({
    queryKey: key("overview", days),
    queryFn: ({ signal }) => withZone((tz) => api<Overview>(`/v1/admin/overview?days=${days}&tz=${encodeURIComponent(tz)}`, { signal })),
    placeholderData: keepPreviousData,
  });
  const capacity = useQuery({
    queryKey: key("capacity", days),
    queryFn: ({ signal }) => withZone((tz) => api<CapacityReport>(`/v1/admin/capacity?days=${days}&tz=${encodeURIComponent(tz)}`, { signal })),
    placeholderData: keepPreviousData,
    // An older server has no health report (404): the page works without it.
    retry: (n, err) => !(err instanceof ApiError && err.status === 404) && n < 2,
  });
  // Widgets not ready and tools waiting for approval: none listed when they cannot be read.
  const readiness = useReadinessList(config);
  const mcp = useQuery({ queryKey: key("mcp-servers"), queryFn: ({ signal }) => api<McpServer[]>("/v1/admin/mcp-servers", { signal }), enabled: config });
  const setup = useSetup();
  const updating = overview.isPlaceholderData || capacity.isPlaceholderData;
  // The page is drawn once, whole: what came later would push down what is being read. One that fails is not waited for.
  const first = (q: { isLoading: boolean; failureCount: number }) => q.isLoading && q.failureCount === 0;
  const opening = overview.isPending || [setup, capacity, readiness, mcp].some(first);

  return (
    <>
      <PageHeading title={t("Overview")} description={t("How your assistants are doing, and what needs a person.")} actions={<ExportDialog days={days} />} />
      <div className="flex flex-col gap-8">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <ToggleGroup
            type="single"
            variant="outline"
            value={String(days)}
            onValueChange={(v) => {
              // A second click on the chosen period would clear it: the period stays.
              if (v) void navigate({ to: "/$pageId", params: { pageId: "overview" }, search: { days: Number(v) as Period } });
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

        {opening ? (
          <Loading />
        ) : overview.isError ? (
          <ErrorNotice title={t("The overview could not be loaded")} error={overview.error} retry={() => void overview.refetch()} />
        ) : (
          <Body
            overview={overview.data!}
            setup={setup.data}
            alerts={capacity.data?.alerts ?? null}
            notReady={(readiness.data ?? []).filter((w) => !w.ready && !w.example)}
            toApprove={(mcp.data ?? []).filter((x) => x.enabled && (x.pendingTools ?? 0) > 0)}
            days={days}
            f={f}
          />
        )}

        {opening || capacity.isPending ? null : capacity.isError ? (
          capacity.error instanceof ApiError && capacity.error.status === 404 ? null : (
            <Section title={t("Health and forecast")}>
              <ErrorNotice title={t("The health report could not be loaded.")} error={capacity.error} retry={() => void capacity.refetch()} />
            </Section>
          )
        ) : (
          <Health alerts={capacity.data.alerts} days={days} f={f} />
        )}

        {config && !opening ? <ModelAliases /> : null}
      </div>
    </>
  );
}

function Loading() {
  const { t } = useI18n();
  return (
    <div className="flex flex-col gap-4" role="status" aria-label={t("Loading")}>
      <Skeleton className="h-28 w-full" />
      <TileGrid>
        {[0, 1, 2, 3, 4].map((i) => (
          <Skeleton key={i} className="h-36 w-full" />
        ))}
      </TileGrid>
      <Skeleton className="h-72 w-full" />
    </div>
  );
}

interface BodyProps {
  overview: Overview;
  setup: SetupState | undefined;
  alerts: CapacityAlert[] | null;
  notReady: WidgetReadiness[];
  toApprove: McpServer[];
  days: Period;
  f: Formats;
}

function Body({ overview: ov, setup, alerts, notReady, toApprove, days, f }: BodyProps) {
  const { t, plural, lang } = useI18n();
  const { can } = useSession();
  const lines = attentionLines(
    { t, lang, pauseText: (p) => pauseText({ t, plural, lang }, p), channelOffText: (p) => channelOffText({ t, plural, lang }, p), day: (iso) => calendarDay(lang, iso) },
    f,
    { attention: ov.attention, noAccount: accountLeft(setup), notReady, toApprove, alerts, can, days },
  );
  // One gutter between the page's blocks, as between its tiles (app.css .tile-grid: 1rem), as Shopify's admin home.
  return (
    <div className="flex flex-col gap-4">
      <Welcome overview={ov} lines={lines} steps={stepsLeft(setup)} days={days} f={f} />
      {setup ? <SetupCard state={setup} /> : null}
      <Figures overview={ov} days={days} f={f} />
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-5">
        <div className="xl:col-span-3">
          <Trend daily={ov.daily} f={f} />
        </div>
        <div className="xl:col-span-2">
          <Attention lines={lines} />
        </div>
      </div>
    </div>
  );
}

/**
 * The greeting, the period in one sentence, what needs a person now, and the way to it: the page's own words, not a
 * card (Shopify's admin home, Stripe's dashboard), so they take no more room than they need at any width.
 */
function Welcome({ overview: ov, lines, steps, days, f }: { overview: Overview; lines: AttentionLine[]; steps: boolean; days: Period; f: Formats }) {
  const { t, lang } = useI18n();
  const { state, can } = useSession();
  // The first word of a person's name; an API key has no one to greet.
  const name = state.status === "signed-in" && state.me.type === "user" ? (state.me.name?.trim().split(/\s+/)[0] ?? "") : "";
  const hour = new Date().getHours();
  const greeting =
    hour >= 5 && hour < 13
      ? name
        ? t("Good morning, {0}", name)
        : t("Good morning")
      : hour >= 13 && hour < 18
        ? name
          ? t("Good afternoon, {0}", name)
          : t("Good afternoon")
        : name
          ? t("Good evening, {0}", name)
          : t("Good evening");
  const cur = ov.current;
  const resolved = rate(cur.resolved, cur.engaged);
  const period = !cur.conversations
    ? t("No conversations in the last {0} days.", days)
    : isOne(lang, cur.conversations)
      ? t("In the last {0} days your assistants had 1 conversation.", days)
      : t("In the last {0} days your assistants had {1} conversations.", days, f.num(cur.conversations));
  const share = resolved === null ? null : t("Resolved without a person: {0} of the conversations with an answer.", f.share(cur.resolved, cur.engaged));
  const waiting = can("conversations:read") ? ov.attention.waitingHandoffs : 0;
  const now = waiting
    ? isOne(lang, waiting)
      ? t("1 visitor is waiting for a person.")
      : t("{0} visitors are waiting for a person.", f.num(waiting))
    : lines.length
      ? isOne(lang, lines.length)
        ? t("One thing needs a look; it is listed below.")
        : t("{0} things need a look; they are listed below.", f.num(lines.length))
      : // The first steps right below say what is to do.
        steps
        ? null
        : t("Nothing needs a person right now.");
  return (
    <div className="flex flex-col items-start gap-3">
      <div className="flex flex-col gap-1.5">
        <h2 className="font-heading text-2xl font-bold text-heading">{greeting}</h2>
        <p className="max-w-prose text-foreground">{sentences(lang, period, share, now)}</p>
      </div>
      {waiting ? (
        <Button asChild>
          <PageLink pageId="inbox">{t("Go to the requests")}</PageLink>
        </Button>
      ) : null}
    </div>
  );
}

/** The change against the previous period: the change in a badge coloured by whether it is better, then what it is compared with. */
function Change({ d }: { d: Delta }) {
  const Icon = d.arrow === "up" ? ArrowUp : d.arrow === "down" ? ArrowDown : d.arrow === "level" ? Minus : null;
  return (
    <p className="flex flex-wrap items-center gap-x-1.5 gap-y-1 text-sm text-muted-foreground">
      {d.change ? (
        <Badge variant={d.tone === "better" ? "success" : d.tone === "worse" ? "attention" : "neutral"}>
          {Icon ? <Icon aria-hidden="true" /> : null}
          {d.change}
        </Badge>
      ) : null}
      <span>{d.text}</span>
    </p>
  );
}

/** One figure: its name (a link to where it is looked into), the value, a line that explains it, the change, and a drawing. */
function Figure(props: { title: string; value: string; detail: string; change: Delta; link: PageRef | null; visual: React.ReactNode }) {
  const { title, value, detail, change, link, visual } = props;
  return (
    <div className="@container/figure">
      <Card size="sm" className="relative h-full">
        <CardHeader>
          {/* As tall as the longest name of its row (TileGrid), so the values line up. */}
          <CardDescription>
            {link ? (
              <PageLink {...link} className="font-medium text-foreground underline-offset-4 after:absolute after:inset-0 hover:underline">
                {title}
              </PageLink>
            ) : (
              title
            )}
          </CardDescription>
          <div className="flex min-h-12 items-center justify-between gap-3">
            <CardTitle variant="figure">{value}</CardTitle>
            {visual}
          </div>
        </CardHeader>
        <CardFooter className="mt-auto flex-col items-start">
          <div className="flex flex-col items-start gap-2">
            <p className="text-sm text-muted-foreground">{detail}</p>
            <Change d={change} />
          </div>
        </CardFooter>
      </Card>
    </div>
  );
}

function Figures({ overview: ov, days, f }: { overview: Overview; days: Period; f: Formats }) {
  const { t, lang } = useI18n();
  const { can } = useSession();
  const { current: cur, previous: prev } = ov;
  const w = { t, lang };
  const pct = (r: number | null) => (r === null ? "—" : f.share(r, 1));
  const reads = can("conversations:read");
  const insights = can("analytics:read") ? { pageId: "insights", query: { days } } : null;
  const resolved = rate(cur.resolved, cur.engaged);
  const unanswered = rate(cur.unanswered, cur.questions);
  const sat = helpful(cur);
  return (
    <TileGrid as="section" aria-label={t("The period's figures")}>
      <Figure
        title={t("Conversations")}
        value={f.num(cur.conversations)}
        detail={isOne(lang, cur.questions) ? t("1 question") : t("{0} questions", f.num(cur.questions))}
        change={delta(w, cur.conversations, prev.conversations, days)}
        link={reads ? { pageId: "conversations" } : null}
        visual={<Sparkline values={ov.daily.map((d) => d.conversations)} />}
      />
      <Figure
        title={t("Resolved by the assistant")}
        value={pct(resolved)}
        detail={withAnswerText({ t, lang }, f, cur.resolved, cur.engaged)}
        change={delta(w, resolved, rate(prev.resolved, prev.engaged), days, { points: true, better: 1 })}
        link={insights}
        visual={<ProgressRing value={resolved} />}
      />
      <Figure
        title={t("Handed to a person")}
        value={f.num(cur.handoffs)}
        detail={t("{0} of conversations", pct(rate(cur.handoffs, cur.conversations)))}
        change={delta(w, rate(cur.handoffs, cur.conversations), rate(prev.handoffs, prev.conversations), days, { points: true, better: -1 })}
        link={reads ? { pageId: "inbox" } : null}
        visual={<Sparkline values={ov.daily.map((d) => d.handoffs)} />}
      />
      <Figure
        title={t("Questions without an answer")}
        value={pct(unanswered)}
        detail={unansweredText({ t, lang }, f, cur.unanswered, cur.questions)}
        change={delta(w, unanswered, rate(prev.unanswered, prev.questions), days, { points: true, better: -1 })}
        link={insights}
        visual={<ProgressRing value={unanswered} tone="attention" />}
      />
      <Figure
        title={t("Helpful ratings")}
        value={pct(sat)}
        detail={t("Helpful: {0} · not helpful: {1}", f.num(cur.feedbackUp), f.num(cur.feedbackDown))}
        change={delta(w, sat, helpful(prev), days, { points: true, better: 1 })}
        link={insights}
        visual={<ProgressRing value={sat} />}
      />
    </TileGrid>
  );
}

/** Conversations per day, with the requests for a person; a day under the pointer or the keyboard in words. */
function Trend({ daily, f }: { daily: Overview["daily"]; f: Formats }) {
  const { t, lang } = useI18n();
  const total = daily.reduce((n, d) => n + d.conversations, 0);
  const short = (iso: string) => new Date(`${iso}T12:00:00`).toLocaleDateString(lang, { day: "numeric", month: "short" });
  const long = (iso: string) => new Date(`${iso}T12:00:00`).toLocaleDateString(lang, { weekday: "long", day: "numeric", month: "long" });
  const series = [
    { label: t("Conversations"), values: daily.map((d) => d.conversations), tone: "main" as const },
    { label: t("Handed to a person"), values: daily.map((d) => d.handoffs), tone: "second" as const },
  ];
  return (
    <Card className="h-full">
      <CardHeader>
        <CardTitle role="heading" aria-level={2}>
          {t("Conversations per day")}
        </CardTitle>
        <CardAction>
          <Badge variant="neutral">{t("Last {0} days", daily.length)}</Badge>
        </CardAction>
        {total ? <TrendLegend series={series} /> : null}
      </CardHeader>
      <CardContent>
        {total ? (
          <TrendChart
            label={t("Conversations per day. Use the arrow keys to read each day.")}
            series={series}
            days={daily.map((d) => short(d.date))}
            formatCount={f.num}
            describe={(i) => {
              const d = daily[i]!;
              return t("{0}: conversations {1}, resolved by the assistant {2}, handed to a person {3}.", long(d.date), f.num(d.conversations), f.num(d.resolved), f.num(d.handoffs));
            }}
            tip={(i) => {
              const d = daily[i]!;
              return {
                title: long(d.date),
                lines: [t("Conversations: {0}", f.num(d.conversations)), t("Handed to a person: {0}", f.num(d.handoffs)), t("Resolved by the assistant: {0}", f.num(d.resolved))],
              };
            }}
          />
        ) : (
          <p className="text-muted-foreground">{t("No conversations in this period yet.")}</p>
        )}
      </CardContent>
    </Card>
  );
}

/** What needs a person: one line per kind of problem (C18), each with where it is dealt with. */
function Attention({ lines }: { lines: AttentionLine[] }) {
  const { t } = useI18n();
  // The widgets as they were when the lists opened, kept while the window closes.
  const [shown, setShown] = React.useState<WidgetReadiness[]>([]);
  const [open, setOpen] = React.useState(false);
  const opener = React.useRef<HTMLButtonElement>(null);
  const title = React.useRef<HTMLDivElement>(null);
  return (
    <Card className="h-full">
      <CardHeader>
        <CardTitle ref={title} role="heading" aria-level={2} tabIndex={-1}>
          {t("Needs attention")}
        </CardTitle>
      </CardHeader>
      <CardContent>
        {lines.length ? (
          <ul className="flex flex-col divide-y">
            {lines.map((l) => (
              <li key={l.kind} className="flex items-start gap-3 py-3 first:pt-0 last:pb-0" data-kind={l.kind}>
                <Badge variant="count" className="mt-0.5 shrink-0" aria-hidden="true">
                  {l.count}
                </Badge>
                <div className="flex min-w-0 flex-col gap-1">
                  {l.readiness ? (
                    <button
                      type="button"
                      className="cursor-pointer text-start font-medium text-primary underline-offset-4 hover:underline"
                      aria-haspopup="dialog"
                      onClick={(e) => {
                        // The line that opened it (widgets or channels) gets the focus back.
                        opener.current = e.currentTarget;
                        setShown(l.readiness!);
                        setOpen(true);
                      }}
                    >
                      {l.text}
                    </button>
                  ) : l.link ? (
                    <PageLink {...l.link} className="font-medium text-primary underline-offset-4 hover:underline">
                      {l.text}
                    </PageLink>
                  ) : (
                    <span className="font-medium">{l.text}</span>
                  )}
                  {l.detail ? <p className="text-sm text-muted-foreground">{l.detail}</p> : null}
                  <TechnicalDetails text={l.technical} />
                </div>
              </li>
            ))}
          </ul>
        ) : (
          <p className="flex items-center gap-2 text-muted-foreground">
            <Badge variant="success">
              <CircleCheck aria-hidden="true" />
              {t("all good")}
            </Badge>
            {t("Nothing needs a person right now.")}
          </p>
        )}
      </CardContent>
      {/* Back to the line that opened it; when that line went away meanwhile (all of them ready, or deleted), to the card's title. */}
      <NotReady
        widgets={shown}
        open={open}
        onOpenChange={setOpen}
        returnFocus={() => (opener.current?.isConnected ? opener.current : title.current)?.focus()}
      />
    </Card>
  );
}

/** The widgets not ready, each with its readiness list (confirm and withdraw work here as on the widget). */
function NotReady(props: { widgets: WidgetReadiness[]; open: boolean; onOpenChange: (open: boolean) => void; returnFocus: () => void }) {
  const { widgets, open, onOpenChange, returnFocus } = props;
  const { t } = useI18n();
  // The lists are read again after a confirmation: a widget that became ready stays shown until the window closes.
  const live = useReadinessList(open).data;
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className="sm:max-w-3xl"
        onCloseAutoFocus={(e) => {
          e.preventDefault();
          returnFocus();
        }}
      >
        <DialogHeader>
          <DialogTitle>{channelsOnly(widgets) ? t("Channels not ready") : t("Widgets not ready")}</DialogTitle>
          <DialogDescription>
            {channelsOnly(widgets)
              ? t("What each channel still needs before people use it. Confirm here what a person decides; the rest is fixed on its page.")
              : t("What each widget still needs before visitors use it. Confirm here what a person decides; the rest is fixed on its page.")}
          </DialogDescription>
        </DialogHeader>
        {/* The window itself scrolls, so the lists run to its edge under the header that stays in view (no box that
            scrolls inside it, cut short of the window's foot). */}
        <div className="flex flex-col gap-6">
          {widgets.map((w) => {
            const now = live?.find((x) => x.widgetId === w.widgetId) ?? w;
            return (
              <section key={w.widgetId} aria-label={now.widgetName} className="flex flex-col gap-2">
                <h3 className="font-semibold text-heading">
                  {t("{0} · assistant {1}", now.widgetName, now.assistantName)}
                </h3>
                <ReadinessList readiness={now} />
              </section>
            );
          })}
        </div>
      </DialogContent>
    </Dialog>
  );
}

const SEVERITY: Record<CapacityAlert["severity"], ["attention" | "warning", string]> = {
  critical: ["attention", msg("urgent")],
  warning: ["warning", msg("to watch")],
};

/** The health report's alerts: what happened, what it means, what to do and where. Its figures are on Usage. */
function Health({ alerts, days, f }: { alerts: CapacityAlert[]; days: Period; f: Formats }) {
  const { t, plural, lang } = useI18n();
  const { can } = useSession();
  return (
    <Section
      title={t("Health and forecast")}
      description={
        <>
          {t("Last {0} days", days)}.{" "}
          {can("analytics:read") ? (
            <PageLink pageId="usage" query={{ days }} className="font-medium text-primary underline-offset-4 hover:underline">
              {t("Answers, speed, daily budgets and storage are on Usage.")}
            </PageLink>
          ) : null}
        </>
      }
    >
      {alerts.length ? (
        <ul className="flex flex-col gap-3">
          {alerts.map((a, i) => {
            const w = alertText({ t, plural, lang }, f, a, days);
            const [tone, label] = SEVERITY[a.severity];
            return (
              <li key={`${a.code}-${a.target?.id ?? i}`}>
                <Card size="sm">
                  <CardHeader>
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge variant={tone}>{t(label)}</Badge>
                      <strong className="font-semibold text-heading" dir="auto">
                        {w.title}
                      </strong>
                    </div>
                  </CardHeader>
                  <CardContent>
                    <div className="flex flex-col gap-1.5 text-sm">
                      {w.meaning ? <p dir="auto">{w.meaning}</p> : null}
                      <TechnicalDetails text={w.technical} />
                      <p className="text-muted-foreground">
                        {t("What to do: {0}", w.action)}
                        {w.link && can(w.link.perm) ? (
                          <>
                            {" "}
                            <PageLink pageId={w.link.pageId} className="font-medium text-primary underline-offset-4 hover:underline">
                              {t(w.link.label)}
                            </PageLink>
                          </>
                        ) : null}
                      </p>
                    </div>
                  </CardContent>
                </Card>
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="flex flex-wrap items-center gap-2 text-muted-foreground">
          <Badge variant="success">
            <CircleCheck aria-hidden="true" />
            {t("all good")}
          </Badge>
          {t("Models, budgets and storage are within their limits.")}
        </p>
      )}
    </Section>
  );
}

const ALIASES: Record<string, string> = {
  standard: msg("For answers"),
  fast: msg("For small tasks: summaries, suggestions"),
  private: msg("Only models on your network or approved for confidential data"),
};

/** Which models answer each alias, in the order they take over (folded, as in the classic console). */
function ModelAliases() {
  const { t } = useI18n();
  const key = useQueryKey();
  const models = useQuery({ queryKey: key("models"), queryFn: ({ signal }) => api<ModelAliasInfo[]>("/v1/admin/models", { signal }) });
  if (!models.data?.length) return null;
  const name = (d: ModelAliasInfo["deployments"][number]) => (d.model === "extractive" ? t("Quotes only") : d.connected || d.id === d.model ? d.model : `${d.id} · ${d.model}`);
  return (
    <details className="group flex flex-col gap-3">
      <summary className="cursor-pointer font-heading text-lg font-semibold text-heading">{t("Model types")}</summary>
      <div className="mt-3 flex flex-col gap-3">
        <p className="max-w-prose text-sm text-muted-foreground">{t("Each assistant uses a model type. Its models are tried in order; those without credentials are skipped.")}</p>
        <DataTable
          label={t("Model types")}
          rows={models.data}
          rowKey={(m) => m.alias}
          columns={[
            {
              head: t("Type"),
              cell: (m) => (
                <span>
                  {ALIASES[m.alias] ? <span className="font-medium">{modelTypeName(t, m.alias)}</span> : <code className="font-mono text-sm">{m.alias}</code>}
                  {ALIASES[m.alias] ? <span className="text-sm text-muted-foreground"> {t(ALIASES[m.alias]!)}</span> : null}
                </span>
              ),
            },
            {
              head: t("Models (in the order they take over)"),
              stack: true,
              cell: (m) => (
                <span className="flex flex-wrap gap-1.5">
                  {m.deployments.map((d) => (
                    <Badge key={d.id} variant={d.available ? "success" : "neutral"} title={d.available ? t("available") : t("not configured")}>
                      {name(d)}
                      {d.vision ? t(" · sees images") : ""}
                      <span className="sr-only">{d.available ? `, ${t("available")}` : `, ${t("not configured")}`}</span>
                    </Badge>
                  ))}
                </span>
              ),
            },
          ]}
        />
      </div>
    </details>
  );
}
