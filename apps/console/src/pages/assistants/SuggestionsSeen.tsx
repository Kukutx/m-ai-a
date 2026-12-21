/**
 * What visitors see now of the saved suggested questions (views/assistants.js suggestionsSeen): each list, where each
 * question came from, whether the sources answer it, and whether it shows while no AI model answers. Read when it is
 * opened (a check may have ended meanwhile); a feed's or a verified answer's item can be hidden, or shown again.
 */
import * as React from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { Assistant, AssistantSuggestions, SuggestionStatus } from "@m-ai-a/protocol";
import { Badge } from "@m-ai-a/ui/components/badge";
import { Button } from "@m-ai-a/ui/components/button";
import { Skeleton } from "@m-ai-a/ui/components/skeleton";
import { Spinner } from "@m-ai-a/ui/components/spinner";
import { msg, useI18n } from "@m-ai-a/ui/i18n";
import { useInstallation, languageName } from "../../languages/installation";
import { api } from "../../session/api";
import { useQueryKey } from "../../session/session";
import { ErrorNotice } from "../../shell/ErrorNotice";
import { actionName, dateTime } from "../../words";

const ORIGINS: Record<string, string> = {
  typed: msg("Typed"),
  "top-question": msg("Visitors' questions (Insights)"),
  feed: msg("Feed"),
  answers: msg("Verified answers people use most"),
};

export function SuggestionsSeen({ assistant, readOnly }: { assistant: Assistant; readOnly: boolean }) {
  const { t, lang } = useI18n();
  const key = useQueryKey();
  const [open, setOpen] = React.useState(false);
  const installation = useInstallation().data;
  const seen = useQuery({
    queryKey: key("assistant-suggestions", assistant.id),
    queryFn: ({ signal }) => api<AssistantSuggestions>(`/v1/admin/assistants/${assistant.id}/suggestions`, { signal }),
    enabled: open,
    // Read again each time it is opened.
    staleTime: 0,
  });
  const v = seen.data;
  const lists = v?.lists.filter((l) => l.items.length) ?? [];
  return (
    <details className="rounded-xl border p-4" onToggle={(e) => setOpen((e.currentTarget as HTMLDetailsElement).open)}>
      <summary className="cursor-pointer font-semibold text-heading">{t("What visitors see now")}</summary>
      <div className="mt-3 flex flex-col gap-3">
        {!open ? null : seen.isPending ? (
          <Skeleton className="h-16 w-full" />
        ) : seen.isError ? (
          <ErrorNotice error={seen.error} retry={() => void seen.refetch()} />
        ) : v ? (
          <>
            <p className="text-sm text-muted-foreground">
              {[
                t("As saved."),
                v.checkedAt ? t("Checked against the sources on {0}.", dateTime(lang, v.checkedAt)) : t("Not checked against the sources yet."),
                v.checking ? t("A check is under way: the marks may change in a moment.") : "",
              ]
                .filter(Boolean)
                .join(" ")}
            </p>
            {lists.map((l) => (
              <section key={`${l.language ?? ""}-${l.main}`} className="flex flex-col gap-2">
                <h4 className="text-sm font-semibold">{l.language ? languageName(l.language, installation) : t("Main texts")}</h4>
                <ul className="flex flex-col divide-y rounded-lg border">
                  {l.items.map((x, i) => (
                    <SuggestionRow key={`${x.itemId ?? ""}-${i}`} item={x} assistantId={assistant.id} readOnly={readOnly} />
                  ))}
                </ul>
              </section>
            ))}
            {lists.length ? null : <p className="text-sm text-muted-foreground">{t("No suggested questions.")}</p>}
            <p className="text-sm text-muted-foreground">
              {t("With quotes only, only the questions your knowledge answers show.")} {t("While an AI model answers, typed questions always show.")}
            </p>
            {lists.some((l) => l.items.some((x) => x.itemId)) ? (
              <p className="text-sm text-muted-foreground">
                {t("Feed items and verified answers show only when the sources answer them. Hiding a feed's item hides it for every assistant that shows the feed.")}
              </p>
            ) : null}
          </>
        ) : null}
      </div>
    </details>
  );
}

function SuggestionRow({ item: x, assistantId, readOnly }: { item: SuggestionStatus; assistantId: string; readOnly: boolean }) {
  const { t } = useI18n();
  const key = useQueryKey();
  const queryClient = useQueryClient();
  const hide = useMutation({
    mutationFn: () => api<AssistantSuggestions>(`/v1/admin/assistants/${assistantId}/suggestions/${x.itemId}`, { method: "PATCH", body: { hidden: !x.hidden } }),
    onSuccess: (next) => queryClient.setQueryData(key("assistant-suggestions", assistantId), next),
  });
  return (
    <li className="flex flex-col gap-2 p-3 sm:flex-row sm:items-start sm:justify-between">
      <div className="flex min-w-0 flex-col gap-1">
        <span className="break-words" dir="auto">
          {x.text}
        </span>
        <span className="text-sm text-muted-foreground">{ORIGINS[x.origin] ? t(ORIGINS[x.origin]!) : x.origin}</span>
        <span className="flex flex-wrap gap-1.5">
          {x.hidden ? (
            <Badge variant="neutral">{t("Hidden by the team")}</Badge>
          ) : (
            <>
              {x.answered === null ? (
                <Badge variant="neutral">{t("Not checked yet")}</Badge>
              ) : x.answered ? (
                <Badge variant="success">{t("Answered by the sources")}</Badge>
              ) : (
                <Badge variant="warning">{t("No answer in the sources")}</Badge>
              )}
              <Badge variant="neutral">{x.shown.quotes ? t("Shown when no AI model answers") : t("Hidden when no AI model answers")}</Badge>
            </>
          )}
        </span>
        {hide.isError ? <ErrorNotice error={hide.error} /> : null}
      </div>
      {x.itemId && !readOnly ? (
        <Button type="button" variant="outline" size="sm" className="self-start"
          aria-label={actionName(x.hidden ? t("Show again") : t("Hide"), x.text)}
          disabled={hide.isPending}
          onClick={() => hide.mutate()}
        >
          {hide.isPending ? <Spinner aria-hidden="true" /> : null}
          {x.hidden ? t("Show again") : t("Hide")}
        </Button>
      ) : null}
    </li>
  );
}
