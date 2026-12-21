/**
 * A conversation's messages, as the classic console's transcript (views/conversations.js): who wrote each one, its
 * rating and state, the visitor's attachments, the sources of an answer and the details of how it was made
 * (AnswerDetails). The look is the designer's conversation (her "Richieste" screen): the visitor on the left on the
 * card surface, the assistant on the left on its tinted well with its label and Details above the text, a person of
 * the team on the right on the buttons' colour, each with its time under the text. An assistant's reply that can be
 * corrected has "Correct this answer" beside Details (correction), which opens the verified-answer dialog over it.
 */
import * as React from "react";
import { useQuery } from "@tanstack/react-query";
import type { AdminConversation, Message, RunTrace } from "@m-ai-a/protocol";
import { Badge } from "@m-ai-a/ui/components/badge";
import { Button } from "@m-ai-a/ui/components/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@m-ai-a/ui/components/dialog";
import { Skeleton } from "@m-ai-a/ui/components/skeleton";
import { cn } from "@m-ai-a/ui/lib/utils";
import { useI18n } from "@m-ai-a/ui/i18n";
import { Check } from "lucide-react";
import { api } from "../../session/api";
import { useQueryKey, useSession } from "../../session/session";
import { ErrorNotice } from "../../shell/ErrorNotice";
import { fromText, type Sources } from "../../sites";
import { actionName, dateTime, maskedText } from "../../words";
import { VerifyAnswerDialog } from "../knowledge/answers/VerifyAnswerDialog";
import { AnswerDetails } from "./AnswerDetails";
import { Attachments } from "./Attachments";
import { SUBJECT_KINDS, answerState, correction, handedOver, inboxLink, inboxTab, offeredPerson, waitState } from "./conversationText";

/**
 * Traces of a conversation's answers, by answer message id; also each run that ended without an answer (stopped, by
 * a pause or the visitor, or failed before one began), by its question's id.
 */
export function tracesByMessage(items: readonly RunTrace[]): Map<string, RunTrace> {
  const unanswered = (tr: RunTrace) => !tr.answerMessageId && (tr.status === "cancelled" || tr.status === "failed");
  return new Map(items.filter((tr) => tr.answerMessageId || unanswered(tr)).map((tr) => [tr.answerMessageId ?? tr.questionMessageId, tr]));
}

