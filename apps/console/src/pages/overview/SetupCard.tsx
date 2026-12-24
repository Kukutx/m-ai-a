/**
 * Getting started: what is still missing before visitors get good answers, hidden once everything is done (the
 * classic console's setupCard). Quick setup itself is still the classic console's (wave 4): its entry opens it
 * there at once (#/overview?open=quick-setup).
 */
import { useRef, type ReactNode } from "react";
import { useQueries } from "@tanstack/react-query";
import type { Assistant, KnowledgeSource, ModelAliasInfo, UsageSummary, Widget } from "@m-ai-a/protocol";
import { Button } from "@m-ai-a/ui/components/button";
import { Card, CardContent, CardHeader, CardTitle } from "@m-ai-a/ui/components/card";
import { msg, useI18n } from "@m-ai-a/ui/i18n";
import { Check, Circle } from "lucide-react";
import { PageLink, useSupport } from "../../links";
import { useTiles } from "../../shell/TileGrid";
import { api } from "../../session/api";
import { useHeld } from "../../session/held";
import { useQueryKey, useSession } from "../../session/session";

/** An address that only the person's own computer opens (or every site): a widget allowed only there is not live yet. */
const localOrigin = (o: string) => /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(o) || o === "*";

export interface SetupFacts {
  models: ModelAliasInfo[];
  sources: KnowledgeSource[];
  assistants: Assistant[];
  widgets: Widget[];
  usage30: UsageSummary;
}

export interface SetupStep {
  done: boolean;
  title: string;
  hint: string;
  /** What the hint is in the provider's support access, where it differs: the customer's own people do it, or it is done elsewhere. */
  support?: "theirs" | { hint: string };
  pageId: string;
}

/** The five steps, in order, and whether Quick setup is still worth offering (no assistant on a live site yet). */
export function setupSteps({ models, sources, assistants, widgets, usage30 }: SetupFacts): { steps: SetupStep[]; quick: boolean } {
  const realModel = models.some((m) => m.deployments.some((d) => d.available && d.model !== "extractive"));
  const docs = sources.reduce((n, x) => n + (x.documentCount ?? 0), 0);
  const liveWidget = widgets.some((w) => (w.allowedOrigins ?? []).some((o) => !localOrigin(o)));
  const steps: SetupStep[] = [
    {
      done: realModel,
      title: msg("Connect an AI model"),
      hint: msg("Without a model the assistant answers only with quotes from your knowledge."),
      pageId: "models",
    },
    { done: docs > 0, title: msg("Add your knowledge"), hint: msg("A website (start page), a sitemap, files or documents pushed through the API."), pageId: "knowledge" },
    { done: assistants.length > 0, title: msg("Set up an assistant"), hint: msg("Greeting, suggested questions, tone and where to hand off when it cannot help."), pageId: "assistants" },
    {
      done: liveWidget,
      title: msg("Allow your website"),
      hint: msg("Add your site to a widget and paste the code into its pages."),
      support: "theirs",
      pageId: "widgets",
    },
    {
      done: usage30.runs > 0,
      title: msg("Get the first questions"),
      hint: msg("Open your site and ask something, or try the widget in the classic console."),
      support: { hint: msg("Open the customer's site and ask something.") },
      pageId: "widgets",
    },
  ];
  return { steps, quick: !(assistants.length > 0 && liveWidget) };
}

/** A text with its web addresses kept whole: a line breaks before or after an address, never inside it. */
export function whole(text: string): ReactNode[] {
  return text.split(/(https?:\/\/[^\s)]+)/).map((part, i) =>
    i % 2 ? (
      <span key={i} dir="ltr" className="whitespace-nowrap">
        {part}
      </span>
    ) : (
      part
    ),
  );
}

/**
 * What the card needs: the same reads as the pages they come from (one cache). `waiting`: until all have answered or one
 * failed; the page shows its figures only then, or the card would arrive above them and push them down. Figures that are
 * `ready` wait for a slow read for a moment only (useHeld): after it the card comes when it can.
 */
