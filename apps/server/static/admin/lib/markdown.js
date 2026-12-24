/**
 * An answer's text as the chat shows it: the widget's Markdown renderer (built with the widget), which builds DOM nodes
 * and never reads the text as HTML, with each source's [n] small and muted. Loaded once; until it is, or without the
 * widget's bundle, the text stays plain.
 */
let module;
let renderer = null;
// An address, not a module the tests' bundler resolves (the widget's bundle is served by the server).
const BUNDLE = "/widget/markdown.js";
export const loadMarkdown = () => (module ??= import(/* @vite-ignore */ BUNDLE).then((m) => (renderer = m), () => null));

const cite = (n) => Object.assign(document.createElement("sup"), { className: "cite", textContent: `[${n}]` });

/**
 * An answer in plain words, for where a piece of it shows (a list's line, a question's details): without the signs of its
 * Markdown and its sources' [n], as the widget copies it, nor a mark or an address opened where the piece was cut. As
 * written while the renderer is not loaded. (A server of the version before, during an update, sends one without `begun`.)
 */
export const plainAnswer = (text, md = renderer) => (md ? md.plainText(md.begun?.(text ?? "", true) ?? text ?? "") : (text ?? ""));

/** A `.body` element with the text rendered, or as plain text while the renderer is not loaded. */
export function answerNode(text, md = renderer) {
  const body = Object.assign(document.createElement("div"), { className: "body", dir: "auto" });
  if (!md) {
    body.textContent = text;
    return body;
  }
  body.classList.add("md");
  body.append(md.renderMarkdown(text, { citation: cite }));
  return body;
}

/** A row of a web page's table as the page reader writes it, on a line of its own: ` | a | b`. */
const ROW = /^\s*\|/;
/** The line under the head of a Markdown table: such a table (an uploaded document's) is the renderer's. */
const UNDER_HEAD = /^\s*\|\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)*\|?\s*$/;
const cellsOf = (line) => line.trim().slice(1).split(/(?<!\\)\|/).map((c) => c.trim());

/**
 * A page's text as the parts to draw: `{ text }`, and `{ rows }` for a table of the page, whose rows are kept as lines
 * starting with a pipe, with no head named: which row is one is not known. Rows of one cell each are no table.
 */
export function pageParts(text) {
  const lines = text.split("\n");
  const parts = [];
  const add = (line) => (parts.at(-1)?.text === undefined ? parts.push({ text: line }) : (parts.at(-1).text += `\n${line}`));
  for (let i = 0; i < lines.length; ) {
    if (!ROW.test(lines[i])) {
      add(lines[i++]);
      continue;
    }
    const run = [];
    // The rows are apart by empty lines or not.
    for (let j = i; j < lines.length && (ROW.test(lines[j]) || !lines[j].trim()); j++) {
      run.push(lines[j]);
      if (ROW.test(lines[j])) i = j + 1;
    }
    if (UNDER_HEAD.test(run[1] ?? "")) {
      for (const line of run) add(line);
      continue;
    }
    const rows = run.filter((line) => line.trim()).map(cellsOf).filter((cells) => cells.some(Boolean));
    if (rows.some((cells) => cells.length > 1)) parts.push({ rows });
    else for (const [cell] of rows) add(`\n${cell}\n`);
  }
  return parts.filter((p) => p.rows || p.text.trim());
}

/** A page's text as nodes: as an answer's (answerNode), with the page's tables as tables. */
export const pageNodes = (text, md = renderer) =>
  pageParts(text).map((part) => {
    if (!part.rows) return answerNode(part.text, md);
    const table = document.createElement("table");
    for (const cells of part.rows) {
      const row = table.insertRow();
      for (const cell of cells) row.insertCell().append(...(cell ? [answerNode(cell, md)] : []));
    }
    return table;
  });
