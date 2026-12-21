/**
 * The version history of an assistant (views/assistants.js versionHistory): every save, who made it, its note and what
 * it changed; any version compared with the live one; a version restored as a new one. A restore is checked against
 * the live version the history shows (someone else's save since is never overwritten) and, once made, said on the
 * page with a way to undo it (C21: the classic page closed without a word).
 */
import * as React from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { Assistant, AssistantVersion } from "@m-ai-a/protocol";
import { Alert, AlertDescription } from "@m-ai-a/ui/components/alert";
import { Badge } from "@m-ai-a/ui/components/badge";
import { Button } from "@m-ai-a/ui/components/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@m-ai-a/ui/components/dialog";
import { Skeleton } from "@m-ai-a/ui/components/skeleton";
import { Spinner } from "@m-ai-a/ui/components/spinner";
import { useI18n } from "@m-ai-a/ui/i18n";
import { ArrowLeft, TriangleAlert } from "lucide-react";
import { useInstallation } from "../../languages/installation";
import { api, ApiError } from "../../session/api";
import { useQueryKey } from "../../session/session";
import { changedMeanwhile, ErrorNotice } from "../../shell/ErrorNotice";
import { dateTime } from "../../words";
import { CHANGE_LABELS, noteText } from "./assistantWords";
import { configDiff, type DiffRefs } from "./configDiff";
import { DiffTable } from "./DiffTable";

type Detail = AssistantVersion & { config: Record<string, unknown> };

/** A restore made: the assistant as saved, the version restored and the one that was live before (for Undo). */
export interface Restored {
  assistant: Assistant;
  from: number;
  previous: number;
}

/** POST …/restore, checked against the live version `live`. */
export const restoreVersion = (id: string, version: number, live: number) =>
  api<Assistant>(`/v1/admin/assistants/${id}/versions/${version}/restore`, { method: "POST", body: { revision: live } });

/** A restore refused because the version uses a model type that no longer exists (400 with the aliases there are). */
const modelGone = (err: unknown) => err instanceof ApiError && err.status === 400 && Boolean((err.details as { aliases?: unknown } | undefined)?.aliases);

