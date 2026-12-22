/**
 * Insights, as the classic console's (views/insights.js): the period and one site or assistant in the address, the
 * period's figures, what visitors asked that the knowledge could not answer, the answers rated not helpful, the most
 * asked questions (to add to an assistant's suggested questions), searches without results, the topics of the
 * questions (topicsCard), the tools called and what the guardrails blocked. From GET /insights and /insights/topics.
 * The topics come right under the figures, as on the classic page; each list shows its first five rows, the rest one
 * click away. A gap gets "Write the answer" and a rated answer "Correct this answer": both open the verified-answer
 * dialog here (VerifyAnswerDialog, design §9.2), with the visitor's words saved masked.
 */
import * as React from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useNavigate, useSearch } from "@tanstack/react-router";
import type { Insights } from "@m-ai-a/protocol";
import { Badge } from "@m-ai-a/ui/components/badge";
import { Button } from "@m-ai-a/ui/components/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@m-ai-a/ui/components/card";
import { ProgressRing } from "@m-ai-a/ui/components/chart";
import { Skeleton } from "@m-ai-a/ui/components/skeleton";
import { Spinner } from "@m-ai-a/ui/components/spinner";
import { ToggleGroup, ToggleGroupItem } from "@m-ai-a/ui/components/toggle-group";
import { cn } from "@m-ai-a/ui/lib/utils";
import { useI18n } from "@m-ai-a/ui/i18n";
import { Check, FlaskConical, type LucideIcon } from "lucide-react";
import { formats, type Formats } from "../../format";
import { withoutCitations } from "../../knowledge/answers";
import { DEFAULT_PERIOD, PERIODS, cleanSearch, type PageSearch, type Period } from "../../period";
import { api } from "../../session/api";
import { useQueryKey, useSession } from "../../session/session";
import { LoadError } from "../../shell/ErrorNotice";
import { IconTip, TOUCH_ICON, useNarrow } from "../../shell/IconTip";
import { PageHeading } from "../../shell/PageHeading";
import { SourceFilters, useSources } from "../../sites";
import { actionName, dateTime, isOne, maskedText } from "../../words";
import { GUARDRAIL_LABELS } from "../conversations/conversationText";
import { VerifyAnswerDialog } from "../knowledge/answers/VerifyAnswerDialog";
import { AddSuggestionDialog, AddToTestSetDialog } from "./dialogs";
import { ShowAll, useFirstRows } from "./firstRows";
import { withAnswerText } from "../overview/figures";
import { barShare, insightsQuery, resolutionText } from "./insightsText";
import { Topics } from "./Topics";
import { TileGrid } from "../../shell/TileGrid";

