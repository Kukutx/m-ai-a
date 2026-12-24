/**
 * The state of a row: the usual one («Up to date», «Running») in plain words, so that what is coloured is what asks for
 * someone; every other one as a badge of its tone. `busy`: work under way turns before it.
 */
import { Badge } from "@m-ai-a/ui/components/badge";
import { Spinner } from "@m-ai-a/ui/components/spinner";

export type Tone = "success" | "warning" | "attention" | "neutral";

export function Status({ tone, busy = false, text }: { tone: Tone; busy?: boolean; text: string }) {
  const words = <span className="inline-block first-letter:uppercase">{text}</span>;
  if (tone === "success") return words;
  return (
    <Badge variant={tone}>
      {busy ? <Spinner aria-hidden="true" /> : null}
      {words}
    </Badge>
  );
}
