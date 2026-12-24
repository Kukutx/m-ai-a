/**
 * The console's pages as the help knows them: a closed list, so a link under an answer can only lead to one of them.
 * Each has its English title (the key of the console's catalogs), the permission it opens with, the one its changes need,
 * and where the guide speaks of it, the part that says what the page is first.
 * `test/consoleHelpPages.test.ts` holds the list against the console's own (static/admin/lib/pages.js) and the guide.
 */
import { ROLE_PERMISSIONS, Role, type HelpPageLink, type Permission } from "@m-ai-a/protocol";
import { catalog } from "./dictionary.js";
import type { GuideLanguage, GuideSection } from "./guide.js";
import { FILES, refs } from "./refs.js";
import { taskOf } from "./tasks.js";
import { otherNames } from "./words.js";

export interface HelpPage {
  id: string;
  title: string;
  /** Needed to open it; null: everyone signed in. */
  open: Permission | null;
  /** Needed to change something on it; null: nothing there is kept to some roles. */
  change: Permission | null;
  /**
   * The parts of the guide about it, as `<file>` (the whole guide) or `<file>#<anchor>` (a part and the parts under it).
   * The first says what the page is for.
   */
  guide: Record<GuideLanguage, readonly string[]>;
}

type Row = [id: string, title: string, open: Permission | null, change: Permission | null, it: string, en: string];

const ROWS: readonly Row[] = [
  ["overview", "Overview", "analytics:read", null, "A#panoramica I#primi-passi-dopo-linstallazione", "a#overview i#first-steps-after-installation"],
  ["inbox", "Inbox", "conversations:read", "conversations:reply", "O#come-funziona-in-un-minuto O T#richieste-alloperatore A#richieste-alloperatore", "o#how-it-works-in-one-minute o t#inbox-and-operators a#inbox"],
  ["replies", "Quick replies", "conversations:read", "conversations:reply", "O#risposte-rapide", "o#quick-replies"],
  ["hours", "Operator hours", "config:read", "config:write", "A#orari-degli-operatori A#e-mail-allufficio", "a#operator-hours a#e-mail-to-the-office"],
  ["teams", "Groups", "config:read", "config:write", "A#uffici-e-gruppi O#uffici-a-chi-va-la-richiesta-e-come-passarla", "a#offices-and-groups o#groups-where-a-request-goes-and-how-to-pass-it-on"],
  ["conversations", "Conversations", "conversations:read", null, "A#conversazioni", "a#conversations"],
  ["insights", "Insights", "analytics:read", null, "A#analisi", "a#insights"],
  ["assistants", "Assistants", "config:read", "config:write", "A#assistenti T#risposte", "a#assistants t#answers"],
  ["models", "AI models", "config:read", "config:write", "A#modelli-di-ia T#modelli-e-costi", "a#ai-models t#models-and-costs"],
  ["knowledge", "Knowledge", "config:read", "knowledge:write", "A#base-di-conoscenza T#base-di-conoscenza", "a#knowledge t#knowledge"],
  ["actions", "Actions", "config:read", "config:write", "A#altre-pagine", "a#other-pages"],
  ["playbooks", "Playbooks", "config:read", "config:write", "A#altre-pagine", "a#other-pages"],
  ["mcp", "MCP servers", "config:read", "config:write", "A#altre-pagine", "a#other-pages"],
  ["evals", "Quality tests", "config:read", "config:write", "A#test-di-qualità T#test-di-qualità", "a#quality-tests t#quality-tests"],
  ["widgets", "Widgets", "config:read", "config:write", "A#widget T#la-chat-nel-sito S", "a#widgets t#the-chat-on-the-site s"],
  ["channels", "Messaging", "config:read", "config:write", "A#messaggistica", "a#messaging"],
  ["webhooks", "Webhooks", "config:read", "config:write", "A#altre-pagine", "a#other-pages"],
  ["team", "Team and sign-in", "security:manage", "security:manage", "A#utenti-e-accesso I#ruoli", "a#team-and-sign-in i#roles"],
  ["audit", "Audit log", "security:manage", null, "A#registro-delle-attività", "a#audit-log"],
  ["settings", "Settings", "security:manage", "security:manage", "A#impostazioni", "a#settings"],
  ["account", "My account", null, null, "A#il-mio-account A#password O#2-controlla-il-tuo-nome", "a#my-account a#passwords o#2-check-your-name"],
];

export const HELP_PAGES: readonly HelpPage[] = ROWS.map(([id, title, open, change, it, en]) => ({ id, title, open, change, guide: { it: refs(it), en: refs(en) } }));

export const helpPage = (id: string | null | undefined): HelpPage | null => HELP_PAGES.find((p) => p.id === id) ?? null;

/** Where a part is: what `HelpPage.guide` calls it, then the parts above it, the nearest first, then its guide. */
const placesOf = (s: Pick<GuideSection, "id" | "under">): string[] => {
  const own = s.id.slice(s.id.indexOf("/") + 1);
  return [own, ...[...s.under].reverse(), own.split("#")[0]!];
};

