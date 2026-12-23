/**
 * Files of verified answers, read on the server (1.0.52) as the classic console reads them: CSV or TSV as spreadsheet
 * apps save them, two columns (question and answer, or the two a first row names), in UTF-8, UTF-16 (Excel's "Unicode
 * text") or Windows-1252 (older "CSV" saves). Spreadsheet files and other binary files are refused; each row left out
 * says why, as a code. A file is read record by record, so a large one builds no more than what is kept.
 */
import { ANSWERS_FILE_ROWS_MAX, VERIFIED_ANSWER_MAX, VERIFIED_QUESTION_MAX, type VerifiedAnswerFileSkip } from "@m-ai-a/protocol";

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
 * The text of a file. UTF-16 by its byte order mark; UTF-8 by its byte order mark, a stray byte read as Windows-1252
 * (an apostrophe pasted from an older program); else UTF-8, else Windows-1252. A spreadsheet (.xlsx and .ods are ZIP
 * archives, old .xls files OLE documents) and a file mostly made of control characters are refused.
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
    // A valid file is decoded natively; only one that is not UTF-8 takes a second pass.
    try {
      text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    } catch {
      text = starts(0xef, 0xbb, 0xbf) ? utf8WithStrayBytes(bytes) : new TextDecoder("windows-1252").decode(bytes);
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
  return text.replace(/^\uFEFF/, "");
}

/** Windows-1252's characters for the bytes 0x80 to 0xFF. */
const CP1252_HIGH = new TextDecoder("windows-1252").decode(Uint8Array.from({ length: 128 }, (_, i) => 128 + i));
/** The UTF-16 the platform keeps a Uint16Array in. */
const UTF16 = new Uint8Array(new Uint16Array([1]).buffer)[0] === 1 ? "utf-16le" : "utf-16be";

/**
 * UTF-8 whose bytes that do not form a UTF-8 character are each read as Windows-1252, in one pass: the UTF-16 units go
 * into one array (never more than the bytes), decoded once. Overlong forms and surrogates are not UTF-8 either.
 */
export function utf8WithStrayBytes(bytes: Uint8Array): string {
  const out = new Uint16Array(bytes.length);
  let n = 0;
  for (let i = 0; i < bytes.length; ) {
    const b = bytes[i]!;
    if (b < 0x80) {
      out[n++] = b;
      i++;
      continue;
    }
    const size = b >= 0xc2 && b <= 0xdf ? 2 : b >= 0xe0 && b <= 0xef ? 3 : b >= 0xf0 && b <= 0xf4 ? 4 : 0;
    let ok = size > 0 && i + size <= bytes.length;
    for (let k = 1; ok && k < size; k++) ok = (bytes[i + k]! & 0xc0) === 0x80;
    const next = bytes[i + 1]!;
    if (ok && ((b === 0xe0 && next < 0xa0) || (b === 0xed && next >= 0xa0) || (b === 0xf0 && next < 0x90) || (b === 0xf4 && next >= 0x90))) ok = false;
    if (!ok) {
      out[n++] = CP1252_HIGH.charCodeAt(b - 0x80);
      i++;
      continue;
    }
    let cp = size === 2 ? b & 0x1f : size === 3 ? b & 0x0f : b & 0x07;
    for (let k = 1; k < size; k++) cp = (cp << 6) | (bytes[i + k]! & 0x3f);
    if (cp > 0xffff) {
      cp -= 0x10000;
      out[n++] = 0xd800 + (cp >> 10);
      out[n++] = 0xdc00 + (cp & 0x3ff);
    } else out[n++] = cp;
    i += size;
  }
  return new TextDecoder(UTF16).decode(out.subarray(0, n));
}

/** A record of the file: its cells, `row` as a spreadsheet numbers it (the first is 1) and `line`, the file line it starts on. */
export interface FileRecord {
  cells: string[];
  row: number;
  line: number;
  /** A quotation mark never closed: the rest of the file was read into its last cell. */
  unclosed?: boolean;
}

const SEPARATORS = ["\t", ";", ",", "|"];
/** Records the separator is guessed from. */
const GUESS_RECORDS = 20;

/** Cells up to the last one that holds something ("Q;A;" has two). */
const filled = (cells: string[]) => {
  let n = cells.length;
  while (n && !cells[n - 1]!.trim()) n--;
  return n;
};

/**
 * The separator of a CSV or TSV text: the one that gives two cells, a question and an answer, on most of the first
 * records (an Italian Excel file separates with ";" and leaves a question's commas unquoted). Of two that do alike,
 * the one whose first cells end with a question mark on more records ("Q?,A; B" and "Q, and where?;A"), then the one
 * whose first cells are shorter, then the one found most in the first record outside quoted cells. When none gives two
 * cells, the one found most in the first record.
 */
