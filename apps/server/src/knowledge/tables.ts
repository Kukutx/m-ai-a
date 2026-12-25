/**
 * Tables in a page's text, for cutting it into passages (chunk.ts): a table longer than a passage is cut between its rows,
 * and each passage that goes on inside it starts with its header, so a row still says what its numbers are ("Via Roma 38 |
 * 24,00" means nothing without "Strada | Tariffa"). Two forms reach the chunker: a Markdown table (one paragraph, its
 * header above a `| --- |` line), and a web page's table, whose rows the page reader writes as paragraphs of one line
 * each (` | a | b`) without saying which is the header.
 */

/** A header longer than this is not repeated: it would take the rows' room. */
export const TABLE_HEADER_MAX = 300;

/** A Markdown table's line under its header: `| --- | :---: |`, or `--- | ---`. */
const SEPARATOR = /^[ \t]*\|?[ \t]*:?-+:?[ \t]*(?:\|[ \t]*:?-+:?[ \t]*)*\|?[ \t]*$/;
/** The longest line read as a separator (a longer one is no table's). */
const SEPARATOR_MAX = 1000;

/** The end of the line that starts at i (its line break, or the text's end). */
const lineEnd = (text: string, i: number): number => {
  const end = text.indexOf("\n", i);
  return end < 0 ? text.length : end;
};

/** Where the rows of a paragraph that is a Markdown table start (after its header and separator), or -1. */
function rowsStart(paragraph: string): number {
  const header = lineEnd(paragraph, 0);
  if (header === paragraph.length) return -1;
  const separator = lineEnd(paragraph, header + 1);
  if (separator === paragraph.length || separator - header > SEPARATOR_MAX) return -1;
  const line = paragraph.slice(header + 1, separator);
  return line.includes("|") && SEPARATOR.test(line) && paragraph.slice(0, header).includes("|") ? separator + 1 : -1;
}

/**
 * A Markdown table in pieces of whole rows, at most `target` characters each, every one with the header; null when the
 * paragraph is no table, or one of its lines alone does not fit (then it is cut as any long text).
 */
export function splitTable(paragraph: string, target: number): string[] | null {
  const start = rowsStart(paragraph);
  if (start < 0) return null;
  const header = paragraph.slice(0, start);
  if (header.length > TABLE_HEADER_MAX) return null;
  const out: string[] = [];
  let from = start;
  let to = start;
  for (let i = start; i < paragraph.length; ) {
    const end = lineEnd(paragraph, i);
    if (header.length + end - i > target) return null;
    if (to > from && header.length + end - from > target) {
      out.push(header + paragraph.slice(from, to).trimEnd());
      from = i;
    }
    to = end;
    i = end + 1;
  }
  out.push(header + paragraph.slice(from, to).trimEnd());
  return out;
}

/** A web page's table row as the page reader writes it, trimmed: one line that starts with a pipe. */
const isRow = (paragraph: string): boolean => paragraph.startsWith("|") && !paragraph.includes("\n");
const cellsOf = (row: string): string[] => row.slice(1).split("|").map((c) => c.trim());
const hasDigit = (cell: string): boolean => /\p{N}/u.test(cell);

/**
 * For each paragraph that is a row of a web page's table, the table's header when it clearly has one; undefined for the
 * header itself and every other paragraph. The page does not say which row is the header, so only one that cannot be a
 * row of data counts: its cells are all filled, without a digit, as many as every row's, and at least one column holds a
 * digit in every row below it (a price, a time, a phone number). Any other table stays as it is: a row of data repeated
 * as a header would say something false.
 */
export function tableHeaders(paragraphs: readonly string[]): (string | undefined)[] {
  const out: (string | undefined)[] = new Array(paragraphs.length).fill(undefined);
  for (let i = 0; i < paragraphs.length; ) {
    if (!isRow(paragraphs[i]!)) {
      i++;
      continue;
    }
    let end = i + 1;
    while (end < paragraphs.length && isRow(paragraphs[end]!)) end++;
    const header = paragraphs[i]!;
    // One row under the first proves nothing about it.
    if (end - i > 2 && header.length <= TABLE_HEADER_MAX && isHeader(cellsOf(header), paragraphs, i + 1, end)) out.fill(header, i + 1, end);
    i = end;
  }
  return out;
}

function isHeader(header: string[], paragraphs: readonly string[], from: number, end: number): boolean {
  if (header.length < 2 || header.some((c) => !c || hasDigit(c))) return false;
  const numeric = header.map(() => true);
  for (let i = from; i < end; i++) {
    const cells = cellsOf(paragraphs[i]!);
    if (cells.length !== header.length) return false;
    for (let k = 0; k < cells.length; k++) if (!hasDigit(cells[k]!)) numeric[k] = false;
  }
  return numeric.some(Boolean);
}
