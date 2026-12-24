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
