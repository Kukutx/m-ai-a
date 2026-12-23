/**
 * What became of a question or a reply a verified answer was saved for («Answer written on…», «Corrected on…»), as the
 * classic console's writtenMark (views/answers.js): said to everyone who reads the page, whoever saved it, with «See
 * the answer» for those who may read the knowledge.
 */
import * as React from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import type { AnswerWritten, KnowledgeSource, VerifiedAnswer } from "@m-ai-a/protocol";
import { RowAction, type RowMenuAction } from "@m-ai-a/ui/components/row-actions";
import { cn } from "@m-ai-a/ui/lib/utils";
import { useI18n } from "@m-ai-a/ui/i18n";
import { Check } from "lucide-react";
import { api } from "../../../session/api";
import { useQueryKey, useSession } from "../../../session/session";
import { errorWords } from "../../../shell/ErrorNotice";
import { MomentText } from "../../../shell/MomentText";
import { actionName } from "../../../words";
import { AnswersDialog } from "./AnswersDialog";

/** The tick and the words beside it, or under it where the line is too short for a word (a small phone, large text). */
export function WrittenMark({ children, className, ...props }: Omit<React.ComponentProps<"span">, "children"> & { children: string }) {
  return (
    <span data-slot="written-mark" className={cn("inline-flex min-w-0 flex-wrap items-start gap-x-1.5 text-sm text-muted-foreground", className)} {...props}>
      <Check aria-hidden="true" className="h-lh w-4 shrink-0" />
      <span className="max-w-max min-w-0 flex-1 basis-20 wrap-break-word">
        <MomentText>{children}</MomentText>
      </span>
    </span>
  );
}

/**
 * «See the answer»: the answers of its source, opened on that one. Deleted meanwhile, or in that window, it says so in
 * its place (`rest`, always rendered, holds that and the window). `icon`: its button; `menu`: the same for the row's
 * menu. `question`: names it among others alike. `className`: that text, as the mark beside it.
 */
export function useSeeAnswer(
  written: AnswerWritten | null | undefined,
  question: string,
  className = "text-sm",
): { icon: React.ReactNode; menu: RowMenuAction[]; rest: React.ReactNode } {
  const { t, lang } = useI18n();
  const { can } = useSession();
  const key = useQueryKey();
  const queryClient = useQueryClient();
  const [source, setSource] = React.useState<KnowledgeSource | null>(null);
  const [gone, setGone] = React.useState(false);
  const said = React.useRef<HTMLSpanElement>(null);
  const find = useMutation({
    mutationFn: () => queryClient.fetchQuery({ queryKey: key("sources"), queryFn: ({ signal }) => api<KnowledgeSource[]>("/v1/admin/sources", { signal }) }),
    onSuccess: (sources) => {
      const found = sources.find((s) => s.id === written?.sourceId);
      if (found) setSource(found);
      else setGone(true);
    },
  });
  if (!written || !can("config:read")) return { icon: null, menu: [], rest: null };
  const name = t("See the answer");
  const see = () => find.isPending || find.mutate();
  const rest = (
    <>
      {gone ? (
        <span ref={said} tabIndex={-1} role="status" className={cn("text-muted-foreground", className)}>
          {t("This answer was deleted meanwhile.")}
        </span>
      ) : null}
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
          // Back to what opened it, or to what stands in its place.
          onCloseAutoFocus={(e) => {
            if (!said.current) return;
            e.preventDefault();
            said.current.focus();
          }}
        />
      ) : null}
    </>
  );
  if (gone) return { icon: null, menu: [], rest };
  return {
    icon: <RowAction action="see" name={name} aria-label={actionName(name, question)} busy={find.isPending} onClick={see} />,
    menu: [{ id: "see", action: "see", name, onSelect: see }],
    rest,
  };
}

/** It alone at the end of a row. */
export function SeeAnswer({ written, question }: { written: AnswerWritten; question: string }) {
  const see = useSeeAnswer(written, question);
  return (
    <>
      {see.icon}
      {see.rest}
    </>
  );
}
