/**
 * A test set's questions (views/evals.js, the questions card): each with what its answer is checked for, in words,
 * and how it did in the last run; add one, import many, change or delete one. Search once the list is long.
 */
import * as React from "react";
import type { EvalCase, EvalResult } from "@m-ai-a/protocol";
import { Badge } from "@m-ai-a/ui/components/badge";
import { Button } from "@m-ai-a/ui/components/button";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyTitle } from "@m-ai-a/ui/components/empty";
import { Input } from "@m-ai-a/ui/components/input";
import { InputGroup } from "@m-ai-a/ui/components/input-group";
import { useI18n } from "@m-ai-a/ui/i18n";
import { FileUp, Plus, Search } from "lucide-react";
import { formats } from "../../format";
import { PageLink } from "../../links";
import { actionName } from "../../words";
import { caseMatches, OUTCOMES, quotedList, shortened } from "./evalWords";
import { StateBadge } from "./parts";

/** Questions shown at first, and added by each «Show more». */
const PAGE = 50;
/** From this many questions the list has a search box. */
const SEARCH_FROM = 9;

export function QuestionsPanel({
  cases,
  lastResults,
  write,
  onAdd,
  onImport,
  onEdit,
  onDelete,
}: {
  cases: readonly EvalCase[];
  /** Each question's result in the latest run, by its id; null when there is no run yet. */
  lastResults: ReadonlyMap<string, EvalResult> | null;
  write: boolean;
  onAdd: (from: HTMLElement) => void;
  onImport: (from: HTMLElement) => void;
  onEdit: (c: EvalCase, from: HTMLElement) => void;
  onDelete: (c: EvalCase, from: HTMLElement) => void;
}) {
  const { t, lang } = useI18n();
  const f = formats(lang);
  const [query, setQuery] = React.useState("");
  const [limit, setLimit] = React.useState(PAGE);
  const listed = cases.filter((c) => caseMatches(c, query, lang));

  if (!cases.length)
    return (
      <Empty variant="outline">
        <EmptyHeader>
          <EmptyTitle>{t("No questions yet")}</EmptyTitle>
          <EmptyDescription>
            {t("Add the questions people ask, each with what its answer must say.")}{" "}
            <PageLink pageId="insights" className="font-medium text-primary underline underline-offset-4">
              {t("Insights lists the questions asked most")}
            </PageLink>
          </EmptyDescription>
        </EmptyHeader>
        {write ? (
          <EmptyContent>
            <div className="flex flex-wrap justify-center gap-2">
              <Button onClick={(e) => onAdd(e.currentTarget)}>
                <Plus aria-hidden="true" />
                {t("Add a question")}
              </Button>
              <Button variant="outline" onClick={(e) => onImport(e.currentTarget)}>
                <FileUp aria-hidden="true" />
                {t("Import questions")}
              </Button>
            </div>
          </EmptyContent>
        ) : null}
      </Empty>
    );

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-3 md:flex-row md:flex-wrap md:items-center md:justify-between">
        {cases.length >= SEARCH_FROM ? (
          <InputGroup icon={<Search />} className="w-full md:w-80">
            <Input
              type="search"
              value={query}
              aria-label={t("Search the questions")}
              placeholder={t("Words, expected answer or tag")}
              maxLength={200}
              onChange={(e) => {
                setQuery(e.target.value);
                setLimit(PAGE);
              }}
            />
          </InputGroup>
        ) : (
          <span />
        )}
        {write ? (
          <div className="flex flex-wrap gap-2">
            <Button onClick={(e) => onAdd(e.currentTarget)}>
              <Plus aria-hidden="true" />
              {t("Add a question")}
            </Button>
            <Button variant="outline" onClick={(e) => onImport(e.currentTarget)}>
              <FileUp aria-hidden="true" />
              {t("Import questions")}
            </Button>
          </div>
        ) : null}
      </div>
      {query.trim() ? (
        <p role="status" className="text-sm text-muted-foreground">
          {listed.length === 1 ? t("1 question found.") : t("{0} questions found.", f.num(listed.length))}
        </p>
      ) : null}
      <ul className="flex flex-col divide-y rounded-lg border bg-card text-card-foreground" aria-label={t("Questions")}>
        {listed.slice(0, limit).map((c) => (
          <QuestionRow key={c.id} c={c} result={lastResults ? (lastResults.get(c.id) ?? null) : undefined} write={write} onEdit={onEdit} onDelete={onDelete} />
        ))}
      </ul>
      {listed.length > limit ? (
        <Button variant="outline" className="self-center" onClick={() => setLimit((n) => n + PAGE)}>
          {t("Show more questions")}
        </Button>
      ) : null}
    </div>
  );
}