export function Transcript({ conversation: c, sources, onClose }: { conversation: AdminConversation; sources: Sources; onClose: () => void }) {
  const { t, lang } = useI18n();
  const key = useQueryKey();
  const id = encodeURIComponent(c.id);
  const messages = useQuery({
    queryKey: key("conversation", c.id, "messages"),
    queryFn: ({ signal }) => api<{ items: Message[] }>(`/v1/admin/conversations/${id}/messages?limit=200`, { signal }),
  });
  // Without the details the messages still show, as in the classic console.
  const runs = useQuery({
    queryKey: key("conversation", c.id, "runs"),
    queryFn: ({ signal }) => api<{ items: RunTrace[] }>(`/v1/admin/conversations/${id}/runs`, { signal }).catch((err: Error) => (err.name === "AbortError" ? Promise.reject(err) : { items: [] })),
  });
  const traces = React.useMemo(() => tracesByMessage(runs.data?.items ?? []), [runs.data]);
  const [details, setDetails] = React.useState<RunTrace | null>(null);
  const { can } = useSession();
  const corrects = can("knowledge:write");
  /** The reply being corrected, and those whose answer was saved in this visit (each says so on its button). */
  const [correcting, setCorrecting] = React.useState<{ id: string; question: string; answer: string } | null>(null);
  const [saved, setSaved] = React.useState<ReadonlySet<string>>(new Set());
  const wait = waitState({ t, lang }, c);
  // An open request is handled in the Inbox: one step there, on this request (views/conversations.js).
  const tab = inboxTab(c);
  const visitor = `${SUBJECT_KINDS[c.subjectKind] ? t(SUBJECT_KINDS[c.subjectKind]!) : c.subjectKind} · ${c.subjectId}`;

  return (
    <Dialog open onOpenChange={(open) => (open ? undefined : onClose())}>
      <DialogContent size="reader" className="sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle dir="auto">{c.title ? maskedText(t, c.title) : t("Conversation")}</DialogTitle>
          <DialogDescription>
            {[fromText(sources, c), visitor].filter(Boolean).join(" · ")}
            {wait ? (
              <span className="block">
                {`${t("Request for a person")}: ${wait}`}
                {tab ? (
                  <>
                    {" "}
                    <a href={inboxLink(c, tab)} target="_blank" rel="noopener" className="text-primary underline underline-offset-4">
                      {t("Open in the Inbox")}
                      <span className="sr-only"> {t("(opens in a new tab)")}</span>
                    </a>
                  </>
                ) : null}
              </span>
            ) : null}
          </DialogDescription>
        </DialogHeader>
        {messages.isPending || runs.isPending ? (
          <div className="flex flex-col gap-3" role="status" aria-label={t("Loading…")}>
            {[0, 1, 2].map((i) => (
              <Skeleton key={i} className="h-16 w-3/4" />
            ))}
          </div>
        ) : messages.isError ? (
          <ErrorNotice title={t("The conversation could not be loaded")} error={messages.error} retry={() => void messages.refetch()} />
        ) : messages.data.items.length === 0 ? (
          <p className="text-muted-foreground">{t("This conversation has no messages.")}</p>
        ) : (
          <ol className="flex min-w-0 flex-col gap-4" aria-label={t("Messages")}>
            {messages.data.items.map((m, i) => {
              const fix = corrects ? correction(t, messages.data.items, i, traces.get(m.id)) : null;
              return (
                <MessageItem
                  key={m.id}
                  message={m}
                  trace={traces.get(m.id)}
                  conversationId={c.id}
                  onDetails={setDetails}
                  correct={fix && { question: fix.question, saved: saved.has(m.id), open: () => setCorrecting({ id: m.id, ...fix }) }}
                />
              );
            })}
          </ol>
        )}
        {details ? <AnswerDetails trace={details} onClose={() => setDetails(null)} /> : null}
        {correcting ? (
          <VerifyAnswerDialog
            question={correcting.question}
            answer={correcting.answer}
            assistantId={c.assistantId}
            fromVisitor
            onSaved={() => setSaved((was) => new Set(was).add(correcting.id))}
            onClose={() => setCorrecting(null)}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

/** Who wrote a message, in the designer's small capitals. */
function Who({ children, className }: { children: React.ReactNode; className?: string }) {
  return <p className={cn("text-2xs font-semibold tracking-label uppercase", className)}>{children}</p>;
}

/** "Correct this answer" on a reply: the question it starts from (for the button's name), and whether it was saved. */
interface Correct {
  question: string;
  saved: boolean;
  open: () => void;
}

function MessageItem({
  message: m,
  trace,
  conversationId,
  onDetails,
  correct,
}: {
  message: Message;
  trace: RunTrace | undefined;
  conversationId: string;
  onDetails: (tr: RunTrace) => void;
  correct: Correct | null;
}) {
  const { t, lang } = useI18n();
  const team = m.role !== "user" && Boolean(m.author);
  const assistant = m.role !== "user" && !m.author;
  // A message's state; on a visitor's message, its question's run's when that ended without an answer.
  const state = m.status !== "complete" ? m.status : m.role === "user" && trace ? trace.status : null;
  const who = m.role === "user" ? t("Visitor") : m.author ? m.author.name : t("Assistant");
  const marks = (
    <>
      {m.feedback ? <Badge variant={m.feedback === "up" ? "success" : "attention"}>{m.feedback === "up" ? t("helpful") : t("not helpful")}</Badge> : null}
      {state ? <Badge variant="warning">{answerState(t, state, trace)}</Badge> : null}
      {trace ? (
        <Button type="button" variant="outline" size="xs" onClick={() => onDetails(trace)}>
          {t("Details")}
        </Button>
      ) : null}
      {/* Once saved, the same button says so and does nothing more: the focus stays on it. */}
      {correct ? (
        correct.saved ? (
          <Button type="button" variant="ghost" size="xs" wrap className="max-w-full" aria-disabled="true" aria-label={actionName(t("Saved as a verified answer"), correct.question)}>
            <Check aria-hidden="true" />
            {t("Saved as a verified answer")}
          </Button>
        ) : (
          <Button type="button" variant="outline" size="xs" wrap className="max-w-full" aria-label={actionName(t("Correct this answer"), correct.question)} onClick={correct.open}>
            {t("Correct this answer")}
          </Button>
        )
      ) : null}
    </>
  );
  return (
    <li className={cn("flex max-w-[88%] min-w-0 flex-col gap-1.5", team ? "items-end self-end" : "self-start")}>
      {assistant ? null : (
        <div className={cn("flex flex-wrap items-center gap-2", team && "justify-end")}>
          <Who className="text-muted-foreground">{who}</Who>
          {marks}
        </div>
      )}
      <div
        className={cn(
          "min-w-0 rounded-xl border px-4 py-3 text-sm",
          m.role === "user" && "rounded-es-xs bg-card text-card-foreground",
          assistant && "rounded-es-xs border-primary/20 bg-accent text-accent-foreground",
          team && "rounded-ee-xs border-transparent bg-primary bg-(image:--button-fill) text-button-foreground",
        )}
      >
        {assistant ? (
          <div className="mb-2 flex flex-wrap items-center gap-2">
            <Who className="text-primary">{who}</Who>
            {marks}
          </div>
        ) : null}
        <MessageBody message={m} trace={trace} />
        <Attachments conversationId={conversationId} attachments={m.attachments} />
        {m.citations.length ? (
          <p className={cn("mt-2 text-xs", team ? "" : "text-muted-foreground")} dir="auto">
            {t("Sources: {0}", m.citations.map((x) => `[${x.index}] ${x.title}`).join(" · "))}
          </p>
        ) : null}
        <p className={cn("mt-1.5 text-xs", team ? "" : "text-muted-foreground")}>
          <time dateTime={m.createdAt}>{dateTime(lang, m.createdAt)}</time>
        </p>
      </div>
    </li>
  );
}

/**
 * A message's text. An answer without text whose run handed the conversation to a person says so, instead of an
 * empty bubble; an offer of a person says what the visitor was asked, after the assistant's words if it wrote any.
 */
function MessageBody({ message: m, trace }: { message: Message; trace: RunTrace | undefined }) {
  const { t } = useI18n();
  if (handedOver(m, trace)) return <p className="text-muted-foreground">{t("Handed off to a person.")}</p>;
  const text = m.content.trim() ? (
    <p dir="auto" className="break-words whitespace-pre-wrap">
      {maskedText(t, m.content)}
    </p>
  ) : null;
  if (offeredPerson(m))
    return (
      <>
        {text}
        <p className="text-muted-foreground">{t("Asked the visitor whether they want to talk to a person.")}</p>
      </>
    );
  return text;
}