export function guessSeparator(text: string): string {
  const sample = text.slice(0, 64 * 1024);
  const score = new Map<string, { two: number; asks: number; length: number }>();
  for (const sep of SEPARATORS) {
    let read = 0;
    let two = 0;
    let asks = 0;
    let length = 0;
    for (const r of records(sample, sep)) {
      if (read === GUESS_RECORDS) break;
      read++;
      if (filled(r.cells) === 2) two++;
      const first = r.cells[0]!.trim();
      if (/[?\uFF1F]$/.test(first)) asks++;
      length += first.length;
    }
    score.set(sep, { two, asks, length: read ? length / read : 0 });
  }
  const counts: Record<string, number> = { "\t": 0, ";": 0, ",": 0, "|": 0 };
  for (let i = 0, quoted = false; i < sample.length; i++) {
    const ch = sample[i]!;
    if (ch === '"') quoted = !quoted;
    else if (!quoted && (ch === "\n" || ch === "\r")) break;
    else if (!quoted && ch in counts) counts[ch]!++;
  }
  const of = (sep: string) => score.get(sep)!;
  const best = Math.max(...SEPARATORS.map((sep) => of(sep).two));
  if (!best) {
    const [sep, most] = SEPARATORS.map((s) => [s, counts[s]!] as const).sort((a, b) => b[1] - a[1])[0]!;
    return most ? sep : ",";
  }
  return SEPARATORS.filter((sep) => of(sep).two === best).sort((a, b) => of(b).asks - of(a).asks || of(a).length - of(b).length || counts[b]! - counts[a]!)[0]!;
}

/** Records of a CSV or TSV text; quoted cells may hold separators, quotes and line breaks. The separator is guessed. */
export const parseDelimited = (text: string): FileRecord[] => [...records(text, guessSeparator(text))];

/** The same with a separator given. */
export const parseRows = (text: string, sep: string): FileRecord[] => [...records(text, sep)];

/** Line ends in a text ("\r\n", "\r" or "\n"), counted without building a list of them (a cell may be the whole file). */
function lineEnds(t: string): number {
  let n = 0;
  for (let i = 0; i < t.length; i++) {
    const c = t.charCodeAt(i);
    if (c === 10 || (c === 13 && t.charCodeAt(i + 1) !== 10)) n++;
  }
  return n;
}

/**
 * Records one by one, with their place in the file (a row's line is later than its number when cells above hold line
 * breaks); empty rows are left out. A quotation mark opens a quoted cell only at a cell's start; a doubled one inside
 * it is a quotation mark; a quoted cell never closed takes the rest of the file (`unclosed`).
 */
export function* records(text: string, sep: string): Generator<FileRecord> {
  const n = text.length;
  const s = sep.charCodeAt(0);
  const plainEnd = (from: number) => {
    let k = from;
    for (let c = text.charCodeAt(k); k < n && c !== s && c !== 10 && c !== 13; c = text.charCodeAt(++k));
    return k;
  };
  let i = 0;
  let line = 1;
  let row = 0;
  while (i < n) {
    const start = line;
    const cells: string[] = [];
    let unclosed = false;
    for (;;) {
      let cell: string;
      if (text.charCodeAt(i) === 34) {
        const parts: string[] = [];
        let from = i + 1;
        for (;;) {
          const q = text.indexOf('"', from);
          if (q < 0) {
            parts.push(text.slice(from));
            i = n;
            unclosed = true;
            break;
          }
          if (text.charCodeAt(q + 1) === 34) {
            parts.push(text.slice(from, q + 1));
            from = q + 2;
            continue;
          }
          parts.push(text.slice(from, q));
          i = q + 1;
          break;
        }
        cell = parts.join("");
        line += lineEnds(cell);
        // What follows the closing quote up to the separator stays in the cell, as spreadsheet apps read it.
        const end = plainEnd(i);
        cell += text.slice(i, end);
        i = end;
      } else {
        const end = plainEnd(i);
        cell = text.slice(i, end);
        i = end;
      }
      cells.push(cell);
      if (i < n && text.charCodeAt(i) === s) {
        i++;
        continue;
      }
      break;
    }
    if (i < n) {
      i += text.charCodeAt(i) === 13 && text.charCodeAt(i + 1) === 10 ? 2 : 1;
      line++;
    }
    row++;
    if (cells.some((c) => c.trim())) yield { cells, row, line: start, ...(unclosed ? { unclosed: true } : {}) };
  }
}

/** Words of a first row that names the columns (any case, the console's languages and a few more). */
const HEADER_QUESTION = /^(q|d|questions?|domand[ae]|quesit[oi]|preguntas?|fragen?|perguntas?|问题|問題|提问)$/;
const HEADER_ANSWER = /^(a|r|answers?|rispost[ae]|respuestas?|antworten?|respostas?|答案|回答|答复)$/;
const headerWord = (c: string | undefined) => (c ?? "").trim().toLowerCase().replace(/^["'*#\s]+/, "").replace(/(?<!["'*:\s])["'*:\s]+$/, "");

/**
 * The columns a first row names: "Question;Answer", "Domanda,Risposta", "Q;A", "id;domanda;risposta"… A single letter
 * counts only with its pair; a question word first with another second ("Domanda;Testo") names columns 1 and 2.
 */
