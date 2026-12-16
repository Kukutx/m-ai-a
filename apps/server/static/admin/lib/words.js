// ------------------------------------------------------------------ words built from values
// Plain functions (no page needed), so they can be tested on their own. docs/console-texts.md says how the console writes.

/**
 * A confirmation's question and the rest of its message: the first sentence that asks («Eliminare il widget "X"?»,
 * «删除聊天组件“X”？») becomes the title, the sentences around it the line under it. No question: no title.
 * A full stop ends a sentence only before a space (so «1.0.43» or «example.com» stay whole); Chinese and Japanese
 * punctuation ends one as it is.
 */
export function splitQuestion(message) {
  const text = String(message ?? "");
  const ends = /[.!](?=\s)|[。！]/gu;
  const q = /[?？]/u.exec(text);
  if (!q) return { title: null, rest: text };
  // The question runs from the end of the sentence before it.
  let start = 0;
  for (const e of text.slice(0, q.index).matchAll(ends)) start = e.index + e[0].length;
  const end = q.index + q[0].length;
  const rest = `${text.slice(0, start)} ${text.slice(end)}`.replace(/\s+/g, " ").trim();
  return { title: text.slice(start, end).trim(), rest };
}
