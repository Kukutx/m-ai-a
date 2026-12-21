/**
 * After a change that affects how some assistants answer (their model, their instructions): their test sets, to run
 * again with a click each (views/evals.js offerQualityRuns). Runs use model tokens, so nothing starts on its own.
 * For the Assistants and AI models pages: open it after the change is saved; it closes by itself when those
 * assistants have no test set with questions.
 */
import * as React from "react";
import { Link } from "@tanstack/react-router";
import type { EvalRun, EvalSuite } from "@m-ai-a/protocol";
import { Button } from "@m-ai-a/ui/components/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@m-ai-a/ui/components/dialog";
import { Spinner } from "@m-ai-a/ui/components/spinner";
import { useI18n } from "@m-ai-a/ui/i18n";
import { api, ApiError } from "../../session/api";
import { ErrorNotice } from "../../shell/ErrorNotice";
import { useTestSets } from "../../testSets";
import { actionName } from "../../words";
import { setSearch } from "./address";
import { useAssistants, useRefresh } from "./data";

type State = { kind: "idle" } | { kind: "busy" } | { kind: "started" } | { kind: "running" } | { kind: "failed"; error: unknown };

export function RerunDialog({ assistantIds, intro, onClose, onCloseAutoFocus }: { assistantIds: readonly string[]; intro: string; onClose: () => void; onCloseAutoFocus?: (e: Event) => void }) {
  const { t } = useI18n();
  const sets = useTestSets();
  const assistants = useAssistants();
  const refresh = useRefresh();
  const [states, setStates] = React.useState<Record<string, State>>({});
  const [all, setAll] = React.useState(false);
  const wanted = React.useMemo(() => new Set(assistantIds), [assistantIds]);
  const list = React.useMemo(() => (sets.data ?? []).filter((s) => wanted.has(s.assistantId) && s.caseCount > 0), [sets.data, wanted]);
  const names = new Map((assistants.data ?? []).map((a) => [a.id, a.name]));
  const links = React.useRef(new Map<string, HTMLAnchorElement | null>());
  const allButton = React.useRef<HTMLButtonElement>(null);
  const nothing = sets.isSuccess && !list.length;
  const failedToLoad = sets.isError;

  React.useEffect(() => {
    if (nothing) onClose();
  }, [nothing, onClose]);

  const start = async (s: EvalSuite): Promise<void> => {
    setStates((x) => ({ ...x, [s.id]: { kind: "busy" } }));
    try {
      await api<EvalRun>(`/v1/admin/evals/${encodeURIComponent(s.id)}/runs`, { method: "POST", body: {} });
      setStates((x) => ({ ...x, [s.id]: { kind: "started" } }));
    } catch (err) {
      const running = err instanceof ApiError && err.status === 409 && err.reason === "already_running";
      setStates((x) => ({ ...x, [s.id]: running ? { kind: "running" } : { kind: "failed", error: err } }));
    }
  };
  const done = (id: string) => ["started", "running"].includes(states[id]?.kind ?? "");
  const runOne = async (s: EvalSuite, button: HTMLButtonElement) => {
    const focused = document.activeElement === button;
    await start(s);
    void refresh(s.id);
    // The link takes the button's place, and its focus.
    if (focused) requestAnimationFrame(() => links.current.get(s.id)?.focus());
  };
  const runAll = async () => {
    setAll(true);
    // Each set on its own: one that fails says why on its line, the others still start.
    for (const s of list) if (!done(s.id)) await start(s);
    setAll(false);
    void refresh();
    // Nothing left to run turns the button off: its focus goes to the first set's link.
    requestAnimationFrame(() => {
      if (allButton.current?.disabled && (document.activeElement === allButton.current || document.activeElement === document.body)) links.current.get(list[0]!.id)?.focus();
    });
  };
  const left = list.filter((s) => !done(s.id)).length;

  if (nothing) return null;
  return (
    <Dialog open={failedToLoad || list.length > 0} onOpenChange={(o) => o || onClose()}>
      <DialogContent onCloseAutoFocus={onCloseAutoFocus} className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{t("Run the quality tests again?")}</DialogTitle>
          <DialogDescription>{intro}</DialogDescription>
        </DialogHeader>
        {failedToLoad ? <ErrorNotice title={t("The test sets could not be loaded")} error={sets.error} retry={() => void sets.refetch()} /> : null}
        <p className="text-sm text-muted-foreground">{t("Each run uses model tokens: nothing starts until you click.")}</p>
        <ul className="flex flex-col divide-y rounded-lg border">
          {list.map((s) => {
            const state = states[s.id] ?? { kind: "idle" };
            return (
              <li key={s.id} className="flex flex-col gap-2 p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="min-w-0 break-words" dir="auto">
                    <span className="font-medium text-heading">{s.name}</span>
                    {names.get(s.assistantId) ? <span className="text-muted-foreground"> · {names.get(s.assistantId)}</span> : null}
                  </span>
                  {state.kind === "started" || state.kind === "running" ? (
                    <Link
                      ref={(el) => void links.current.set(s.id, el)}
                      to="/$pageId"
                      params={{ pageId: "evals" }}
                      search={setSearch(s.id)}
                      onClick={onClose}
                      className="inline-flex items-center rounded-sm text-sm font-medium text-primary underline underline-offset-4 outline-none focus-visible:ring-(length:--focus-halo) focus-visible:ring-ring/50 pointer-coarse:min-h-(--target-touch)"
                    >
                      {state.kind === "started" ? t("Started: open") : t("Already running: open")}
                    </Link>
                  ) : (
                    <Button variant="outline" size="sm" disabled={state.kind === "busy" || all} aria-label={actionName(t("Run"), s.name)} onClick={(e) => void runOne(s, e.currentTarget)}>
                      {state.kind === "busy" ? <Spinner aria-hidden="true" /> : null}
                      {t("Run")}
                    </Button>
                  )}
                </div>
                <div aria-live="polite" className="empty:hidden">
                  {state.kind === "failed" ? <ErrorNotice error={state.error} /> : null}
                </div>
              </li>
            );
          })}
        </ul>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {t("Close")}
          </Button>
          <Button ref={allButton} disabled={all || left === 0} onClick={() => void runAll()}>
            {all ? <Spinner aria-hidden="true" /> : null}
            {t("Run all")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
