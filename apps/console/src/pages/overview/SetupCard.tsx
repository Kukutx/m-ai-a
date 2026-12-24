/**
 * Getting started: what is still missing before visitors get good answers, and the installation's own examples, offered
 * for removal; for who can do the steps, until every step is done or visitors write already, and no example is offered.
 * What counts is the server's one rule (GET /v1/admin/setup), shared with the classic console (views/setup.js). Quick setup itself is still the classic
 * console's (wave 4): its entry opens it there at once (#/overview?open=quick-setup).
 */
import { useRef, useState, type ReactNode, type RefObject } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { SetupExamples, SetupState, SetupStepId } from "@m-ai-a/protocol";
import { Badge } from "@m-ai-a/ui/components/badge";
import { Button } from "@m-ai-a/ui/components/button";
import { Card, CardContent, CardHeader, CardTitle } from "@m-ai-a/ui/components/card";
import { msg, useI18n } from "@m-ai-a/ui/i18n";
import { cn } from "@m-ai-a/ui/lib/utils";
import { Circle, CircleCheck, ExternalLink } from "lucide-react";
import { PageLink, useSupport, type PageRef } from "../../links";
import { ErrorNotice } from "../../shell/ErrorNotice";
import { useTiles } from "../../shell/TileGrid";
import { api } from "../../session/api";
import { coming, useHeld } from "../../session/held";
import { useQueryKey, useSession } from "../../session/session";
import { LEFT_TO_PUBLISH } from "../../readiness/readinessText";
import { sentences } from "../../words";
import { RemoveExamplesDialog, useHowMany } from "./RemoveExamplesDialog";

export interface SetupStep {
  id: SetupStepId;
  done: boolean;
  title: string;
  /** What to do, or, once done, what is still to do outside the console; null: nothing more to say. */
  line: string | null;
  /** How many items the readiness check of the site allowed has open: said in place of the line. */
  left?: number;
  /** Where it is done; null: there is nothing to do. */
  to: PageRef | null;
}

/**
 * Each step's words and page; `after`: what is still to do outside the console once it is done; `channel`: what an
 * organization that answers only on channels reads, whose page is Messaging; `notNeeded`: why there is nothing to do.
 * `classic`: the page here shows the widgets and cannot change them yet, nor open their test page.
 */
const STEPS: Record<SetupStepId, { title: string; hint: string; after?: string; channel?: string; notNeeded?: string; pageId: string; query?: Record<string, string>; classic?: true }> = {
  account: { title: msg("Create your account"), hint: msg("Sign in with your own e-mail; the admin key stays for emergencies."), pageId: "team" },
  model: { title: msg("Connect an AI model"), hint: msg("Without a model the assistant answers only with quotes from your knowledge."), pageId: "models" },
  knowledge: { title: msg("Add your knowledge"), hint: msg("A website (start page), a sitemap, files or documents pushed through the API."), pageId: "knowledge" },
  assistant: { title: msg("Set up an assistant"), hint: msg("Greeting, suggested questions, tone and where to hand off when it cannot help."), pageId: "assistants" },
  website: {
    title: msg("Allow your website"),
    hint: msg("Add your site to a widget and paste the code into its pages."),
    after: msg("Address allowed. Now paste the code into the pages."),
    channel: msg("Your assistant already answers on a channel."),
    pageId: "widgets",
    classic: true,
  },
  privacy: {
    title: msg("Link the privacy notice"),
    hint: msg("Its address in the widget: visitors open it from the chat."),
    channel: msg("Its address in the channel's settings, under Answers."),
    pageId: "widgets",
    query: { section: "texts", field: "privacyUrl" },
    classic: true,
  },
  team: {
    title: msg("Invite who answers"),
    hint: msg("When a visitor asks for a person, a colleague or the office must hear of it."),
    notNeeded: msg("Not needed: no assistant hands visitors to a person."),
    pageId: "team",
  },
  questions: { title: msg("Get the first questions"), hint: msg("Open your site and ask something, or use Try on the widget."), pageId: "widgets", classic: true },
};

