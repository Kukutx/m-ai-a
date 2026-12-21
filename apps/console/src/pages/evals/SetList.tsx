/**
 * The test sets (views/evals.js evals): a card each, with the assistant it tests, its questions and how its last run
 * went in words, so a set that needs work stands out. Search once the list is long; a new set opens at once.
 */
import * as React from "react";
import { Link } from "@tanstack/react-router";
import type { EvalSuite } from "@m-ai-a/protocol";
import { Button } from "@m-ai-a/ui/components/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@m-ai-a/ui/components/card";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@m-ai-a/ui/components/empty";
import { Input } from "@m-ai-a/ui/components/input";
import { InputGroup } from "@m-ai-a/ui/components/input-group";
import { Skeleton } from "@m-ai-a/ui/components/skeleton";
import { useI18n } from "@m-ai-a/ui/i18n";
import { FlaskConical, Plus, Search } from "lucide-react";
import { formats } from "../../format";
import { PageLink } from "../../links";
import { useSession } from "../../session/session";
import { LoadError } from "../../shell/ErrorNotice";
import { PageHeading } from "../../shell/PageHeading";
import { useTiles } from "../../shell/TileGrid";
import { useTestSets } from "../../testSets";
import { dateTime } from "../../words";
import { setSearch, useGoTo } from "./address";
import { useAssistants, useRefresh } from "./data";
import { runState } from "./evalWords";
import { StateBadge, useReturnFocus } from "./parts";
import { SetDialog } from "./SetDialog";

/** From this many test sets the list has a search box. */
const SEARCH_FROM = 7;

export function SetList() {
  const { t, lang } = useI18n();
  const { can } = useSession();
  const write = can("config:write");
  const sets = useTestSets();
  const assistants = useAssistants();
  const refresh = useRefresh();
  const go = useGoTo();
  const focus = useReturnFocus();
  const [creating, setCreating] = React.useState(false);
  const [query, setQuery] = React.useState("");
  const names = React.useMemo(() => new Map((assistants.data ?? []).map((a) => [a.id, a.name])), [assistants.data]);
  const list = sets.data ?? [];
  const q = query.trim().toLocaleLowerCase(lang);
  const shown = q ? list.filter((s) => [s.name, s.description, names.get(s.assistantId) ?? ""].some((x) => x.toLocaleLowerCase(lang).includes(q))) : list;
  const canCreate = write && Boolean(assistants.data?.length);
  const newButton = (
    <Button
      onClick={(e) => {
        focus.from(e.currentTarget);
        setCreating(true);
      }}
    >
      <Plus aria-hidden="true" />
      {t("New test set")}
    </Button>
  );

  return (
    <>
      <PageHeading title={t("Quality tests")} description={t("Questions with the answer you expect: run them after each change, to see that the assistant still answers well.")} actions={canCreate && list.length ? newButton : undefined} />
      {sets.isPending ? (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3" role="status" aria-label={t("Loading")}>
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} className="h-44 w-full" />
          ))}
        </div>
      ) : sets.isError ? (
        <LoadError title={t("The test sets could not be loaded")} error={sets.error} retry={() => void sets.refetch()} />
      ) : list.length === 0 ? (
        <Empty variant="outline">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <FlaskConical aria-hidden="true" />
            </EmptyMedia>
            <EmptyTitle>{t("No test sets yet")}</EmptyTitle>
            <EmptyDescription>
              {t("Start with 10 to 20 questions people really ask, each with the words its answer must contain.")}{" "}
              <PageLink pageId="insights" className="font-medium text-primary underline underline-offset-4">
                {t("Insights lists the questions asked most")}
              </PageLink>
            </EmptyDescription>
          </EmptyHeader>
          {canCreate ? <EmptyContent>{newButton}</EmptyContent> : null}
          {write && assistants.data && !assistants.data.length ? <EmptyContent>{t("Create an assistant first: a test set tests one.")}</EmptyContent> : null}
        </Empty>
      ) : (
        <div className="flex flex-col gap-4">
          {list.length >= SEARCH_FROM ? (
            <InputGroup icon={<Search />} className="w-full sm:w-80">
              <Input type="search" value={query} aria-label={t("Search the test sets")} placeholder={t("Name or assistant")} maxLength={200} onChange={(e) => setQuery(e.target.value)} />
            </InputGroup>
          ) : null}
          {q ? (
            <p role="status" className="text-sm text-muted-foreground">
              {shown.length === 1 ? t("1 test set found.") : t("{0} test sets found.", formats(lang).num(shown.length))}
            </p>
          ) : null}
          <SetGrid aria-label={t("Test sets")}>
            {shown.map((s) => (
              <li key={s.id}>
                <SetCard suite={s} assistant={names.get(s.assistantId) ?? null} />
              </li>
            ))}
          </SetGrid>
        </div>
      )}
      {creating && assistants.data ? (
        <SetDialog
          suite={null}
          assistants={assistants.data}
          onClose={() => setCreating(false)}
          onCloseAutoFocus={focus.back}
          onSaved={async (saved) => {
            await refresh();
            setCreating(false);
            go(saved.id);
          }}
        />
      ) : null}
    </>
  );
}

