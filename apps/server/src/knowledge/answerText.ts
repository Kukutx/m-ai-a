/** Text helpers for verified answers and quotes, free of database code so the prompt builder can use them. */

/** Question lines without blanks or repeats; the first is the question, the rest other ways to ask it. */
export function questionLines(question: string): string[] {
  const seen = new Set<string>();
  return question
    .split(/\r?\n/)
    // A leading "#" would make the line a Markdown heading of its own.
    .map((l) => l.trim().replace(/^#+\s*/, ""))
    .filter((l) => {
      const k = l.toLowerCase();
      if (!l || seen.has(k)) return false;
      seen.add(k);
      return true;
    });
}

/**
 * The text search indexes: the question lines, then the answer. Markdown headings become bold lines,
 * so the answer is not split away from its question into sections of its own.
 */
export function indexedText(lines: string[], answer: string): string {
  return `${lines.join("\n")}\n\n${flatHeadings(answer)}`;
}

/** Markdown headings as bold lines; lines inside fenced code blocks (a "# comment" in a script) stay as they are. */
export function flatHeadings(text: string): string {
  let fence: string | null = null;
  return text
    .split("\n")
    .map((line) => {
      const m = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
      if (m) {
        const [, marker, rest] = m as unknown as [string, string, string];
        if (!fence) {
          // An opening backtick fence cannot have backticks in its info string (CommonMark).
          if (marker[0] !== "`" || !rest.includes("`")) {
            fence = marker;
            return line;
          }
        } else if (marker[0] === fence[0] && marker.length >= fence.length && !rest.trim()) {
          // A closing fence has nothing but spaces after its marker.
          fence = null;
          return line;
        }
      }
      // At most three spaces before "#": four make an indented code line, not a heading.
      return fence ? line : line.replace(/^ {0,3}#{1,6}\s+(.*)$/, "**$1**");
    })
    .join("\n");
}

/** Where the question lines of a verified passage end (see indexedText), or -1 when it does not start with them. */
const questionsEnd = (p: { title: string; content: string }) => {
  const cut = p.content.indexOf("\n\n");
  return p.content.startsWith(p.title) && cut > 0 ? cut : -1;
};

/** The answer part of a verified passage: the text after its question lines, when the passage starts with them. */
export function answerPart(p: { title: string; content: string }): string {
  const cut = questionsEnd(p);
  return cut > 0 ? p.content.slice(cut + 2).trim() : p.content;
}

/** The question lines of a verified passage (every way the question is asked), or "" when it does not start with them. */
export function questionPart(p: { title: string; content: string }): string {
  const cut = questionsEnd(p);
  return cut > 0 ? p.content.slice(0, cut) : "";
}

/** A table's separator row: `| --- | :---: |`. */
const SEPARATOR = /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/;
const cellsOf = (line: string) => line.trim().replace(/^\|/, "").replace(/(?<!\\)\|$/, "").split(/(?<!\\)\|/).map((c) => c.trim());

/** A table row that starts with a pipe: a Markdown row, or a row as the page reader writes one (` | a | b`). */
const PIPED = /^\s*\|/;

/**
 * Tables as sentences, for text flattened to one line (quotes, previews), where their pipes would show: Markdown tables,
 * and the rows a web page's table is read into (each on a line of its own, starting with a pipe). A row under a header
 * gives «First cell (Header: cell; Header: cell).», a row without one its cells, an empty one before the last as «—».
 * A table goes on while its lines start with a pipe as its first did, or, one without outer pipes, have its header's
 * cells. Other lines as they are.
 */
export function tablesAsText(text: string): string {
  const lines = text.split("\n");
  const out: string[] = [];
  for (let i = 0; i < lines.length; ) {
    const line = lines[i]!;
    const headed = line.includes("|") && SEPARATOR.test(lines[i + 1] ?? "") && (lines[i + 1] ?? "").includes("|");
    if (!headed && !PIPED.test(line)) {
      out.push(lines[i++]!);
      continue;
    }
    const piped = PIPED.test(line);
    const width = cellsOf(line).length;
    const rows: string[] = headed ? [line, lines[i + 1]!] : [line];
    for (i += rows.length; i < lines.length && lines[i]!.trim() && (piped ? PIPED.test(lines[i]!) : cellsOf(lines[i]!).length === width); i++) rows.push(lines[i]!);
    const head = headed ? cellsOf(rows[0]!) : null;
    const end = (t: string) => (/[.!?:;)]$/.test(t) ? t : `${t}.`);
    const sentences = rows.slice(head ? 2 : 0).filter((r) => !SEPARATOR.test(r)).flatMap((r) => {
      const cells = cellsOf(r);
      // Without a header, an empty cell keeps its place: «Martedì; —; 15-17» is the afternoon.
      if (!head) return cells.some(Boolean) ? [end(cells.slice(0, cells.findLastIndex(Boolean) + 1).map((c) => c || "—").join("; "))] : [];
      const pairs = cells.slice(1).flatMap((c, k) => (c ? [head[k + 1] ? `${head[k + 1]}: ${c}` : c] : []));
      if (!cells[0]) return pairs.length ? [end(pairs.join("; "))] : [];
      return [pairs.length ? `${cells[0]} (${pairs.join("; ")}).` : end(cells[0])];
    });
    out.push(sentences.join(" "));
  }
  return out.join("\n");
}
