/**
 * What a thing on the screen is, or where it is, asked by the name the screen gives it («where do I find History?»): the
 * guide sets those names in bold, and the parts that have one speak of it.
 */
import type { GuideSection } from "./guide.js";
import { plain } from "./starters.js";
import { NAMED_THING, THING, TO_DO } from "./words.js";

const ARTICLE = /^(?:il|lo|la|i|gli|le|l|un|una|al|allo|alla|the|a|an) /;
/** A name has at most this many words: more in bold is a sentence. */
const MOST_WORDS = 10;
/** What a list's point, a row of a table or a paragraph opens with is what it explains. */
const OPENS = /^(?:[-*|]\s*|\d+\.\s+)?\*\*([^*\n]+)\*\*/;

/** The parts that have a name, by their ids, and whether each explains the thing: otherwise it only says it, as a step that presses it. */
export type Labelled = ReadonlyMap<string, boolean>;

const kept = new WeakMap<readonly GuideSection[], Map<string, Map<string, boolean>>>();
const nameOf = (text: string): string => plain(text).replace(ARTICLE, "");

function labelsOf(sections: readonly GuideSection[]): ReadonlyMap<string, Labelled> {
  const ready = kept.get(sections);
  if (ready) return ready;
  const labels = new Map<string, Map<string, boolean>>();
  for (const { id, content } of sections)
    for (const line of content.split("\n")) {
      const opens = OPENS.exec(line)?.[1];
      for (const [, bold] of line.matchAll(/\*\*([^*\n]+)\*\*/g))
        // «Settings → Appearance» are two; what is only stressed is no name.
        for (const text of bold!.split("→").map((x) => x.trim())) {
          const name = nameOf(text);
          if (!/^[\p{Lu}\p{N}]/u.test(text) || !name || name.split(" ").length > MOST_WORDS) continue;
          const parts = labels.get(name) ?? labels.set(name, new Map()).get(name)!;
          parts.set(id, bold === opens || parts.get(id) === true);
        }
    }
  kept.set(sections, labels);
  return labels;
}

/**
 * The parts that speak of the thing a question names and asks nothing else about; none for any other question. `unsure`:
 * nothing else says surely what is asked; then the name alone counts too, and what to do with it.
 */
export function labelled(sections: readonly GuideSection[], question: string, unsure: boolean): Labelled {
  const labels = labelsOf(sections);
  const asked = question.trim();
  const bare = asked.replace(NAMED_THING, "").trim();
  if (!unsure && (bare === asked || TO_DO.test(asked))) return new Map();
  return [asked, bare, bare.replace(THING, "")].map((text) => labels.get(nameOf(text))).find(Boolean) ?? new Map();
}