/** The test sets in even rows that never end in an empty cell (shell/TileGrid's rule), each card at least 20rem wide. */
function SetGrid({ children, ...props }: React.HTMLAttributes<HTMLUListElement>) {
  const ref = React.useRef<HTMLUListElement>(null);
  useTiles(ref, 1, 20);
  return (
    <ul ref={ref} className="tile-grid" {...props}>
      {children}
    </ul>
  );
}

/** One test set: its name opens it; under it, the assistant, the questions and how its last run went. */
function SetCard({ suite: s, assistant }: { suite: EvalSuite; assistant: string | null }) {
  const { t, lang } = useI18n();
  const f = formats(lang);
  const last = s.lastRun;
  const state = last ? runState({ t, lang }, f, last) : null;
  const toFix = last?.status === "completed" ? last.total - last.passed : 0;
  return (
    <Card className="h-full">
      <CardHeader>
        <CardTitle>
          <h2 dir="auto" className="break-words">
            <Link to="/$pageId" params={{ pageId: "evals" }} search={setSearch(s.id)} className="underline-offset-4 hover:underline">
              {s.name}
            </Link>
          </h2>
        </CardTitle>
        {s.description ? (
          <CardDescription>
            <span dir="auto" className="line-clamp-2">
              {s.description}
            </span>
          </CardDescription>
        ) : null}
      </CardHeader>
      <CardContent>
        <dl className="grid gap-2 text-sm">
          <div className="flex flex-wrap justify-between gap-x-4">
            <dt className="text-muted-foreground">{t("Assistant")}</dt>
            <dd dir="auto" className="text-right break-words">
              {assistant ?? t("Deleted assistant")}
            </dd>
          </div>
          <div className="flex flex-wrap justify-between gap-x-4">
            <dt className="text-muted-foreground">{t("Questions")}</dt>
            <dd className="tabular-nums">{f.num(s.caseCount)}</dd>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
            <dt className="text-muted-foreground">{t("Last run")}</dt>
            <dd className="flex flex-wrap items-center justify-end gap-2">
              {state ? <StateBadge tone={state.tone}>{state.text}</StateBadge> : <span>{t("Never run")}</span>}
              {last ? <span className="text-muted-foreground">{dateTime(lang, last.createdAt)}</span> : null}
            </dd>
          </div>
        </dl>
        {toFix > 0 ? <p className="mt-3 text-sm font-medium text-warning">{toFix === 1 ? t("1 question to look at") : t("{0} questions to look at", f.num(toFix))}</p> : null}
      </CardContent>
    </Card>
  );
}
