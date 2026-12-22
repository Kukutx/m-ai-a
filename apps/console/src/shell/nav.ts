/**
 * The console's pages by category, with the permission each one needs (as the classic console, lib/pages.js).
 * The menu is drawn from the caller's permissions; the server refuses as today (design §6.2 point 6).
 * `built: false`: the page is still in the classic console (design §9.1).
 */
import {
  Activity,
  Bot,
  BookOpen,
  Building,
  ChartLine,
  Clock,
  FlaskConical,
  Gauge,
  Inbox,
  LayoutDashboard,
  ListChecks,
  MessagesSquare,
  Plug,
  ScrollText,
  Server,
  Settings,
  Smartphone,
  SquareMousePointer,
  Users,
  Webhook,
  Zap,
  type LucideIcon,
} from "lucide-react";
import { msg } from "@m-ai-a/ui/i18n";

export interface Page {
  id: string;
  /** English title, translated where shown. */
  title: string;
  icon: LucideIcon;
  perm: string | null;
  built: boolean;
}

export interface Group {
  /** English label; null for the group without a heading. */
  label: string | null;
  pages: Page[];
}

export const GROUPS: readonly Group[] = [
  { label: null, pages: [{ id: "overview", title: msg("Overview"), icon: LayoutDashboard, perm: "analytics:read", built: true }] },
  {
    label: msg("Activity"),
    pages: [
      { id: "inbox", title: msg("Inbox"), icon: Inbox, perm: "conversations:read", built: false },
      { id: "hours", title: msg("Operator hours"), icon: Clock, perm: "config:read", built: false },
      { id: "teams", title: msg("Groups"), icon: Building, perm: "config:read", built: false },
      { id: "conversations", title: msg("Conversations"), icon: MessagesSquare, perm: "conversations:read", built: true },
      { id: "insights", title: msg("Insights"), icon: ChartLine, perm: "analytics:read", built: true },
    ],
  },
  {
    label: msg("Build"),
    pages: [
      { id: "assistants", title: msg("Assistants"), icon: Bot, perm: "config:read", built: false },
      { id: "models", title: msg("AI models"), icon: Server, perm: "config:read", built: false },
      { id: "knowledge", title: msg("Knowledge"), icon: BookOpen, perm: "config:read", built: true },
      { id: "actions", title: msg("Actions"), icon: Zap, perm: "config:read", built: false },
      { id: "playbooks", title: msg("Playbooks"), icon: ListChecks, perm: "config:read", built: false },
      { id: "mcp", title: msg("MCP servers"), icon: Plug, perm: "config:read", built: false },
      { id: "evals", title: msg("Quality tests"), icon: FlaskConical, perm: "config:read", built: false },
    ],
  },
  {
    label: msg("Deploy"),
    pages: [
      { id: "widgets", title: msg("Widgets"), icon: SquareMousePointer, perm: "config:read", built: true },
      { id: "channels", title: msg("Channels"), icon: Smartphone, perm: "config:read", built: false },
      { id: "webhooks", title: msg("Webhooks"), icon: Webhook, perm: "config:read", built: false },
    ],
  },
  {
    label: msg("Administration"),
    pages: [
      { id: "team", title: msg("Team and sign-in"), icon: Users, perm: "security:manage", built: false },
      { id: "audit", title: msg("Audit log"), icon: ScrollText, perm: "security:manage", built: false },
      { id: "usage", title: msg("Usage"), icon: Gauge, perm: "analytics:read", built: true },
      { id: "settings", title: msg("Settings"), icon: Settings, perm: "security:manage", built: true },
    ],
  },
];

export const ACCOUNT_PAGE: Page = { id: "account", title: msg("My account"), icon: Activity, perm: null, built: false };

/** The page id of an address inside the console ("/console/widgets" or the router's "/widgets"). */
export function currentPageId(pathname: string): string {
  return pathname.replace(/^\/(console(\/|$))?/, "").split("/")[0] ?? "";
}

export function findPage(id: string): { page: Page; group: Group | null } | null {
  for (const group of GROUPS) {
    const page = group.pages.find((p) => p.id === id);
    if (page) return { page, group };
  }
  return id === ACCOUNT_PAGE.id ? { page: ACCOUNT_PAGE, group: null } : null;
}

/** The first page the caller may open, built pages first. */
export function homePage(can: (perm: string | null) => boolean): Page | null {
  const all = GROUPS.flatMap((g) => g.pages).filter((p) => can(p.perm));
  return all.find((p) => p.built) ?? all[0] ?? null;
}