export function HistoryDialog({
  assistant: a,
  refs,
  canWrite,
  restoreBlocked,
  onClose,
  onRestored,
  onCloseAutoFocus,
}: {
  assistant: Pick<Assistant, "id" | "name">;
  refs: DiffRefs;
  canWrite: boolean;
  /** Why no version can be restored now (the editor holds changes not saved), or null. */
  restoreBlocked?: string | null;
  onClose: () => void;
  onRestored: (r: Restored) => void;
  onCloseAutoFocus?: (e: Event) => void;
}) {
  const { t, lang } = useI18n();
  const key = useQueryKey();
  const queryClient = useQueryClient();
  const installation = useInstallation().data;
  const versions = useQuery({
    queryKey: key("assistant-versions", a.id),
    queryFn: ({ signal }) => api<{ items: AssistantVersion[] }>(`/v1/admin/assistants/${a.id}/versions`, { signal }).then((r) => r.items),
    staleTime: 0,
  });
  const [view, setView] = React.useState<{ kind: "list" } | { kind: "compare" | "restore"; version: number }>({ kind: "list" });
  const items = versions.data ?? [];
  const live = items[0]?.version;
  const first = items.at(-1)?.version;
  const listTop = React.useRef<HTMLHeadingElement>(null);
  const back = () => {
    setView({ kind: "list" });
    requestAnimationFrame(() => listTop.current?.focus());
  };

  const restore = useMutation({
    mutationFn: (version: number) => restoreVersion(a.id, version, live!),
    onSuccess: async (saved, version) => {
      await queryClient.invalidateQueries({ queryKey: key("assistants") });
      void queryClient.invalidateQueries({ queryKey: key("assistant-versions", a.id) });
      onRestored({ assistant: saved, from: version, previous: live! });
      onClose();
    },
  });

  const title = view.kind === "compare" ? t("v{0} compared with live v{1}", view.version, live ?? "") : t("History of {0}", a.name);
  return (
    <Dialog open onOpenChange={(o) => o || restore.isPending || onClose()}>
      <DialogContent onCloseAutoFocus={onCloseAutoFocus} className="sm:max-w-4xl">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>
            {view.kind === "compare"
              ? t("Each setting that differs, with its value in each version.")
              : t("Every save is kept. Compare any version with the live one, check it with a quality test (Quality tests → Run → Version), or restore it as a new version.")}
          </DialogDescription>
        </DialogHeader>
        {versions.isPending ? (
          <div className="flex flex-col gap-2" role="status" aria-label={t("Loading…")}>
            <Skeleton className="h-14 w-full" />
            <Skeleton className="h-14 w-full" />
          </div>
        ) : versions.isError ? (
          <ErrorNotice error={versions.error} retry={() => void versions.refetch()} />
        ) : view.kind === "compare" ? (
          <Compare assistantId={a.id} version={view.version} live={live!} refs={refs} words={{ t, lang, installation }} />
        ) : view.kind === "restore" ? (
          <div className="flex flex-col gap-3">
            <p>{t("Restore v{0} of \"{1}\"? It is saved as a new version and goes live immediately.", view.version, a.name)}</p>
            {restore.isError ? (
              changedMeanwhile(restore.error) ? (
                <Alert variant="warning">
                  <TriangleAlert aria-hidden="true" />
                  <AlertDescription>
                    {t("Someone else saved this assistant after you opened the history, so nothing was restored. Read the history again to see their version, then choose.")}
                  </AlertDescription>
                </Alert>
              ) : modelGone(restore.error) ? (
                <Alert variant="destructive">
                  <TriangleAlert aria-hidden="true" />
                  <AlertDescription>{t("v{0} uses a model type that no longer exists, so it cannot be restored.", view.version)}</AlertDescription>
                </Alert>
              ) : (
                <ErrorNotice error={restore.error} />
              )
            ) : null}
          </div>
        ) : (
          <>
            <h3 ref={listTop} tabIndex={-1} className="sr-only">
              {t("Versions")}
            </h3>
            {restoreBlocked && canWrite ? <p className="text-sm text-muted-foreground">{restoreBlocked}</p> : null}
            <ol className="flex flex-col divide-y rounded-lg border bg-card">
              {items.map((v) => (
                <li key={v.version} className="flex flex-col gap-3 p-3 md:flex-row md:items-start md:justify-between">
                  <div className="flex min-w-0 flex-col gap-1">
                    <span className="flex flex-wrap items-center gap-2">
                      <strong className="font-semibold text-heading">v{v.version}</strong>
                      {v.version === live ? <Badge variant="success">{t("Live")}</Badge> : null}
                      <span className="text-sm text-muted-foreground">
                        {dateTime(lang, v.createdAt)}
                        {v.createdBy ? ` · ${v.createdBy}` : ""}
                      </span>
                    </span>
                    {v.note ? (
                      <span dir="auto" className="text-sm break-words">
                        {noteText(t, v.note)}
                      </span>
                    ) : null}
                    <span className="flex flex-wrap gap-1.5">
                      {v.changes.length ? (
                        v.changes.map((c) => (
                          <Badge key={c} variant="neutral">
                            {CHANGE_LABELS[c] ? t(CHANGE_LABELS[c]!) : c}
                          </Badge>
                        ))
                      ) : (
                        <span className="text-sm text-muted-foreground">{v.version === first ? t("first recorded version") : t("no field changed")}</span>
                      )}
                    </span>
                  </div>
                  {v.version === live ? null : (
                    <div className="flex shrink-0 flex-wrap gap-2">
                      <Button type="button" variant="outline" size="sm" aria-label={t("Compare v{0} with the live version", v.version)} onClick={() => setView({ kind: "compare", version: v.version })}>
                        {t("Compare")}
                      </Button>
                      {canWrite && !restoreBlocked ? (
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          aria-label={t("Restore v{0}", v.version)}
                          onClick={() => {
                            restore.reset();
                            setView({ kind: "restore", version: v.version });
                          }}
                        >
                          {t("Restore")}
                        </Button>
                      ) : null}
                    </div>
                  )}
                </li>
              ))}
            </ol>
          </>
        )}
        <DialogFooter>
          {view.kind === "list" ? (
            <Button type="button" variant="outline" onClick={onClose}>
              {t("Close")}
            </Button>
          ) : (
            <Button type="button" variant="outline" onClick={back} autoFocus={view.kind === "restore"} disabled={restore.isPending}>
              <ArrowLeft aria-hidden="true" />
              {view.kind === "restore" ? t("Cancel") : t("Back to the versions")}
            </Button>
          )}
          {view.kind === "restore" ? (
            changedMeanwhile(restore.error) ? (
              <Button
                type="button"
                onClick={() => {
                  restore.reset();
                  void versions.refetch();
                  back();
                }}
              >
                {t("Read the history again")}
              </Button>
            ) : (
              <Button type="button" disabled={restore.isPending || modelGone(restore.error)} onClick={() => restore.mutate(view.version)}>
                {restore.isPending ? <Spinner aria-hidden="true" /> : null}
                {t("Restore")}
              </Button>
            )
          ) : null}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function Compare({ assistantId, version, live, refs, words }: { assistantId: string; version: number; live: number; refs: DiffRefs; words: Parameters<typeof configDiff>[3] }) {
  const { t } = words;
  const key = useQueryKey();
  const read = (v: number) => ({
    queryKey: key("assistant-version", assistantId, v),
    queryFn: ({ signal }: { signal: AbortSignal }) => api<Detail>(`/v1/admin/assistants/${assistantId}/versions/${v}`, { signal }),
    staleTime: Infinity,
  });
  const old = useQuery(read(version));
  const now = useQuery(read(live));
  if (old.isPending || now.isPending) return <Skeleton className="h-24 w-full" />;
  if (old.isError || now.isError) return <ErrorNotice error={old.error ?? now.error} retry={() => void Promise.all([old.refetch(), now.refetch()])} />;
  const rows = configDiff(old.data.config, now.data.config, refs, words);
  return rows.length ? (
    <DiffTable rows={rows} label={t("Differences")} before={`v${version}`} after={t("v{0} (live)", live)} />
  ) : (
    <p className="text-muted-foreground">{t("Same configuration as the live version.")}</p>
  );
}
