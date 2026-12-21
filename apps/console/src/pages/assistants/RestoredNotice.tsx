/**
 * What a restore did, said on the page once the history closes (C21: the classic page closed without a word): which
 * version is live now, with Undo, which restores the version that was live before as one more new version. Undo is
 * checked against the version the restore made, so a save made since is never written over; while the editor holds
 * changes not saved it says why it waits.
 */
import { useMutation, useQueryClient } from "@tanstack/react-query";
import type { Assistant } from "@m-ai-a/protocol";
import { Alert, AlertDescription, AlertTitle } from "@m-ai-a/ui/components/alert";
import { Button } from "@m-ai-a/ui/components/button";
import { Spinner } from "@m-ai-a/ui/components/spinner";
import { useI18n } from "@m-ai-a/ui/i18n";
import { History } from "lucide-react";
import { useQueryKey } from "../../session/session";
import { changedMeanwhile, ErrorNotice } from "../../shell/ErrorNotice";
import { revisionOf } from "./assistantForm";
import { restoreVersion, type Restored } from "./HistoryDialog";

export function RestoredNotice({
  assistantId,
  restored,
  blocked,
  onUndone,
  onDismiss,
}: {
  assistantId: string;
  restored: Restored;
  /** Why Undo waits (the editor holds changes not saved), or null. */
  blocked: string | null;
  onUndone: (saved: Assistant) => void;
  onDismiss: () => void;
}) {
  const { t } = useI18n();
  const key = useQueryKey();
  const queryClient = useQueryClient();
  const undo = useMutation({
    mutationFn: () => restoreVersion(assistantId, restored.previous, revisionOf(restored.assistant)),
    onSuccess: (saved) => {
      void queryClient.invalidateQueries({ queryKey: key("assistants") });
      void queryClient.invalidateQueries({ queryKey: key("assistant-versions", assistantId) });
      onUndone(saved);
      onDismiss();
    },
  });
  return (
    <Alert variant="info">
      <History aria-hidden="true" />
      <AlertTitle>{t("Version {0} restored", restored.from)}</AlertTitle>
      <AlertDescription>
        <p>{t("It is live now as version {0}: visitors get its answers already.", restored.assistant.version)}</p>
        {blocked ? <p>{blocked}</p> : null}
        {undo.isError ? (
          changedMeanwhile(undo.error) ? (
            <p>{t("Someone saved this assistant after the restore, so it was not undone. Open the history to choose a version.")}</p>
          ) : (
            <ErrorNotice error={undo.error} />
          )
        ) : null}
        <div className="mt-2 flex flex-wrap gap-2">
          <Button type="button" variant="outline" size="sm" disabled={Boolean(blocked) || undo.isPending} onClick={() => undo.mutate()}>
            {undo.isPending ? <Spinner aria-hidden="true" /> : null}
            {t("Undo: make version {0} live again", restored.previous)}
          </Button>
          <Button type="button" variant="ghost" size="sm" onClick={onDismiss}>
            {t("Close")}
          </Button>
        </div>
      </AlertDescription>
    </Alert>
  );
}
