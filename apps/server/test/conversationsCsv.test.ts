/**
 * The conversations export as a spreadsheet (1.0.52): one row per message with its conversation, who wrote it, its
 * rating; text kept from running as a formula; semicolons for the spreadsheets that expect them.
 */
import { describe, expect, it } from "vitest";
import { CONVERSATIONS_CSV_HEAD, conversationCsvRows, conversationsCsvHead, type ExportedConversation } from "../src/insights/conversationsCsv.js";
import { csvText } from "../src/lib/csv.js";

const conversation = (o: Partial<ExportedConversation> = {}): ExportedConversation => ({
  id: "conv_1",
  widgetId: "wgt_1",
  assistantId: "ast_1",
  subjectId: "anon:visitor-1",
  subjectKind: "anonymous",
  title: "Cambio di residenza",
  requestNumber: 128,
  createdAt: "2026-12-14T09:00:00.000Z",
  messages: [
    { id: "msg_1", role: "user", content: "=1+1 come cambio la residenza?", feedback: null, feedbackComment: null, status: "complete", author: null, createdAt: "2026-12-14T09:00:00.000Z" },
    { id: "msg_2", role: "assistant", content: 'Serve il modulo "A", poi\nlo consegni.', feedback: "down", feedbackComment: "Manca l'orario", status: "complete", author: null, handoffProposed: true, createdAt: "2026-12-14T09:00:05.000Z" },
    { id: "msg_3", role: "assistant", content: "Ti richiamo io.", feedback: "up", feedbackComment: null, status: "complete", author: { type: "human", name: "Anna Rossi" }, createdAt: "2026-12-14T09:10:00.000Z" },
  ],
  ...o,
});

describe("conversations CSV", () => {
  it("has a header of machine names, one row per message, and says who wrote each", () => {
    expect(conversationsCsvHead("comma")).toBe(CONVERSATIONS_CSV_HEAD.join(","));
    const rows = conversationCsvRows(conversation(), "comma");
    expect(rows).toHaveLength(3);
    expect(rows[0]).toBe(
      '"conv_1","Cambio di residenza","2026-12-14T09:00:00.000Z","wgt_1","ast_1","anon:visitor-1","anonymous","msg_1","2026-12-14T09:00:00.000Z","visitor",,"\'=1+1 come cambio la residenza?","complete",,,false,128',
    );
    // The assistant's answer, rated not helpful with a comment, that offered a person; a line break stays in its cell.
    expect(rows[1]).toContain('"assistant",,"Serve il modulo ""A"", poi\nlo consegni.","complete","not_helpful","Manca l\'orario",true,128');
    // A reply a person of the team wrote from the inbox: by name.
    expect(rows[2]).toContain('"team","Anna Rossi","Ti richiamo io.","complete","helpful",,false,128');
    for (const row of rows) expect(row.split('","').length).toBeGreaterThan(1);
  });

  it("separates with semicolons for such spreadsheets, and writes no row for a conversation without messages", () => {
    expect(conversationsCsvHead("semicolon")).toBe(CONVERSATIONS_CSV_HEAD.join(";"));
    const [first] = conversationCsvRows(conversation({ title: null, requestNumber: null }), "semicolon");
    expect(first!.startsWith('"conv_1";;"2026-12-14T09:00:00.000Z";"wgt_1";')).toBe(true);
    expect(first!.endsWith(';"complete";;;false;')).toBe(true);
    expect(conversationCsvRows(conversation({ messages: [] }), "comma")).toEqual([]);
  });

  it("keeps a formula from running in every column the data writes", () => {
    // Each text a column takes from the data starts like a formula, a different one per column.
    const starts = ["=", "+", "-", "@"];
    const formula = (column: string) => `${starts[CONVERSATIONS_CSV_HEAD.indexOf(column as (typeof CONVERSATIONS_CSV_HEAD)[number]) % starts.length]}${column}()`;
    const c = conversation({
      id: formula("conversation_id"),
      title: formula("conversation_title"),
      createdAt: formula("conversation_started_at"),
      widgetId: formula("widget_id"),
      assistantId: formula("assistant_id"),
      subjectId: formula("visitor"),
      subjectKind: formula("visitor_kind"),
    });
    const message = {
      ...c.messages[0]!,
      id: formula("message_id"),
      createdAt: formula("message_at"),
      role: "assistant",
      author: { type: "human", name: formula("team_member") },
      content: formula("message"),
      status: formula("status"),
      feedback: formula("rating"),
      feedbackComment: formula("rating_comment"),
    };
    const [row] = conversationCsvRows({ ...c, messages: [message] }, "comma");
    // In the header's order, each cell quoted with the apostrophe that makes it text; the export's own three as they are.
    expect(row!.split(",")).toEqual(CONVERSATIONS_CSV_HEAD.map((column) => (column === "written_by" ? '"team"' : column === "offered_person" ? "false" : column === "request_number" ? "128" : `"'${formula(column)}"`)));
  });

  it("keeps every text that starts like a formula from running", () => {
    for (const start of ["=", "+", "-", "@", "\t", "\r"]) expect(csvText(`${start}SUM(A1)`)).toBe(`"'${start}SUM(A1)"`);
    expect(csvText("a = b")).toBe('"a = b"');
    expect(csvText(null)).toBe("");
  });
});
