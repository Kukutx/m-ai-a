/**
 * The menu each role sees: what the role works on, not every page it may read (an operator saw ten configuration
 * pages it could not change among thirteen). Rights do not change: a page left out of a role's menu still opens from
 * its address or a link, as the server allows it (nav.ts `perm`). The pages for technical set-up go in «Avanzate»,
 * closed until opened, so the everyday pages lead. One table, read here only: no page decides its own place.
 */
import type { Me } from "@m-ai-a/protocol";
import { msg } from "@m-ai-a/ui/i18n";
import { GROUPS, type Group, type Page } from "./nav";

type Role = Me["role"];

/** The pages each role works on, by id; "every" for the roles that set the console up. */
export const MENU_BY_ROLE: Readonly<Record<Role, "every" | readonly string[]>> = {
  owner: "every",
  admin: "every",
  // Writes the knowledge; reads the conversations and the figures that say what to write.
  editor: ["overview", "conversations", "insights", "knowledge"],
  // Reads and exports the conversations and the figures.
  analyst: ["overview", "conversations", "insights", "usage"],
  // Answers the requests for a person, in their hours, and reads the conversations.
  agent: ["inbox", "hours", "conversations"],
  // Reads the figures.
  viewer: ["overview", "insights", "usage"],
};

/** Technical set-up, under «Avanzate»: models, tools, procedures, tests and outgoing notifications. */
export const ADVANCED: readonly string[] = ["models", "actions", "playbooks", "mcp", "evals", "webhooks"];

export const ADVANCED_LABEL = msg("Advanced");

export interface MenuGroup {
  /** English label (translated where shown); null for the group without a heading. */
  label: string | null;
  pages: Page[];
  /** «Avanzate»: closed until opened. */
  advanced?: true;
}

/**
 * The groups of the menu for a role, in the page table's order (nav.ts), each with the pages the role works on and
 * may open; groups left empty are dropped. «Avanzate» comes last, with the technical pages of every group.
 */
export function menuFor(role: Role, can: (perm: string | null) => boolean, groups: readonly Group[] = GROUPS): MenuGroup[] {
  const work = MENU_BY_ROLE[role];
  const shown = (p: Page) => can(p.perm) && (work === "every" || work.includes(p.id));
  const out: MenuGroup[] = groups
    .map((g) => ({ label: g.label, pages: g.pages.filter((p) => shown(p) && !ADVANCED.includes(p.id)) }))
    .filter((g) => g.pages.length > 0);
  const advanced = groups.flatMap((g) => g.pages).filter((p) => shown(p) && ADVANCED.includes(p.id));
  if (advanced.length) out.push({ label: ADVANCED_LABEL, pages: advanced, advanced: true });
  return out;
}
