/**
 * What became of a question or a reply a verified answer was saved for («Answer written on…», «Corrected on…»), as the
 * classic console's writtenMark (views/answers.js): said to everyone who reads the page, whoever saved it, with «See
 * the answer» for those who may read the knowledge.
 */
import * as React from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import type { AnswerWritten, KnowledgeSource, VerifiedAnswer } from "@m-ai-a/protocol";
import { Button } from "@m-ai-a/ui/components/button";
import { Spinner } from "@m-ai-a/ui/components/spinner";
import { cn } from "@m-ai-a/ui/lib/utils";
import { useI18n } from "@m-ai-a/ui/i18n";
import { Check } from "lucide-react";
import { api } from "../../../session/api";
import { useQueryKey, useSession } from "../../../session/session";
import { errorWords } from "../../../shell/ErrorNotice";
import { actionName } from "../../../words";
import { AnswersDialog } from "./AnswersDialog";

export function WrittenMark({ children, className }: { children: React.ReactNode; className?: string }) {
  return (
    <span data-slot="written-mark" className={cn("inline-flex min-w-0 items-center gap-1.5 text-sm text-muted-foreground", className)}>
      <Check aria-hidden="true" className="size-4 shrink-0" />
      <span>{children}</span>
    </span>
  );
}

/**
 * «See the answer»: the answers of its source, opened on that one. Deleted meanwhile, or in that window, it says so in
 * place of the link. `question`: names the link among others alike. `className`: its text, as the mark beside it.
 */
export function SeeAnswer({ written, question, className = "text-sm" }: { written: AnswerWritten; question: string; className?: string }) {
  const { t, lang } = useI18n();
  const { can } = useSession();
  const key = useQueryKey();
  const queryClient = useQueryClient();
  const [source, setSource] = React.useState<KnowledgeSource | null>(null);
  const [gone, setGone] = React.useState(false);
  const link = React.useRef<HTMLButtonElement>(null);
  const said = React.useRef<HTMLSpanElement>(null);
  const find = useMutation({
    mutationFn: () => queryClient.fetchQuery({ queryKey: key("sources"), queryFn: ({ signal }) => api<KnowledgeSource[]>("/v1/admin/sources", { signal }) }),
    onSuccess: (sources) => {
      const found = sources.find((s) => s.id === written.sourceId);
      if (found) setSource(found);
      else setGone(true);
    },
  });
  if (!can("config:read")) return null;
  return (
    <>
      {gone ? (
        <span ref={said} tabIndex={-1} role="status" className={cn("text-muted-foreground", className)}>
          {t("This answer was deleted meanwhile.")}
        </span>
      ) : (
        <Button ref={link} type="button" variant="link" size="inline" wrap className={cn("max-w-full", className)} aria-busy={find.isPending} aria-label={actionName(t("See the answer"), question)} onClick={() => find.isPending || find.mutate()}>
          {find.isPending ? <Spinner aria-hidden="true" /> : null}
          {t("See the answer")}
        </Button>
      )}
      {find.isError ? (
        <span role="alert" className="text-sm text-destructive">
          {errorWords({ t, lang }, find.error).text}
        </span>
      ) : null}
      {source ? (
        <AnswersDialog
          source={source}
          answerId={written.answerId}
          onClose={() => {
            const left = queryClient.getQueryData<VerifiedAnswer[]>(key("sources", source.id, "answers"));
            if (left && !left.some((a) => a.id === written.answerId)) setGone(true);
            setSource(null);
          }}
          onCloseAutoFocus={(e) => {
            e.preventDefault();
            (link.current ?? said.current)?.focus();
          }}
        />
      ) : null}
    </>
  );
}
