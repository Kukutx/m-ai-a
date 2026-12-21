/**
 * After an assistant is saved (views/assistants.js, after a save): with another model type, an offer to run its
 * quality tests again (views/evals.js offerQualityRuns: nothing starts until a click, each run uses tokens); then what
 * its widgets still need before visitors use the chat, when something blocking is open that was not shown already in
 * this session (lib/readiness.js showReadinessIfOpen).
 */
import * as React from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { EvalSuite, WidgetReadiness } from "@m-ai-a/protocol";
import { Button } from "@m-ai-a/ui/components/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@m-ai-a/ui/components/dialog";
import { Spinner } from "@m-ai-a/ui/components/spinner";
import { useI18n } from "@m-ai-a/ui/i18n";
import { PageLink } from "../../links";
import { ReadinessList } from "../../readiness/ReadinessList";
import { api, ApiError } from "../../session/api";
import { useQueryKey } from "../../session/session";
import { ErrorNotice } from "../../shell/ErrorNotice";
import { withZone } from "../../zone";
import { typeName } from "./assistantWords";

/** The blocking items each widget had open when they were last shown after a save, by person and widget. */
const shownAfterSave = new Map<string, string>();

const blockingOf = (r: WidgetReadiness) =>
  r.items
    .filter((i) => i.state === "todo" && i.severity === "blocking")
    .map((i) => `${i.id}:${i.reason ?? ""}`)
    .sort()
    .join(" ");

export function AfterSave({ assistantId, modelAlias, onDone }: { assistantId: string; modelAlias: string | null; onDone: () => void }) {
  const [step, setStep] = React.useState<"quality" | "readiness">(modelAlias ? "quality" : "readiness");
  return step === "quality" ? (
    <QualityRuns assistantId={assistantId} modelAlias={modelAlias!} onDone={() => setStep("readiness")} />
  ) : (
    <Readiness assistantId={assistantId} onDone={onDone} />
  );
}

type RunState = { kind: "started" | "running" } | { kind: "failed"; error: unknown };

