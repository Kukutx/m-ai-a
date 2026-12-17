/**
 * How the last sync of a knowledge source went, in words (as the classic console's views/knowledge.js): why it read a
 * source only in part and what to do (`partialRead`), and the words of a much shorter list waiting to be accepted
 * (`listWords`). Shared by the Overview's health alerts and the Knowledge page.
 */
import type { I18n } from "@m-ai-a/ui/i18n";
import { isOne } from "../words";

type Words = Pick<I18n, "t" | "lang">;
type P = Record<string, unknown>;

export interface PartialRead {
  said: string;
  todo?: string;
  url?: string;
  /** Before the address when the note covers several pages ("One of them:"). */
  urlLabel?: string | null;
}

/**
 * Why the last sync of a crawled source read it only in part, and what to do, for a code, the source's type and the
 * note's figures (`limit`, `count`, `url`, `linked`). `goneRemoved`: the read removed pages found gone, so the reasons
 * say that nothing else went. null for a code this console does not know.
 */
export function partialRead({ t, lang }: Words, code: string, type: string | null | undefined, params: P = {}, goneRemoved = false): PartialRead | null {
  const num = (v: unknown) => Number(v ?? 0).toLocaleString(lang);
  const n = num(params.limit);
  const count = Number(params.count ?? 0);
  const one = isOne(lang, count);
  const url = typeof params.url === "string" ? params.url : undefined;
  if (code === "gone_removed") {
    return {
      said: one
        ? t("1 page found gone was removed (it no longer exists, or now asks for a sign-in).")
        : t("{0} pages found gone were removed (they no longer exist, or now ask for a sign-in).", num(count)),
    };
  }
  if (code === "sitemap_unread") {
    return {
      said: goneRemoved ? t("A sitemap the site lists could not be read: nothing else was removed.") : t("A sitemap the site lists could not be read: nothing was removed."),
      todo: t("Sync again later; if it keeps failing, ask whoever runs the site to fix the sitemap."),
      url,
    };
  }
  if (code === "sitemap_files") {
    return {
      said: goneRemoved
        ? t("The sitemap index lists more sitemap files than one sync reads ({0}): nothing else was removed.", n)
        : t("The sitemap index lists more sitemap files than one sync reads ({0}): nothing was removed.", n),
      todo: t("Add the sitemap files you need as sources of their own."),
    };
  }
  if (code === "pages_unread") {
    return {
      said: goneRemoved
        ? one
          ? t("A page could not be read, so the pages linked only from it were not reached: nothing else was removed.")
          : t("{0} pages could not be read, so the pages linked only from them were not reached: nothing else was removed.", num(count))
        : one
          ? t("A page could not be read, so the pages linked only from it were not reached: nothing was removed.")
          : t("{0} pages could not be read, so the pages linked only from them were not reached: nothing was removed.", num(count)),
      todo: t("Sync again later; if it keeps happening, ask whoever runs the site why some pages do not open."),
    };
  }
  if (code === "start_unread") {
    return {
      said: goneRemoved ? t("The start page could not be read: nothing else was removed.") : t("The start page could not be read: nothing was removed."),
      todo: t("Check the start address (Edit); if the site moved the page, enter its new address."),
      url,
    };
  }
  if (code === "pages_cut") {
    // On a website whose links are followed, the pages linked only from the rest of the page were not reached, and stay.
    const urlLabel = count > 1 ? t("One of them:") : null;
    const todo = one ? t("If the rest is needed, ask whoever runs the site to split the page.") : t("If the rest is needed, ask whoever runs the site to split the pages.");
    if (!params.linked) {
      return {
        said: one
          ? t("A page is too large to read whole: only its beginning is in the knowledge.")
          : t("{0} pages are too large to read whole: only their beginning is in the knowledge.", num(count)),
        todo,
        url,
        urlLabel,
      };
    }
    return {
      said: goneRemoved
        ? one
          ? t("A page is too large to read whole: only its beginning is in the knowledge. The pages linked only from the rest of it were not reached, so nothing else was removed.")
          : t("{0} pages are too large to read whole: only their beginning is in the knowledge. The pages linked only from the rest of them were not reached, so nothing else was removed.", num(count))
        : one
          ? t("A page is too large to read whole: only its beginning is in the knowledge. The pages linked only from the rest of it were not reached, so nothing was removed.")
          : t("{0} pages are too large to read whole: only their beginning is in the knowledge. The pages linked only from the rest of them were not reached, so nothing was removed.", num(count)),
      todo,
      url,
      urlLabel,
    };
  }
  if (code === "robots_closed") {
    // A website whose robots.txt closes every page the start page links to: only the start page was read (no page
    // was found gone, so nothing went).
    return {
      said: one
        ? t("The site's robots.txt does not let this assistant read the page the start page links to: only the start page was read, and nothing was removed.")
        : t("The site's robots.txt does not let this assistant read the {0} pages the start page links to: only the start page was read, and nothing was removed.", num(count)),
      todo: t("Ask whoever runs the site to allow this assistant in its robots.txt."),
      url,
    };
  }
  if (code === "pages_moved_out") {
    // Website pages that now redirect where the crawl reads no link: skipped, as pages gone.
    return {
      said: one ? t("A page read before now leads outside what this source reads (another site, another folder or a page robots.txt excludes), so it was not read.") : t("{0} pages read before now lead outside what this source reads (another site, another folder or pages robots.txt excludes), so they were not read.", num(count)),
      todo: one ? t("If it is still needed, add the address it leads to as a source of its own.") : t("If they are still needed, add the addresses they lead to as sources of their own."),
      url,
      urlLabel: count > 1 ? t("One of them:") : null,
    };
  }
  if (code !== "page_limit") return null;
  if (type === "api") return { said: t("The last sync stopped at the item limit ({0}) with more items listed: nothing was removed.", n), todo: t("Raise Max items.") };
  if (type === "website") {
    return {
      said: goneRemoved
        ? t("The last sync stopped at the page limit ({0}) with more pages found: nothing else was removed.", n)
        : t("The last sync stopped at the page limit ({0}) with more pages found: nothing was removed.", n),
      todo: t("Raise Max pages or narrow the start address."),
    };
  }
  return {
    said: goneRemoved
      ? t("The last sync stopped at the page limit ({0}) with more pages listed: nothing else was removed.", n)
      : t("The last sync stopped at the page limit ({0}) with more pages listed: nothing was removed.", n),
    todo: t("Raise Max pages."),
  };
}