/** The steps as the server read them, with their words; one this console does not know yet is left out. */
export function setupSteps(state: Pick<SetupState, "steps">): SetupStep[] {
  return state.steps.flatMap((s): SetupStep[] => {
    const w = STEPS[s.id];
    if (!w) return [];
    if (s.channel && w.channel) {
      const line = s.done && s.id === "privacy" ? null : w.channel;
      return [{ id: s.id, done: s.done, title: w.title, line, to: { pageId: "channels", ...(s.widgetId ? { open: s.widgetId } : {}) } }];
    }
    if (s.notNeeded && w.notNeeded) return [{ id: s.id, done: s.done, title: w.title, line: w.notNeeded, to: null }];
    const about: Partial<PageRef> = !s.widgetId ? { classic: w.classic } : s.left ? { query: { readiness: s.widgetId } } : { open: s.widgetId, query: w.query };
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

/**
 * The setup as the server reads it, for who can do the steps: the organization's own people, not the provider's support
 * access. Read again whenever the tab is looked at again, as Quick setup and several steps are done in another one.
 * `waiting`: what is `ready` on the page waits for it, for a moment only (useHeld), or it would push down what is read.
 */
export function useSetup(ready: boolean): { state: SetupState | undefined; waiting: boolean } {
  const key = useQueryKey();
  const { can } = useSession();
  const support = useSupport();
  const read = useQuery({
    queryKey: key("setup"),
    queryFn: ({ signal }) => api<SetupState>("/v1/admin/setup", { signal }),
    enabled: can("config:write") && !support,
    refetchOnWindowFocus: "always",
  });
  return { state: read.data, waiting: useHeld(coming(read), ready) };
}

/** Whether there are steps to show: one is left, and visitors do not write yet (what is left is then among what to check). */
export const stepsLeft = (state: SetupState | undefined): boolean => !!state && !state.inUse && setupSteps(state).some((s) => !s.done);

/** Whether to sign in with the shared key is all there is once the steps are gone: nothing else on the page would say it. */
export const accountLeft = (state: SetupState | undefined): boolean => !!state?.inUse && state.steps.some((s) => s.id === "account" && !s.done);

export function SetupCard({ state }: { state: SetupState }) {
  const { t } = useI18n();
  const title = useRef<HTMLSpanElement>(null);
  // What became of the examples stays in sight until the page is left, also with nothing else to show.
  const [said, setSaid] = useState("");
  const steps = setupSteps(state);
  const done = steps.filter((s) => s.done).length;
  const all = !stepsLeft(state);
  const offer = state.examples?.offered ? <Examples examples={state.examples} title={title} onDone={setSaid} /> : null;
  if (all && !offer && !said) return null;
  return (
    <Card>
      <CardHeader>
        <CardTitle role="heading" aria-level={2}>
          <span ref={title} tabIndex={-1} className="outline-none">
            {all ? t("Examples") : t("Getting started · {0} of {1} done", done, steps.length)}
          </span>
        </CardTitle>
      </CardHeader>
      <CardContent>
        <div className="@container/setup flex flex-col gap-4">
          {!all && state.quickSetup ? (
            <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
              <Button asChild wrap>
                <PageLink pageId="overview" open="quick-setup">
                  {t("Quick setup")}
                </PageLink>
              </Button>
              <p className="text-sm text-muted-foreground">{t("Website, assistant and embed code in one step.")}</p>
            </div>
          ) : null}
          {all ? null : <Steps steps={steps} />}
          {offer}
          {/* In the examples' place, in the drawing that takes them away: before it, the page would move twice. */}
          <Said text={offer ? "" : said} />
        </div>
      </CardContent>
    </Card>
  );
}

/**
 * The steps: the state in one column and the step in the next, in line whatever the length of the words, two by two
 * where the card has room for it; on a phone, as in the classic console, small and with the state as a circle beside the
 * title, its words for a screen reader; on a wide page side by side in even rows (app.css .setup-steps). One at a time: what to do is said,
 * and marked, for the next one only.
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
    <ol ref={ref} className="setup-steps grid gap-y-3 max-sm:text-sm sm:grid-cols-[auto_1fr] sm:gap-x-3 @4xl/setup:grid-cols-[auto_1fr_auto_1fr]">
      {steps.map((s) => (
        <li key={s.id} data-step={s.id} className="relative flex items-start gap-x-3 max-sm:wrap-anywhere sm:col-span-2 sm:grid sm:grid-cols-subgrid @4xl/setup:odd:pe-6">
          <span aria-hidden="true" className="flex h-lh shrink-0 items-center sm:hidden">
            {s.done ? <CircleCheck className="size-5 text-success" /> : <Circle className={cn("size-5", s === next ? "text-primary" : "text-muted-foreground")} />}
          </span>
          <Badge variant={s.done ? "success" : s === next ? "warning" : "neutral"} className="mt-0.5 justify-self-start max-sm:sr-only">
            {/* As wide in either state, so that no title moves when a step is done. */}
            <span data-other={s.done ? t("to do") : t("done")} className="flex flex-col items-center after:invisible after:h-0 after:overflow-hidden after:content-[attr(data-other)]">
              {s.done ? t("done") : t("to do")}
            </span>
          </Badge>
          <div className="flex min-w-0 flex-col gap-0.5">
            {/* A step that says what to do links where it is done; the page of the people opens only for who manages access. */}
            <strong className="font-semibold">
              {s.line && s.to && (s.to.pageId !== "team" || can("security:manage")) ? (
                <PageLink {...s.to} className="relative touch-target touch-icon text-primary underline-offset-4 hover:underline">
                  {t(s.title)}
                </PageLink>
              ) : (
                t(s.title)
              )}
            </strong>
            {s.line && (s.done || s === next) ? <p className="text-sm wrap-anywhere text-muted-foreground">{whole(said(s)!)}</p> : null}
          </div>
        </li>
      ))}
    </ol>
  );
}

