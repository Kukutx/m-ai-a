/**
 * Insights, as the classic console's (views/insights.js): the period and one site or assistant in the address, the
 * period's figures, what visitors asked that the knowledge could not answer, the answers rated not helpful, the most
 * asked questions (to add to an assistant's suggested questions), searches without results, the topics of the
 * questions (topicsCard), the tools called and what the guardrails blocked. From GET /insights and /insights/topics.
 * The topics come right under the figures, as on the classic page; each list shows its first five rows, the rest one
 * click away. A gap gets "Write the answer" and a rated answer "Correct this answer": both open the verified-answer
 * dialog here (VerifyAnswerDialog, design §9.2), with the visitor's words saved masked and what the answer is written
 * for, so the gap goes to «Answered» and the rating says when it was corrected, to everyone who reads the page.
 */
import * as React from "react";
import { useQuery } from "@tanstack/react-query";
import { useNavigate, useSearch } from "@tanstack/react-router";
import type { AnswerWritten, Insights, VerifiedAnswerInput } from "@m-ai-a/protocol";
import { Badge } from "@m-ai-a/ui/components/badge";
import { Button } from "@m-ai-a/ui/components/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@m-ai-a/ui/components/card";
import { ProgressRing } from "@m-ai-a/ui/components/chart";
import { FieldHelp } from "@m-ai-a/ui/components/field";
import { NativeSelect, NativeSelectOption } from "@m-ai-a/ui/components/native-select";
import { Popover, PopoverContent, PopoverTrigger } from "@m-ai-a/ui/components/popover";
import { RowAction, RowActions, RowMenu, type RowMenuAction } from "@m-ai-a/ui/components/row-actions";
import { Skeleton } from "@m-ai-a/ui/components/skeleton";
import { cn } from "@m-ai-a/ui/lib/utils";
import { useI18n } from "@m-ai-a/ui/i18n";
import { ChevronRight } from "lucide-react";
import { formats, type Formats } from "../../format";
import { withoutCitations } from "../../knowledge/answers";
import { useLastShown, useSees } from "../../live/keep";
import { DEFAULT_PERIOD, PERIODS, cleanSearch, type PageSearch, type Period } from "../../period";
import { api } from "../../session/api";
import { useQueryKey, useSession } from "../../session/session";
import { LoadError } from "../../shell/ErrorNotice";
import { ListRow } from "../../shell/ListRow";
import { AnswerLines, loadRenderer } from "../../shell/AnswerText";
import { PageHeading } from "../../shell/PageHeading";
import { FilterBar, SELECT_WIDTH, useSourceFilters, useSources } from "../../sites";
import { actionName, dateTime, isOne, maskedText, shortQuestion } from "../../words";
import { GUARDRAIL_LABELS } from "../conversations/conversationText";
import { VerifyAnswerDialog } from "../knowledge/answers/VerifyAnswerDialog";
import { SeeAnswer, useSeeAnswer, WrittenMark } from "../knowledge/answers/WrittenMark";
import { CardColumns } from "./CardColumns";
import { AddSuggestionDialog, AddToTestSetDialog } from "./dialogs";
import { ShowAll, useFirstRows } from "./firstRows";
import { helpful, helpfulText, rate, unansweredText, withAnswerText } from "../overview/figures";
import { withZone } from "../../zone";
import { barShare, insightsQuery } from "./insightsText";
import { Topics } from "./Topics";
import { MomentText } from "../../shell/MomentText";
import { UPDATING } from "../../shell/PeriodRow";
import { TileGrid } from "../../shell/TileGrid";
import { LongText } from "../../shell/LongText";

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
  const sourceFilters = useSourceFilters(sources, filters.site, filters.assistant, (change) => go(change));
  // Another period or site keeps the figures shown until its own arrive, so the page does not jump.
  const lastShown = useLastShown();
  const insights = useQuery({
    queryKey: key("insights", days, filters),
    queryFn: ({ signal }) => withZone((tz) => api<Insights>(`/v1/admin/insights?${insightsQuery(days, filters, tz)}`, { signal })),
    placeholderData: lastShown,
  });
  const go = (change: PageSearch) =>
    void navigate({ to: "/$pageId", params: { pageId: "insights" }, search: (prev: PageSearch) => cleanSearch({ ...prev, days, ...change }) });
  const [column, setColumn] = React.useState<HTMLElement | null>(null);
  // The topics cover every site's questions: people limited to some sites are told why they do not see them.
  const someSites = state.status === "signed-in" && Boolean(state.me.widgetScope);

  return (
    <>
      <PageHeading title={t("Insights")} description={t("What visitors ask, what your knowledge could not answer, and how the answers went.")} />
      <div className="flex flex-col gap-6">
        {/* The period always in sight, the site and the assistant as Conversations' filters. */}
        <FilterBar
          lead={
            <NativeSelect
              aria-label={t("Period")}
              value={String(days)}
              busy={insights.isPlaceholderData}
              onChange={(e) => go({ days: Number(e.target.value) as Period })}
              className={`min-w-0 grow basis-40 ${sourceFilters.length > 1 || sources.loading ? SELECT_WIDTH.row : SELECT_WIDTH.alone}`}
            >
              {PERIODS.map((d) => (
                <NativeSelectOption key={d} value={String(d)}>
                  {t("Last {0} days", d)}
                </NativeSelectOption>
              ))}
            </NativeSelect>
          }
          filters={sourceFilters}
          loading={sources.loading}
          clear={() => go({ site: undefined, assistant: undefined })}
        />
        {/* While another period or site is read, the figures shown are dimmed and stay where they are, and the period's list
            turns a small ring; said to screen readers. */}
        <p className="sr-only" role="status">
          {insights.isPlaceholderData ? t("Updating…") : null}
        </p>

        {insights.isPending ? (
          <Loading />
        ) : insights.isError && !insights.data ? (
          <LoadError title={t("The insights could not be loaded")} error={insights.error} retry={() => void insights.refetch()} />
        ) : (
          <div ref={setColumn} aria-busy={insights.isPlaceholderData} className={`flex flex-col gap-6 ${UPDATING}`}>
            <Figures ins={insights.data} f={f} within={column} />
            {someSites ? <p className="text-muted-foreground">{t("The topics of the questions cover every site: people with access to every site see them.")}</p> : <Topics days={days} />}
            <Lists ins={insights.data} f={f} assistant={filters.assistant || undefined} />
          </div>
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
      <Skeleton className="h-40 w-full" />
      <CardColumns by={null}>
        <Skeleton className="h-64 w-full" />
        <Skeleton className="h-64 w-full" />
      </CardColumns>
    </div>
  );
}

/**
 * One figure of the period: its name, the value, a ring for a share, and a line that explains it. `help`: how it is
 * counted, behind «?» after the name. It opens over the page, not in the tile: a tile is too narrow for a sentence, and
 * its row and all that follows would move. The page stays in reach beside it. `within`: the column of the page it stays in.
 */
function Figure(props: { title: string; value: string; ring?: number | null; tone?: "attention"; detail?: string; help?: string; within?: HTMLElement | null }) {
  const { title, value, ring, tone, detail, help, within } = props;
  const { t } = useI18n();
  const [open, setOpen] = React.useState(false);
  // The tile is the grid's cell, stretched to its row's height; the card fills it, as Overview's and Usage's.
  return (
    <div className="@container/figure">
      <Card size="sm" className="h-full">
        <CardHeader>
          {/* As tall as the longest name of its row (TileGrid), so the values line up. The «?» follows the name; where a long
              word leaves it no room (narrow-figure: a phone with large text) it goes to the top right. */}
          <CardDescription className="relative">
            {/* The «?»'s place at the top right, kept free of the name. */}
            {help ? <span aria-hidden="true" className="float-end ms-2 hidden size-5 narrow-figure:block" /> : null}
            <span className={help ? "pe-6.5 narrow-figure:pe-0" : undefined}>{title}</span>
            {help ? (
              <span className="-ms-5 narrow-figure:absolute narrow-figure:end-0 narrow-figure:top-0 narrow-figure:ms-0 narrow-figure:flex">
                <Popover modal={false} open={open} onOpenChange={setOpen}>
                  <PopoverTrigger asChild>
                    <FieldHelp data-slot="field-help" label={t("More about {0}", title)} />
                  </PopoverTrigger>
                  {/* Nothing in it to press: Tab goes back to the «?», and on from there. On an opaque ground: a sentence is
                      read, and what it covers are words and figures. */}
                  <PopoverContent align="start" within={within} solid aria-label={title} onKeyDown={(e) => e.key === "Tab" && setOpen(false)}>
                    <p>{help}</p>
                  </PopoverContent>
                </Popover>
              </span>
            ) : null}
          </CardDescription>
          {/* The ring repeats the share, by the number at every width (as Overview's figures), so the name has its whole line.
              None at 0 or with nothing to share: an empty ring reads as a radio button. */}
          <div className="flex items-center justify-between gap-2">
            <CardTitle variant="figure">{value}</CardTitle>
            {ring ? <ProgressRing value={ring} tone={tone} className="size-5" /> : null}
          </div>
          {/* Two counts («Utili: 13 · non utili: 3») break between them, never before a number. */}
          {detail ? (
            <p className="text-sm text-muted-foreground">
              {detail.split(" · ").map((part, i, all) => (
                <React.Fragment key={i}>
                  <span className="inline-block">{i < all.length - 1 ? `${part} ·` : part}</span>{" "}
                </React.Fragment>
              ))}
            </p>
          ) : null}
        </CardHeader>
      </Card>
    </div>
  );
}

function Figures({ ins, f, within }: { ins: Insights; f: Formats; within: HTMLElement | null }) {
  const { t, lang } = useI18n();
  const pct = (r: number | null | undefined) => (r === null || r === undefined ? "—" : f.share(r, 1));
  const unanswered = rate(ins.unanswered, ins.questions);
  const r = ins.resolution;
  return (
    <TileGrid as="section" least={2} aria-label={t("The period's figures")}>
      <Figure title={t("Conversations")} value={f.num(ins.conversations)} />
      {r ? (
        <Figure
          title={t("Resolved by the assistant")}
          value={pct(r.rate)}
          ring={r.rate}
          // Nothing to share out: the dash says it, not «0 of 0».
          detail={r.engaged ? withAnswerText({ t, lang }, f, r.resolved, r.engaged) : undefined}
          within={within}
          help={t("Resolved: the last question got an answer, nobody asked for a person and no answer was rated not helpful.")}
        />
      ) : null}
      <Figure title={t("Questions")} value={f.num(ins.questions)} />
      {/* The names and the figures are Overview's: what a person reads there is found here. */}
      <Figure title={t("Questions without an answer")} value={pct(unanswered)} ring={unanswered} tone="attention" detail={ins.questions ? unansweredText({ t, lang }, f, ins.unanswered, ins.questions) : undefined} />
      <Figure title={t("Handed to a person")} value={f.num(ins.handoffs)} detail={ins.conversations ? t("{0} of conversations", f.share(ins.handoffs, ins.conversations)) : undefined} />
      <Figure
        title={t("Helpful ratings")}
        value={helpfulText({ t }, f, ins)}
        ring={helpful(ins)}
        detail={ins.feedbackUp + ins.feedbackDown ? t("Helpful: {0} · not helpful: {1}", f.num(ins.feedbackUp), f.num(ins.feedbackDown)) : undefined}
      />
    </TileGrid>
  );
}

/**
 * A card of rows: its title, a line about it, the rows or a sentence when there are none. A long list shows its first
 * rows and offers the rest ("Show all (21)"); the lists of visitors' questions name feminine things in Italian. `rows`:
 * how the rows share their columns, by the list's own width (`@container/list`). `foot`: what follows the rows.
 */
function ListCard({ title, hint, empty, rows = "", foot, children }: { title: string; hint?: string; empty: string; rows?: string; foot?: React.ReactNode; children: React.ReactNode[] }) {
  const { t, lang } = useI18n();
  const list = useFirstRows(children);
  return (
    <Card>
      <CardHeader>
        <CardTitle role="heading" aria-level={2}>
          {title}
        </CardTitle>
        {hint ? <CardDescription>{hint}</CardDescription> : null}
      </CardHeader>
      <CardContent>
        <div className="@container/list flex flex-col items-start gap-4">
          {children.length ? (
            <ul id={list.id} className={cn("flex w-full flex-col divide-y", rows)}>
              {list.rows}
            </ul>
          ) : (
            <p className="text-muted-foreground">{empty}</p>
          )}
          <ShowAll list={list} label={t("Show all ({0})", formats(lang).num(children.length))} />
          {foot}
        </div>
      </CardContent>
    </Card>
  );
}

/**
 * Rows drawn as bars (the top questions, the tools, the guardrails), as Plausible's and Fathom's lists: the name as wide
 * as the longest, then the bar with the room left, then the figures, lined up by the list's own columns, so a wide
 * screen leaves no gap between a name and its bar. Narrower than that: the questions with their bar and figures under
 * them, the short names on one line with their figures and no bar.
 */
const BARS = {
  questions: {
    list: "grid grid-cols-[1fr_auto] gap-x-3 @4xl/list:grid-cols-[minmax(0,max-content)_minmax(20%,1fr)_auto]",
    /** With a button at the end. */
    action: "grid-cols-[1fr_auto_auto] @4xl/list:grid-cols-[minmax(0,max-content)_minmax(20%,1fr)_auto_auto]",
    row: "col-span-full grid grid-cols-subgrid items-center gap-y-2 py-3 first:pt-0 last:pb-0",
    /** The question, over its bar or, in a wide list, before it. */
    name: "col-span-full @4xl/list:col-span-1",
  },
  names: {
    list: "@lg/list:grid @lg/list:gap-x-4 @lg/list:grid-cols-[minmax(0,max-content)_minmax(20%,1fr)_auto]",
    /** With two figures (the calls and the errors). */
    two: "@lg/list:grid-cols-[minmax(0,max-content)_minmax(20%,1fr)_auto_auto]",
    row: "flex flex-wrap items-center gap-x-4 gap-y-1 py-3 first:pt-0 last:pb-0 @lg/list:col-span-full @lg/list:grid @lg/list:grid-cols-subgrid",
    bar: "hidden @lg/list:block",
  },
} as const;

/** A row's bar against the longest of its list; the figure beside it says it in words. */
function Bar({ share, className }: { share: number; className?: string }) {
  return (
    <span aria-hidden="true" className={cn("h-2 overflow-hidden rounded-full bg-track", className)}>
      <span className="block h-full w-(--bar) rounded-full bg-primary bg-(image:--button-fill)" style={{ "--bar": `${share}%` } as React.CSSProperties} />
    </span>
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
 * A visitor's question: up to three lines, all of it on hover. A long word (an address) breaks, so it never sets the
 * card's width.
 */
function Asked({ text, className }: { text: string; className?: string }) {
  return (
    <p dir="auto" className={cn("line-clamp-3 min-w-0 wrap-anywhere", className)} title={text.slice(0, 1000)}>
      <LongText>{text}</LongText>
    </p>
  );
}

/**
 * A row about a visitor's question, the same in each list: the question as wide as the row, what else is said of it
 * (`children`), then a line with its date and figures and, at its end, what can be done, or under them where the date does
 * not fit beside it; in a wide list that stands beside all of it.
 */
function QuestionRow({ question, figures, actions, className, children }: { question: string; figures: React.ReactNode; actions?: React.ReactNode; className?: string; children?: React.ReactNode }) {
  return (
    <li className="flex flex-wrap items-center gap-x-3 gap-y-1 py-3 first:pt-0 last:pb-0 @lg/list:flex-nowrap">
      <div className="contents @lg/list:flex @lg/list:min-w-0 @lg/list:flex-1 @lg/list:flex-col @lg/list:gap-1">
        <div className="flex w-full min-w-0 flex-col gap-1">
          <Asked text={question} className={className} />
          {children}
        </div>
        <div className="flex min-w-0 flex-1 basis-[min-content] flex-wrap items-center gap-x-3 gap-y-1 @lg/list:flex-none">{figures}</div>
      </div>
      {actions}
    </li>
  );
}

/** When a question was asked, or its answer rated. */
function When({ at }: { at: string }) {
  const { lang } = useI18n();
  return (
    <p className="min-w-0 text-sm wrap-break-word text-muted-foreground">
      <MomentText>{dateTime(lang, at)}</MomentText>
    </p>
  );
}

/**
 * A gap with an answer: under the question the count, the tick, the words and the date, which goes under them if it must,
 * as they go under the count on a small phone with large text.
 */
function AnsweredGap({ question, count, written, f }: { question: string; count: number; written: AnswerWritten; f: Formats }) {
  const { t, lang } = useI18n();
  const see = useSeeAnswer(written, question);
  return (
    <ListRow className="py-3 first:pt-0 last:pb-0" name={<Asked text={question} />} actions={see.icon}>
      <div className="flex w-max max-w-full flex-wrap items-start gap-x-2 gap-y-1">
        <Times count={count} f={f} />
        <WrittenMark className="max-w-max flex-1 basis-32">{t("Answer written on {0}", dateTime(lang, written.at))}</WrittenMark>
      </div>
      {see.rest}
    </ListRow>
  );
}

/** An action of a gap: what it says once done in this visit, and what it opens. */
interface GapAction {
  done: string | null;
  open: () => void;
}

/** A row's actions in a list of questions: at its end, beside a wide row's text. */
const ACTIONS = "ms-auto justify-end";

/**
 * What can be done with a gap: a question to write the answer of, or to add to a set of tests. Copies of a visitor's
 * words, saved as such (fromVisitor), so the server masks them again.
 */
function GapActions({ question, write, test }: { question: string; write: (GapAction & { saved: AnswerWritten | undefined }) | null; test: GapAction | null }) {
  const { t } = useI18n();
  const see = useSeeAnswer(write?.saved, question);
  const [writes, tests] = [t("Write the answer"), t("Add to a test set")];
  const toTest = test?.done ? null : test;
  const actions: RowMenuAction[] = [
    ...(write && !write.done ? [{ id: "write", action: "edit" as const, name: writes, onSelect: write.open }] : []),
    ...see.menu,
    ...(toTest ? [{ id: "test", action: "addToTestSet" as const, name: tests, onSelect: toTest.open }] : []),
  ];
  // Both done, they are two lines from the same edge.
  const both = Boolean(write?.done && test?.done);
  return (
    <RowActions className={cn(ACTIONS, both && "flex-col flex-nowrap items-start")}>
      {/* What is saved and the eye that opens it never part. */}
      {write ? (
        <span className="flex max-w-full items-center gap-0.5 pointer-coarse:gap-1">
          <RowAction action="edit" name={writes} done={write.done} aria-label={actionName(write.done ?? writes, question)} onClick={write.open} />
          {see.icon}
        </span>
      ) : null}
      {test && !write ? <RowAction action="addToTestSet" name={tests} done={test.done} aria-label={actionName(test.done ?? tests, question)} onClick={test.open} /> : null}
      {test && write && test.done ? (
        <WrittenMark className="py-1 text-xs" data-done="" tabIndex={-1}>
          {test.done}
        </WrittenMark>
      ) : null}
      {see.rest}
      {/* Beside the pencil, the test set is in the menu only. */}
      <RowMenu touchOnly={!(toTest && write)} label={t("More actions for {0}", shortQuestion(question))} actions={actions} />
    </RowActions>
  );
}

/**
 * The gaps a verified answer was saved for since they were last asked, folded under the open ones (as the classic
 * console's «Answered»): each with when its answer was written. Asked again without an answer, a gap is open again.
 */
function Answered({ gaps, f }: { gaps: Insights["knowledgeGaps"]; f: Formats }) {
  const { t } = useI18n();
  const [open, setOpen] = React.useState(false);
  const id = React.useId();
  return (
    // «Show all» may be right above: on a touch screen each keeps a finger's room.
    <div className="flex w-full flex-col items-start gap-4 pointer-coarse:pt-2">
      <Button type="button" variant="link" size="line" aria-expanded={open} aria-controls={id} onClick={() => setOpen((was) => !was)}>
        <ChevronRight aria-hidden="true" className={cn("transition-transform", open && "rotate-90")} />
        {t("Answered ({0})", f.num(gaps.length))}
      </Button>
      <div id={id} hidden={!open} className="w-full">
        <ul className="flex flex-col divide-y">
          {gaps.map((q, i) => (
            <AnsweredGap key={i} question={maskedText(t, q.question)} count={q.count} written={q.answer!} f={f} />
          ))}
        </ul>
      </div>
    </div>
  );
}

type Open =
  | { kind: "suite"; question: string }
  | { kind: "suggestion"; question: string }
  /** A verified answer for a gap (the question only) or a rated answer (with the reply as a starting point). */
  | { kind: "verify"; row: string; question: string; answer: string; origin: VerifiedAnswerInput["origin"]; assistantId?: string | null; askedIn?: readonly string[] }
  | null;

/**
 * The lists under the figures: those that quote what visitors wrote (or why they are not shown), with what can be done
 * with each question here, then the tools and the guardrails. `assistant`: the one the page is filtered by, which the
 * dialogs choose first.
 */
function Lists({ ins, f, assistant }: { ins: Insights; f: Formats; assistant?: string }) {
  const { t, lang } = useI18n();
  const { can } = useSession();
  const [open, setOpen] = React.useState<Open>(null);
  // A question read for other sites of the person's is not theirs to see any more: its dialog goes with the lists.
  const sees = useSees();
  const [seen, setSeen] = React.useState(sees);
  if (seen !== sees) {
    setSeen(sees);
    setOpen(null);
  }
  // What was done in this visit, by row and action, in words (with the verified answer saved): each row says so, so
  // nobody does it twice.
  const [done, setDone] = React.useState<ReadonlyMap<string, { words: string; written?: AnswerWritten }>>(new Map());
  // The rated answers show their words at once, not their signs first.
  React.useEffect(() => void loadRenderer(), []);
  const config = can("config:write");
  const corrects = can("knowledge:write");
  const most = Math.max(0, ...ins.topQuestions.map((q) => q.count));
  // The gaps still open, those a verified answer was saved for since, and how many open ones the server does not list
  // (asked less often).
  const gaps = ins.knowledgeGaps.filter((q) => !q.answer);
  const answered = ins.knowledgeGaps.filter((q) => q.answer);
  const unlisted = Math.max(0, (ins.knowledgeGapsOpen ?? 0) - gaps.length);
  const still = unlisted ? t("Gaps still open, asked less often: {0}.", f.num(unlisted)) : null;
  const said = (row: string) => done.get(row)?.words ?? null;
  const mark = (row: string, words: string, written?: AnswerWritten) => setDone((was) => new Map(was).set(row, { words, ...(written ? { written } : {}) }));
  const see = (written: AnswerWritten | undefined, question: string) => (written ? <SeeAnswer written={written} question={question} /> : null);
  // A saved answer counts for its gap or reply once every assistant concerned reads it: then it is said as the server
  // will say it, else only that it is saved.
  const savedWords = (rated: boolean, written: AnswerWritten, inUse: boolean | null) =>
    !inUse ? t("Saved as a verified answer") : rated ? t("Corrected on {0}", dateTime(lang, written.at)) : t("Answer written on {0}", dateTime(lang, written.at));
  // What visitors wrote, for the roles that can read it; else why it is not shown.
  const quotes = ins.quotesWithheld
    ? [<Withheld key="withheld" ins={ins} f={f} />]
    : [
        <ListCard
          key="gaps"
          title={t("Knowledge gaps")}
          hint={t("Questions without an answer: nothing was found, nothing could be cited, or the answer itself says that the sources do not have it. Write or fix these documents: it is what improves answers the most.")}
          empty={still ?? (answered.length ? t("Every gap of this period has an answer.") : t("No gaps in this period."))}
          foot={
            <>
              {still && gaps.length ? <p className="text-muted-foreground">{still}</p> : null}
              {answered.length ? <Answered gaps={answered} f={f} /> : null}
            </>
          }
        >
          {gaps.map((q, i) => {
            // A copy of a visitor's words: shown masked as on screen, and masked again by the server when saved.
            const text = maskedText(t, q.question);
            const [written, tested] = [said(`gap:${text}`), said(`suite:${text}`)];
            const write = () => setOpen({ kind: "verify", row: `gap:${text}`, question: text, answer: "", origin: q.gapKey ? { gapKey: q.gapKey } : undefined, askedIn: q.assistantIds ?? [] });
            const test = () => setOpen({ kind: "suite", question: text });
            return (
              <QuestionRow
                key={i}
                question={text}
                figures={
                  <>
                    <When at={q.lastAskedAt} />
                    <Times count={q.count} f={f} />
                  </>
                }
                actions={
                  corrects || config ? (
                    <GapActions
                      question={text}
                      write={corrects ? { done: written, saved: done.get(`gap:${text}`)?.written, open: write } : null}
                      test={config ? { done: tested, open: test } : null}
                    />
                  ) : null
                }
              />
            );
          })}
        </ListCard>,
        <ListCard key="rated" title={t("Answers rated not helpful")} empty={t("No negative ratings in this period.")}>
          {ins.downvoted.map((d) => {
            const asked = d.question ? maskedText(t, d.question) : null;
            return (
              <QuestionRow
                key={d.messageId}
                question={asked ?? t("(question not found)")}
                className="font-medium"
                figures={
                  <>
                    <When at={d.createdAt} />
                    {/* Corrected since: said to everyone. */}
                    {d.corrected ? <WrittenMark>{t("Corrected on {0}", dateTime(lang, d.corrected.at))}</WrittenMark> : null}
                  </>
                }
                actions={
                  <RowActions className={cn(ACTIONS, "empty:hidden")}>
                    {/* From the reply without its citation marks, as in the classic console. */}
                    {asked && corrects && !d.corrected ? (
                      <RowAction
                        action="edit"
                        name={t("Correct this answer")}
                        done={said(`rated:${d.messageId}`)}
                        aria-label={actionName(said(`rated:${d.messageId}`) ?? t("Correct this answer"), asked)}
                        onClick={() =>
                          setOpen({ kind: "verify", row: `rated:${d.messageId}`, question: asked, answer: withoutCitations(d.answer), origin: { messageId: d.messageId }, assistantId: d.assistantId ?? null })
                        }
                      />
                    ) : null}
                    {see(d.corrected ?? done.get(`rated:${d.messageId}`)?.written, asked ?? "")}
                  </RowActions>
                }
              >
                <p dir="auto" className="line-clamp-2 text-sm wrap-anywhere text-muted-foreground">
                  <AnswerLines>{maskedText(t, d.answer)}</AnswerLines>
                </p>
                {d.comment ? (
                  <p dir="auto" className="line-clamp-2 text-sm wrap-anywhere" title={d.comment.slice(0, 1000)}>
                    <LongText>{t("“{0}”", d.comment)}</LongText>
                  </p>
                ) : null}
              </QuestionRow>
            );
          })}
        </ListCard>,
        <ListCard key="top" title={t("Top questions")} hint={config ? t("A question added to the suggested ones shows on the chat's start screen.") : undefined} empty={t("No questions yet.")} rows={cn(BARS.questions.list, config && BARS.questions.action)}>
          {ins.topQuestions.map((q, i) => {
            const text = maskedText(t, q.question);
            const added = said(`suggestion:${text}`);
            const add = () => setOpen({ kind: "suggestion", question: text });
            return (
              <li key={i} className={BARS.questions.row}>
                <Asked text={text} className={BARS.questions.name} />
                <Bar share={barShare(q.count, most)} />
                <Times count={q.count} f={f} />
                {/* Shown to visitors only once a person adds it, masked, and rewrites it if needed. */}
                {config ? (
                  <RowActions>
                    <RowAction action="suggest" name={t("Add to suggested questions")} done={added} aria-label={actionName(added ?? t("Add to suggested questions"), text)} onClick={add} />
                    <RowMenu
                      touchOnly
                      label={t("More actions for {0}", shortQuestion(text))}
                      actions={added ? [] : [{ id: "suggest", action: "suggest", name: t("Add to suggested questions"), onSelect: add }]}
                    />
                  </RowActions>
                ) : null}
              </li>
            );
          })}
        </ListCard>,
        ins.searches?.count ? (
          <ListCard
            key="searches"
            title={t("Searches without results ({0} of {1} searches)", f.num(ins.searches.withoutResults), f.num(ins.searches.count))}
            hint={t("Queries typed in a search box using the search API that matched no knowledge.")}
            empty={t("Every search found something.")}
          >
            {ins.searches.gaps.map((q, i) => (
              <QuestionRow
                key={i}
                question={maskedText(t, q.question)}
                figures={
                  <>
                    <When at={q.lastAskedAt} />
                    <Times count={q.count} f={f} />
                  </>
                }
              />
            ))}
          </ListCard>
        ) : null,
      ];
  return (
    <>
      <CardColumns by={ins}>
        {quotes}
        <Tools ins={ins} f={f} />
        <Guardrails ins={ins} f={f} />
      </CardColumns>
      {open?.kind === "suite" ? <AddToTestSetDialog question={open.question} assistant={assistant} onAdded={() => mark(`suite:${open.question}`, t("Added to a test set"))} onClose={() => setOpen(null)} /> : null}
      {open?.kind === "suggestion" ? <AddSuggestionDialog question={open.question} assistant={assistant} onAdded={() => mark(`suggestion:${open.question}`, t("Added to suggested questions"))} onClose={() => setOpen(null)} /> : null}
      {/* The assistants concerned (the one that gave the reply, those the question was asked in) are ticked beforehand. */}
      {open?.kind === "verify" ? (
        <VerifyAnswerDialog
          question={open.question}
          answer={open.answer}
          assistantId={open.assistantId ?? null}
          askedIn={open.askedIn ?? []}
          origin={open.origin}
          fromVisitor
          onSaved={(written, { inUse }) => mark(open.row, savedWords(open.row.startsWith("rated:"), written, inUse), written)}
          onClose={() => setOpen(null)}
        />
      ) : null}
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
  const most = Math.max(0, ...ins.tools.map((x) => x.calls));
  return (
    <ListCard title={t("Tools")} hint={t("The tools your assistants called to answer, with the calls that failed.")} empty={t("No tool calls in this period.")} rows={cn(BARS.names.list, BARS.names.two)}>
      {ins.tools.map((x) => (
        <li key={x.name} className={BARS.names.row}>
          <code className="min-w-0 flex-1 basis-40 font-mono text-sm wrap-anywhere">
            <LongText>{x.name}</LongText>
          </code>
          <Bar share={barShare(x.calls, most)} className={BARS.names.bar} />
          <span className="text-sm tabular-nums @lg/list:text-right">{isOne(lang, x.calls) ? t("{0} call", f.num(x.calls)) : t("{0} calls", f.num(x.calls))}</span>
          <span className={cn("text-sm tabular-nums @lg/list:text-right", x.errors ? "text-destructive" : "text-muted-foreground")}>
            {isOne(lang, x.errors) ? t("{0} error", f.num(x.errors)) : t("{0} errors", f.num(x.errors))}
          </span>
        </li>
      ))}
    </ListCard>
  );
}

function Guardrails({ ins, f }: { ins: Insights; f: Formats }) {
  const { t } = useI18n();
  const most = Math.max(0, ...ins.guardrails.map((g) => g.count));
  return (
    <ListCard title={t("Guardrails")} hint={t("Questions refused and answers replaced by the assistants' guardrails.")} empty={t("Nothing was blocked in this period.")} rows={BARS.names.list}>
      {ins.guardrails.map((g) => (
        <li key={g.kind} className={BARS.names.row}>
          <span className="min-w-0 flex-1 basis-40">{GUARDRAIL_LABELS[g.kind] ? t(GUARDRAIL_LABELS[g.kind]!) : g.kind}</span>
          <Bar share={barShare(g.count, most)} className={BARS.names.bar} />
          <Badge variant="neutral" className="shrink-0">
            {f.num(g.count)}×
          </Badge>
        </li>
      ))}
    </ListCard>
  );
}