function QualityRuns({ assistantId, modelAlias, onDone }: { assistantId: string; modelAlias: string; onDone: () => void }) {
  const { t } = useI18n();
  const key = useQueryKey();
  const suites = useQuery({
    queryKey: key("evals"),
    // The shape the other pages keep under this key (testSets.ts): the answer as it comes.
    queryFn: ({ signal }) => api<{ items: EvalSuite[] }>("/v1/admin/evals", { signal }),
    select: (r) => r.items,
    staleTime: 0,
  });
  const list = (suites.data ?? []).filter((s) => s.assistantId === assistantId && s.caseCount > 0);
  const [runs, setRuns] = React.useState<Record<string, RunState>>({});
  const [busy, setBusy] = React.useState<string | null>(null);
  // Nothing to offer: on to the readiness of its widgets. A list that cannot load is said first.
  const nothing = suites.isSuccess && !list.length;
  React.useEffect(() => {
    if (nothing) onDone();
  }, [nothing, onDone]);
  if (suites.isPending || nothing) return null;

  // A suite already running (started elsewhere meanwhile) needs no other run: its run is the one to open.
  const start = async (s: EvalSuite) => {
    try {
      await api(`/v1/admin/evals/${s.id}/runs`, { method: "POST", body: {} });
      setRuns((r) => ({ ...r, [s.id]: { kind: "started" } }));
    } catch (error) {
      const running = error instanceof ApiError && error.status === 409 && error.reason === "already_running";
      setRuns((r) => ({ ...r, [s.id]: running ? { kind: "running" } : { kind: "failed", error } }));
    }
  };
  const left = list.filter((s) => !runs[s.id] || runs[s.id]!.kind === "failed");
  const runAll = async () => {
    setBusy("all");
    // Each suite on its own: one that fails says why on its line, and the others still start.
    for (const s of left) await start(s);
    setBusy(null);
  };
  return (
    <Dialog open onOpenChange={(o) => o || busy || onDone()}>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{t("Run the quality tests again?")}</DialogTitle>
          <DialogDescription>
            {t("This assistant now uses the model type {0}, so its answers may change. Run its quality tests to compare with the last results.", typeName(t, modelAlias))}
          </DialogDescription>
        </DialogHeader>
        {suites.isError ? (
          <ErrorNotice error={suites.error} retry={() => void suites.refetch()} />
        ) : (
          <>
            <p className="text-sm text-muted-foreground">{t("Each run uses model tokens: nothing starts until you click.")}</p>
            <ul className="flex flex-col divide-y rounded-lg border">
              {list.map((s) => {
                const r = runs[s.id];
                return (
                  <li key={s.id} className="flex flex-col gap-2 p-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span dir="auto" className="min-w-0 break-words">
                        {s.name}
                      </span>
                      {r && r.kind !== "failed" ? (
                        <PageLink pageId="evals" open={s.id} className="text-sm text-primary underline">
                          {r.kind === "started" ? t("Started: open") : t("Already running: open")}
                        </PageLink>
                      ) : (
                        <Button type="button" variant="outline" size="sm" disabled={busy !== null} aria-label={t("Run {0}", s.name)} onClick={async () => {
                          setBusy(s.id);
                          await start(s);
                          setBusy(null);
                        }}>
                          {busy === s.id ? <Spinner aria-hidden="true" /> : null}
                          {t("Run")}
                        </Button>
                      )}
                    </div>
                    {r?.kind === "failed" ? <ErrorNotice error={r.error} /> : null}
                  </li>
                );
              })}
            </ul>
          </>
        )}
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onDone} disabled={busy !== null}>
            {left.length ? t("Not now") : t("Close")}
          </Button>
          {left.length && !suites.isError ? (
            <Button type="button" disabled={busy !== null} onClick={() => void runAll()}>
              {busy === "all" ? <Spinner aria-hidden="true" /> : null}
              {t("Run all")}
            </Button>
          ) : null}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function Readiness({ assistantId, onDone }: { assistantId: string; onDone: () => void }) {
  const { t } = useI18n();
  const key = useQueryKey();
  const queryClient = useQueryClient();
  const who = String(key().slice(0, 2).join("/"));
  const list = useQuery({
    queryKey: key("readiness", "assistant", assistantId),
    queryFn: ({ signal }) =>
      withZone((tz) => api<{ items: WidgetReadiness[] }>(`/v1/admin/readiness?assistantId=${encodeURIComponent(assistantId)}&tz=${encodeURIComponent(tz)}`, { signal })).then((r) => r.items),
    staleTime: 0,
  });
  // Which widgets to show, decided once when the list arrives: a confirmation made in the dialog keeps it open.
  const [open, setOpen] = React.useState<string[] | null>(null);
  React.useEffect(() => {
    if (!list.isSuccess || open !== null) return;
    const shown = (id: string) => shownAfterSave.get(`${who}/${id}`);
    // A widget found ready: what opens on it next is shown again.
    for (const r of list.data) if (r.ready) shownAfterSave.delete(`${who}/${r.widgetId}`);
    const now = list.data.filter((r) => !r.ready && shown(r.widgetId) !== blockingOf(r));
    for (const r of now) shownAfterSave.set(`${who}/${r.widgetId}`, blockingOf(r));
    setOpen(now.map((r) => r.widgetId));
    if (!now.length) onDone();
  }, [list.isSuccess, list.data, open, who, onDone]);
  // A list that cannot be read says nothing here: the save is done, and Widgets shows the check.
  React.useEffect(() => {
    if (list.isError) onDone();
  }, [list.isError, onDone]);
  const shown = (list.data ?? []).filter((r) => open?.includes(r.widgetId));
  if (!shown.length) return null;
  return (
    <Dialog
      open
      onOpenChange={(o) => {
        if (o) return;
        void queryClient.invalidateQueries({ queryKey: key("readiness") });
        onDone();
      }}
    >
      <DialogContent className="sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>{shown.length > 1 ? t("Readiness check") : t("Readiness of {0}", shown[0]!.widgetName)}</DialogTitle>
          <DialogDescription>{t("Saved. Before visitors use the chat, complete these items. You can come back to this list from Widgets → Embed.")}</DialogDescription>
        </DialogHeader>
        {shown.map((r) => (
          <section key={r.widgetId} className="flex flex-col gap-2">
            {shown.length > 1 ? (
              <h3 dir="auto" className="font-semibold text-heading">
                {r.widgetName}
              </h3>
            ) : null}
            <ReadinessList readiness={r} />
          </section>
        ))}
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onDone}>
            {t("Close")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