export function headerColumns(cells: string[]): { question: number; answer: number } | null {
  const words = cells.map(headerWord);
  const question = words.findIndex((w) => HEADER_QUESTION.test(w));
  const answer = words.findIndex((w, i) => i !== question && HEADER_ANSWER.test(w));
  if (question >= 0 && answer >= 0) return { question, answer };
  return question === 0 && words[0]!.length > 1 ? { question: 0, answer: 1 } : null;
}

/** Whether a first row names the columns (see headerColumns). */
export const isHeader = (cells: string[]): boolean => headerColumns(cells) !== null;

/**
 * A cell as an export writes it: line ends as "\n", trimmed, and the apostrophe that kept a formula-like text as text
 * removed (one: "''=A1", an answer that starts with "'=", comes back as "'=A1").
 */
export function cellText(c: string | undefined): string {
  const s = (c ?? "").includes("\r") ? c!.replace(/\r\n?/g, "\n").trim() : (c ?? "").trim();
  return s.charCodeAt(0) === 39 && /^'(?='*[=+\-@\t\r])/.test(s) ? s.slice(1).trim() : s;
}

/** A row to save, with its place in the file. */
export interface FileAnswer {
  question: string;
  answer: string;
  row: number;
  line: number;
}

/** Rows left out that a read keeps to list (all are counted). */
export const SKIPPED_KEPT = 1000;

/** What a file holds: its valid rows (at most `max`; all are counted) and the rows left out (the first SKIPPED_KEPT; all counted). */
export interface AnswersFileRows {
  ok: FileAnswer[];
  okCount: number;
  skipped: VerifiedAnswerFileSkip[];
  skippedCount: number;
}

/**
 * Question and answer pairs of the records, and the rows left out with why. A first row naming the columns is skipped
 * and says where the question and the answer are, and a row with a cell past the columns it names is left out; without
 * one they are the first two cells, and a row with more is left out (its cells would be read in the wrong places). Valid rows past `max` are counted, not kept: a file of more
 * is refused whole, so nothing more of it is built.
 */
export function answerRows(recs: Iterable<FileRecord>, max = Infinity): AnswersFileRows {
  const out: AnswersFileRows = { ok: [], okCount: 0, skipped: [], skippedCount: 0 };
  let columns: { question: number; answer: number } | null = null;
  /** The cells a row may fill: those the first row names, or the first two. */
  let width = 2;
  let first = true;
  for (const r of recs) {
    if (first) {
      first = false;
      columns = headerColumns(r.cells);
      if (columns) {
        width = Math.max(filled(r.cells), columns.question + 1, columns.answer + 1);
        continue;
      }
    }
    const question = cellText(r.cells[columns?.question ?? 0]);
    const answer = cellText(r.cells[columns?.answer ?? 1]);
    let code: VerifiedAnswerFileSkip["code"] | null = null;
    let params: VerifiedAnswerFileSkip["params"] | undefined;
    if (r.unclosed) code = "unclosed_quote";
    else if (filled(r.cells) > width) [code, params] = ["extra_columns", columns ? { columns: width } : undefined];
    else if (!question) code = "question_missing";
    else if (!answer) code = "answer_missing";
    else if (NOT_TEXT_CHARS.test(question) || NOT_TEXT_CHARS.test(answer)) code = "not_text";
    else if (question.length > VERIFIED_QUESTION_MAX) [code, params] = ["question_too_long", { length: question.length, max: VERIFIED_QUESTION_MAX }];
    else if (answer.length > VERIFIED_ANSWER_MAX) [code, params] = ["answer_too_long", { length: answer.length, max: VERIFIED_ANSWER_MAX }];
    if (code === null) {
      if (out.okCount++ < max) out.ok.push({ question, answer, row: r.row, line: r.line });
    } else if (out.skippedCount++ < SKIPPED_KEPT) out.skipped.push({ row: r.row, line: r.line, code, ...(params ? { params } : {}) });
  }
  return out;
}

/** The rows of a file of verified answers (valid ones kept up to `max`); throws AnswersFileError for a file that is not CSV text. */
export function readAnswersFile(bytes: Uint8Array, max = ANSWERS_FILE_ROWS_MAX): AnswersFileRows {
  const text = answersFileText(bytes);
  return answerRows(records(text, guessSeparator(text)), max);
}

/**
 * The Content-Disposition of an export, named after its source: runs of what is not a letter or a digit become "-"
 * ("answers" when nothing is left), with a plain ASCII name beside the UTF-8 one for clients that read only that.
 */
export function answersFileDisposition(sourceName: string): string {
  const name = sourceName.replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-|-$/g, "") || "answers";
  const ascii = name.normalize("NFKD").replace(/\p{M}+/gu, "").replace(/[^A-Za-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "answers";
  return `attachment; filename="${ascii}.csv"; filename*=UTF-8''${encodeURIComponent(name)}.csv`;
}
