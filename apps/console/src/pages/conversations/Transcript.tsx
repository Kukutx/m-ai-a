/**
 * A conversation's messages, as the classic console's transcript (views/conversations.js): who wrote each one, its
 * rating and state, the visitor's attachments, the sources of an answer and the details of how it was made
 * (AnswerDetails). The look is the designer's conversation (her "Richieste" screen): the visitor on the left on the
 * card surface, the assistant on the left on its tinted well with its label and Details above the text, a person of
 * the team on the right on the buttons' colour, each with its time under the text. An assistant's reply that can be
 * corrected has "Correct this answer" beside Details (correction), which opens the verified-answer dialog over it; one
 * corrected since says when, to everyone who reads the conversation, and links to that answer. An open request for a person links to the Inbox.
 * It keeps up by itself (useLiveTranscript): what is written while it is open comes in under the rest; deleted, or of a
 * site that is not the person's any more, nothing of it stays and the window says so.
 * The colleagues' notes stand among the messages by their time, to read: they are written in the Inbox.
 */
import * as React from "react";
import { useQuery } from "@tanstack/react-query";
import type { AdminConversation, AdminMessageList, AnswerWritten, ConversationNote, Message, RunTrace } from "@m-ai-a/protocol";
import { Badge } from "@m-ai-a/ui/components/badge";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@m-ai-a/ui/components/dialog";
import { RowAction, RowActions, RowMenu, type RowMenuAction } from "@m-ai-a/ui/components/row-actions";
import { Skeleton } from "@m-ai-a/ui/components/skeleton";
import { cn } from "@m-ai-a/ui/lib/utils";
import { useI18n } from "@m-ai-a/ui/i18n";
import { PageLink, useClosedPage } from "../../links";
import { notTheirs, standingOf, useSees } from "../../live/keep";
import { api } from "../../session/api";
import { useQueryKey, useSession } from "../../session/session";
import { AnswerText } from "../../shell/AnswerText";
import { ErrorNotice } from "../../shell/ErrorNotice";
import { LongText } from "../../shell/LongText";
import { fromText, type Sources } from "../../sites";
import { actionName, dateTime, maskedText, shortQuestion } from "../../words";
import { VerifyAnswerDialog } from "../knowledge/answers/VerifyAnswerDialog";
import { useSeeAnswer, WrittenMark } from "../knowledge/answers/WrittenMark";
import { AnswerDetails } from "./AnswerDetails";
import { Attachments } from "./Attachments";
import { useLiveTranscript } from "./useLiveTranscript";
import { answerState, correction, handedOver, inboxTab, numberText, offeredPerson, questionBefore, visitorKind, waitState, withNotes } from "./conversationText";

/**
 * Traces of a conversation's answers, by answer message id; also each run that ended without an answer (stopped, by
 * a pause or the visitor, or failed before one began), by its question's id.
 */
export function tracesByMessage(items: readonly RunTrace[]): Map<string, RunTrace> {
  const unanswered = (tr: RunTrace) => !tr.answerMessageId && (tr.status === "cancelled" || tr.status === "failed");
  return new Map(items.filter((tr) => tr.answerMessageId || unanswered(tr)).map((tr) => [tr.answerMessageId ?? tr.questionMessageId, tr]));
}

