/**
 * Overview: how the assistants are doing for the organisation in a period, against the one before, and what needs a
 * person. The same items as the classic console's overview (views/overview.js): getting started, five figures with
 * their change, conversations per day, what needs attention (one line per kind of problem, C18), the health report's
 * alerts and the model aliases; the figures of usage and health are on the Usage page. From GET /overview,
 * /capacity, /readiness, /mcp-servers, /models, /setup (getting started).
 */
import * as React from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate, useSearch } from "@tanstack/react-router";
import type { CapacityAlert, CapacityReport, McpServer, ModelAliasInfo, Overview, SetupState, WidgetReadiness } from "@m-ai-a/protocol";
import { Badge } from "@m-ai-a/ui/components/badge";
import { Button } from "@m-ai-a/ui/components/button";
import { Card, CardAction, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@m-ai-a/ui/components/card";
import { ProgressRing, Sparkline, TrendChart, TrendLegend } from "@m-ai-a/ui/components/chart";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@m-ai-a/ui/components/dialog";
import { Skeleton } from "@m-ai-a/ui/components/skeleton";
import { msg, useI18n } from "@m-ai-a/ui/i18n";
import { ArrowDown, ArrowUp, CircleCheck, Minus } from "lucide-react";
import { formats, type Formats } from "../../format";
import { PageLink, type PageRef, useSupport } from "../../links";
import { aiming, holdLine } from "../../live/hand";
import { standingOf, useAgain, useKept, useLastShown, type Standing } from "../../live/keep";
import type { Period } from "../../period";
import { ReadinessList, useReadinessList } from "../../readiness/ReadinessList";
import { api, ApiError } from "../../session/api";
import { coming, useHeld, useOnce } from "../../session/held";
import { useQueryKey, useSession } from "../../session/session";
import { ErrorNotice, TechnicalDetails } from "../../shell/ErrorNotice";
import { PageHeading } from "../../shell/PageHeading";
import { PeriodRow, UPDATING } from "../../shell/PeriodRow";
import { Section } from "../../shell/Section";
import { DataTable } from "../../shell/DataTable";
import { calendarDay, channelOffText, isOne, modelTypeName, pauseText, sentences } from "../../words";
import { withZone } from "../../zone";
import { ExportDialog } from "../usage/UsagePage";
import { alertText, theirsToDo } from "./alertText";
import { attentionLines, channelsOnly, delta, helpful, helpfulDelta, helpfulText, rate, unansweredText, withAnswerText, type AttentionLine, type Delta } from "./figures";
import { SetupCard, accountLeft, stepsLeft, useSetup } from "./SetupCard";
import { TileGrid } from "../../shell/TileGrid";
import { LongText } from "../../shell/LongText";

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
  const lastShown = useLastShown();
  const readOverview = (signal: AbortSignal) => withZone((tz) => api<Overview>(`/v1/admin/overview?days=${days}&tz=${encodeURIComponent(tz)}`, { signal }));
  const overview = useQuery({ queryKey: key("overview", days), queryFn: ({ signal }) => readOverview(signal), placeholderData: lastShown });
  useKeptFigures({ on: overview.isFetching ? null : standingOf(overview), days, askedAt: overview.data ? overview.dataUpdatedAt : overview.errorUpdatedAt, read: readOverview, data: overview.data });
  const readCapacity = ({ signal }: { signal: AbortSignal }) => withZone((tz) => api<CapacityReport>(`/v1/admin/capacity?days=${days}&tz=${encodeURIComponent(tz)}`, { signal }));
  const capacity = useQuery({
    queryKey: key("capacity", days),
    queryFn: readCapacity,
    placeholderData: lastShown,
    // An older server has no health report (404): the page works without it.
    retry: (n, err) => !(err instanceof ApiError && err.status === 404) && n < 2,
  });
  useAgain(capacity, ["capacity", days], readCapacity);
  // Widgets not ready and tools waiting for approval: none listed when they cannot be read.
  const readiness = useReadinessList(config);
  const readMcp = ({ signal }: { signal: AbortSignal }) => api<McpServer[]>("/v1/admin/mcp-servers", { signal });
  const mcp = useQuery({ queryKey: key("mcp-servers"), queryFn: readMcp, enabled: config });
  useAgain(mcp, ["mcp-servers"], readMcp);
  const setup = useSetup(overview.isSuccess);
  // What these three say puts a line in «Needs attention» or takes one off: its card would change height, and move what follows.
  const listing = useHeld(coming(readiness) || coming(mcp) || (coming(capacity) && Boolean(overview.data?.attention.failedSources.length)), overview.isSuccess);
  const updating = overview.isPlaceholderData || capacity.isPlaceholderData;
  const failed = overview.isError && !overview.data;
  const reading = !failed && (overview.isPending || setup.waiting || listing);
  // Drawn once, what follows the figures stays while they are read again after a failure, and so do the model types while
  // the report is.
  const drawn = useOnce(!reading);
  const reported = useOnce(!capacity.isPending);
  // What follows the page's figures, drawn once these are there (or could not be read): nothing moves it then.
  const more = (
    <>
      {capacity.isPending ? (
        <Section title={t("Health and forecast")} description={t("Last {0} days", days)}>
          <Skeleton className="h-6 w-full max-w-prose" />
        </Section>
      ) : !capacity.data ? (
        capacity.error instanceof ApiError && capacity.error.status === 404 ? null : (
          <Section title={t("Health and forecast")}>
            <ErrorNotice title={t("The health report could not be loaded.")} error={capacity.error} retry={() => void capacity.refetch()} />
          </Section>
        )
      ) : (
        <Health alerts={capacity.data.alerts} days={days} f={f} />
      )}
      {config ? <ModelAliases held={!reported} /> : null}
    </>
  );

  return (
    <>
      <PageHeading title={t("Overview")} description={t("How your assistants are doing, and what needs a person.")} aside={<ExportDialog days={days} />} />
      <div className="flex flex-col gap-8">
        <PeriodRow days={days} updating={updating} onChange={(d) => void navigate({ to: "/$pageId", params: { pageId: "overview" }, search: { days: d } })} />

        <div aria-busy={updating} className={`flex flex-col gap-8 ${UPDATING}`}>
          {failed ? (
            <>
              <ErrorNotice title={t("The overview could not be loaded")} error={overview.error} retry={() => void overview.refetch()} />
              {more}
            </>
          ) : reading ? (
            <>
              <Loading />
              {drawn ? more : null}
            </>
          ) : (
            <Body
              overview={overview.data}
              setup={setup.state}
              alerts={capacity.data?.alerts ?? null}
              notReady={(readiness.data ?? []).filter((w) => !w.ready && !w.example)}
              toApprove={(mcp.data ?? []).filter((x) => x.enabled && (x.pendingTools ?? 0) > 0)}
              days={days}
              f={f}
              more={more}
            />
          )}
        </div>
      </div>
    </>
  );
}

