/**
 * A link to another page of the console, wherever that page is now (design note §9.1, the strangler amendment): a
 * page that moved opens here, at its address in the new console; one that has not opens the classic page, with the
 * item it is about (`open`), as the classic console's own links do. One place decides it, so when pages move, or
 * the crossing between the consoles changes, nothing else does.
 */
import * as React from "react";
import { Link } from "@tanstack/react-router";
import { useI18n } from "@m-ai-a/ui/i18n";
import { ExternalLink } from "lucide-react";
import { PERIODS, type Period } from "./period";
import { findPage } from "./shell/nav";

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
