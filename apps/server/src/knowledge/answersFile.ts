/**
 * Files of verified answers, read on the server (1.0.51) as the classic console reads them: CSV or TSV as spreadsheet
 * apps save them, two columns (question, answer), in UTF-8, UTF-16 (Excel's "Unicode text") or Windows-1252 (older
 * "CSV" saves). Spreadsheet files and other binary files are refused; each row left out says why, as a code.
 */
import { VERIFIED_ANSWER_MAX, VERIFIED_QUESTION_MAX, type VerifiedAnswerFileSkip } from "@m-ai-a/protocol";

/** Characters a text has not (NUL and other controls; tab and line ends are text). */
export const NOT_TEXT_CHARS = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/;

/** Why a whole file is refused. */
export class AnswersFileError extends Error {
  constructor(
    readonly code: "file_empty" | "file_spreadsheet" | "file_binary",
    message: string,
  ) {
    super(message);
  }
}

const notText = () => new AnswersFileError("file_binary", "the file is not text: save it as CSV and import it again");

/**
 * The text of a file. UTF-16 by its byte order mark, else UTF-8, else Windows-1252. A spreadsheet (.xlsx and .ods are
 * ZIP archives, old .xls files OLE documents) and a file mostly made of control characters are refused.
 */
export function answersFileText(bytes: Uint8Array): string {
  if (!bytes.length) throw new AnswersFileError("file_empty", "the file is empty");
  const starts = (...sig: number[]) => sig.every((b, i) => bytes[i] === b);
  if (starts(0x50, 0x4b, 0x03, 0x04) || starts(0xd0, 0xcf, 0x11, 0xe0)) {
    throw new AnswersFileError("file_spreadsheet", "the file is a spreadsheet, not CSV: save it as CSV UTF-8 and import that file");
  }
  let text: string;
  if (starts(0xff, 0xfe)) text = new TextDecoder("utf-16le").decode(bytes);
  else if (starts(0xfe, 0xff)) text = new TextDecoder("utf-16be").decode(bytes);
  else {
    if (bytes.includes(0)) throw notText();
    try {
      text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    } catch {
      text = new TextDecoder("windows-1252").decode(bytes);
    }
  }
  // Text has few control characters; a file that is mostly made of them is something else.
  const sample = text.slice(0, 20000);
  let odd = 0;
  for (let i = 0; i < sample.length; i++) {
    const c = sample.charCodeAt(i);
    if ((c < 32 && c !== 9 && c !== 10 && c !== 13) || c === 127 || c === 0xfffd) odd++;
  }
  if (odd > sample.length * 0.02) throw notText();
  return text.replace(/^﻿/, "");
}

/** A record of the file: its cells, `row` as a spreadsheet numbers it (the first is 1) and `line`, the file line it starts on. */
export interface FileRecord {
  cells: string[];
  row: number;
  line: number;
  /** A quotation mark never closed: the rest of the file was read into its last cell. */
  unclosed?: boolean;
}

/** Records of a CSV or TSV text; quoted cells may hold separators, quotes and line breaks. The separator is guessed from the first record. */
export function parseDelimited(text: string): FileRecord[] {
  // Candidate separators in the first record, outside quoted cells (which may hold any of them).
  const counts: Record<string, number> = { "\t": 0, ";": 0, ",": 0, "|": 0 };
  for (let i = 0, quoted = false; i < text.length; i++) {
    const ch = text[i]!;
    if (ch === '"') quoted = !quoted;
    else if (!quoted && (ch === "\n" || ch === "\r")) break;
    else if (!quoted && ch in counts) counts[ch]!++;
  }
  const [sep, most] = Object.entries(counts).sort((a, b) => b[1] - a[1])[0]!;
  return parseRows(text, most ? sep : ",");
}