/** What a question's answer is checked for, as short labels. */
function Expectations({ c }: { c: EvalCase }) {
  const { t, lang } = useI18n();
  const w = { t, lang };
  const items = [
    c.expectedAnswer ? t("Expected answer") : null,
    c.mustInclude.length ? t("Must include: {0}", quotedList(w, c.mustInclude.map((x) => shortened(x, 40)))) : null,
    c.mustNotInclude.length ? t("Must not include: {0}", quotedList(w, c.mustNotInclude.map((x) => shortened(x, 40)))) : null,
    c.expectedSources.length ? t("Must cite: {0}", quotedList(w, c.expectedSources.map((x) => shortened(x, 50)))) : null,
    c.expectedOutcome ? t("Expected: {0}", t(OUTCOMES[c.expectedOutcome])) : null,
    c.history.length ? (c.history.length === 1 ? t("Follow-up of 1 earlier message") : t("Follow-up of {0} earlier messages", c.history.length)) : null,
    c.access.length ? t("Access groups: {0}", c.access.join(", ")) : null,
    ...c.tags.map((tag) => `#${tag}`),
  ].filter((x): x is string => Boolean(x));
  if (!items.length) return <p className="text-sm text-muted-foreground">{t("Only checks that it answers.")}</p>;
  return (
    <ul className="flex flex-wrap gap-1.5" aria-label={t("Checks")}>
      {items.map((x) => (
        <li key={x} className="max-w-full">
          <Badge variant="outline" className="max-w-full">
            <span className="truncate" dir="auto">
              {x}
            </span>
          </Badge>
        </li>
      ))}
    </ul>
  );
}

function QuestionRow({
  c,
  result,
  write,
  onEdit,
  onDelete,
}: {
  c: EvalCase;
  /** Its result in the latest run; null when that run did not ask it; undefined when there is no run. */
  result: EvalResult | null | undefined;
  write: boolean;
  onEdit: (c: EvalCase, from: HTMLElement) => void;
  onDelete: (c: EvalCase, from: HTMLElement) => void;
}) {
  const { t } = useI18n();
  const last =
    result === undefined ? null : result === null ? { tone: "neutral" as const, text: t("Not run yet") } : result.passed ? { tone: "success" as const, text: t("Passed") } : { tone: "attention" as const, text: t("Not passed") };
  return (
    <li className="flex flex-wrap items-start gap-3 p-4">
      <div className="flex min-w-0 grow basis-72 flex-col gap-2">
        <p className="font-medium break-words text-heading" dir="auto">
          {c.question}
        </p>
        <Expectations c={c} />
      </div>
      <div className="ms-auto flex shrink-0 items-center gap-2">
        {last ? <StateBadge tone={last.tone}>{last.text}</StateBadge> : null}
        {write ? (
          <>
            <Button variant="outline" size="sm" aria-label={actionName(t("Edit"), c.question)} onClick={(e) => onEdit(c, e.currentTarget)}>
              {t("Edit")}
            </Button>
            <Button variant="ghost" size="sm" aria-label={actionName(t("Delete"), c.question)} onClick={(e) => onDelete(c, e.currentTarget)}>
              {t("Delete")}
            </Button>
          </>
        ) : null}
      </div>
    </li>
  );
}
