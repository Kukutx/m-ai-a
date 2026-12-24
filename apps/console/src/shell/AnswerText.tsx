/**
 * An answer's text as the chat shows it, as the classic console's (lib/markdown.js): bold as bold, lists as lists, by the
 * widget's own Markdown renderer, which builds elements and never reads the text as HTML. Loaded once, by its address;
 * until it is, or without the widget's bundle, the text is plain. Whole: AnswerText. Cut to its first lines: AnswerLines.
 */
import * as React from "react";
import { cn } from "@m-ai-a/ui/lib/utils";
import { LongText, linePieces } from "./LongText";

type Renderer = { renderMarkdown: (text: string, opts: { citation: (n: number) => Node }) => Node; plainText: (text: string) => string };
const RENDERER = "/widget/markdown.js";
let renderer: Renderer | null = null;
let loading: Promise<Renderer | null> | undefined;
/** Also called ahead, by a page whose windows show answers: they then open laid out, and do not change under the eyes. */
export const loadRenderer = () => (loading ??= import(/* @vite-ignore */ RENDERER).then((m: Renderer) => (renderer = m), () => null));

const cite = (n: number) => Object.assign(document.createElement("sup"), { textContent: `[${n}]` });

/** The laid out answer with its long names and addresses in LongText's pieces, so none is cut in the middle of a word. A block of code scrolls. */
function longWords(answer: Node): Node {
  const texts = document.createTreeWalker(answer, NodeFilter.SHOW_TEXT);
  const found: Text[] = [];
  while (texts.nextNode()) found.push(texts.currentNode as Text);
  for (const text of found) {
    if (text.parentElement?.closest("pre")) continue;
    const words = text.data.split(/(\s+)/u).map(linePieces);
    if (words.every((pieces) => pieces.length === 1)) continue;
    text.replaceWith(
      ...words.map((pieces) => {
        if (pieces.length === 1) return pieces[0]!;
        const domain = pieces.some((piece) => piece.includes("/")) ? -1 : pieces.findIndex((piece) => piece.startsWith("@"));
        const end = (n: number) => Object.assign(document.createElement("span"), { className: domain > 0 && n > domain ? "max-sm:line-may-end" : "line-may-end" });
        const word = Object.assign(document.createElement("span"), { className: "long-word" });
        word.append(...pieces.flatMap((piece, n) => (n ? [end(n), piece] : [piece])));
        return word;
      }),
    );
  }
  return answer;
}

/** The renderer, once it is here. */
function useRenderer(): Renderer | null {
  const [md, setMd] = React.useState(renderer);
  React.useEffect(() => {
    let here = true;
    if (!md) void loadRenderer().then((m) => here && setMd(m));
    return () => void (here = false);
  }, [md]);
  return md;
}

/**
 * An answer's words without its signs, a line for each of its lines: a table's cells apart by «·», links by their words,
 * a list's items and a quote without their marks.
 */
export const answerWords = (plainText: Renderer["plainText"], text: string): string =>
  plainText(text)
    .replace(/^\s*(?:>\s?)*(?:[-*+•]\s+)?/gm, "")
    .replace(/[ ]*\t[ ]*/g, " · ")
    // An empty line would take one of the few that show.
    .replace(/\n(?:[ ]*\n)+/g, "\n");

/**
 * An answer where only its first lines show (a `line-clamp`): its words alone. A cut does not count the lines of a table
 * or of a block of code, and what it hides could still take the focus.
 */
export function AnswerLines({ children: text }: { children: string }) {
  const md = useRenderer();
  return (
    <span className="whitespace-pre-line">
      <LongText>{md ? answerWords(md.plainText, text) : text}</LongText>
    </span>
  );
}

export function AnswerText({ children: text, className }: { children: string; className?: string }) {
  const md = useRenderer();
  const box = React.useRef<HTMLDivElement>(null);
  React.useLayoutEffect(() => {
    if (md) box.current?.replaceChildren(longWords(md.renderMarkdown(text, { citation: cite })));
  }, [md, text]);
  if (!md)
    return (
      <div dir="auto" className={cn("wrap-anywhere whitespace-pre-wrap", className)}>
        <LongText>{text}</LongText>
      </div>
    );
  return (
    <div
      key="md"
      ref={box}
      dir="auto"
      className={cn(
        "grid grid-cols-1 gap-2 wrap-anywhere [&_a]:underline [&_blockquote]:border-s-2 [&_blockquote]:ps-3 [&_blockquote]:text-muted-foreground [&_:is(h3,h4,h5,h6)]:font-semibold [&_ol]:list-decimal [&_ol]:ps-5 [&_pre]:overflow-x-auto [&_pre]:rounded-md [&_pre]:bg-foreground/5 [&_pre]:p-2 [&_sup]:text-2xs [&_table]:border-collapse [&_td]:border [&_td]:px-2 [&_th]:border [&_th]:px-2 [&_ul]:list-disc [&_ul]:ps-5 [&_.ga-table]:overflow-x-auto",
        className,
      )}
    />
  );
}