export function InsightsPage() {
  const { t, lang } = useI18n();
  const f = React.useMemo(() => formats(lang), [lang]);
  const search = useSearch({ strict: false }) as PageSearch;
  const days: Period = search.days ?? DEFAULT_PERIOD;
  const filters = { site: search.site ?? "", assistant: search.assistant ?? "" };
  const navigate = useNavigate();
  const key = useQueryKey();
  const { state } = useSession();
  const sources = useSources();
  // Another period or site keeps the figures shown until its own arrive, so the page does not jump.
  const insights = useQuery({
    queryKey: key("insights", days, filters),
    queryFn: ({ signal }) => api<Insights>(`/v1/admin/insights?${insightsQuery(days, filters)}`, { signal }),
    placeholderData: keepPreviousData,
  });
  const go = (change: PageSearch) =>
    void navigate({ to: "/$pageId", params: { pageId: "insights" }, search: (prev: PageSearch) => cleanSearch({ ...prev, days, ...change }) });
  // The topics cover every site's questions: people limited to some sites are told why they do not see them.
  const someSites = state.status === "signed-in" && Boolean(state.me.widgetScope);

  return (
    <>
      <PageHeading title={t("Insights")} description={t("What visitors ask, what your knowledge could not answer, and how the answers went.")} />
      <div className="flex flex-col gap-6">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <ToggleGroup
            type="single"
            variant="outline"
            value={String(days)}
            onValueChange={(v) => {
              // A second click on the chosen period would clear it: the period stays.
              if (v) go({ days: Number(v) as Period });
            }}
            aria-label={t("Period")}
          >
            {PERIODS.map((d) => (
              <ToggleGroupItem key={d} value={String(d)}>
                {t("{0} days", d)}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
          <SourceFilters sources={sources} site={filters.site} assistant={filters.assistant} onChange={go} />
          <p className="flex items-center gap-2 text-sm text-muted-foreground" role="status">
            {insights.isPlaceholderData ? (
              <>
                <Spinner aria-hidden="true" />
                {t("Updating…")}
              </>
            ) : null}
          </p>
        </div>

        {insights.isPending ? (
          <Loading />
        ) : insights.isError && !insights.data ? (
          <LoadError title={t("The insights could not be loaded")} error={insights.error} retry={() => void insights.refetch()} />
        ) : (
          <>
            <Figures ins={insights.data} f={f} />
            {someSites ? <p className="text-muted-foreground">{t("The topics of the questions cover every site: people with access to every site see them.")}</p> : <Topics days={days} />}
            {insights.data.quotesWithheld ? <Withheld ins={insights.data} f={f} /> : <Quotes ins={insights.data} f={f} assistant={filters.assistant || undefined} />}
            <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
              <Tools ins={insights.data} f={f} />
              <Guardrails ins={insights.data} f={f} />
            </div>
          </>
        )}
      </div>
    </>
  );
}

function Loading() {
  const { t } = useI18n();
  return (
    <div className="flex flex-col gap-6" role="status" aria-label={t("Loading")}>
      <TileGrid least={2}>
        {[0, 1, 2, 3, 4, 5].map((i) => (
          <Skeleton key={i} className="h-28 w-full" />
        ))}
      </TileGrid>
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <Skeleton className="h-64 w-full" />
        <Skeleton className="h-64 w-full" />
      </div>
    </div>
  );
}

/** One figure of the period: its name, the value, a ring for a share, and a line that explains it. */
function Figure({ title, value, ring, detail }: { title: string; value: string; ring?: number | null; detail?: string }) {
  // The tile is the grid's cell, stretched to its row's height; the card fills it, as Overview's and Usage's.
  return (
    <div className="@container/figure">
      <Card size="sm" className="h-full">
        <CardHeader>
          {/* As tall as the longest name of its row (TileGrid), so the values line up. The ring repeats the share: small,
              at the top right by the name at every width (as the classic tiles' icons), one line tall, so the name's
              next lines take the tile's whole width on a narrow tile. */}
          <CardDescription>
            {ring !== undefined ? (
              <span className="float-end ms-2 flex">
                <ProgressRing value={ring} className="size-5" />
              </span>
            ) : null}
            {title}
          </CardDescription>
          <CardTitle variant="figure">{value}</CardTitle>
          {detail ? <p className="text-sm text-muted-foreground">{detail}</p> : null}
        </CardHeader>
      </Card>
    </div>
  );
}

function Figures({ ins, f }: { ins: Insights; f: Formats }) {
  const { t, lang } = useI18n();
  const pct = (r: number | null | undefined) => (r === null || r === undefined ? "—" : f.share(r, 1));
  const answered = ins.questions ? (ins.questions - ins.unanswered) / ins.questions : null;
  const r = ins.resolution;
  return (
    <div className="flex flex-col gap-3">
      <TileGrid as="section" least={2} aria-label={t("The period's figures")}>
        <Figure title={t("Conversations")} value={f.num(ins.conversations)} />
        {r ? <Figure title={t("Resolved by the assistant")} value={pct(r.rate)} ring={r.rate} detail={withAnswerText({ t, lang }, f, r.resolved, r.engaged)} /> : null}
        <Figure title={t("Questions")} value={f.num(ins.questions)} />
        <Figure title={t("Answered from knowledge")} value={pct(answered)} ring={answered} />
        <Figure title={t("Handoffs to people")} value={f.num(ins.handoffs)} detail={t("{0} of conversations", f.share(ins.handoffs, ins.conversations))} />
        <Figure title={t("Satisfaction")} value={pct(ins.satisfaction)} ring={ins.satisfaction} detail={t("Helpful: {0} · not helpful: {1}", f.num(ins.feedbackUp), f.num(ins.feedbackDown))} />
      </TileGrid>
      {r?.engaged ? (
        <p className="max-w-prose text-sm text-muted-foreground">{resolutionText(t, lang, f, r)}</p>
      ) : null}
    </div>
  );
}

/**
 * A card of rows: its title, a line about it, the rows or a sentence when there are none. A long list shows its first
 * rows and offers the rest ("Show all (21)"); the lists of visitors' questions name feminine things in Italian.
 */
function ListCard({ title, hint, empty, children }: { title: string; hint?: string; empty: string; children: React.ReactNode[] }) {
  const { t, lang } = useI18n();
  const list = useFirstRows(children);
  return (
    <Card className="h-full">
      <CardHeader>
        <CardTitle role="heading" aria-level={2}>
          {title}
        </CardTitle>
        {hint ? <CardDescription>{hint}</CardDescription> : null}
      </CardHeader>
      <CardContent>
        <div className="flex flex-col items-start gap-4">
          {children.length ? (
            <ul id={list.id} className="flex w-full flex-col divide-y">
              {list.rows}
            </ul>
          ) : (
            <p className="text-muted-foreground">{empty}</p>
          )}
          <ShowAll list={list} label={t("Show all ({0})", formats(lang).num(children.length))} />
        </div>
      </CardContent>
    </Card>
  );
}

/** How many times a question came: "3×" in sight, the words for screen readers. */
function Times({ count, f }: { count: number; f: Formats }) {
  const { t, lang } = useI18n();
  return (
    <Badge variant="neutral" className="shrink-0">
      <span aria-hidden="true">{f.num(count)}×</span>
      <span className="sr-only">{isOne(lang, count) ? t("asked once") : t("asked {0} times", f.num(count))}</span>
    </Badge>
  );
}

/**
 * A visitor's question: up to three lines, all of it on hover; when it was last asked under it. A long word (an address)
 * breaks anywhere, so it never sets the card's width.
 */
function Asked({ text, at }: { text: string; at?: string }) {
  const { lang } = useI18n();
  return (
    <div className="flex min-w-0 flex-1 basis-56 flex-col gap-0.5">
      <p dir="auto" className="line-clamp-3 wrap-anywhere" title={text.slice(0, 1000)}>
        {text}
      </p>
      {at ? <p className="text-sm text-muted-foreground">{dateTime(lang, at)}</p> : null}
    </div>
  );
}

type Open =
  | { kind: "suite"; question: string }
  | { kind: "suggestion"; question: string }
  /** A verified answer for a gap (the question only) or a rated answer (with the reply as a starting point). */
  | { kind: "verify"; row: string; question: string; answer: string }
  | null;

/**
 * A row's action on a visitor's question: the button, named with its question; once done (the question added, its
 * answer saved), the same button (so the focus stays on it) says so and does nothing more. `icon`: the row's secondary
 * action, beside its main one: on a narrow screen (a phone) only the icon, with its words on hover and focus.
 */
function AddButton({ label, done, question, onClick, className, icon: Icon }: { label: string; done: string | null; question: string; onClick: () => void; className?: string; icon?: LucideIcon }) {
  const narrow = useNarrow();
  if (Icon && narrow) {
    const words = done ?? label;
    return (
      <IconTip name={words}>
        <Button
          type="button"
          variant={done ? "ghost" : "outline"}
          size="icon-sm"
          aria-label={actionName(words, question)}
          aria-disabled={done ? "true" : undefined}
          onClick={done ? undefined : onClick}
          className={cn("size-7", TOUCH_ICON, className)}
        >
          {done ? <Check aria-hidden="true" /> : <Icon aria-hidden="true" />}
        </Button>
      </IconTip>
    );
  }
  return done ? (
    <Button type="button" variant="ghost" size="sm" wrap aria-disabled="true" aria-label={actionName(done, question)} className={cn("max-w-full", className)}>
      <Check aria-hidden="true" />
      {done}
    </Button>
  ) : (
    <Button type="button" variant="outline" size="sm" wrap aria-label={actionName(label, question)} onClick={onClick} className={cn("max-w-full", className)}>
      {label}
    </Button>
  );
}

/**
 * The lists that quote what visitors wrote, with what can be done with each question here. `assistant`: the one the
 * page is filtered by, which the dialogs choose first.
 */
function Quotes({ ins, f, assistant }: { ins: Insights; f: Formats; assistant?: string }) {
  const { t, lang } = useI18n();
  const { can } = useSession();
  const [open, setOpen] = React.useState<Open>(null);
  // What was done in this visit, by row and action: each row says so, so nobody does it twice.
  const [done, setDone] = React.useState<ReadonlySet<string>>(new Set());
  const config = can("config:write");
  const corrects = can("knowledge:write");
  const most = Math.max(0, ...ins.topQuestions.map((q) => q.count));
  const row = "flex flex-wrap items-center gap-x-3 gap-y-2 py-3 first:pt-0 last:pb-0";
  const said = (row: string, words: string) => (done.has(row) ? words : null);
  const mark = (row: string) => setDone((was) => new Set(was).add(row));
  return (
    <>
      {/* One column of the page's width (grid-cols-1, not a column as wide as its content), so a long word in a
          visitor's question (an address) wraps in its card instead of widening the page past the screen. */}
      <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-2">
        <ListCard
          title={t("Knowledge gaps")}
          hint={t("Questions without an answer: nothing relevant was found, or the assistant searched again and could cite nothing. Writing or fixing these docs improves answers the most.")}
          empty={t("No gaps in this period.")}
        >
          {ins.knowledgeGaps.map((q, i) => {
            // A copy of a visitor's words: shown masked as on screen, and masked again by the server when saved.
            const text = maskedText(t, q.question);
            return (
              <li key={i} className={row}>
                <Asked text={text} at={q.lastAskedAt} />
                <Times count={q.count} f={f} />
                {/* One group, so the actions wrap together and a saved one does not move the question. */}
                {corrects || config ? (
                  <div className="flex flex-wrap gap-2">
                    {/* Copies of a visitor's words: saved as such (fromVisitor), so the server masks them again. */}
                    {corrects ? (
                      <AddButton
                        label={t("Write the answer")}
                        done={said(`gap:${text}`, t("Saved as a verified answer"))}
                        question={text}
                        onClick={() => setOpen({ kind: "verify", row: `gap:${text}`, question: text, answer: "" })}
                      />
                    ) : null}
                    {config ? (
                      <AddButton
                        label={t("Add to a test set")}
                        done={said(`suite:${text}`, t("Added to a test set"))}
                        question={text}
                        icon={corrects ? FlaskConical : undefined}
                        onClick={() => setOpen({ kind: "suite", question: text })}
                      />
                    ) : null}
                  </div>
                ) : null}
              </li>
            );
          })}
        </ListCard>
        <ListCard title={t("Answers rated not helpful")} empty={t("No negative ratings in this period.")}>
          {ins.downvoted.map((d) => {
            const asked = d.question ? maskedText(t, d.question) : null;
            return (
              <li key={d.messageId} className="flex flex-col items-start gap-1 py-3 first:pt-0 last:pb-0">
                <p dir="auto" className="line-clamp-2 font-medium wrap-anywhere" title={asked?.slice(0, 1000)}>
                  {asked ?? t("(question not found)")}
                </p>
                <p dir="auto" className="line-clamp-2 text-sm wrap-anywhere text-muted-foreground">
                  {maskedText(t, d.answer)}
                </p>
                {d.comment ? (
                  <p dir="auto" className="line-clamp-2 text-sm wrap-anywhere" title={d.comment.slice(0, 1000)}>
                    “{d.comment}”
                  </p>
                ) : null}
                <p className="text-sm text-muted-foreground">{dateTime(lang, d.createdAt)}</p>
                {/* The reply without its citation marks as the starting point, as in the classic console. */}
                {asked && corrects ? (
                  <AddButton
                    label={t("Correct this answer")}
                    done={said(`rated:${d.messageId}`, t("Saved as a verified answer"))}
                    question={asked}
                    className="mt-1"
                    onClick={() => setOpen({ kind: "verify", row: `rated:${d.messageId}`, question: asked, answer: withoutCitations(d.answer) })}
                  />
                ) : null}
              </li>
            );
          })}
        </ListCard>
      </div>
      <ListCard title={t("Top questions")} empty={t("No questions yet.")}>
        {ins.topQuestions.map((q, i) => {
          const text = maskedText(t, q.question);
          return (
            <li key={i} className={row}>
              <Asked text={text} />
              {/* The bar compares with the most asked question; the count says it in words. */}
              <span aria-hidden="true" className="hidden h-2 w-1/4 shrink-0 overflow-hidden rounded-full bg-track md:block">
                <span className="block h-full w-(--bar) rounded-full bg-primary bg-(image:--button-fill)" style={{ "--bar": `${barShare(q.count, most)}%` } as React.CSSProperties} />
              </span>
              <Times count={q.count} f={f} />
              {/* Shown to visitors only once a person adds it, masked, and rewrites it if needed. */}
              {config ? (
                <AddButton label={t("Add to suggested questions")} done={said(`suggestion:${text}`, t("Added to suggested questions"))} question={text} onClick={() => setOpen({ kind: "suggestion", question: text })} />
              ) : null}
            </li>
          );
        })}
      </ListCard>
      {ins.searches?.count ? (
        <ListCard
          title={t("Searches without results ({0} of {1} searches)", f.num(ins.searches.withoutResults), f.num(ins.searches.count))}
          hint={t("Queries typed in a search box using the search API that matched no knowledge.")}
          empty={t("Every search found something.")}
        >
          {ins.searches.gaps.map((q, i) => (
            <li key={i} className={row}>
              <Asked text={maskedText(t, q.question)} at={q.lastAskedAt} />
              <Times count={q.count} f={f} />
            </li>
          ))}
        </ListCard>
      ) : null}
      {open?.kind === "suite" ? <AddToTestSetDialog question={open.question} assistant={assistant} onAdded={() => mark(`suite:${open.question}`)} onClose={() => setOpen(null)} /> : null}
      {open?.kind === "suggestion" ? <AddSuggestionDialog question={open.question} assistant={assistant} onAdded={() => mark(`suggestion:${open.question}`)} onClose={() => setOpen(null)} /> : null}
      {/* The rated answers carry no assistant (GET /insights), so none is ticked beforehand, as in the classic console. */}
      {open?.kind === "verify" ? <VerifyAnswerDialog question={open.question} answer={open.answer} fromVisitor onSaved={() => mark(open.row)} onClose={() => setOpen(null)} /> : null}
    </>
  );
}

/** In place of the lists that quote visitors: why they are not shown, and the figures that stay. */
function Withheld({ ins, f }: { ins: Insights; f: Formats }) {
  const { t } = useI18n();
  return (
    <Card>
      <CardHeader>
        <CardTitle role="heading" aria-level={2}>
          {t("What visitors wrote")}
        </CardTitle>
        <CardDescription>{t("Knowledge gaps, top questions and rated answers quote what visitors wrote, so they are shown only to roles that can read conversations. The figures on this page include them.")}</CardDescription>
      </CardHeader>
      {ins.searches?.count ? (
        <CardContent>
          <p>{t("Searches without results: {0} of {1}.", f.num(ins.searches.withoutResults), f.num(ins.searches.count))}</p>
        </CardContent>
      ) : null}
    </Card>
  );
}

function Tools({ ins, f }: { ins: Insights; f: Formats }) {
  const { t, lang } = useI18n();
  return (
    <ListCard title={t("Tools")} empty={t("No tool calls in this period.")}>
      {ins.tools.map((x) => (
        <li key={x.name} className="flex flex-wrap items-baseline gap-x-4 gap-y-1 py-3 first:pt-0 last:pb-0">
          <code className="min-w-0 flex-1 basis-40 font-mono text-sm break-all">{x.name}</code>
          <span className="text-sm">{isOne(lang, x.calls) ? t("{0} call", f.num(x.calls)) : t("{0} calls", f.num(x.calls))}</span>
          <span className={x.errors ? "text-sm text-destructive" : "text-sm text-muted-foreground"}>
            {isOne(lang, x.errors) ? t("{0} error", f.num(x.errors)) : t("{0} errors", f.num(x.errors))}
          </span>
        </li>
      ))}
    </ListCard>
  );
}

function Guardrails({ ins, f }: { ins: Insights; f: Formats }) {
  const { t } = useI18n();
  return (
    <ListCard title={t("Guardrails")} hint={t("Questions refused and answers replaced by the assistants' guardrails.")} empty={t("Nothing was blocked in this period.")}>
      {ins.guardrails.map((g) => (
        <li key={g.kind} className="flex items-baseline justify-between gap-4 py-3 first:pt-0 last:pb-0">
          <span>{GUARDRAIL_LABELS[g.kind] ? t(GUARDRAIL_LABELS[g.kind]!) : g.kind}</span>
          <span className="text-sm text-muted-foreground tabular-nums">{f.num(g.count)}×</span>
        </li>
      ))}
    </ListCard>
  );
}
