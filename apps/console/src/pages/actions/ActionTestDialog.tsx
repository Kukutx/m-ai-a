/**
 * Calls an action with test arguments (views/playbooks.js actionTest): the values it takes, then the answer as the
 * assistant would read it, or why it was not called. A call that can change data changes it now too: said first.
 */
import * as React from "react";
import { useMutation } from "@tanstack/react-query";
import type { Action } from "@m-ai-a/protocol";
import { Alert, AlertDescription } from "@m-ai-a/ui/components/alert";
import { Badge } from "@m-ai-a/ui/components/badge";
import { Button } from "@m-ai-a/ui/components/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@m-ai-a/ui/components/dialog";
import { Spinner } from "@m-ai-a/ui/components/spinner";
import { useI18n } from "@m-ai-a/ui/i18n";
import { TriangleAlert } from "lucide-react";
import { formats } from "../../format";
import { api } from "../../session/api";
import { ErrorNotice } from "../../shell/ErrorNotice";
import { AreaField, type Refused } from "../../shell/formFields";
import { writes } from "./actionForm";
import { readObject } from "./formState";
import { jsonProblem } from "./jsonWords";
import { InputFields } from "./schemaParts";

interface TestResult {
  status: number;
  isError: boolean;
  output: string;
  durationMs: number;
  code?: "secret_unreadable" | "placeholder_in_host" | "secret_origin_changed";
}

export function ActionTestDialog({ action: a, onClose, onCloseAutoFocus }: { action: Action; onClose: () => void; onCloseAutoFocus: (e: Event) => void }) {
  const { t, lang } = useI18n();
  const [args, setArgs] = React.useState("{}");
  const [wrong, setWrong] = React.useState<string | null>(null);
  const call = useMutation({
    mutationFn: (value: Record<string, unknown>) => api<TestResult>(`/v1/admin/actions/${a.id}/test`, { method: "POST", body: { arguments: value } }),
  });
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (call.isPending) return;
    const read = readObject(args.trim() || "{}");
    if (!read.ok) {
      setWrong(jsonProblem(t, t("Arguments (JSON)"), read.why === "texts" ? "object" : read.why));
      document.getElementById("action-test-arguments")?.focus();
      return;
    }
    setWrong(null);
    call.mutate(read.value);
  };
  const refused: Refused = new Map(wrong ? [["arguments", wrong]] : []);
  const r = call.data;
  const notCalled = r?.code === "secret_unreadable" ? t("Headers not readable: enter them again.") : r?.code ? t("Not called: the arguments would send it to another site. Write the site in the action's address; only the path and the query may take values from the arguments.") : null;
  return (
    <Dialog open onOpenChange={(o) => o || onClose()}>
      <DialogContent onCloseAutoFocus={onCloseAutoFocus} className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{t("Test {0}", a.title)}</DialogTitle>
          <DialogDescription>{t("Calls the action now with the arguments below, as the assistant would, and shows its answer.")}</DialogDescription>
        </DialogHeader>
        {writes(a.method) ? (
          <Alert variant="warning">
            <TriangleAlert />
            <AlertDescription>{t("This sends a real {0} request: it can change data on the service, as a call from the chat would.", a.method)}</AlertDescription>
          </Alert>
        ) : null}
        <form id="action-test-form" className="flex flex-col gap-4" onSubmit={submit}>
          <InputFields schema={a.parameters} heading={t("Arguments it takes")} />
          <AreaField
            form="action-test"
            path="arguments"
            label={t("Arguments as JSON (optional)")}
            rows={5}
            spellCheck={false}
            value={args}
            onChange={(v) => {
              setWrong(null);
              setArgs(v);
            }}
            refused={refused}
          />
        </form>
        <div aria-live="polite" className="flex flex-col gap-2">
          {call.isError ? <ErrorNotice error={call.error} /> : null}
          {notCalled ? (
            <Alert variant="destructive">
              <AlertDescription>{notCalled}</AlertDescription>
            </Alert>
          ) : r ? (
            <>
              <p className="flex flex-wrap items-center gap-2 text-sm">
                <Badge variant={r.isError ? "attention" : "success"}>{r.status ? `HTTP ${r.status}` : t("No answer")}</Badge>
                <span className="text-muted-foreground">{formats(lang).duration(r.durationMs)}</span>
              </p>
              <pre className="max-h-80 overflow-auto rounded-md border bg-muted p-3 font-mono text-sm break-words whitespace-pre-wrap">{r.output || "—"}</pre>
            </>
          ) : null}
        </div>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose}>
            {t("Close")}
          </Button>
          <Button type="submit" form="action-test-form" disabled={call.isPending}>
            {call.isPending ? <Spinner aria-hidden="true" /> : null}
            {t("Call")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
