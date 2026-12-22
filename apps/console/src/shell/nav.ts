/**
 * The console's pages by category, with the permission each one needs (as the classic console, lib/pages.js).
 * The menu is drawn from the caller's permissions; the server refuses as today (design §6.2 point 6).
 * A page is built when its folder is in pages/ (pages/registry.ts); otherwise it is still in the classic console
 * (design §9.1).
 */
import {
  Activity,
  Bot,
  Book,
  Building,
  Building2,
  KeyRound,
  ChartNoAxesColumn,
  CircleCheck,
  Clock,
  Cpu,
  Gauge,
  Inbox,
  LayoutGrid,
  Link,
  ListChecks,
  MessageSquare,
  Plug,
  ScrollText,
  Settings,
  ShieldCheck,
  Smartphone,
  SquareCode,
  UserCog,
  Users,
  Zap,
  type LucideIcon,
} from "lucide-react";
import { PAGES } from "../pages/registry";
import { msg } from "@m-ai-a/ui/i18n";
import type { PlatformPermission } from "@m-ai-a/protocol";

export interface Page {
  id: string;
  /** English title, translated where shown. */
  title: string;
  icon: LucideIcon;
  perm: string | null;
  /** Its folder is in pages/: found, not written here. */
  built: boolean;
}

export interface Group {
  /** English label; null for the group without a heading. */
  label: string | null;
  pages: Page[];
}

/** The menu as written below, in its order, with the classic console's icons; each page marked built when its folder is in pages/. */
const withBuilt = (groups: { label: string | null; pages: Omit<Page, "built">[] }[]): readonly Group[] =>
  groups.map((g) => ({ ...g, pages: g.pages.map((p) => ({ ...p, built: PAGES.has(p.id) })) }));

export const GROUPS: readonly Group[] = withBuilt([
  { label: null, pages: [{ id: "overview", title: msg("Overview"), icon: LayoutGrid, perm: "analytics:read" }] },
  {
    label: msg("Activity"),
    pages: [
      { id: "inbox", title: msg("Inbox"), icon: Inbox, perm: "conversations:read" },
      { id: "hours", title: msg("Operator hours"), icon: Clock, perm: "config:read" },
      { id: "teams", title: msg("Groups"), icon: Building, perm: "config:read" },
      { id: "conversations", title: msg("Conversations"), icon: MessageSquare, perm: "conversations:read" },
      { id: "insights", title: msg("Insights"), icon: ChartNoAxesColumn, perm: "analytics:read" },
    ],
  },
  {
    label: msg("Build"),
    pages: [
      { id: "assistants", title: msg("Assistants"), icon: Bot, perm: "config:read" },
      { id: "models", title: msg("AI models"), icon: Cpu, perm: "config:read" },
      { id: "knowledge", title: msg("Knowledge"), icon: Book, perm: "config:read" },
      { id: "actions", title: msg("Actions"), icon: Zap, perm: "config:read" },
      { id: "playbooks", title: msg("Playbooks"), icon: ListChecks, perm: "config:read" },
      { id: "mcp", title: msg("MCP servers"), icon: Plug, perm: "config:read" },
      { id: "evals", title: msg("Quality tests"), icon: CircleCheck, perm: "config:read" },
    ],
  },
  {
    label: msg("Deploy"),
    pages: [
      { id: "widgets", title: msg("Widgets"), icon: SquareCode, perm: "config:read" },
      { id: "channels", title: msg("Channels"), icon: Smartphone, perm: "config:read" },
      { id: "webhooks", title: msg("Webhooks"), icon: Link, perm: "config:read" },
    ],
  },
  {
    label: msg("Administration"),
    pages: [
      { id: "team", title: msg("Team and sign-in"), icon: Users, perm: "security:manage" },
      { id: "audit", title: msg("Audit log"), icon: ScrollText, perm: "security:manage" },
      { id: "usage", title: msg("Usage"), icon: Gauge, perm: "analytics:read" },
      { id: "settings", title: msg("Settings"), icon: Settings, perm: "security:manage" },
    ],
  },
]);

export const ACCOUNT_PAGE: Page = { id: "account", title: msg("My account"), icon: Activity, perm: null, built: PAGES.has("account") };

/** The page id of an address inside the console ("/console/widgets" or the router's "/widgets"). */
export function currentPageId(pathname: string): string {
  return pathname.replace(/^\/(console(\/|$))?/, "").split("/")[0] ?? "";
}

export function findPage(id: string): { page: Page; group: Group | null } | null {
  for (const group of GROUPS) {
    const page = group.pages.find((p) => p.id === id);
    if (page) return { page, group };
  }
  if (id === ACCOUNT_PAGE.id) return { page: ACCOUNT_PAGE, group: null };
  // A built page that is not in the menu (pages/<id>/page.ts gives its title and permission).
  const outside = PAGES.get(id)?.outsideMenu;
  return outside ? { page: { id, ...outside, built: true }, group: null } : null;
}

/** The first page the caller may open, built pages first. */
export function homePage(can: (perm: string | null) => boolean): Page | null {
  const all = GROUPS.flatMap((g) => g.pages).filter((p) => can(p.perm));
  return all.find((p) => p.built) ?? all[0] ?? null;
}

/** A page of the platform area (the provider's console over every organisation, /console/platform/…). */
export interface PlatformPage {
  id: string;
  /** English title, translated where shown. */
  title: string;
  icon: LucideIcon;
  /** Its address under /console. */
  to: "/platform" | "/platform/access" | "/platform/operators" | "/platform/log" | "/platform/settings";
  /** The platform permission it needs (GET /v1/platform/me `permissions`); the server refuses as well. */
  perm: PlatformPermission;
}

export interface PlatformGroup {
  label: string | null;
  pages: PlatformPage[];
}

/** The platform area's menu (design: provider and customer consoles, §6), drawn from the operator's platform permissions. */
export const PLATFORM_GROUPS: readonly PlatformGroup[] = [
  { label: null, pages: [{ id: "customers", title: msg("Customers"), icon: Building2, to: "/platform", perm: "platform:tenants.read" }] },
  {
    label: msg("Access"),
    pages: [
      { id: "access", title: msg("Support access"), icon: ShieldCheck, to: "/platform/access", perm: "platform:support" },
      { id: "operators", title: msg("Operators"), icon: UserCog, to: "/platform/operators", perm: "platform:operators.read" },
    ],
  },
  {
    label: msg("Platform"),
    pages: [
      // Short in the menu, under its group's name; the page's own heading says it in full.
      { id: "log", title: msg("Log"), icon: ScrollText, to: "/platform/log", perm: "platform:log.read" },
      { id: "settings", title: msg("Settings"), icon: KeyRound, to: "/platform/settings", perm: "platform:vendor.read" },
    ],
  },
];

/** The platform page an address is on ("/console/platform/customers/…" is the customers' page). */
export function platformPageOf(pathname: string): { page: PlatformPage; group: PlatformGroup } | null {
  const id = pathname.replace(/^\/(console\/)?platform\/?/, "").split("/")[0] || "customers";
  for (const group of PLATFORM_GROUPS) {
    const page = group.pages.find((p) => p.id === id);
    if (page) return { page, group };
  }
  return null;
}