/** A much shorter list than before: what lists it (`listedBy`), how many it lists now, and what it is measured against. */
export interface ShorterList {
  listedBy?: string | null;
  items: number;
  lastComplete: number;
  /** Measured against the documents the source holds, not the pages of its last complete sync. */
  held?: boolean;
}

/**
 * What a refused list says now (`lists`, `none`: nothing was removed), by what lists it: llms.txt's pages, a sitemap's
 * pages or an API's items. The Knowledge page's acceptance dialog words (`now`, `nowNone`, `why`, `exactly`) too.
 */
export function listWords({ t, lang }: Words, l: ShorterList) {
  const n = (v: number) => Number(v ?? 0).toLocaleString(lang);
  const itemsOne = isOne(lang, l.items);
  const lastOne = isOne(lang, l.lastComplete);
  if (l.listedBy === "llms_txt") {
    return {
      lists: () =>
        l.held
          ? itemsOne
            ? t("llms.txt lists 1 page; the source holds {0} documents: nothing was removed.", n(l.lastComplete))
            : t("llms.txt lists {0} pages; the source holds {1} documents: nothing was removed.", n(l.items), n(l.lastComplete))
          : itemsOne
            ? t("llms.txt lists 1 of {0} pages: nothing was removed.", n(l.lastComplete))
            : t("llms.txt lists {0} of {1} pages: nothing was removed.", n(l.items), n(l.lastComplete)),
      none: () =>
        l.held
          ? lastOne
            ? t("llms.txt no longer lists any page; the source holds 1 document: nothing was removed.")
            : t("llms.txt no longer lists any page; the source holds {0} documents: nothing was removed.", n(l.lastComplete))
          : lastOne
            ? t("llms.txt no longer lists any page (there was 1): nothing was removed.")
            : t("llms.txt no longer lists any page (there were {0}): nothing was removed.", n(l.lastComplete)),
      now: () =>
        l.held
          ? itemsOne
            ? t("llms.txt now lists 1 page; the source holds {0} documents. The next sync removes the documents it no longer lists.", n(l.lastComplete))
            : t("llms.txt now lists {0} pages; the source holds {1} documents. The next sync removes the documents it no longer lists.", n(l.items), n(l.lastComplete))
          : itemsOne
            ? t("llms.txt now lists 1 page; its last complete sync listed {0}. The next sync removes the documents it no longer lists.", n(l.lastComplete))
            : t("llms.txt now lists {0} pages; its last complete sync listed {1}. The next sync removes the documents it no longer lists.", n(l.items), n(l.lastComplete)),
      nowNone: () =>
        l.held
          ? lastOne
            ? t("llms.txt now lists no pages; the source holds 1 document. The next sync removes every document of this source.")
            : t("llms.txt now lists no pages; the source holds {0} documents. The next sync removes every document of this source.", n(l.lastComplete))
          : t("llms.txt now lists no pages; its last complete sync listed {0}. The next sync removes every document of this source.", n(l.lastComplete)),
      why: () => t("Accept it only if the site really lists fewer pages now, for example after old pages were taken down on purpose."),
      exactly: () => t("Exactly these documents are removed, or none: none if by then the sync would remove different ones, or cannot read the whole list."),
    };
  }
  if (l.listedBy === "sitemap") {
    return {
      lists: () =>
        l.held
          ? itemsOne
            ? t("The sitemap lists 1 page; the source holds {0} documents: nothing was removed.", n(l.lastComplete))
            : t("The sitemap lists {0} pages; the source holds {1} documents: nothing was removed.", n(l.items), n(l.lastComplete))
          : itemsOne
            ? t("The sitemap lists 1 of {0} pages: nothing was removed.", n(l.lastComplete))
            : t("The sitemap lists {0} of {1} pages: nothing was removed.", n(l.items), n(l.lastComplete)),
      none: () =>
        l.held
          ? lastOne
            ? t("The sitemap no longer lists any page; the source holds 1 document: nothing was removed.")
            : t("The sitemap no longer lists any page; the source holds {0} documents: nothing was removed.", n(l.lastComplete))
          : lastOne
            ? t("The sitemap no longer lists any page (there was 1): nothing was removed.")
            : t("The sitemap no longer lists any page (there were {0}): nothing was removed.", n(l.lastComplete)),
      now: () =>
        l.held
          ? itemsOne
            ? t("The sitemap now lists 1 page; the source holds {0} documents. The next sync removes the documents it no longer lists.", n(l.lastComplete))
            : t("The sitemap now lists {0} pages; the source holds {1} documents. The next sync removes the documents it no longer lists.", n(l.items), n(l.lastComplete))
          : itemsOne
            ? t("The sitemap now lists 1 page; its last complete sync listed {0}. The next sync removes the documents it no longer lists.", n(l.lastComplete))
            : t("The sitemap now lists {0} pages; its last complete sync listed {1}. The next sync removes the documents it no longer lists.", n(l.items), n(l.lastComplete)),
      nowNone: () =>
        l.held
          ? lastOne
            ? t("The sitemap now lists no pages; the source holds 1 document. The next sync removes every document of this source.")
            : t("The sitemap now lists no pages; the source holds {0} documents. The next sync removes every document of this source.", n(l.lastComplete))
          : t("The sitemap now lists no pages; its last complete sync listed {0}. The next sync removes every document of this source.", n(l.lastComplete)),
      why: () => t("Accept it only if the site really lists fewer pages now, for example after old pages were taken down on purpose."),
      exactly: () => t("Exactly these documents are removed, or none: none if by then the sync would remove different ones, or cannot read the whole list."),
    };
  }
  return {
    lists: () =>
      l.held
        ? itemsOne
          ? t("The API lists 1 item; the source holds {0} documents: nothing was removed.", n(l.lastComplete))
          : t("The API lists {0} items; the source holds {1} documents: nothing was removed.", n(l.items), n(l.lastComplete))
        : itemsOne
          ? t("The API lists 1 of {0} items: nothing was removed.", n(l.lastComplete))
          : t("The API lists {0} of {1} items: nothing was removed.", n(l.items), n(l.lastComplete)),
    none: () =>
      l.held
        ? lastOne
          ? t("The API no longer lists any item; the source holds 1 document: nothing was removed.")
          : t("The API no longer lists any item; the source holds {0} documents: nothing was removed.", n(l.lastComplete))
        : lastOne
          ? t("The API no longer lists any item (there was 1): nothing was removed.")
          : t("The API no longer lists any item (there were {0}): nothing was removed.", n(l.lastComplete)),
    now: () =>
      l.held
        ? itemsOne
          ? t("The API now lists 1 item; the source holds {0} documents. The next sync removes the documents it no longer lists.", n(l.lastComplete))
          : t("The API now lists {0} items; the source holds {1} documents. The next sync removes the documents it no longer lists.", n(l.items), n(l.lastComplete))
        : itemsOne
          ? t("The API now lists 1 item; its last complete sync listed {0}. The next sync removes the documents it no longer lists.", n(l.lastComplete))
          : t("The API now lists {0} items; its last complete sync listed {1}. The next sync removes the documents it no longer lists.", n(l.items), n(l.lastComplete)),
    nowNone: () =>
      l.held
        ? lastOne
          ? t("The API now lists no items; the source holds 1 document. The next sync removes every document of this source.")
          : t("The API now lists no items; the source holds {0} documents. The next sync removes every document of this source.", n(l.lastComplete))
        : t("The API now lists no items; its last complete sync listed {0}. The next sync removes every document of this source.", n(l.lastComplete)),
    why: () =>
      t(
        "Accept it only if the API really lists fewer items now, for example when data must be removed by law: on office holders after their mandate ends, or transparency data after its publication period.",
      ),
    exactly: () => t("Exactly these documents are removed, or none: none if by then the sync would remove different ones, or cannot read the API in full."),
  };
}