export function Transcript({
  conversation,
  sources,
  onClose,
  onChanged,
}: {
  conversation: AdminConversation;
  sources: Sources;
  onClose: () => void;
  /** The conversation as it is now (its request, its last activity), read again while it is open. */
  onChanged?: (c: AdminConversation) => void;
}) {
  const { t, lang } = useI18n();
  const key = useQueryKey();
  const [c, setNow] = React.useState(conversation);
  const id = encodeURIComponent(c.id);
  const messages = useQuery({
    queryKey: key("conversation", c.id, "messages"),
    queryFn: ({ signal }) => api<AdminMessageList>(`/v1/admin/conversations/${id}/messages?limit=200`, { signal }),
  });
  // Without the details the messages still show, as in the classic console.
  const runs = useQuery({
    queryKey: key("conversation", c.id, "runs"),
    queryFn: ({ signal }) => api<{ items: RunTrace[] }>(`/v1/admin/conversations/${id}/runs`, { signal }).catch((err: Error) => (err.name === "AbortError" ? Promise.reject(err) : { items: [] })),
  });
  // None for the provider's support, which the server refuses, nor from an older server.
  const notes = useQuery({
    queryKey: key("conversation", c.id, "notes"),
    queryFn: ({ signal }) => api<ConversationNote[]>(`/v1/admin/conversations/${id}/notes`, { signal }).catch((err: Error) => (err.name === "AbortError" ? Promise.reject(err) : [])),
  });
  const [gone, setGone] = React.useState(false);
  const lost = gone || notTheirs(messages.error);
  const list = useLiveTranscript({
    id: c.id,
    on: lost || messages.isFetching || runs.isPending || notes.isPending ? null : standingOf(messages),
    askedAt: messages.data ? messages.dataUpdatedAt : messages.errorUpdatedAt,
    gone: () => setGone(true),
    data: messages.data,
    changed: (now) => {
      setNow(now);
      onChanged?.(now);
    },
  });
  const traces = React.useMemo(() => tracesByMessage(runs.data?.items ?? []), [runs.data]);
  const [details, setDetails] = React.useState<RunTrace | null>(null);
  const { can } = useSession();
  /** A correction being written stays when the conversation is deleted, not when its site is no longer theirs. */
  const sees = useSees();
  const [seen] = React.useState(sees);
  /** Nothing is said of the conversation: it is gone, or the person's sites changed and nobody has said yet that it is still theirs. */
  const unsaid = lost || (sees !== seen && !messages.data);
  const corrects = can("knowledge:write");
  const inboxClosed = useClosedPage("inbox");
  /** The reply being corrected, and what was saved for the others in this visit (each says so on its button). */
  const [correcting, setCorrecting] = React.useState<{ id: string; question: string; answer: string } | null>(null);
  const [saved, setSaved] = React.useState<ReadonlyMap<string, SavedHere>>(new Map());
  const corrected = new Map(messages.data?.corrections?.map((x) => [x.messageId, x]));
  const tab = inboxTab(c);
  const wait = waitState({ t, lang }, c);
  const visitor = [visitorKind(t, c), c.subjectId].filter(Boolean).join(" · ");

  return (
    <Dialog open onOpenChange={(open) => (open ? undefined : onClose())}>
      <DialogContent size="reader" className="sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle dir="auto">{c.title && !unsaid ? <LongText>{maskedText(t, c.title)}</LongText> : t("Conversation")}</DialogTitle>
          <DialogDescription role={lost ? "status" : undefined}>
            <LongText>{lost ? t("This conversation is no longer here: it was deleted, or its site is not one of yours any more.") : unsaid ? "" : [fromText(sources, c), visitor].filter(Boolean).join(" · ")}</LongText>
            {wait && !unsaid ? <span className="block">{[numberText(t, c), `${t("Request for a person")}: ${wait}`].filter(Boolean).join(" · ")}</span> : null}
          </DialogDescription>
          {/* An open request is handled in the Inbox: one step there, on this request. */}
          {tab && !inboxClosed && !unsaid ? (
            <p className="text-sm">
              <PageLink pageId="inbox" query={{ tab, c: c.id }} className="text-primary underline underline-offset-4">
                {t("Open in the Inbox")}
              </PageLink>
            </p>
          ) : null}
        </DialogHeader>
        {lost ? null : messages.isPending || runs.isPending || notes.isPending ? (
          <div className="flex flex-col gap-3" role="status" aria-label={t("Loading…")}>
            {[0, 1, 2].map((i) => (
              <Skeleton key={i} className="h-16 w-3/4" />
            ))}
          </div>
        ) : !messages.data ? (
          <ErrorNotice title={t("The conversation could not be loaded")} error={messages.error} retry={() => void messages.refetch()} />
        ) : messages.data.items.length === 0 && !notes.data?.length ? (
          <p className="text-muted-foreground">{t("This conversation has no messages.")}</p>
        ) : (
          <ol ref={list} className="flex min-w-0 flex-col gap-4" aria-label={t("Messages")} aria-live="polite" aria-relevant="additions">
            {withNotes(messages.data.items, notes.data ?? []).map((m) => {
              if (!("role" in m)) return <NoteItem key={m.id} note={m} />;
              const i = messages.data.items.indexOf(m);
              const fix = corrects ? correction(t, messages.data.items, i, traces.get(m.id)) : null;
              return (
                <MessageItem
                  key={m.id}
                  message={m}
                  trace={traces.get(m.id)}
                  conversationId={c.id}
                  onDetails={setDetails}
                  corrected={corrected.get(m.id)}
                  question={questionBefore(t, messages.data.items, i)}
                  correct={fix && { question: fix.question, saved: saved.get(m.id), open: () => setCorrecting({ id: m.id, ...fix }) }}
                />
              );
            })}
          </ol>
        )}
        {details && !unsaid ? <AnswerDetails trace={details} onClose={() => setDetails(null)} /> : null}
        {correcting && (!unsaid || sees === seen) ? (
          <VerifyAnswerDialog
            question={correcting.question}
            answer={correcting.answer}
            assistantId={c.assistantId}
            origin={{ messageId: correcting.id }}
            fromVisitor
            onSaved={(written, { inUse }) => setSaved((was) => new Map(was).set(correcting.id, { written, inUse: inUse === true }))}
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

/**
 * A note among colleagues: across the thread, dashed, neither the visitor's side nor the team's, and named in words,
 * so that nobody takes it for something that was sent.
 */
function NoteItem({ note }: { note: ConversationNote }) {
  const { t, lang } = useI18n();
  return (
    <li className="flex min-w-0 flex-col gap-1.5 rounded-xl border border-dashed border-warning-line bg-warning-soft px-4 py-3 text-sm text-foreground">
      <Who className="text-warning">{`${t("Internal note")} · ${note.author.name}`}</Who>
      <p dir="auto" className="break-words whitespace-pre-wrap">
        <LongText>{maskedText(t, note.content)}</LongText>
      </p>
      <p className="text-xs wrap-anywhere text-muted-foreground">
        {note.mentions.length ? <span dir="auto">{`${t("For {0}", note.mentions.map((x) => x.name).join(", "))} · `}</span> : null}
        <time dateTime={note.createdAt}>{dateTime(lang, note.createdAt)}</time>
      </p>
    </li>
  );
}

/** An answer saved in this visit, and whether the assistant that gave the reply reads it (then the reply is corrected). */
interface SavedHere {
  written: AnswerWritten;
  inUse: boolean;
}

/** "Correct this answer" on a reply: the question it starts from (for the button's name), and what was saved for it. */
interface Correct {
  question: string;
  saved: SavedHere | undefined;
  open: () => void;
}

function MessageItem({
  message: m,
  trace,
  conversationId,
  onDetails,
  corrected,
  question,
  correct,
}: {
  message: Message;
  trace: RunTrace | undefined;
  conversationId: string;
  onDetails: (tr: RunTrace) => void;
  /** The verified answer saved for this reply before (the server's word). */
  corrected: AnswerWritten | undefined;
  /** The visitor's question the reply answers, which names its link. */
  question: string;
  correct: Correct | null;
}) {
  const { t, lang } = useI18n();
  const team = m.role !== "user" && Boolean(m.author);
  const assistant = m.role !== "user" && !m.author;
  // A message's state; on a visitor's message, its question's run's when that ended without an answer.
  const state = m.status !== "complete" ? m.status : m.role === "user" && trace ? trace.status : null;
  const savedWords = correct?.saved?.inUse ? t("Corrected on {0}", dateTime(lang, correct.saved.written.at)) : t("Saved as a verified answer");
  const see = useSeeAnswer(correct?.saved?.written ?? corrected, question, "text-xs");
  const actions: RowMenuAction[] = [
    ...(trace ? [{ id: "details", action: "details" as const, name: t("Details"), onSelect: () => onDetails(trace) }] : []),
    ...(correct && !correct.saved && !corrected ? [{ id: "correct", action: "edit" as const, name: t("Correct this answer"), onSelect: correct.open }] : []),
    ...see.menu,
  ];
  const who = m.role === "user" ? t("Visitor") : m.author ? m.author.name : t("Assistant");
  // Who wrote it and what became of it wrap among themselves; the actions stand at the end of their first line, as a list
  // row's, the eye beside the words it is about.
  const head = (
    <div className={cn("flex max-w-full items-start gap-2", assistant && "mb-2")}>
      <div className={cn("flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-1 self-center", team && "justify-end")}>
        <Who className={assistant ? "text-primary" : "text-muted-foreground"}>{who}</Who>
        {m.feedback ? <Badge variant={m.feedback === "up" ? "success" : "attention"}>{m.feedback === "up" ? t("helpful") : t("not helpful")}</Badge> : null}
        {state ? <Badge variant="warning">{answerState(t, state, trace)}</Badge> : null}
        {/* Just saved, it takes the focus from the button it stands for. */}
        {correct?.saved ? (
          <WrittenMark className="text-xs outline-none" data-done="" tabIndex={-1}>
            {savedWords}
          </WrittenMark>
        ) : corrected ? (
          <WrittenMark className="text-xs">{t("Corrected on {0}", dateTime(lang, corrected.at))}</WrittenMark>
        ) : null}
        {see.rest}
      </div>
      {/* As tall as the line of names and badges they stand on. */}
      <RowActions className="-my-1.5 shrink-0 flex-nowrap empty:hidden pointer-coarse:-mt-1.5 pointer-coarse:-mb-1">
        {trace ? <RowAction action="details" name={t("Details")} onClick={() => onDetails(trace)} /> : null}
        {correct && !correct.saved && !corrected ? <RowAction action="edit" name={t("Correct this answer")} aria-label={actionName(t("Correct this answer"), correct.question)} onClick={correct.open} /> : null}
        {see.icon}
        <RowMenu touchOnly label={question ? t("More actions for {0}", shortQuestion(question)) : undefined} actions={actions} />
      </RowActions>
    </div>
  );
  return (
    <li className={cn("flex max-w-[88%] min-w-0 flex-col gap-1.5", team ? "items-end self-end" : "self-start")}>
      {assistant ? null : head}
      <div
        className={cn(
          "min-w-0 rounded-xl border px-4 py-3 text-sm",
          m.role === "user" && "rounded-es-xs bg-card text-card-foreground",
          assistant && "rounded-es-xs border-primary/20 bg-accent text-accent-foreground",
          team && "rounded-ee-xs border-transparent bg-primary bg-(image:--button-fill) text-button-foreground",
        )}
      >
        {assistant ? head : null}
        <MessageBody message={m} trace={trace} />
        <Attachments conversationId={conversationId} attachments={m.attachments} />
        {m.citations.length ? (
          <p className={cn("mt-2 text-xs", team ? "" : "text-muted-foreground")} dir="auto">
            <LongText>{t("Sources: {0}", m.citations.map((x) => `[${x.index}] ${x.title}`).join(" · "))}</LongText>
          </p>
        ) : null}
        <p className={cn("mt-1.5 text-xs wrap-anywhere", team ? "" : "text-muted-foreground")}>
          <time dateTime={m.createdAt}>{dateTime(lang, m.createdAt)}</time>
        </p>
      </div>
    </li>
  );
}

/**
 * A message's text. An answer without text whose run handed the conversation to a person says so, instead of an
 * empty bubble; an offer of a person says what the visitor was asked, after the assistant's words if it wrote any. What
 * the visitor wrote stays as typed; an answer, the assistant's or a person's of the team, reads as in the chat.
 */
function MessageBody({ message: m, trace }: { message: Message; trace: RunTrace | undefined }) {
  const { t } = useI18n();
  if (handedOver(m, trace)) return <p className="text-muted-foreground">{t("Handed off to a person.")}</p>;
  const text = !m.content.trim() ? null : m.role !== "user" ? (
    <AnswerText>{maskedText(t, m.content)}</AnswerText>
  ) : (
    <p dir="auto" className="break-words whitespace-pre-wrap">
      <LongText>{maskedText(t, m.content)}</LongText>
    </p>
  );
  if (offeredPerson(m))
    return (
      <>
        {text}
        <p className="text-muted-foreground">{t("Asked the visitor whether they want to talk to a person.")}</p>
      </>
    );
  return text;
}
