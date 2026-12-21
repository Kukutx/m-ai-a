/**
 * One test set (views/evals.js evalDetail): run it, read what its last run found and what to change, its questions,
 * its runs side by side. Every change happens in a dialog; what is lost asks first.
 */
import * as React from "react";
import { Link } from "@tanstack/react-router";
import type { EvalCase, EvalRun } from "@m-ai-a/protocol";
import { Button } from "@m-ai-a/ui/components/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@m-ai-a/ui/components/dropdown-menu";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyTitle } from "@m-ai-a/ui/components/empty";
import { Skeleton } from "@m-ai-a/ui/components/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@m-ai-a/ui/components/tabs";
import { useI18n } from "@m-ai-a/ui/i18n";
import { ChevronLeft, Ellipsis } from "lucide-react";
import { formats } from "../../format";
import { api, ApiError } from "../../session/api";
import { useSession } from "../../session/session";
import { LoadError } from "../../shell/ErrorNotice";
import { PageHeading } from "../../shell/PageHeading";
import { VerifyAnswerDialog } from "../knowledge/answers/VerifyAnswerDialog";
import { setSearch, useGoTo } from "./address";
import { CaseDialog } from "./CaseDialog";
import { useAssistants, useCases, useForget, useRefresh, useRun, useRuns, useSuite } from "./data";
import { exportCases, fileName, isActive, runState, shortened } from "./evalWords";
import { ImportDialog } from "./ImportDialog";
import { ConfirmDialog, useReturnFocus } from "./parts";
import { QuestionsPanel } from "./QuestionsPanel";
import { answerToCorrect, ResultsPanel, type ResultActions } from "./ResultsPanel";
import { RunCard } from "./RunCard";
import { RunsPanel } from "./RunsPanel";
import { SetDialog } from "./SetDialog";

type Tab = "results" | "questions" | "runs";

type Open =
  | { kind: "edit" }
  | { kind: "delete" }
  | { kind: "case"; existing: EvalCase | null }
  | { kind: "deleteCase"; existing: EvalCase }
  | { kind: "import" }
  | { kind: "stop"; run: EvalRun }
  | { kind: "correct"; question: string; answer: string; assistantId: string };

const at = (id: string) => encodeURIComponent(id);

