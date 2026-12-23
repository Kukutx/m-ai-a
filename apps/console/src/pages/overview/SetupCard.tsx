/**
 * Getting started: what is still missing before visitors get good answers, and the installation's own examples, offered
 * for removal; hidden once every step is done and no example is offered. What counts is the server's one rule
 * (GET /v1/admin/setup), shared with the classic console (views/setup.js). Quick setup itself is still the classic
 * console's (wave 4): its entry opens it there at once (#/overview?open=quick-setup).
 */
import { useRef, useState, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { SetupExamples, SetupState, SetupStepId } from "@m-ai-a/protocol";
import { Badge } from "@m-ai-a/ui/components/badge";
import { Button } from "@m-ai-a/ui/components/button";
import { Card, CardContent, CardHeader, CardTitle } from "@m-ai-a/ui/components/card";
import { msg, useI18n } from "@m-ai-a/ui/i18n";
import { cn } from "@m-ai-a/ui/lib/utils";
import { PageLink, type PageRef } from "../../links";
import { ErrorNotice } from "../../shell/ErrorNotice";
import { useTiles } from "../../shell/TileGrid";
import { api } from "../../session/api";
import { useQueryKey, useSession } from "../../session/session";
import { LEFT_TO_PUBLISH } from "../../readiness/readinessText";
import { listOf, sentences } from "../../words";
import { RemoveExamplesDialog } from "./RemoveExamplesDialog";

export interface SetupStep {
  id: SetupStepId;
  done: boolean;
  title: string;
  /** What to do, or, once done, what is still to do outside the console; null: nothing more to say. */
  line: string | null;
  /** How many items the readiness check of the site allowed has open: said in place of the line. */
  left?: number;
  to: PageRef;
}

/** Each step's words and page; `after`: what is still to do outside the console once it is done. */
const STEPS: Record<SetupStepId, { title: string; hint: string; after?: string; pageId: string; query?: Record<string, string> }> = {
  account: { title: msg("Create your account"), hint: msg("Sign in with your own e-mail; the admin key stays for emergencies."), pageId: "team" },
  model: { title: msg("Connect an AI model"), hint: msg("Without a model the assistant answers only with quotes from your knowledge."), pageId: "models" },
  knowledge: { title: msg("Add your knowledge"), hint: msg("A website (start page), a sitemap, files or documents pushed through the API."), pageId: "knowledge" },
  assistant: { title: msg("Set up an assistant"), hint: msg("Greeting, suggested questions, tone and where to hand off when it cannot help."), pageId: "assistants" },
  website: {
    title: msg("Allow your website"),
    hint: msg("Add your site to a widget and paste the code into its pages."),
    after: msg("Address allowed. Now paste the code into the pages."),
    pageId: "widgets",
  },
  privacy: {
    title: msg("Link the privacy notice"),
    hint: msg("Its address in the widget: visitors open it from the chat."),
    pageId: "widgets",
    query: { section: "texts", field: "privacyUrl" },
  },
  team: { title: msg("Invite who answers"), hint: msg("When a visitor asks for a person, a colleague or the office must hear of it."), pageId: "team" },
  questions: { title: msg("Get the first questions"), hint: msg("Open your site and ask something, or use Try on the widget."), pageId: "widgets" },
};

/** The steps as the server read them, with their words; one this console does not know yet is left out. */
export function setupSteps(state: Pick<SetupState, "steps">): SetupStep[] {
  return state.steps.flatMap((s) => {
    const w = STEPS[s.id];
    if (!w) return [];
    const about = !s.widgetId ? {} : s.left ? { query: { readiness: s.widgetId } } : { open: s.widgetId, query: w.query };
    return [{ id: s.id, done: s.done, title: w.title, line: s.done ? (w.after ?? null) : w.hint, ...(s.left ? { left: s.left } : {}), to: { pageId: w.pageId, ...about } }];
  });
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

export function SetupCard() {
  const { t } = useI18n();
  const key = useQueryKey();
  const { can } = useSession();
  // Nothing is shown until the server has answered, and nothing when it fails, as in the classic console.
  const setup = useQuery({ queryKey: key("setup"), queryFn: ({ signal }) => api<SetupState>("/v1/admin/setup", { signal }) });
  if (!setup.data) return null;
  const steps = setupSteps(setup.data);
  const done = steps.filter((s) => s.done).length;
  const all = done === steps.length;
  const offer = setup.data.examples?.offered ? <Examples examples={setup.data.examples} /> : null;
  if (all && !offer) return null;
  return (
    <Card>
      <CardHeader>
        <CardTitle role="heading" aria-level={2}>
          {all ? t("Examples") : t("Getting started · {0} of {1} done", done, steps.length)}
        </CardTitle>
      </CardHeader>
      <CardContent>
        <div className="@container/setup flex flex-col gap-4">
          {!all && setup.data.quickSetup && can("config:write") ? (
            <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
              <Button asChild>
                <PageLink pageId="overview" open="quick-setup">
                  {t("Quick setup")}
                </PageLink>
              </Button>
              <p className="text-sm text-muted-foreground">{t("Website, assistant and embed code in one step.")}</p>
            </div>
          ) : null}
          {all ? null : <Steps steps={steps} />}
          {offer}
        </div>
      </CardContent>
    </Card>
  );
}

/**
 * The steps: the state in one column and the step in the next, in line whatever the length of the words, two by two
 * where the card has room for it; on a narrow screen the state above its step, and what to do said for the next step
 * only; on a wide page side by side in even rows (app.css .setup-steps).
 */
function Steps({ steps }: { steps: SetupStep[] }) {
  const { t, lang, plural } = useI18n();
  // A site allowed with items open in its check: what to finish there, before the code goes into the pages.
  const said = (s: SetupStep) => (s.left ? sentences(lang, t("Address allowed."), plural(s.left, ...LEFT_TO_PUBLISH)) : s.line && t(s.line));
  const { can } = useSession();
  const ref = useRef<HTMLOListElement>(null);
  useTiles(ref, 1, 16);
  const next = steps.find((s) => !s.done);
  return (
    <ol ref={ref} className="setup-steps grid gap-y-4 sm:grid-cols-[auto_1fr] sm:gap-x-3 sm:gap-y-3 @4xl/setup:grid-cols-[auto_1fr_auto_1fr]">
      {steps.map((s) => (
        <li key={s.id} data-step={s.id} className="flex flex-col items-start gap-y-1 sm:col-span-2 sm:grid sm:grid-cols-subgrid @4xl/setup:odd:pe-6">
          <Badge variant={s.done ? "success" : "warning"} className="mt-0.5 justify-self-start">
            {s.done ? t("done") : t("to do")}
          </Badge>
          <div className="flex min-w-0 flex-col gap-0.5">
            {/* A step that says what to do links where it is done; the page of the people opens only for who manages access. */}
            {s.line && (s.to.pageId !== "team" || can("security:manage")) ? (
              <PageLink {...s.to} className="font-semibold text-primary underline-offset-4 hover:underline">
                {t(s.title)}
              </PageLink>
            ) : (
              <strong className="font-semibold">{t(s.title)}</strong>
            )}
            {s.line ? <p className={cn("text-sm break-words text-muted-foreground", !s.done && s !== next && "max-sm:hidden")}>{whole(said(s)!)}</p> : null}
          </div>
        </li>
      ))}
    </ol>
  );
}

/** What the installation's examples are, in one line, with the two choices. */
function Examples({ examples }: { examples: SetupExamples }) {
  const { t, lang, plural } = useI18n();
  const key = useQueryKey();
  const queryClient = useQueryClient();
  const [asking, setAsking] = useState(false);
  const open = useRef<HTMLButtonElement>(null);
  const keep = useMutation({
    mutationFn: () => api("/v1/admin/examples/keep", { method: "POST" }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: key("setup") }),
  });
  const count = (kind: SetupExamples["remove"][number]["kind"]) => examples.remove.filter((x) => x.kind === kind).length;
  const [widgets, assistants, sources, suites] = [count("widget"), count("assistant"), count("source"), count("suite")];
  const what = [
    widgets ? plural(widgets, "1 widget", "{0} widgets") : null,
    assistants ? plural(assistants, "1 assistant", "{0} assistants") : null,
    sources ? plural(sources, "1 knowledge source", "{0} knowledge sources") : null,
    suites ? plural(suites, "1 test set", "{0} test sets") : null,
  ].filter((x) => x !== null);
  return (
    <div className="flex flex-col gap-3 not-first:border-t not-first:pt-4">
      <p className="text-sm">{t("Examples to try the product: {0}.", listOf(lang, what))}</p>
      {keep.isError ? <ErrorNotice error={keep.error} /> : null}
      <div className="flex flex-wrap gap-2">
        <Button ref={open} variant="outline" onClick={() => setAsking(true)}>
          {t("Delete the examples")}
        </Button>
        <Button variant="ghost" disabled={keep.isPending} onClick={() => keep.mutate()}>
          {t("Keep them")}
        </Button>
      </div>
      {asking ? (
        <RemoveExamplesDialog
          examples={examples}
          onClose={() => setAsking(false)}
          onCloseAutoFocus={(e) => {
            e.preventDefault();
            open.current?.focus();
          }}
        />
      ) : null}
    </div>
  );
}
