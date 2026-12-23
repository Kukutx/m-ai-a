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
import { bridgeSignedIn } from "./session/api";
import { useSession } from "./session/session";
import { findPage, type Page } from "./shell/nav";

export interface PageRef {
  pageId: string;
  /** The item to open there, as the classic console takes it (`?open=` or, for a test, `#/evals/<id>`). */
  open?: string | null;
  /** Other parameters of the classic address (`readiness`, `tools`, `days`). */
  query?: Record<string, string | number>;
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
 * to open, a list to show). A moved page that cannot open the item sends it to the classic page that can.
 */
export const opensHere = ({ pageId, open, query }: PageRef): boolean => movedPage(pageId) && !open && Object.keys(query ?? {}).every((k) => k === "days");

type PageLinkProps = PageRef & Omit<React.ComponentPropsWithoutRef<"a">, "href" | "target"> & { children: React.ReactNode };

/** Inline link text to a page (in a sentence, a list, a card); a component's props (asChild) pass through. */
export const PageLink = React.forwardRef<HTMLAnchorElement, PageLinkProps>(function PageLink({ pageId, open, query, children, ...rest }, ref) {
  const { t } = useI18n();
  if (opensHere({ pageId, open, query })) {
    const days = Number(query?.days);
    return (
      <Link ref={ref} {...rest} to="/$pageId" params={{ pageId }} search={PERIODS.includes(days as Period) ? { days: days as Period } : {}}>
        {children}
      </Link>
    );
  }
  // Centred on the text's middle: on the baseline it stood higher than the words and, in a button, pushed them down.
  const icon = <ExternalLink aria-hidden="true" className="ms-1 inline-block size-3.5 align-middle" />;
  // The icon stays with the last word: a line never starts with it alone. One outer span, so a
  // flex parent (a button) sees one item and adds no gap inside the label.
  const words = typeof children === "string" ? /^([\s\S]*?)(\S+)\s*$/.exec(children) : null;
  return (
    <a ref={ref} {...rest} href={classicHref({ pageId, open, query })} target="_blank" rel="noopener">
      {words ? (
        <span>
          {words[1]}
          <span className="whitespace-nowrap">
            {words[2]}
            {icon}
          </span>
        </span>
      ) : (
        <>
          {children}
          {icon}
        </>
      )}
      <span className="sr-only"> {t("(classic console, new tab)")}</span>
    </a>
  );
});

/**
 * Whether the classic console opens signed in as this one: the session is in the browser's cookie. While it is kept in
 * this page alone (session/api.ts's bridge), a classic page opens in a new tab, or going there would sign the person out.
 */
const sharedSession = (): boolean => !bridgeSignedIn();

/** Whether an entry leaves for the classic console: a page not built here yet, but never inside a support session. */
export function useLeaves(): (page: Page) => boolean {
  const { state } = useSession();
  const support = state.status === "signed-in" && state.me.type === "support";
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
    <a {...rest} href={classicHref({ pageId: page.id })} {...(sharedSession() ? {} : { target: "_blank", rel: "noopener" })} title={folded ? undefined : t(LEAVES)}>
      {/* First in the text and last in the row: the entry's name stays the row's last word. */}
      {folded ? null : <ArrowUpRight data-slot="sidebar-menu-sign" className="order-last ms-auto size-3.5! opacity-(--menu-words,1)" aria-hidden="true" />}
      {children}
    </a>
  );
}
