/**
 * Calls one of a server's tools with test arguments (views/mcp.js mcpTest): the tool, the values it takes, then its
 * answer as the assistant would read it, or why it was not called. The call is real: a tool that changes data changes
 * it now, approved or not; said first.
 */
import * as React from "react";
import { useMutation } from "@tanstack/react-query";
import type { McpServer } from "@m-ai-a/protocol";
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
import { readObject } from "../actions/formState";
import { jsonProblem } from "../actions/jsonWords";
import { InputFields } from "../actions/schemaParts";
import { AreaField, SelectField, type Refused } from "../../shell/formFields";
import { outboundProblem, visitorTitle } from "./mcpWords";

interface TestResult {
  isError: boolean;
  output: string;
  durationMs: number;
  code?: string;
  status?: number;
}

export function McpTestDialog({ server: x, onClose, onCloseAutoFocus }: { server: McpServer; onClose: () => void; onCloseAutoFocus: (e: Event) => void }) {
  const { t, lang } = useI18n();
  const [name, setName] = React.useState(x.tools[0]?.name ?? "");
  const [args, setArgs] = React.useState("{}");
  const [wrong, setWrong] = React.useState<string | null>(null);
  const tool = x.tools.find((s) => s.name === name) ?? null;
  const call = useMutation({
    mutationFn: (v: { tool: string; arguments: Record<string, unknown> }) => api<TestResult>(`/v1/admin/mcp-servers/${x.id}/test`, { method: "POST", body: v }),
  });
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (call.isPending || !tool) return;
    const read = readObject(args.trim() || "{}");
    if (!read.ok) {
      setWrong(jsonProblem(t, t("Arguments (JSON)"), read.why === "texts" ? "object" : read.why));
      document.getElementById("mcp-test-arguments")?.focus();
      return;
    }
    setWrong(null);
    call.mutate({ tool: tool.name, arguments: read.value });
  };
  const refused: Refused = new Map(wrong ? [["arguments", wrong]] : []);
  const r = call.data;
  // Not called, or no answer: why, in words (the server's own text stays under the badge for whoever runs it).
  const why = r?.code ? outboundProblem(t, r.code, r.status) : null;
  const state = (s: McpServer["tools"][number]) =>
    s.approval === "new" ? t("not approved") : s.approval === "changed" ? t("changed, not approved") : x.allowedTools && !x.allowedTools.includes(s.name) ? t("not offered") : null;
  return (
    <Dialog open onOpenChange={(o) => o || onClose()}>
      <DialogContent onCloseAutoFocus={onCloseAutoFocus} className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{t("Test {0}", x.title)}</DialogTitle>
          <DialogDescription>{t("Calls a tool of the server now with the arguments below, also one not approved yet, and shows its answer as the assistant would read it.")}</DialogDescription>
        </DialogHeader>
        <Alert variant="warning">
          <TriangleAlert />
          <AlertDescription>{t("The call is real: a tool that changes data on the server changes it now.")}</AlertDescription>
        </Alert>
        <form id="mcp-test-form" className="flex flex-col gap-4" onSubmit={submit}>
          <SelectField
            form="mcp-test"
            path="tool"
            label={t("Tool")}
            value={name}
            onChange={(v) => {
              setName(v);
              call.reset();
            }}
            options={x.tools.map((s) => {
              const note = state(s);
              const title = visitorTitle(x, s.name, s);
              return [s.name, `${title === s.name ? s.name : `${title} (${s.name})`}${note ? ` · ${note}` : ""}`] as const;
            })}
            refused={refused}
          />
          {tool?.annotations?.destructiveHint ? <p className="text-sm text-warning">{t("The server says this tool can delete or overwrite data.")}</p> : null}
          <InputFields key={name} schema={tool?.inputSchema} heading={t("Arguments it takes")} />
          <AreaField
            form="mcp-test"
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
          {r ? (
            <>
              <p className="flex flex-wrap items-center gap-2 text-sm">
                <Badge variant={r.isError ? "attention" : "success"}>{r.isError ? t("Error") : t("Answered")}</Badge>
                <span className="text-muted-foreground">{formats(lang).duration(r.durationMs)}</span>
              </p>
              {why ? <p className="text-sm">{why}</p> : null}
              <pre className="max-h-80 overflow-auto rounded-md border bg-muted p-3 font-mono text-sm break-words whitespace-pre-wrap">{r.output || "—"}</pre>
            </>
          ) : null}
        </div>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose}>
            {t("Close")}
          </Button>
          <Button type="submit" form="mcp-test-form" disabled={call.isPending || !tool}>
            {call.isPending ? <Spinner aria-hidden="true" /> : null}
            {t("Call")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
