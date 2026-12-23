/**
 * The topics of the console's help: the guide's «How to» entries by its headings, for whoever looks for one instead of
 * asking, and for a model to name one when the parts it was given do not answer.
 */
import type { HelpTopics } from "@m-ai-a/protocol";
import type { Guide, GuideLanguage, GuideSection } from "./guide.js";
import { mayRead, type Asker } from "./pages.js";
import { plain } from "./starters.js";
import { taskOf } from "./tasks.js";

/** The entries, in the guide's order. */
export const entriesOf = (guide: Guide, language: GuideLanguage): GuideSection[] => guide.sections[language].filter((s) => taskOf(s.id));

const nameOf = (s: GuideSection): string => s.path.at(-1)!;

/** What this person can do, under the guide's headings. */
export function topicsFor(guide: Guide, language: GuideLanguage, who: Asker): HelpTopics[] {
  const out: HelpTopics[] = [];
  for (const s of entriesOf(guide, language)) {
    if (!mayRead(language, s, who)) continue;
    const name = s.path[0]!;
    if (out.at(-1)?.name !== name) out.push({ name, topics: [] });
    out.at(-1)!.topics.push(nameOf(s));
  }
  return out;
}

/** The entry a question is the name of, chosen from the list. */
export const topicNamed = (guide: Guide, language: GuideLanguage, question: string): GuideSection | null => entriesOf(guide, language).find((s) => plain(nameOf(s)) === plain(question)) ?? null;
