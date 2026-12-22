/**
 * The name and pictures the console shows for itself, as the classic console does (lib/brand.js): the organisation's
 * own (Settings, branding), else the installation's mark (its sign-in page's logo and name), else the product's.
 */
import * as React from "react";
import type { SignInPage } from "@m-ai-a/protocol";

/** The product's own name, as the product writes it (never the package's lowercase name). */
export const PRODUCT_NAME = "M-AI-A";

/** What the sign-in brand (GET /auth/brand) and the signed-in brand (Me.brand) both carry, as far as this file reads it. */
export interface BrandLike {
  name?: string | null;
  /** The organisation's logo: an image inline (Me.brand), or an address (GET /auth/brand `logoUrl`). */
  logo?: string | null;
  logoUrl?: string | null;
  page?: Partial<SignInPage> | null;
}

/** The organisation's name, else the installation's mark's, else the product's. */
export const brandName = (b: BrandLike | null | undefined): string => b?.name || b?.page?.logoName || PRODUCT_NAME;

/** The pictures to try, in order: the organisation's logo, then the installation's mark. */
export const brandLogos = (b: BrandLike | null | undefined): string[] =>
  [b?.logoUrl ?? b?.logo, b?.page?.logo].filter((s): s is string => typeof s === "string" && s !== "");

/** The console's own tab icon, as the page came (index.html). */
const BUILT_IN_ICON = typeof document === "undefined" ? null : (document.querySelector("link[rel=icon]")?.getAttribute("href") ?? null);

/** The product's own mark, shown beside the name where nobody set a logo and where none loads. */
export const PRODUCT_MARK = BUILT_IN_ICON ?? "/console/icon.svg";

/** The pictures of a name in the menu and over the sign-in form: its own, in order, then the product's mark. */
export const brandMarks = (b: BrandLike | null | undefined): string[] => [...brandLogos(b), PRODUCT_MARK];

/**
 * Who sets the tab's icon: the last one mounted (a sign-in drawn over the console), and the one before it again once
 * that one is gone. Each keeps its place when its pictures change.
 */
const owners: { sources: string[] }[] = [];
/** Raised by each drawing: a picture that loads after a newer drawing does not set the icon. */
let drawing = 0;

/** Draws the icon of the last owner: the first of its pictures that loads, else the console's own. */
function drawTabIcon() {
  const link = document.querySelector<HTMLLinkElement>("link[rel=icon]");
  if (!link || !BUILT_IN_ICON) return;
  const mine = ++drawing;
  const set = (href: string) => {
    if (mine !== drawing) return;
    link.href = href;
    // An address has no type in it: the browser reads it from the image.
    if (href === BUILT_IN_ICON) link.type = "image/svg+xml";
    else if (href.startsWith("data:")) link.type = href.slice(5, href.indexOf(";"));
    else link.removeAttribute("type");
  };
  const next = ([first, ...rest]: string[]) => {
    if (!first) return set(BUILT_IN_ICON!);
    const img = new Image();
    img.onload = () => set(first);
    img.onerror = () => mine === drawing && next(rest);
    img.src = first;
  };
  next(owners.at(-1)?.sources ?? []);
}

/**
 * Sets the browser tab's icon to the first of `sources` that loads, else the console's own, while this is the last one
 * mounted that does. Each is tried as an image first, so a picture that does not load never leaves the tab without an icon.
 */
export function useTabIcon(sources: readonly string[]): void {
  const key = sources.join("\n");
  const own = React.useRef<{ sources: string[] } | null>(null);
  React.useEffect(() => {
    const owner = { sources: [] as string[] };
    own.current = owner;
    owners.push(owner);
    return () => {
      owners.splice(owners.indexOf(owner), 1);
      own.current = null;
      drawTabIcon();
    };
  }, []);
  React.useEffect(() => {
    if (!own.current) return;
    own.current.sources = key ? key.split("\n") : [];
    drawTabIcon();
  }, [key]);
}
