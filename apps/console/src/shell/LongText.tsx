import * as React from "react";

/** After a "/ . _ -" inside a word: not before its last few letters, between two figures (3.500, 18-11) or before «.org/». */
const AFTER_A_SIGN = /(?<=[/._-])(?=[^\s/._-]\S{4})(?!(?<=\d.)\d)(?!(?<=\.)\w{1,4}\W)/u;
/** A word up to this length (the product's name, initials, a date) is shorter than any line: it stays whole. */
const SHORT = 12;
/** An e-mail address's domain up to this length has room on a line of its own: it stays whole. */
const DOMAIN = 24;

/** A word in the pieces between which a line may end; put together they are the word, letter for letter. */
export function linePieces(word: string): string[] {
  if (word.length <= SHORT) return [word];
  const at = word.includes("/") ? -1 : word.lastIndexOf("@");
  if (at <= 0) return word.split(AFTER_A_SIGN);
  const domain = word.slice(at);
  return [...word.slice(0, at).split(AFTER_A_SIGN), ...(domain.length > DOMAIN ? domain.split(AFTER_A_SIGN) : [domain])];
}

/**
 * The last letters of a text with what stays beside them, so a line never starts with it alone; apart where a very large
 * text leaves a phone's line less room than the two take.
 */
function WithEnd({ text, end }: { text: string; end: React.ReactNode }) {
  const [, before, last] = /^([\s\S]*?)(\S{0,12})$/u.exec(text)!;
  return (
    <>
      {before}
      <span className="whitespace-nowrap narrow-bar:whitespace-normal">
        {last}
        {end}
      </span>
    </>
  );
}

/**
 * A text that may hold a long name or address (a file's name, a page's or an e-mail address, a tool's name): it goes on
 * the next line whole where it fits there (`long-word`); one longer than a line breaks after one of its "/ . _ -", an
 * e-mail address before its "@" (`line-may-end`), and only where none is near in the middle of a word (`wrap-anywhere` on
 * what holds it). An address's domain has no other place to break at a computer, as in the classic console; on a phone,
 * where a long one is longer than its line, also after a sign. What is copied and what a screen reader has is the text as
 * it is: a `<wbr>`, or a box round the domain, would put spaces in a link's name. `end`: what stays beside its last
 * letters (a link's icon).
 */
export function LongText({ children, end }: { children: string; end?: React.ReactNode }) {
  const out: React.ReactNode[] = [];
  let plain = "";
  const words = (end ? children.trimEnd() : children).split(/(\s+)/u);
  words.forEach((word, i) => {
    const pieces = linePieces(word);
    if (pieces.length === 1) {
      plain += word;
      return;
    }
    const domain = word.includes("/") ? -1 : pieces.findIndex((piece) => piece.startsWith("@"));
    const lastOf = (n: number) => end && i === words.length - 1 && n === pieces.length - 1;
    out.push(
      plain,
      <span key={i} className="long-word">
        {pieces.map((piece, n) => (
          <React.Fragment key={n}>
            {n ? <span className={domain > 0 && n > domain ? "max-sm:line-may-end" : "line-may-end"} /> : null}
            {lastOf(n) ? <WithEnd text={piece} end={end} /> : piece}
          </React.Fragment>
        ))}
      </span>,
    );
    plain = "";
  });
  out.push(plain && end ? <WithEnd key="end" text={plain} end={end} /> : plain);
  return <>{out}</>;
}