/**
 * Who waits for a person changes by itself: the figures are read again as a request changes, each minute besides, and
 * when the tab is looked at again (live/keep.ts). The other cards say what a person sets, and are read when the page opens.
 */
function useKeptFigures({ on, days, askedAt, read, data }: { on: Standing; days: Period; askedAt: number; read: (signal: AbortSignal) => Promise<Overview>; data: Overview | undefined }) {
  const client = useQueryClient();
  const key = useQueryKey();
  /** Puts the line being read back where it was: a line more in «Needs attention» moves what is under it. */
  const line = React.useRef<(() => void) | null>(null);
  React.useLayoutEffect(() => {
    line.current?.();
    line.current = null;
  }, [data]);
  useKept(
    on,
    String(days),
    {
      read: async (_why, signal, still) => {
        const next = await read(signal);
        await still();
        if (JSON.stringify(next) === JSON.stringify(client.getQueryData(key("overview", days)))) return false;
        line.current = holdLine(null, document.querySelectorAll<HTMLElement>('#main [data-slot="card"], #main section'));
        client.setQueryData(key("overview", days), next);
        return false;
      },
      concerns: (event) => event.request !== false,
      every: [60_000, 60_000],
      gap: [10_000, 10_000],
      // Nothing moves under a hand on its way to a link.
      busy: aiming,
      hand: aiming,
    },
    askedAt,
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
  /** The health report and the model types, after the figures. */
  more: React.ReactNode;
}

/** How much lower than the first card of the row the second may end, in rem, before what follows comes up beside it. */
const LOWER = 2;

/**
 * Whether the second card of a row asks for more room than the first: each by its own content, not by how tall the row
 * makes it. Read before the page is painted, and again when a card's content or its width changes.
 */
function useTaller(first: React.RefObject<HTMLElement | null>, second: React.RefObject<HTMLElement | null>): boolean {
  const [taller, setTaller] = React.useState(false);
  React.useLayoutEffect(() => {
    const cards = [first, second].map((ref) => ref.current?.querySelector<HTMLElement>("[data-slot=card]"));
    const [a, b] = cards;
    if (!a || !b) return;
    const own = (card: HTMLElement) => (card.lastElementChild?.getBoundingClientRect().bottom ?? 0) - card.getBoundingClientRect().top;
    const read = () => setTaller(own(b) - own(a) > LOWER * (parseFloat(getComputedStyle(document.documentElement).fontSize) || 16));
    read();
    if (typeof ResizeObserver === "undefined") return;
    const sized = new ResizeObserver(read);
    for (const card of [a, b]) for (const part of card.children) sized.observe(part);
    return () => sized.disconnect();
  }, [first, second]);
  return taller;
}

function Body({ overview: ov, setup, alerts, notReady, toApprove, days, f, more }: BodyProps) {
  const { t, plural, lang } = useI18n();
  const { can } = useSession();
  const support = useSupport();
  const lines = attentionLines(
    { t, lang, pauseText: (p) => pauseText({ t, plural, lang }, p), channelOffText: (p) => channelOffText({ t, plural, lang }, p), day: (iso) => calendarDay(lang, iso) },
    f,
    { attention: ov.attention, noAccount: accountLeft(setup), notReady, toApprove, alerts, can, days, support },
  );
  const trend = React.useRef<HTMLDivElement>(null);
  const attention = React.useRef<HTMLDivElement>(null);
  const long = useTaller(trend, attention);
  // One gutter between the page's blocks, as between its tiles (app.css .tile-grid: 1rem), as Shopify's admin home.
  return (
    <div className="flex flex-col gap-4">
      <Welcome overview={ov} lines={lines} steps={stepsLeft(setup)} days={days} f={f} />
      {setup ? <SetupCard state={setup} /> : null}
      <Figures overview={ov} days={days} f={f} />
      {/* The chart and what needs attention end on one line, with the rest of the page under them. When there is much to
          check, each card is as tall as its own content and the rest comes up under the chart, beside the long list: no
          card half empty. */}
      <div data-long={long || undefined} className="group/board grid grid-cols-1 gap-4 xl:grid-cols-5 xl:grid-rows-[auto_1fr]">
        <div ref={trend} className="xl:col-span-3">
          <Trend daily={ov.daily} f={f} />
        </div>
        <div ref={attention} className="xl:col-span-2 xl:group-data-long/board:row-span-2 xl:group-data-long/board:self-start">
          <Attention lines={lines} />
        </div>
        <div className="mt-4 flex min-w-0 flex-col gap-8 xl:col-span-5 xl:group-data-long/board:col-span-3">{more}</div>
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
      {/* Its words are never wider than the page: with text at 200 % on a small phone one of them would make it scroll sideways. */}
      <div className="flex min-w-0 flex-col gap-1.5 wrap-anywhere">
        <h2 className="font-heading text-2xl font-bold text-heading narrow-bar:text-xl">{greeting}</h2>
        <p className="max-w-prose text-foreground">{sentences(lang, period, share, now)}</p>
      </div>
      {waiting ? (
        <Button asChild wrap>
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
            {/* A name that is no link here (support access, a role that does not open the page) looks as the others. */}
            <span className="font-medium text-foreground">
              {link ? (
                <PageLink {...link} className="underline-offset-4 after:absolute after:inset-0 hover:underline">
                  {title}
                </PageLink>
              ) : (
                title
              )}
            </span>
          </CardDescription>
          {/* Narrower than the two of them when it must be: the mini line gives way to a long number. */}
          <div className="flex min-h-12 min-w-0 items-center justify-between gap-3">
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
  // None without a share («—», «3 of 4»): an empty ring reads as 0 %.
  const ring = (share: number | null, tone?: "attention") => (share === null ? null : <ProgressRing value={share} tone={tone} />);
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
        visual={ring(resolved)}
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
        visual={ring(unanswered, "attention")}
      />
      <Figure
        title={t("Helpful ratings")}
        value={helpfulText(w, f, cur)}
        detail={t("Helpful: {0} · not helpful: {1}", f.num(cur.feedbackUp), f.num(cur.feedbackDown))}
        change={helpfulDelta(w, cur, prev, days)}
        link={insights}
        visual={ring(helpful(cur))}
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
        {/* A word longer than the card (a small phone with a very large text) breaks, instead of leaving it. */}
        <CardTitle role="heading" aria-level={2} className="min-w-0">
          {t("Conversations per day")}
        </CardTitle>
        {/* Under the name where they have no room side by side. */}
        <CardAction className="row-span-1 @max-3xs/card-header:col-span-full @max-3xs/card-header:row-start-auto @max-3xs/card-header:justify-self-start">
          <Badge variant="neutral">{t("Last {0} days", daily.length)}</Badge>
        </CardAction>
        {total ? <TrendLegend series={series} className="@max-3xs/card-header:col-span-full" /> : null}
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
          // The counts are one column, as wide as the widest: every line's words start at the same place.
          <ul className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 divide-y">
            {lines.map((l) => (
              <li key={l.kind} className="col-span-full grid grid-cols-subgrid items-start py-3 first:pt-0 last:pb-0" data-kind={l.kind}>
                <Badge variant="count" className="mt-0.5 shrink-0" aria-hidden="true">
                  {l.count}
                </Badge>
                <div className="flex min-w-0 flex-col gap-1">
                  {l.readiness ? (
                    <button
                      type="button"
                      className="relative touch-target touch-icon cursor-pointer text-start font-medium text-primary underline-offset-4 hover:underline"
                      aria-haspopup="dialog"
                      onClick={(e) => {
                        // The line that opened it (widgets or channels) gets the focus back.
                        opener.current = e.currentTarget;
                        setShown(l.readiness!);
                        setOpen(true);
                      }}
                    >
                      <LongText>{l.text}</LongText>
                    </button>
                  ) : l.link ? (
                    <span className="font-medium">
                      <PageLink {...l.link} className="relative touch-target touch-icon text-primary underline-offset-4 hover:underline">
                        {l.text}
                      </PageLink>
                    </span>
                  ) : (
                    <span className="font-medium"><LongText>{l.text}</LongText></span>
                  )}
                  {l.detail ? <p className="text-sm text-muted-foreground"><LongText>{l.detail}</LongText></p> : null}
                  {/* Right under a link, on a touch screen, each keeps a finger's room. */}
                  {l.technical ? (
                    <div className={l.detail ? undefined : "pointer-coarse:pt-3.5"}>
                      <TechnicalDetails text={l.technical} />
                    </div>
                  ) : null}
                </div>
              </li>
            ))}
          </ul>
        ) : (
          <p className="flex flex-wrap items-center gap-2 text-balance text-muted-foreground">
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
  const support = useSupport();
  const said = channelsOnly(widgets)
    ? support
      ? msg("What each channel still needs before people use it. The customer's own people see to it.")
      : msg("What each channel still needs before people use it. Confirm here what a person decides; the rest is fixed on its page.")
    : support
      ? msg("What each widget still needs before visitors use it. The customer's own people see to it.")
      : msg("What each widget still needs before visitors use it. Confirm here what a person decides; the rest is fixed on its page.");
  // The lists are read again after a confirmation: a widget that became ready stays shown until the window closes.
  const live = useReadinessList(open).data;
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        size="reader"
        className="sm:max-w-3xl"
        onCloseAutoFocus={(e) => {
          e.preventDefault();
          returnFocus();
        }}
      >
        <DialogHeader>
          <DialogTitle>{channelsOnly(widgets) ? t("Channels not ready") : t("Widgets not ready")}</DialogTitle>
          <DialogDescription>
            {t(said)}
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
  const support = useSupport();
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
            const theirs = support && theirsToDo(a.code, w.link);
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
                        {theirs ? t("For the customer's own people: {0}", w.action) : t("What to do: {0}", w.action)}
                        {w.link && !theirs && can(w.link.perm) ? (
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
        <p className="flex flex-wrap items-center gap-2 text-balance text-muted-foreground">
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

/**
 * Which models answer each alias, in the order they take over (folded, as in the classic console). `held`: read, but not
 * drawn while what stands above it is on its way.
 */
function ModelAliases({ held }: { held: boolean }) {
  const { t } = useI18n();
  const key = useQueryKey();
  const models = useQuery({ queryKey: key("models"), queryFn: ({ signal }) => api<ModelAliasInfo[]>("/v1/admin/models", { signal }) });
  if (held || !models.data?.length) return null;
  const name = (d: ModelAliasInfo["deployments"][number]) => (d.model === "extractive" ? t("Quotes only") : d.connected || d.id === d.model ? d.model : `${d.id} · ${d.model}`);
  return (
    <details className="group flex flex-col gap-3">
      <summary className="relative touch-target touch-icon cursor-pointer font-heading text-lg font-semibold text-heading">{t("Model types")}</summary>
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
                    <Badge wrap key={d.id} variant={d.available ? "success" : "neutral"} title={d.available ? t("available") : undefined}>
                      {name(d)}
                      {d.vision ? t(" · sees images") : ""}
                      {d.available ? <span className="sr-only">{`, ${t("available")}`}</span> : ` · ${t("not configured")}`}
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
