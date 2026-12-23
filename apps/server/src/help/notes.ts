/** Which of a version's notes concern a person. */
import type { VersionNotes } from "./guide.js";
import { HELP_PAGES, namesOf, type Asker, type HelpPage } from "./pages.js";

/** The notes are in Italian, with the pages as the menu writes them. */
const titles = (): (readonly [HelpPage, RegExp])[] =>
  HELP_PAGES.map((p) => [p, new RegExp(`(?<![\\p{L}])(?:${namesOf(p, "it").map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})(?![\\p{L}])`, "u")] as const);
const PROVIDERS = /console del fornitore/iu;

/** The notes without the points about pages the person does not open or the provider's console; a version none is left of goes too. */
export function notesFor(notes: readonly VersionNotes[], who: Asker): VersionNotes[] {
  const pages = titles();
  const theirs = (item: string): boolean => {
    if (PROVIDERS.test(item)) return Boolean(who.provider);
    const named = pages.filter(([, name]) => name.test(item)).map(([p]) => p);
    return !named.length || named.some((p) => !p.open || who.can(p.open));
  };
  return notes
    .map((v) => ({ ...v, sections: v.sections.map((s) => ({ ...s, items: s.items.filter(theirs) })).filter((s) => s.items.length) }))
    .filter((v) => v.sections.length);
}
