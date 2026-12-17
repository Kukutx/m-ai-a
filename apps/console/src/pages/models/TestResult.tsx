/**
 * A test of a model, in words: while it runs, what it asks; then that it works, with how long it took and the start
 * of the reply, or what went wrong and what to do, with the server's own message folded away. The test of a saved
 * model has its own dialog (the «Test» of each model); the form shows the same result under its button.
 */
import * as React from "react";
import { useMutation } from "@tanstack/react-query";
import type { ModelConnection } from "@m-ai-a/protocol";
import { Alert, AlertDescription } from "@m-ai-a/ui/components/alert";
import { Button } from "@m-ai-a/ui/components/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@m-ai-a/ui/components/dialog";
import { Spinner } from "@m-ai-a/ui/components/spinner";
import { useI18n } from "@m-ai-a/ui/i18n";
import { AlertCircle, CircleCheck } from "lucide-react";
import { api, ApiError } from "../../session/api";
import { ErrorNotice, TechnicalDetails } from "../../shell/ErrorNotice";
import { aboutBedrock, modelProblem, presetOf, testWords, type TestResult } from "./modelWords";

/** While a test runs. */
export function TestRunning() {
  const { t } = useI18n();
  return (
    <p className="flex items-center gap-2 text-sm">
      <Spinner aria-hidden="true" />
      {t("Asking the model for a one-word reply…")}
    </p>
  );
}

/** The outcome of a test, or of a request about a model that the server refused (its code in words when it gives one). */
export function TestOutcome({ result, error, bedrock }: { result?: TestResult | null; error?: unknown; bedrock: boolean }) {
  const { t, lang } = useI18n();
  if (result) {
    const w = testWords({ t, lang }, result, bedrock);
    return (
      <Alert variant={w.ok ? "info" : "destructive"}>
        {w.ok ? <CircleCheck /> : <AlertCircle />}
        <AlertDescription>
          <p>{w.text}</p>
          <TechnicalDetails text={w.technical} />
        </AlertDescription>
      </Alert>
    );
  }
  if (!error) return null;
  // The API's stable code is details.reason (older servers: code).
  const d = error instanceof ApiError && error.details && !Array.isArray(error.details) ? error.details : null;
  const why = d ? modelProblem(t, (d.reason ?? d.code) as string | undefined, d.status as number | undefined, bedrock) : null;
  if (!why) return <ErrorNotice error={error} />;
  return (
    <Alert variant="destructive">
      <AlertCircle />
      <AlertDescription>
        <p>{why}</p>
        <TechnicalDetails text={(error as Error).message} />
      </AlertDescription>
    </Alert>
  );
}

/** «Test» of a saved model: asks it at once, says the outcome, and offers to ask again. */
export function TestDialog({ connection: c, onClose, onCloseAutoFocus }: { connection: ModelConnection; onClose: () => void; onCloseAutoFocus: (e: Event) => void }) {
  const { t } = useI18n();
  const test = useMutation({
    mutationFn: () => api<TestResult>("/v1/admin/model-connections/test", { method: "POST", body: { provider: c.provider, baseUrl: c.baseUrl, model: c.model, connectionId: c.id } }),
  });
  // Once when the dialog opens (a second mount in development asks nothing more).
  const asked = React.useRef(false);
  const run = test.mutate;
  React.useEffect(() => {
    if (asked.current) return;
    asked.current = true;
    run();
  }, [run]);
  const bedrock = aboutBedrock(presetOf(c), c.baseUrl, c.model);
  return (
    <Dialog open onOpenChange={(o) => o || onClose()}>
      <DialogContent onCloseAutoFocus={onCloseAutoFocus} className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{t("Test {0}", c.name)}</DialogTitle>
          <DialogDescription>{t("A one-word question to the model, to see that it answers. It uses a few tokens.")}</DialogDescription>
        </DialogHeader>
        <div role="status" aria-live="polite" className="min-h-10">
          {test.isPending ? <TestRunning /> : <TestOutcome result={test.data} error={test.error} bedrock={bedrock} />}
        </div>
        <DialogFooter>
          <Button variant="outline" disabled={test.isPending} onClick={() => test.mutate()}>
            {t("Test again")}
          </Button>
          <Button onClick={onClose}>{t("Close")}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
