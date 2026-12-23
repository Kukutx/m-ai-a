/**
 * The conversations export as a spreadsheet (GET /v1/admin/conversations/export?format=csv): one row per message,
 * oldest first in each conversation, with the conversation it belongs to; machine names in the header, as the usage
 * export. The NDJSON export has everything; this has what a person reads in a spreadsheet.
 */
import { csvRow, csvText, type CsvSeparator } from "../lib/csv.js";

/** A conversation as the export reads it (the NDJSON line). */
export interface ExportedConversation {
  id: string;
  widgetId: string;
  assistantId: string;
  subjectId: string;
  subjectKind: string;
  title: string | null;
  /** The request's number in the organization (1.0.58); null: no request. */
  requestNumber: number | null;
  createdAt: string;
  messages: readonly {
    id: string;
    role: string;
    content: string;
    feedback: string | null;
    feedbackComment: string | null;
    status: string;
    author: { type: string; name: string } | null;
    handoffProposed?: boolean;
    createdAt: string;
  }[];
}

export const CONVERSATIONS_CSV_HEAD = [
  "conversation_id",
  "conversation_title",
  "conversation_started_at",
  "widget_id",
  "assistant_id",
  "visitor",
  "visitor_kind",
  "message_id",
  "message_at",
  "written_by",
  "team_member",
  "message",
  "status",
  "rating",
  "rating_comment",
  "offered_person",
  "request_number",
] as const;

/** Who wrote a message: the visitor, a person of the team (a reply from the inbox), or the assistant. */
const writtenBy = (m: ExportedConversation["messages"][number]) => (m.role === "user" ? "visitor" : m.author ? "team" : "assistant");
const RATING: Record<string, string> = { up: "helpful", down: "not_helpful" };

/** The rows of one conversation, one per message (none for a conversation without messages). */
export function conversationCsvRows(c: ExportedConversation, separator: CsvSeparator): string[] {
  return c.messages.map((m) =>
    csvRow(
      [
        csvText(c.id),
        csvText(c.title),
        csvText(c.createdAt),
        csvText(c.widgetId),
        csvText(c.assistantId),
        csvText(c.subjectId),
        csvText(c.subjectKind),
        csvText(m.id),
        csvText(m.createdAt),
        csvText(writtenBy(m)),
        csvText(m.author?.name ?? null),
        csvText(m.content),
        csvText(m.status),
        csvText(m.feedback ? (RATING[m.feedback] ?? m.feedback) : null),
        csvText(m.feedbackComment),
        m.handoffProposed ? "true" : "false",
        c.requestNumber === null ? "" : String(c.requestNumber),
      ],
      separator,
    ),
  );
}

/** The header row. */
export const conversationsCsvHead = (separator: CsvSeparator): string => csvRow([...CONVERSATIONS_CSV_HEAD], separator);
