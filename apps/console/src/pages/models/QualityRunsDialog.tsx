/**
 * After a change of models, when another model now answers some assistants first: their quality tests, to run again
 * and compare with the last results (views/evals.js offerQualityRuns). Nothing runs without a click; each suite on its
 * own, so one that fails says why on its line and the others still start; a started one opens in the Quality tests page.
 */
import * as React from "react";
import { useQuery } from "@tanstack/react-query";
import type { Assistant, EvalSuite } from "@m-ai-a/protocol";
import { Button } from "@m-ai-a/ui/components/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@m-ai-a/ui/components/dialog";
import { Spinner } from "@m-ai-a/ui/components/spinner";
import { useI18n } from "@m-ai-a/ui/i18n";
import { PageLink } from "../../links";
import { api, ApiError } from "../../session/api";
import { useQueryKey } from "../../session/session";
import { ErrorNotice } from "../../shell/ErrorNotice";

type State = { kind: "idle" } | { kind: "running" } | { kind: "started" | "already" } | { kind: "failed"; error: unknown };

export function QualityRunsDialog({ assistantIds, onClose, onCloseAutoFocus }: { assistantIds: readonly string[]; onClose: () => void; onCloseAutoFocus: (e: Event) => void }) {
  const { t } = useI18n();
  const key = useQueryKey();
  const suites = useQuery({
    queryKey: key("evals"),
    queryFn: ({ signal }) => api<{ items: EvalSuite[] }>("/v1/admin/evals", { signal }).then((r) => r.items),
    staleTime: 0,
  });
  const assistants = useQuery({ queryKey: key("assistants"), queryFn: ({ signal }) => api<Assistant[]>("/v1/admin/assistants", { signal }) });
  const wanted = new Set(assistantIds);
  const list = (suites.data ?? []).filter((s) => wanted.has(s.assistantId) && s.caseCount > 0);
  const names = new Map((assistants.data ?? []).map((a) => [a.id, a.name]));
  const [states, setStates] = React.useState<Record<string, State>>({});
  const [all, setAll] = React.useState(false);

  // No suite with cases for these assistants: nothing to offer.
  React.useEffect(() => {
    if (suites.isSuccess && list.length === 0) onClose();
  }, [suites.isSuccess, list.length]);

  /** The suite whose button had the keyboard: its link takes it once the button is gone. */
  const focusLink = React.useRef<string | null>(null);
  const list_ = React.useRef<HTMLUListElement>(null);
  React.useEffect(() => {
    const id = focusLink.current;
    const link = id ? list_.current?.querySelector<HTMLElement>(`[data-suite="${CSS.escape(id)}"]`) : null;
    if (link) {
      focusLink.current = null;
      link.focus();
    }
  }, [states]);

  const start = async (s: EvalSuite) => {
    if (document.activeElement?.closest(`[data-suite-row="${CSS.escape(s.id)}"]`)) focusLink.current = s.id;
    setStates((x) => ({ ...x, [s.id]: { kind: "running" } }));
    try {
      await api(`/v1/admin/evals/${s.id}/runs`, { method: "POST", body: {} });
      setStates((x) => ({ ...x, [s.id]: { kind: "started" } }));
    } catch (error) {
      // A suite already running (started elsewhere meanwhile) needs no other run: its run is the one to open.
      const already = error instanceof ApiError && error.status === 409 && error.reason === "already_running";
      setStates((x) => ({ ...x, [s.id]: already ? { kind: "already" } : { kind: "failed", error } }));
    }
  };
  const runAll = async () => {
    setAll(true);
    try {
      for (const s of list) {
        const k = states[s.id]?.kind;
        if (k === "started" || k === "already") continue;
        await start(s);
      }
    } finally {
      setAll(false);
      // «Run all» turns off once nothing is left: the first run started takes the keyboard.
      setStates((x) => {
        const done = list.every((s) => ["started", "already"].includes(x[s.id]?.kind ?? "idle"));
        if (done && document.activeElement?.matches(":disabled, body")) focusLink.current = list[0]?.id ?? null;
        return { ...x };
      });
    }
  };
  const left = list.filter((s) => !["started", "already"].includes(states[s.id]?.kind ?? "idle"));

  if (!suites.isSuccess || list.length === 0) return null;
  return (
    <Dialog open onOpenChange={(o) => o || onClose()}>
      <DialogContent onCloseAutoFocus={onCloseAutoFocus} className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{t("Run the quality tests again?")}</DialogTitle>
          <DialogDescription>
            {t("The model that answers these assistants changed, so their answers may change too. Run their quality tests to compare with the last results.")}
          </DialogDescription>
        </DialogHeader>
        <p className="text-sm text-muted-foreground">{t("Each run uses model tokens: nothing starts until you click.")}</p>
        <ul ref={list_} className="flex flex-col divide-y rounded-lg border">
          {list.map((s) => {
            const st = states[s.id] ?? { kind: "idle" };
            return (
              <li key={s.id} data-suite-row={s.id} className="flex flex-col gap-2 p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="min-w-0 break-words" dir="auto">
                    <span className="font-medium text-heading">{s.name}</span>
                    {names.get(s.assistantId) ? <span className="text-muted-foreground"> · {names.get(s.assistantId)}</span> : null}
                  </span>
                  {st.kind === "started" || st.kind === "already" ? (
                    <PageLink pageId="evals" open={s.id} data-suite={s.id} className="text-sm font-medium text-primary underline underline-offset-4">
                      {st.kind === "started" ? t("Started: open") : t("Already running: open")}
                    </PageLink>
                  ) : (
                    <Button variant="outline" size="sm" className="pointer-coarse:min-h-(--target-touch)" disabled={st.kind === "running" || all} onClick={() => void start(s)}>
                      {st.kind === "running" ? <Spinner aria-hidden="true" /> : null}
                      {t("Run")}
                    </Button>
                  )}
                </div>
                <div aria-live="polite" className="empty:hidden">
                  {st.kind === "failed" ? <ErrorNotice error={st.error} /> : null}
                </div>
              </li>
            );
          })}
        </ul>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {t("Not now")}
          </Button>
          <Button disabled={all || left.length === 0} onClick={() => void runAll()}>
            {all ? <Spinner aria-hidden="true" /> : null}
            {t("Run all")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
