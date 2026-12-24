/**
 * The topics of the console's help: the guide's «How to» entries by its headings, for whoever looks for one instead of
 * asking, and for a model to name one when the parts it was given do not answer.
 */
import type { HelpTopics } from "@m-ai-a/protocol";
import type { Guide, GuideLanguage, GuideSection } from "./guide.js";
import { mayRead, neededFor, type Asker } from "./pages.js";
import { plain } from "./starters.js";
import { taskOf } from "./tasks.js";

/** The entries, in the guide's order; for the provider's staff the chapters of their own guide too. */
export const entriesOf = (guide: Guide, language: GuideLanguage, who?: Asker): GuideSection[] =>
  guide.sections[language].filter((s) => taskOf(s.id) || (who?.provider && s.path.length === 1 && neededFor(language, s) === "provider"));

const nameOf = (s: GuideSection): string => s.path.at(-1)!;

/** What this person can do, under the guide's headings. */
export function topicsFor(guide: Guide, language: GuideLanguage, who: Asker): HelpTopics[] {
  const out: HelpTopics[] = [];
  for (const s of entriesOf(guide, language, who)) {
    if (!mayRead(language, s, who)) continue;
    const name = taskOf(s.id) ? s.path[0]! : s.guide;
    if (out.at(-1)?.name !== name) out.push({ name, topics: [] });
    out.at(-1)!.topics.push(nameOf(s));
  }
  return out;
}

/** The entry a question is the name of, chosen from the list. */
export const topicNamed = (guide: Guide, language: GuideLanguage, question: string, who?: Asker): GuideSection | null => entriesOf(guide, language, who).find((s) => plain(nameOf(s)) === plain(question)) ?? null;
