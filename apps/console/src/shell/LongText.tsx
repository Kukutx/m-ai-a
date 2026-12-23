import * as React from "react";

/** After a "/ . _ -" inside a word: not before its last few letters, between two figures (3.500, 18-11) or before «.org/». */
const AFTER_A_SIGN = /(?<=[/._-])(?=[^\s/._-]\S{4})(?!(?<=\d.)\d)(?!(?<=\.)\w{1,4}\W)/u;
/** An address's domain up to this length has room on a line of its own: it stays whole. */
const DOMAIN = 24;

function ofWord(word: string): string[] {
  const at = word.lastIndexOf("@");
  if (at <= 0) return word.split(AFTER_A_SIGN);
  const domain = word.slice(at);
  return [...word.slice(0, at).split(AFTER_A_SIGN), ...(domain.length > DOMAIN ? domain.split(AFTER_A_SIGN) : [domain])];
}

/** A text in the pieces between which a line may end inside a word; put together they are the text, character for character. */
export function linePieces(text: string): string[] {
  const pieces = [""];
  for (const word of text.split(/(\s+)/u)) {
    const [first, ...rest] = ofWord(word);
    pieces[pieces.length - 1] += first;
    pieces.push(...rest);
  }
  return pieces;
}

/** Pieces of a text, a line's end allowed between one and the next (`<wbr>`, which adds no character to what is copied). */
export function Pieces({ of }: { of: readonly string[] }) {
  return of.map((piece, i) => (
    <React.Fragment key={i}>
      {i ? <wbr /> : null}
      {piece}
    </React.Fragment>
  ));
}

/**
 * A text that may hold a long name or address (a file's name, a page's address, an e-mail address, a tool's name): one
 * longer than its line goes on under it after one of its "/ . _ -", an e-mail address from its "@", and only where none is
 * near from the middle of a word (`wrap-anywhere` on what holds it).
 */
export function LongText({ children }: { children: string }) {
  return <Pieces of={linePieces(children)} />;
}
