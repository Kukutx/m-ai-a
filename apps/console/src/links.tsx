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

/** Inline link text to a page (in a sentence, a list, a card). */
export const PageLink = React.forwardRef<HTMLAnchorElement, PageRef & { className?: string; children: React.ReactNode }>(function PageLink(
  { pageId, open, query, className, children },
  ref,
) {
  const { t } = useI18n();
  if (movedPage(pageId)) {
    const days = Number(query?.days);
    return (
      <Link ref={ref} to="/$pageId" params={{ pageId }} search={PERIODS.includes(days as Period) ? { days: days as Period } : {}} className={className}>
        {children}
      </Link>
    );
  }
  return (
    <a ref={ref} href={classicHref({ pageId, open, query })} target="_blank" rel="noopener" className={className}>
      {children}
      <ExternalLink aria-hidden="true" className="ms-1 inline-block size-3.5 align-baseline" />
      <span className="sr-only"> {t("(classic console, new tab)")}</span>
    </a>
  );
});
