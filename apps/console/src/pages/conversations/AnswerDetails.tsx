/**
 * How one answer was made, as the classic console's "Answer details" (views/conversations.js): the time it took, its
 * tokens, the model and the assistant's version; why it stopped, if it did; the passages it was given, the tools it
 * called and every event of its run.
 */
import * as React from "react";
import type { RunTrace } from "@m-ai-a/protocol";
import { Alert, AlertDescription } from "@m-ai-a/ui/components/alert";
import { Badge } from "@m-ai-a/ui/components/badge";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@m-ai-a/ui/components/dialog";
import { msg, useI18n } from "@m-ai-a/ui/i18n";
import { AlertCircle, Info } from "lucide-react";
import { formats } from "../../format";
import { DataTable, type Column } from "../../shell/DataTable";
import { LongText } from "../../shell/LongText";
import { dateTime } from "../../words";
import { GUARDRAIL_LABELS } from "./conversationText";

type Tool = RunTrace["tools"][number];

const TOOL_KINDS: Record<Tool["kind"], string> = { server: msg("ran on the server"), confirmation: msg("asked the visitor"), client: msg("ran in the page") };

/** The model that answered, as the server names it: its name, with its service and connection under it. */
function modelValue(t: (k: string) => string, tr: RunTrace): [string, string | null] {
  if (!tr.deploymentId) return ["—", null];
  const m = tr.model ?? { name: tr.deploymentId, provider: null, connection: null, kind: "other" as const };
  if (m.kind === "extractive") return [t("Quotes only"), null];
  if (m.kind === "other") return [t("No longer configured"), tr.deploymentId];
  return [m.name, [m.provider, m.connection].filter(Boolean).join(" · ") || null];
}

