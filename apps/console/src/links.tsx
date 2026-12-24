/**
 * A link to another page of the console, wherever that page is now (design note §9.1, the strangler amendment): a
 * page that moved opens here, at its address in the new console; one that has not opens the classic page, with the
 * item it is about (`open`), as the classic console's own links do. One place decides it, so when pages move, or
 * the crossing between the consoles changes, nothing else does.
 */
import * as React from "react";
import { Link } from "@tanstack/react-router";
import { msg, useI18n } from "@m-ai-a/ui/i18n";
import { ArrowUpRight, ExternalLink } from "lucide-react";
import { PERIODS, type Period } from "./period";
import { useSession } from "./session/session";
import { LongText } from "./shell/LongText";
import { closedToSupport, findPage, type Page } from "./shell/nav";

export interface PageRef {
  pageId: string;
  /** The item to open there, as the classic console takes it (`?open=` or, for a test, `#/evals/<id>`). */
  open?: string | null;
  /** Other parameters of the classic address (`readiness`, `tools`, `days`). */
  query?: Record<string, string | number>;
  /** The classic page, also where the page has moved: what the link is about cannot be done here yet. */
  classic?: boolean;
}

/** The classic console's address of a page and its item. */
export function classicHref({ pageId, open, query }: PageRef): string {
  if (pageId === "evals" && open) return `/admin/#/evals/${encodeURIComponent(open)}`;
  const q = new URLSearchParams({ ...(open ? { open } : {}), ...Object.fromEntries(Object.entries(query ?? {}).map(([k, v]) => [k, String(v)])) });
  return `/admin/#/${pageId}${q.size ? `?${q}` : ""}`;
}

/** Whether a page has moved to the new console. */
export const movedPage = (pageId: string): boolean => Boolean(findPage(pageId)?.page.built);

/**
 * Whether the new console opens this link: the page moved, and the link asks for nothing it cannot do yet (an item
 * to open, a list to show, a change). A moved page that cannot open the item sends it to the classic page that can.
 */
export const opensHere = ({ pageId, open, query, classic }: PageRef): boolean => !classic && movedPage(pageId) && !open && Object.keys(query ?? {}).every((k) => k === "days");

/** The sign of a link that opens a new tab. Centred on the text's middle: on the baseline it stood higher than the words and,
 * in a button, pushed them down. */
const NEW_TAB = <ExternalLink aria-hidden="true" className="ms-1 inline-block size-3.5 align-middle" />;

/** A page of a customer's website, in a new tab, by its name: as text in a line, so it wraps beside a row's actions. */
export function SiteLink({ href, children }: { href: string; children: string }) {
  const { t } = useI18n();
  return (
    <a href={href} target="_blank" rel="noopener noreferrer" className="font-medium wrap-anywhere text-primary underline-offset-4 hover:underline" dir="auto">
      <LongText end={NEW_TAB}>{children}</LongText>
      <span className="sr-only"> {t("(opens in a new tab)")}</span>
    </a>
  );
}

type PageLinkProps = PageRef & Omit<React.ComponentPropsWithoutRef<"a">, "href" | "target"> & { children: React.ReactNode };

/** Inline link text to a page (in a sentence, a list, a card); a component's props (asChild) pass through. */
export const PageLink = React.forwardRef<HTMLAnchorElement, PageLinkProps>(function PageLink({ pageId, open, query, classic, children, ...rest }, ref) {
  const { t } = useI18n();
  const support = useSupport();
  const here = opensHere({ pageId, open, query, classic });
  // Support access opens this console alone, and not all of it: its page without the item where there is one, else the
  // words without a link; a button that would lead nowhere is not there.
  if (useClosedPage(pageId)) return "data-slot" in rest ? null : <span>{children}</span>;
  if (here || support) {
    const days = Number(query?.days);
    return (
      <Link ref={ref} {...rest} to="/$pageId" params={{ pageId }} search={PERIODS.includes(days as Period) ? { days: days as Period } : {}}>
        {typeof children === "string" ? <LongText>{children}</LongText> : children}
      </Link>
    );
  }
  // The icon stays with the last word: a line never starts with it alone. One outer span, so a flex parent (a button) sees
  // one item and adds no gap inside the label.
  return (
    <a ref={ref} {...rest} href={classicHref({ pageId, open, query })} target="_blank" rel="noopener">
      {typeof children === "string" ? (
        <span>
          <LongText end={NEW_TAB}>{children}</LongText>
        </span>
      ) : (
        <>
          {children}
          {NEW_TAB}
        </>
      )}
      <span className="sr-only"> {t("(classic console, new tab)")}</span>
    </a>
  );
});

/** Whether the console is open with the provider's support access (platform/SupportBanner.tsx). */
export function useSupport(): boolean {
  const { state } = useSession();
  return state.status === "signed-in" && state.me.type === "support";
}

/** Whether the console is open with support access and that access does not open the page: a sentence that sends there is left out. */
export function useClosedPage(pageId: string): boolean {
  const support = useSupport();
  const page = findPage(pageId)?.page;
  return support && (!page || closedToSupport(page));
}

/** Whether the person may open a page: their permissions, and, inside a customer's console, what support access reads. */
export function useOpens(): (page: Page) => boolean {
  const { can } = useSession();
  const support = useSupport();
  return (page) => can(page.perm) && !(support && closedToSupport(page));
}

/** Whether an entry leaves for the classic console: a page not built here yet, but never inside a support session. */
export function useLeaves(): (page: Page) => boolean {
  const support = useSupport();
  return (page) => !page.built && !support;
}
/** What an entry that leaves says of it. */
export const LEAVES = msg("Opens in the classic console");

/** `folded`: the menu shows only the icon, and beside it its own words, this one too (shell/menu.tsx). */
type EntryLinkProps = { page: Page; folded?: boolean } & Omit<React.ComponentProps<"a">, "href" | "target" | "rel" | "title">;

/**
 * An entry of the side menu or the account's menu: the page here once it is built (pages/registry.ts), until then the
 * classic console's page, in this tab, with a sign that it leaves (the way back is in the classic console's menu, and the
 * browser's Back). Inside a customer's console a support session is this console's alone: the page here says where it is.
 */
export function EntryLink({ page, folded = false, children, ...rest }: EntryLinkProps) {
  const { t } = useI18n();
  if (!useLeaves()(page)) {
    return (
      <Link {...rest} to="/$pageId" params={{ pageId: page.id }}>
        {children}
      </Link>
    );
  }
  return (
    <a {...rest} href={classicHref({ pageId: page.id })} title={folded ? undefined : t(LEAVES)}>
      {/* First in the text and last in the row: the entry's name stays the row's last word. */}
      {folded ? null : <ArrowUpRight data-slot="sidebar-menu-sign" className="order-last ms-auto size-3.5! opacity-(--menu-words,1)" aria-hidden="true" />}
      {children}
    </a>
  );
}
