/**
 * An answer's text as the chat shows it: the widget's Markdown renderer (built with the widget), which builds DOM nodes
 * and never reads the text as HTML, with each source's [n] small and muted. Loaded once; until it is, or without the
 * widget's bundle, the text stays plain.
 */
let module;
let renderer = null;
export const loadMarkdown = () => (module ??= import("/widget/markdown.js").then((m) => (renderer = m), () => null));

const cite = (n) => Object.assign(document.createElement("sup"), { className: "cite", textContent: `[${n}]` });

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