export function SetView({ id, say }: { id: string; say: (text: string) => void }) {
  const { t, lang } = useI18n();
  const f = formats(lang);
  const { can } = useSession();
  const write = can("config:write");
  const corrects = can("knowledge:write");
  const go = useGoTo();
  const refresh = useRefresh();
  const forget = useForget();
  const focus = useReturnFocus();
  const suite = useSuite(id);
  const cases = useCases(id);
  const runs = useRuns(id);
  const assistants = useAssistants();
  const [open, setOpen] = React.useState<Open | null>(null);
  const [tab, setTab] = React.useState<Tab | null>(null);
  const [picked, setPicked] = React.useState<string | null>(null);
  const runBox = React.useRef<HTMLDivElement>(null);
  const tabs = React.useRef<HTMLDivElement>(null);

  const names = React.useMemo(() => new Map((assistants.data ?? []).map((a) => [a.id, a.name])), [assistants.data]);
  const assistantName = React.useCallback((aid: string) => names.get(aid) ?? t("Deleted assistant"), [names, t]);
  const runList = runs.data ?? [];
  const caseList = cases.data ?? [];
  const caseMap = React.useMemo(() => new Map((cases.data ?? []).map((c) => [c.id, c])), [cases.data]);
  // The run under way: from the runs once read, else from the set (its last run).
  const active = runs.data ? (runs.data.find(isActive) ?? null) : isActive(suite.data?.lastRun) ? (suite.data?.lastRun ?? null) : null;
  const shown = runList.find((r) => r.id === picked) ?? runList[0] ?? null;
  const detail = useRun(id, shown?.id ?? null);
  // Each question's result in the last finished run, for its line in the questions.
  const lastDone = runList.find((r) => !isActive(r)) ?? null;
  const lastDetail = useRun(id, lastDone?.id ?? null);
  const lastResults = React.useMemo(() => (lastDone && lastDetail.data ? new Map(lastDetail.data.results.map((r) => [r.caseId, r])) : null), [lastDone, lastDetail.data]);

  // When a run ends, the set and its results are read again, and the end is said.
  const activeId = active?.id ?? null;
  const was = React.useRef(activeId);
  React.useEffect(() => {
    const before = was.current;
    was.current = activeId;
    if (!before || activeId) return;
    void refresh(id);
    const ended = runList.find((r) => r.id === before);
    if (ended) say(`${t("The run is over.")} ${runState({ t, lang }, f, ended).text}`);
    // Only when a run ends.
  }, [activeId]);

  const close = () => setOpen(null);
  const show = (o: Open, from?: HTMLElement | null) => {
    focus.from(from);
    setOpen(o);
  };
  // After Stop: the button the run card shows now (Run once the run has ended).
  const backToRun = (e: Event) => {
    e.preventDefault();
    const el = runBox.current?.querySelector<HTMLElement>("button:not([disabled])");
    (el ?? document.querySelector<HTMLElement>("main h1"))?.focus();
  };

  const exportQuestions = () => {
    if (!suite.data) return;
    const name = fileName(suite.data.name, "json");
    const url = URL.createObjectURL(new Blob([`${JSON.stringify(exportCases(caseList), null, 2)}\n`], { type: "application/json;charset=utf-8" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = name;
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
    say(t("The questions were saved as {0}.", name));
  };

  if (suite.isError && !suite.data) {
    const gone = suite.error instanceof ApiError && suite.error.status === 404;
    return (
      <>
        <BackLink />
        <PageHeading title={t("Quality tests")} />
        {gone ? (
          <Empty variant="outline">
            <EmptyHeader>
              <EmptyTitle>{t("This test set no longer exists")}</EmptyTitle>
              <EmptyDescription>{t("It was deleted, perhaps from another tab or by someone else.")}</EmptyDescription>
            </EmptyHeader>
            <EmptyContent>
              <Button variant="outline" onClick={() => go(null, { replace: true })}>
                {t("All test sets")}
              </Button>
            </EmptyContent>
          </Empty>
        ) : (
          <LoadError title={t("The test set could not be loaded")} error={suite.error} retry={() => void suite.refetch()} />
        )}
      </>
    );
  }

  const s = suite.data;
  const ready = s && cases.data && runs.data && assistants.data;
  const failed = [cases, runs, assistants].find((q) => q.isError && !q.data);
  const chosen: Tab = tab ?? (runList.length ? "results" : "questions");
  /** Another tab, from a button inside one (a run's results): the focus goes to the tab shown, in view. */
  const switchTo = (next: Tab) => {
    setTab(next);
    requestAnimationFrame(() => {
      tabs.current?.scrollIntoView({ block: "nearest" });
      tabs.current?.querySelector<HTMLElement>('[role="tab"][data-state="active"]')?.focus({ preventScroll: true });
    });
  };
  const actions: ResultActions = {};
  if (write) actions.editCase = (c, from) => show({ kind: "case", existing: c }, from);
  if (corrects && shown) actions.correct = (r, expected, from) => show({ kind: "correct", question: r.question, answer: answerToCorrect(r, expected), assistantId: shown.assistantId }, from);

  const menu = s ? (
    <>
      {write ? (
        <Button variant="outline" onClick={(e) => show({ kind: "edit" }, e.currentTarget)}>
          {t("Edit")}
        </Button>
      ) : null}
      <MoreActions
        name={s.name}
        write={write}
        canExport={caseList.length > 0}
        onExport={exportQuestions}
        onDelete={(from) => show({ kind: "delete" }, from)}
      />
    </>
  ) : undefined;

  return (
    <>
      <BackLink />
      <PageHeading title={s?.name ?? t("Test set")} description={s?.description || undefined} actions={menu} />
      {failed ? (
        <LoadError title={t("The test set could not be loaded")} error={failed.error} retry={() => void failed.refetch()} />
      ) : !ready ? (
        <div className="flex flex-col gap-4" role="status" aria-label={t("Loading")}>
          <Skeleton className="h-36 w-full" />
          <Skeleton className="h-10 w-80" />
          <Skeleton className="h-64 w-full" />
        </div>
      ) : (
        <div className="flex flex-col gap-6">
          <div ref={runBox}>
            <RunCard
              suite={s}
              cases={caseList}
              active={active}
              assistants={assistants.data}
              write={write}
              onStarted={async (run) => {
                setPicked(null);
                if (run) {
                  setTab("results");
                  say(t("The run has started."));
                }
                await refresh(id);
              }}
              onStop={(run, from) => show({ kind: "stop", run }, from)}
            />
          </div>
          <div ref={tabs} className="scroll-mt-4">
          <Tabs value={chosen} onValueChange={(v) => setTab(v as Tab)}>
            <TabsList aria-label={t("Test set")}>
              <TabsTrigger value="results">{t("Results")}</TabsTrigger>
              <TabsTrigger value="questions">{t("Questions ({0})", f.num(caseList.length))}</TabsTrigger>
              <TabsTrigger value="runs">{t("Runs ({0})", f.num(runList.length))}</TabsTrigger>
            </TabsList>
            <TabsContent value="results">
              <ResultsPanel
                runs={runList}
                shown={shown}
                onShow={setPicked}
                detail={detail}
                cases={caseMap}
                assistantName={assistantName}
                actions={actions}
              />
            </TabsContent>
            <TabsContent value="questions">
              <QuestionsPanel
                cases={caseList}
                lastResults={lastResults}
                write={write}
                onAdd={(from) => show({ kind: "case", existing: null }, from)}
                onImport={(from) => show({ kind: "import" }, from)}
                onEdit={(c, from) => show({ kind: "case", existing: c }, from)}
                onDelete={(c, from) => show({ kind: "deleteCase", existing: c }, from)}
              />
            </TabsContent>
            <TabsContent value="runs">
              <RunsPanel
                suiteId={id}
                runs={runList}
                assistantName={assistantName}
                onShow={(runId) => {
                  setPicked(runId);
                  switchTo("results");
                }}
              />
            </TabsContent>
          </Tabs>
          </div>
        </div>
      )}

      {open?.kind === "edit" && s && assistants.data ? (
        <SetDialog
          suite={s}
          assistants={assistants.data}
          onSaved={async () => {
            await refresh(id);
            say(t("Test set saved."));
          }}
          onClose={close}
          onCloseAutoFocus={focus.back}
        />
      ) : null}
      {open?.kind === "delete" && s ? (
        <ConfirmDialog
          title={t("Delete the test set “{0}”?", shortened(s.name, 60))}
          consequence={t("Its questions and all its runs are deleted too.")}
          action={t("Delete")}
          run={async () => {
            await api(`/v1/admin/evals/${at(id)}`, { method: "DELETE" });
            forget(id);
            say(t("Test set “{0}” deleted.", shortened(s.name, 60)));
            go(null, { replace: true });
          }}
          onClose={close}
          onCloseAutoFocus={(e) => e.preventDefault()}
        />
      ) : null}
      {open?.kind === "case" ? (
        <CaseDialog
          suiteId={id}
          existing={open.existing}
          onSaved={async () => {
            await refresh(id);
            say(open.existing ? t("Question saved.") : t("Question added."));
          }}
          onClose={close}
          onCloseAutoFocus={focus.back}
        />
      ) : null}
      {open?.kind === "deleteCase" ? (
        <ConfirmDialog
          title={t("Delete this question?")}
          consequence={t("“{0}” is no longer asked in the next runs.", shortened(open.existing.question, 80))}
          action={t("Delete")}
          run={async () => {
            await api(`/v1/admin/evals/${at(id)}/cases/${at(open.existing.id)}`, { method: "DELETE" });
            await refresh(id);
            say(t("Question deleted."));
          }}
          onClose={close}
          onCloseAutoFocus={focus.back}
        />
      ) : null}
      {open?.kind === "import" ? (
        <ImportDialog
          suiteId={id}
          existing={caseList.map((c) => c.question)}
          onImported={async (count) => {
            await refresh(id);
            setTab("questions");
            say(count === 1 ? t("1 question imported.") : t("{0} questions imported.", f.num(count)));
          }}
          onClose={close}
          onCloseAutoFocus={focus.back}
        />
      ) : null}
      {open?.kind === "stop" ? (
        <ConfirmDialog
          title={t("Stop this run?")}
          consequence={t("The questions answered so far keep their results.")}
          action={t("Stop")}
          run={async () => {
            await api(`/v1/admin/eval-runs/${at(open.run.id)}/cancel`, { method: "POST" });
            await refresh(id);
            say(t("The run was stopped."));
          }}
          onClose={close}
          onCloseAutoFocus={backToRun}
        />
      ) : null}
      {open?.kind === "correct" ? (
        <VerifyAnswerDialog
          question={open.question}
          answer={open.answer}
          assistantId={open.assistantId}
          onSaved={() => say(t("The answer was saved in Knowledge: run the tests again to check it."))}
          onClose={close}
          onCloseAutoFocus={focus.back}
        />
      ) : null}
    </>
  );
}

/** Back to the list of test sets, above the title. */
function BackLink() {
  const { t } = useI18n();
  return (
    <Link
      to="/$pageId"
      params={{ pageId: "evals" }}
      search={setSearch(null)}
      className="mb-2 inline-flex items-center gap-1 rounded-sm text-sm font-medium text-primary underline-offset-4 outline-none hover:underline focus-visible:ring-(length:--focus-halo) focus-visible:ring-ring/50 pointer-coarse:min-h-(--target-touch)"
    >
      <ChevronLeft aria-hidden="true" className="size-4" />
      {t("All test sets")}
    </Link>
  );
}

/** The set's other actions: export its questions (anyone who reads it), delete it. */
function MoreActions({ name, write, canExport, onExport, onDelete }: { name: string; write: boolean; canExport: boolean; onExport: () => void; onDelete: (from: HTMLElement | null) => void }) {
  const { t } = useI18n();
  const trigger = React.useRef<HTMLButtonElement>(null);
  if (!write)
    return canExport ? (
      <Button variant="outline" onClick={onExport}>
        {t("Export the questions")}
      </Button>
    ) : null;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button ref={trigger} variant="outline" size="icon" aria-label={t("More actions for {0}", name)}>
          <Ellipsis aria-hidden="true" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem disabled={!canExport} onSelect={onExport}>
          {t("Export the questions")}
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem variant="destructive" onSelect={() => onDelete(trigger.current)}>
          {t("Delete the test set")}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
