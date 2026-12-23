/**
 * An answer's text as the chat shows it, as the classic console's (lib/markdown.js): bold as bold, lists as lists, by the
 * widget's own Markdown renderer, which builds elements and never reads the text as HTML. Loaded once, by its address;
 * until it is, or without the widget's bundle, the text is plain.
 */
import * as React from "react";
import { cn } from "@m-ai-a/ui/lib/utils";
import { LongText } from "./LongText";

type Renderer = { renderMarkdown: (text: string, opts: { citation: (n: number) => Node }) => Node };
const RENDERER = "/widget/markdown.js";
let renderer: Renderer | null = null;
let loading: Promise<Renderer | null> | undefined;
/** Also called ahead, by a page whose windows show answers: they then open laid out, and do not change under the eyes. */
export const loadRenderer = () => (loading ??= import(/* @vite-ignore */ RENDERER).then((m: Renderer) => (renderer = m), () => null));

const cite = (n: number) => Object.assign(document.createElement("sup"), { textContent: `[${n}]` });

export function AnswerText({ children: text, className }: { children: string; className?: string }) {
  const [md, setMd] = React.useState(renderer);
  React.useEffect(() => {
    let here = true;
    if (!md) void loadRenderer().then((m) => here && setMd(m));
    return () => void (here = false);
  }, [md]);
  const box = React.useRef<HTMLDivElement>(null);
  React.useLayoutEffect(() => {
    if (md) box.current?.replaceChildren(md.renderMarkdown(text, { citation: cite }));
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
        "grid grid-cols-1 gap-2 wrap-anywhere [&_a]:underline [&_ol]:list-decimal [&_ol]:ps-5 [&_pre]:overflow-x-auto [&_pre]:rounded-md [&_pre]:bg-foreground/5 [&_pre]:p-2 [&_sup]:text-2xs [&_table]:border-collapse [&_td]:border [&_td]:px-2 [&_th]:border [&_th]:px-2 [&_ul]:list-disc [&_ul]:ps-5 [&_.ga-table]:overflow-x-auto",
        className,
      )}
    />
  );
}