/** What was done, in one line and for a screen reader, which hears it as it comes: empty, it takes no room. */
export function Said({ text }: { text: string }) {
  return (
    <p role="status" className="text-sm empty:absolute">
      {text}
    </p>
  );
}

/**
 * What the installation's examples are, in one line, with what can be done: try them, delete them or keep them. In
 * Settings, their lasting place (`lasting`), they are not offered to be kept. Once kept or deleted `onDone` is told what
 * to say in their place, and the focus goes on `title`, as the button pressed is gone.
 */
export function Examples({ examples, title, onDone, lasting = false }: { examples: SetupExamples; title: RefObject<HTMLElement | null>; onDone: (said: string) => void; lasting?: boolean }) {
  const { t } = useI18n();
  const key = useQueryKey();
  const queryClient = useQueryClient();
  const [asking, setAsking] = useState(false);
  const open = useRef<HTMLButtonElement>(null);
  const gone = useRef(false);
  /** The last refusal stays until the next answer: taken away at a new press, the page would move twice. */
  const [refused, setRefused] = useState<unknown>(null);
  /** What the server has just done is known: the card says it at once, and the read that follows changes nothing. */
  const settle = (said: string, now: SetupExamples | null) => {
    onDone(said);
    queryClient.setQueryData<SetupState>(key("setup"), (s) => s && { ...s, examples: now });
  };
  const keep = useMutation({
    mutationFn: () => api("/v1/admin/examples/keep", { method: "POST" }),
    onError: setRefused,
    onSuccess: () => {
      settle(t("The examples stay. You can delete them in Settings."), { ...examples, offered: false });
      title.current?.focus({ preventScroll: true });
      return queryClient.invalidateQueries({ queryKey: key("setup") });
    },
  });
  const howMany = useHowMany();
  // One is tried on its page; the example sites have one of their own, with all of them.
  const widgets = examples.remove.filter((x) => x.kind === "widget");
  return (
    <div className={cn("flex flex-col gap-3", !lasting && "not-first:border-t not-first:pt-4")}>
      <p className="text-sm">{t("Examples to try the product: {0}.", howMany(examples.remove))}</p>
      {refused ? <ErrorNotice error={refused} /> : null}
      <div className="flex flex-wrap gap-2">
        {widgets[0] ? (
          <Button asChild wrap variant="outline">
            <a href={widgets.length > 1 ? "/demo" : `/demo?widget=${encodeURIComponent(widgets[0].id)}`} target="_blank" rel="noopener">
              {widgets.length > 1 ? t("Try the examples") : t("Try the example")}
              <ExternalLink aria-hidden="true" />
              <span className="sr-only"> {t("(opens in a new tab)")}</span>
            </a>
          </Button>
        ) : null}
        <Button ref={open} wrap variant="outline" onClick={() => setAsking(true)}>
          {t("Delete the examples")}
        </Button>
        {lasting ? null : (
          <Button variant="ghost" wrap disabled={keep.isPending} onClick={() => keep.mutate()}>
            {t("Keep them")}
          </Button>
        )}
      </div>
      {asking ? (
        <RemoveExamplesDialog
          examples={examples}
          onClose={() => setAsking(false)}
          onDeleted={() => {
            gone.current = true;
            settle(t("Examples deleted."), null);
          }}
          onCloseAutoFocus={(e) => {
            e.preventDefault();
            (gone.current ? title : open).current?.focus({ preventScroll: gone.current });
          }}
        />
      ) : null}
    </div>
  );
}
