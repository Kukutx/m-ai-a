/**
 * The console's built pages, found by themselves: a page is a folder `pages/<id>/` with a `page.ts`, and `<id>` is
 * its address (/console/<id>) and its id in the menu (shell/nav.ts). The menu marks it built and the router opens
 * it, downloading its code the first time it is needed (PageLoader). Adding a page edits no shared file; the
 * contract is in apps/console/README.md, and test/registry.test.tsx checks every folder against the menu and the
 * router.
 */
import type { ComponentType } from "react";
import type { LucideIcon } from "lucide-react";
import { twice } from "../lazyFile";

/** What a page's `page.ts` exports as its default. */
export interface PageEntry {
  /** The page's component, downloaded when the page is first opened: `() => import("./XPage").then((m) => m.XPage)`. */
  load: () => Promise<ComponentType>;
  /**
   * Only for a page that is not in the menu (opened from another page, as the account page is from the account menu):
   * its title and icon, and the permission it needs. A page in the menu takes these from shell/nav.ts.
   */
  outsideMenu?: { title: string; icon: LucideIcon; perm: string | null };
}

export interface RegisteredPage extends PageEntry {
  id: string;
  /** Its file, for messages: "pages/inbox/page.ts". */
  file: string;
}

/** A page id: what its folder is called, and its address. */
const ID = /^[a-z][a-z0-9]*(-[a-z0-9]+)*$/;

/** The pages in what `import.meta.glob("./*\/page.ts", { eager: true })` gives, and what is wrong with any of them. */
export function collectPages(modules: Record<string, unknown>): { pages: Map<string, RegisteredPage>; problems: string[] } {
  const pages = new Map<string, RegisteredPage>();
  const problems: string[] = [];
  for (const [path, mod] of Object.entries(modules)) {
    const id = /^\.\/([^/]+)\/page\.ts$/.exec(path)?.[1];
    const file = `pages/${path.replace(/^\.\//, "")}`;
    const entry = (mod as { default?: unknown } | null)?.default as Partial<PageEntry> | undefined;
    if (!id || !ID.test(id)) problems.push(`${file}: a page's folder is its address, in lower case: letters, digits and single hyphens`);
    else if (typeof entry?.load !== "function") problems.push(`${file}: export default { load: () => import("./…") } is missing`);
    else pages.set(id, { ...(entry as PageEntry), id, file });
  }
  return { pages, problems };
}

/**
 * What would keep a page from opening: a folder the menu does not know (and that does not say it is outside the menu),
 * one outside the menu that the menu also has, and one whose address a fixed route of the router already takes.
 */
export function pageProblems(pages: ReadonlyMap<string, RegisteredPage>, menu: readonly string[], fixed: readonly string[]): string[] {
  const problems: string[] = [];
  for (const page of pages.values()) {
    if (fixed.includes(page.id)) problems.push(`${page.file}: /console/${page.id} is already a route of router.tsx; choose another folder name`);
    else if (page.outsideMenu && menu.includes(page.id)) problems.push(`${page.file}: "${page.id}" is in the menu (shell/nav.ts): drop outsideMenu`);
    else if (!page.outsideMenu && !menu.includes(page.id)) problems.push(`${page.file}: "${page.id}" is not in the menu (shell/nav.ts): use its id there, or give outsideMenu`);
  }
  return problems;
}

const found = collectPages(import.meta.glob("./*/page.ts", { eager: true }));
if (import.meta.env.DEV) for (const problem of found.problems) console.error(`console pages: ${problem}`);

/** Every built page by its id. */
export const PAGES: ReadonlyMap<string, RegisteredPage> = found.pages;

/**
 * Each page's download, once; one that fails is tried once more by itself (lazyFile.tsx). A failed one is kept, so the
 * page shows the failure instead of downloading again and again; reloading the console tries again. Only a download
 * nobody was waiting for (prefetchPage) is forgotten when it fails, so opening that page later tries once more.
 */
const loading = new Map<string, Promise<ComponentType>>();
const loaded = new Map<string, ComponentType>();

/** A page's code could not be downloaded (`cause`: the browser's error). */
export class PageLoadError extends Error {
  readonly pageId: string;
  constructor(pageId: string, cause: unknown) {
    super(`page ${pageId} could not be loaded`, { cause });
    this.pageId = pageId;
  }
}

/** The page's component once downloaded, else undefined. */
export const loadedPage = (id: string): ComponentType | undefined => loaded.get(id);

/** Downloads a page's component (once). Rejects with a PageLoadError. */
export function loadPage(id: string): Promise<ComponentType> {
  let p = loading.get(id);
  if (!p) {
    const page = PAGES.get(id);
    p = (page ? twice(page.load) : Promise.reject(new Error(`no page "${id}"`))).then(
      (component) => {
        loaded.set(id, component);
        return component;
      },
      (err: unknown) => {
        throw new PageLoadError(id, err);
      },
    );
    loading.set(id, p);
  }
  return p;
}

/** Downloads a page ahead of need; if that fails, it is forgotten, and opening the page downloads it again. */
export function prefetchPage(id: string): void {
  if (!PAGES.has(id)) return;
  const p = loadPage(id);
  p.catch(() => {
    if (loading.get(id) === p) loading.delete(id);
  });
}

/** Forgets every download (tests). */
export function forgetLoadedPages(): void {
  loading.clear();
  loaded.clear();
}
