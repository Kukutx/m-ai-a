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
export interface Thing {
  name: string;
  parts: Labelled;
}

interface Labels {
  parts: Map<string, Map<string, boolean>>;
  /** Those with a capital, as the screen writes its buttons and fields; the others are states («in coda») and words that are only stressed. */
  capital: Set<string>;
}

const kept = new WeakMap<readonly GuideSection[], Labels>();
const nameOf = (text: string): string => plain(text).replace(ARTICLE, "");

/** Whether a piece of the guide opens with a name, or else has it. */
export const opensWith = (text: string, name: string): boolean => nameOf(OPENS.exec(text)?.[1] ?? "") === name;
export const hasName = (text: string, name: string): boolean => [...text.matchAll(/\*\*([^*\n]+)\*\*/g)].some(([, bold]) => bold!.split("→").some((x) => nameOf(x) === name));

function labelsOf(sections: readonly GuideSection[]): Labels {
  const ready = kept.get(sections);
  if (ready) return ready;
  const labels: Labels = { parts: new Map(), capital: new Set() };
  for (const { id, content } of sections)
    for (const line of content.split("\n")) {
      const opens = OPENS.exec(line)?.[1];
      for (const [, bold] of line.matchAll(/\*\*([^*\n]+)\*\*/g))
        // «Settings → Appearance» are two.
        for (const text of bold!.split("→").map((x) => x.trim())) {
          const name = nameOf(text);
          if (!name || name.split(" ").length > MOST_WORDS) continue;
          const parts = labels.parts.get(name) ?? labels.parts.set(name, new Map()).get(name)!;
          if (/^[\p{Lu}\p{N}]/u.test(text)) labels.capital.add(name);
          parts.set(id, bold === opens || parts.get(id) === true);
        }
    }
  kept.set(sections, labels);
  return labels;
}

/**
 * The thing a question names and asks nothing else about, with the parts that speak of it; null for any other question.
 * `unsure`: nothing else says surely what is asked; then the name alone counts too, of what has a capital, and what to do with it.
 * `meanings`: the parts that only say what each word means, which say nothing of what to do with a thing.
 */
export function thingAsked(sections: readonly GuideSection[], question: string, unsure: boolean, meanings: readonly (string | undefined)[]): Thing | null {
  const labels = labelsOf(sections);
  const asked = question.trim();
  const bare = asked.replace(NAMED_THING, "").trim();
  if (!unsure && (bare === asked || TO_DO.test(asked))) return null;
  const name = [asked, bare, bare.replace(THING, "")].map(nameOf).find((x) => (bare === asked ? labels.capital : labels.parts).has(x));
  if (name === undefined) return null;
  const parts = [...labels.parts.get(name)!].filter(([id]) => !TO_DO.test(asked) || !meanings.includes(id));
  return parts.length ? { name, parts: new Map(parts) } : null;
}