/** Records with their place in the file (a row's line is later than its number when cells above hold line breaks). Empty rows are left out. */
export function parseRows(text: string, sep: string): FileRecord[] {
  const rows: FileRecord[] = [];
  let cells: string[] = [];
  let cell = "";
  let quoted = false;
  let line = 1;
  let start = 1;
  const end = () => {
    cells.push(cell);
    rows.push({ cells, row: rows.length + 1, line: start });
    cells = [];
    cell = "";
  };
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (quoted) {
      if (ch !== '"') {
        cell += ch;
        if (ch === "\n" || (ch === "\r" && text[i + 1] !== "\n")) line++;
      } else if (text[i + 1] === '"') {
        cell += '"';
        i++;
      } else quoted = false;
    } else if (ch === '"' && cell === "") quoted = true;
    else if (ch === sep) {
      cells.push(cell);
      cell = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      end();
      start = ++line;
    } else cell += ch;
  }
  if (cell || cells.length) end();
  // A quote that is never closed swallows the rest of the file into one cell.
  if (quoted && rows.length) rows.at(-1)!.unclosed = true;
  return rows.filter((r) => r.cells.some((c) => c.trim()));
}

/** Words of a first row that names the columns (any case, the console's languages and a few more). */
const HEADER_QUESTION = /^(q|d|questions?|domand[ae]|quesit[oi]|preguntas?|fragen?|perguntas?|问题|問題|提问)$/;
const HEADER_ANSWER = /^(a|r|answers?|rispost[ae]|respuestas?|antworten?|respostas?|答案|回答|答复)$/;
const headerWord = (c: string | undefined) => (c ?? "").trim().toLowerCase().replace(/^["'*#\s]+|["'*:\s]+$/g, "");

/** "Question;Answer", "Domanda,Risposta", "Q;A"…: a single letter counts only with its pair. */
export function isHeader(cells: string[]): boolean {
  const q = headerWord(cells[0]);
  const a = headerWord(cells[1]);
  return HEADER_QUESTION.test(q) && (HEADER_ANSWER.test(a) || q.length > 1);
}

/** A cell as an export writes it: line ends as "\n", trimmed, and the apostrophe that kept a formula-like text as text removed. */
export function cellText(c: string | undefined): string {
  const s = (c ?? "").replace(/\r\n?/g, "\n").trim();
  return /^'[=+\-@\t\r]/.test(s) ? s.slice(1).trim() : s;
}

/** A row to save, with its place in the file. */
export interface FileAnswer {
  question: string;
  answer: string;
  row: number;
  line: number;
}

/** Question and answer pairs of the records (a first row naming the columns is skipped), and the rows left out with why. */
export function answerRows(records: FileRecord[]): { ok: FileAnswer[]; skipped: VerifiedAnswerFileSkip[] } {
  const ok: FileAnswer[] = [];
  const skipped: VerifiedAnswerFileSkip[] = [];
  records.forEach((r, i) => {
    if (i === 0 && isHeader(r.cells)) return;
    const question = cellText(r.cells[0]);
    const answer = cellText(r.cells[1]);
    const skip = (code: VerifiedAnswerFileSkip["code"], params?: VerifiedAnswerFileSkip["params"]) =>
      skipped.push({ row: r.row, line: r.line, code, ...(params ? { params } : {}) });
    if (r.unclosed) skip("unclosed_quote");
    else if (!question) skip("question_missing");
    else if (!answer) skip("answer_missing");
    else if (NOT_TEXT_CHARS.test(question) || NOT_TEXT_CHARS.test(answer)) skip("not_text");
    else if (question.length > VERIFIED_QUESTION_MAX) skip("question_too_long", { length: question.length, max: VERIFIED_QUESTION_MAX });
    else if (answer.length > VERIFIED_ANSWER_MAX) skip("answer_too_long", { length: answer.length, max: VERIFIED_ANSWER_MAX });
    else ok.push({ question, answer, row: r.row, line: r.line });
  });
  return { ok, skipped };
}

/** The rows of a file of verified answers; throws AnswersFileError for a file that is not CSV text. */
export const readAnswersFile = (bytes: Uint8Array) => answerRows(parseDelimited(answersFileText(bytes)));

/**
 * The Content-Disposition of an export, named after its source: runs of what is not a letter or a digit become "-"
 * ("answers" when nothing is left), with a plain ASCII name beside the UTF-8 one for clients that read only that.
 */
export function answersFileDisposition(sourceName: string): string {
  const name = sourceName.replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-|-$/g, "") || "answers";
  const ascii = name.normalize("NFKD").replace(/\p{M}+/gu, "").replace(/[^A-Za-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "answers";
  return `attachment; filename="${ascii}.csv"; filename*=UTF-8''${encodeURIComponent(name)}.csv`;
}