/** How a part belongs to a page: 2 it says what the page is for, 1 it is about the page, 0 it is not. */
export function partOfPage(page: HelpPage, language: GuideLanguage, s: Pick<GuideSection, "id" | "under">): 0 | 1 | 2 {
  const task = taskOf(s.id);
  if (task) return task.page === page.id ? 1 : 0;
  const [first, ...rest] = page.guide[language];
  const places = placesOf(s);
  if (places[0] === first) return 2;
  return places.includes(first!) || rest.some((ref) => places.includes(ref)) ? 1 : 0;
}

/** Guides kept from who has no use for them, by file: the permission they need, or "provider" for the provider's staff. */
const KEPT: Readonly<Record<string, Permission | "provider">> = {
  "console-del-fornitore": "provider", "provider-console": "provider", "modelli-notifica-incidenti": "security:manage",
};

/**
 * The page a part is about: the one that names it, or the part above it, most closely. Null when none does, when several
 * share the part («Other pages»), and for the first guide, which is for everyone.
 */
export function pageOfPart(language: GuideLanguage, s: Pick<GuideSection, "id" | "under">): HelpPage | null {
  const task = taskOf(s.id);
  if (task) return helpPage(task.page);
  for (const place of placesOf(s)) {
    if (place.startsWith(FILES[language === "it" ? "I" : "i"]!)) return null;
    const pages = HELP_PAGES.filter((p) => p.guide[language].includes(place));
    if (pages.length) return pages.length === 1 ? pages[0]! : null;
  }
  return null;
}

/** Who is asking, as far as the help needs it. */
export interface Asker {
  can: (perm: Permission) => boolean;
  /** One of the provider's staff in their own organisation: the provider's console, which has a guide of its own, and their account; no page of a customer's. */
  provider?: boolean;
}

/** What a person must be allowed to be given a part: to open the page it is about, or to do the task it explains. Null: nothing. */
export function neededFor(language: GuideLanguage, s: Pick<GuideSection, "id" | "under">): Permission | "provider" | null {
  const task = taskOf(s.id);
  // A task for everyone is, also about a page not everyone opens.
  return KEPT[placesOf(s).at(-1)!] ?? (task ? task.need : pageOfPart(language, s)?.open) ?? null;
}

/** Whether a person may be given a part: not one about a page they cannot open or a task they cannot do, nor a guide for others. */
export function mayRead(language: GuideLanguage, s: Pick<GuideSection, "id" | "under">, who: Asker): boolean {
  const need = neededFor(language, s);
  // A task for everyone is a customer's too, but those on one's own account.
  if (who.provider) return need === "provider" || (!need && (taskOf(s.id)?.page ?? "account") === "account");
  return !need || (need !== "provider" && who.can(need));
}

/** The roles that hold a permission, from the most to the least privileged. */
export const rolesWith = (perm: Permission): Role[] => Role.options.filter((r) => ROLE_PERMISSIONS[r].includes(perm));

/** The page as a link for this person: whether they may open it, and who does there what they cannot. */
export function linkTo(page: HelpPage, who: Asker): HelpPageLink {
  const open = !page.open || who.can(page.open);
  const need = !open ? page.open : page.change && !who.can(page.change) ? page.change : null;
  return { page: page.id, open, roles: need ? rolesWith(need) : [] };
}

/** Pages with another name on some installations. */
const ALSO: Readonly<Record<string, string>> = { Offices: "teams", "General hours": "hours" };

/** A page's names in a console language: the menu's, and the one it had before or has since. */
export function namesOf(page: HelpPage, lang: string): string[] {
  const names = [page.title, ...otherNames("en", page.title)];
  const own = names.flatMap((n) => catalog(lang)[n] ?? []);
  return [...new Set([...own, ...(lang === "it" ? own.flatMap((n) => otherNames("it", n)) : []), ...(lang === "it" ? [] : names)])];
}

/** The pages by their names in a console language, English ones too, in lower case. */
export function pageTitles(lang: string): ReadonlyMap<string, HelpPage> {
  const language = lang.toLowerCase().split(/[-_]/)[0]!;
  const own = catalog(language);
  const out = new Map<string, HelpPage>();
  for (const page of HELP_PAGES) for (const name of [...namesOf(page, "en"), ...namesOf(page, language)]) out.set(name.toLowerCase(), page);
  for (const [title, id] of Object.entries(ALSO)) for (const name of [title, own[title]]) if (name) out.set(name.toLowerCase(), helpPage(id)!);
  return out;
}

/**
 * The pages an answer names, as it writes them: a bold name, or the first page in a bold path («**Widget → Modifica**»),
 * by the pages' titles in the answer's language (lower case). In the order they come, each once.
 */
export function pagesNamed(answer: string, titles: ReadonlyMap<string, HelpPage>): HelpPage[] {
  const out: HelpPage[] = [];
  for (const m of answer.matchAll(/\*\*([^*\n]+)\*\*/g)) {
    for (const step of m[1]!.split(/\s*(?:→|>|›|,)\s*/)) {
      const page = titles.get(step.trim().toLowerCase().replace(/^[«"]|[»".:]+$/g, ""));
      if (!page) continue;
      if (!out.includes(page)) out.push(page);
      break;
    }
  }
  return out;
}