export function AnswerDetails({ trace: tr, onClose }: { trace: RunTrace; onClose: () => void }) {
  const { t, lang } = useI18n();
  const f = React.useMemo(() => formats(lang), [lang]);
  const ms = (n: number | null | undefined) => (n === null || n === undefined ? "—" : f.duration(n));
  const [model, where] = modelValue(t, tr);
  const stats: [string, string, string | null, string?][] = [
    [t("Total time"), ms(tr.durationMs), null],
    [t("First word"), ms(tr.firstTokenMs), null],
    [t("Tokens in / out"), `${f.num(tr.usage.inputTokens)} / ${f.num(tr.usage.outputTokens)}`, null],
    // The alias and the deployment's id, for whoever needs them.
    [t("Model"), model, where, tr.deploymentId ? `${tr.modelAlias} → ${tr.deploymentId}` : tr.modelAlias],
    [t("Assistant version"), `v${tr.assistantVersion}`, null],
  ];
  // A pause is an administrator's act, not an error; nor is a stop (the visitor's, or a person on the team taking over).
  const stopped =
    tr.error?.code === "widget_paused"
      ? t("Stopped because the widget was paused: after the pause no AI model was asked and no tool was run.")
      : tr.status === "cancelled" && (!tr.error || tr.error.code === "cancelled")
        ? t("Stopped by the visitor, or because a person on the team took over the conversation.")
        : null;
  const notes = [
    stopped,
    tr.guardrail ? t("Stopped by a guardrail: {0}{1}", GUARDRAIL_LABELS[tr.guardrail.kind] ? t(GUARDRAIL_LABELS[tr.guardrail.kind]!) : tr.guardrail.kind, tr.guardrail.detail ? ` (${tr.guardrail.detail})` : "") : null,
    tr.handoff ? t("Handed off to a person.") : null,
    // While nobody from the team could answer (1.0.54), the card asked nothing: it said so and offered to leave the request.
    tr.handoffProposed
      ? tr.handoffAway
        ? t("Told the visitor that nobody from the team was available and offered to leave the request: nothing reached the team unless they left it.")
        : t("Asked the visitor whether they want to talk to a person: nothing reached the team before their Yes.")
      : null,
  ].filter((n): n is string => Boolean(n));
  const toolColumns: Column<Tool>[] = [
    {
      head: t("Tool"),
      cell: (x) => (
        <>
          <span className="font-medium">{x.title ?? x.name}</span>
          <span className="block font-mono text-xs text-muted-foreground"><LongText>{x.name}</LongText></span>
        </>
      ),
    },
    { head: t("Kind"), cell: (x) => t(TOOL_KINDS[x.kind]) },
    { head: t("Started"), numeric: true, cell: (x) => `+${ms(x.startedMs)}` },
    { head: t("Took"), numeric: true, cell: (x) => ms(x.durationMs) },
    {
      head: t("Result"),
      glance: true,
      cell: (x) =>
        x.isError === null ? <Badge variant="warning">{t("no result")}</Badge> : x.outcome === "unknown" ? (
          <>
            <Badge variant="outline">{t("outcome not known")}</Badge>
            <span className="block text-xs text-muted-foreground">{t("It may have been done: check in the other system before repeating it.")}</span>
          </>
        ) : x.isError ? <Badge variant="destructive">{t("failed")}</Badge> : <Badge variant="success">{t("ok")}</Badge>,
    },
  ];

  return (
    <Dialog open onOpenChange={(open) => (open ? undefined : onClose())}>
      <DialogContent size="reader" className="sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>{t("Answer details")}</DialogTitle>
          <DialogDescription>
            <span className="wrap-anywhere">{dateTime(lang, tr.createdAt)}</span>
          </DialogDescription>
        </DialogHeader>
        <dl className="grid grid-cols-2 gap-3 sm:grid-cols-3">
          {stats.map(([label, value, detail, title]) => (
            <div key={label} className="flex flex-col-reverse justify-end gap-1 rounded-lg border bg-card p-3 text-card-foreground" title={title}>
              <dt className="text-sm text-muted-foreground">{label}</dt>
              <dd className="flex flex-col">
                <span className="text-lg font-semibold break-words tabular-nums">{value}</span>
                {detail ? (
                  <span className="text-xs break-words text-muted-foreground" dir="auto">
                    {detail}
                  </span>
                ) : null}
              </dd>
            </div>
          ))}
        </dl>
        {tr.error && !stopped ? (
          <Alert variant="destructive">
            <AlertCircle />
            <AlertDescription>
              <p className="break-words">{`${tr.error.code}: ${tr.error.message ?? ""}`}</p>
            </AlertDescription>
          </Alert>
        ) : null}
        {notes.map((n) => (
          <Alert key={n} variant="info">
            <Info />
            <AlertDescription>
              <p>{n}</p>
            </AlertDescription>
          </Alert>
        ))}
        <Part title={t("Knowledge used")}>
          {tr.retrievalQuery ? (
            <p className="text-sm text-muted-foreground">
              {t("Searched for ")}
              <code className="font-mono break-words text-foreground">{tr.retrievalQuery}</code>
            </p>
          ) : null}
          {tr.sources.length ? (
            <ol className="flex list-decimal flex-col gap-2 ps-5 text-sm">
              {tr.sources.map((x) => (
                <li key={`${x.index}-${x.documentId}`}>
                  <span className="font-medium" dir="auto">
                    <LongText>{x.title}</LongText>
                  </span>
                  {x.url ? (
                    <a href={x.url} target="_blank" rel="noopener noreferrer" className="block wrap-anywhere text-primary underline underline-offset-4">
                      <LongText>{x.url}</LongText>
                      <span className="sr-only"> {t("(opens in a new tab)")}</span>
                    </a>
                  ) : null}
                  <span className="block break-words text-muted-foreground" dir="auto">
                    {x.snippet}
                  </span>
                </li>
              ))}
            </ol>
          ) : (
            <p className="text-sm text-muted-foreground">{t("No passages were given to the model.")}</p>
          )}
        </Part>
        <Part title={t("Tools")}>
          {tr.tools.length ? (
            <DataTable label={t("Tools")} rows={tr.tools} rowKey={(x) => x.callId} columns={toolColumns} fill />
          ) : (
            <p className="text-sm text-muted-foreground">{t("No tools were called.")}</p>
          )}
        </Part>
        <Part title={t("Timeline")}>
          <ol className="flex flex-col gap-1 font-mono text-xs">
            {tr.timeline.map((e) => (
              <li key={e.seq} className="flex gap-4">
                <span className="w-20 shrink-0 text-right tabular-nums">{`+${ms(e.atMs)}`}</span>
                <span className="wrap-anywhere"><LongText>{e.type}</LongText></span>
              </li>
            ))}
          </ol>
        </Part>
        <p className="text-xs text-muted-foreground">{t("{0} text chunks streamed · run {1}", f.num(tr.deltaCount), tr.runId)}</p>
      </DialogContent>
    </Dialog>
  );
}

function Part({ title, children }: { title: string; children: React.ReactNode }) {
  const id = React.useId();
  return (
    <section aria-labelledby={id} className="flex min-w-0 flex-col gap-2">
      <h3 id={id} className="font-heading font-semibold text-heading">
        {title}
      </h3>
      {children}
    </section>
  );
}