export function useSetup(enabled: boolean, ready: boolean): { facts: SetupFacts | null; waiting: boolean } {
  const key = useQueryKey();
  const reads = useQueries({
    queries: [
      { queryKey: key("models"), queryFn: ({ signal }) => api<ModelAliasInfo[]>("/v1/admin/models", { signal }), enabled },
      { queryKey: key("sources"), queryFn: ({ signal }) => api<KnowledgeSource[]>("/v1/admin/sources", { signal }), enabled },
      { queryKey: key("assistants"), queryFn: ({ signal }) => api<Assistant[]>("/v1/admin/assistants", { signal }), enabled },
      { queryKey: key("widgets"), queryFn: ({ signal }) => api<Widget[]>("/v1/admin/widgets", { signal }), enabled },
      { queryKey: key("usage", 30), queryFn: ({ signal }) => api<UsageSummary>("/v1/admin/usage?days=30", { signal }), enabled },
    ],
  });
  const [models, sources, assistants, widgets, usage30] = reads;
  const waiting = useHeld(enabled && reads.some((r) => !r.data) && !reads.some((r) => r.failureCount > 0 || r.isError), ready);
  if (!models.data || !sources.data || !assistants.data || !widgets.data || !usage30.data) return { facts: null, waiting };
  return { facts: { models: models.data, sources: sources.data, assistants: assistants.data, widgets: widgets.data, usage30: usage30.data }, waiting: false };
}

/**
 * Nothing is shown until all its reads have answered, and nothing when one fails, as in the classic console. Once people
 * use it (questions have come), what is left to set up is one line, which opens on the steps.
 */
export function SetupCard({ facts }: { facts: SetupFacts | null }) {
  const { t } = useI18n();
  const { can } = useSession();
  // The quick setup is in the classic console, which the provider's support access does not open.
  const support = useSupport();
  if (!facts) return null;
  const { steps, quick } = setupSteps(facts);
  const done = steps.filter((s) => s.done).length;
  if (done === steps.length) return null;
  const title = (
    <CardTitle role="heading" aria-level={2}>
      {t("Getting started · {0} of {1} done", done, steps.length)}
    </CardTitle>
  );
  const content = (
    <CardContent>
      <div className="flex flex-col gap-4">
        {quick && can("config:write") && !support ? (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
            <Button asChild wrap>
              <PageLink pageId="overview" open="quick-setup">
                {t("Quick setup")}
              </PageLink>
            </Button>
            <p className="text-sm text-muted-foreground">{t("Website, assistant and embed code in one step.")}</p>
          </div>
        ) : null}
        <Steps steps={steps} />
      </div>
    </CardContent>
  );
  if (facts.usage30.runs > 0)
    return (
      <Card size="sm">
        <details className="group/setup">
          <summary className="relative touch-target touch-icon cursor-pointer px-4.5">
            <span className="inline-block align-middle">{title}</span>
          </summary>
          <div className="pt-4">{content}</div>
        </details>
      </Card>
    );
  return (
    <Card>
      <CardHeader>{title}</CardHeader>
      {content}
    </Card>
  );
}

/** The steps, each with a mark before it: done, or still to do; on a wide page side by side in even rows (app.css .setup-steps). */
function Steps({ steps }: { steps: SetupStep[] }) {
  const { t } = useI18n();
  const support = useSupport();
  const hint = (s: SetupStep) => {
    if (!support || !s.support) return t(s.hint);
    return s.support === "theirs" ? t("For the customer's own people: {0}", t(s.hint)) : t(s.support.hint);
  };
  const ref = useRef<HTMLOListElement>(null);
  useTiles(ref, 1, 16);
  return (
    <ol ref={ref} className="setup-steps grid gap-y-3">
      {steps.map((s) => (
        <li key={s.title} className="flex items-start gap-3">
          {s.done ? <Check aria-hidden="true" className="mt-1 size-4 shrink-0 text-success" /> : <Circle aria-hidden="true" className="mt-1 size-4 shrink-0 text-muted-foreground" />}
          <span className="sr-only">{s.done ? t("done") : t("to do")}</span>
          <div className="flex min-w-0 flex-col gap-0.5">
            {/* The weight is the step's, not the link's: support access reads some of them as plain words (links.tsx). */}
            <strong className="font-semibold">
              {s.done ? (
                t(s.title)
              ) : (
                <PageLink pageId={s.pageId} className="relative touch-target touch-icon text-primary underline-offset-4 hover:underline">
                  {t(s.title)}
                </PageLink>
              )}
            </strong>
            {s.done ? null : <p className="text-sm break-words text-muted-foreground">{whole(hint(s))}</p>}
          </div>
        </li>
      ))}
    </ol>
  );
}
