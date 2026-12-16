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

/**
 * Sets the browser tab's icon to the first of `sources` that loads, else the console's own. Each is tried as an image
 * first, so a picture that does not load never leaves the tab without an icon.
 */
export function useTabIcon(sources: readonly string[]): void {
  const key = sources.join("\n");
  React.useEffect(() => {
    const link = document.querySelector<HTMLLinkElement>("link[rel=icon]");
    if (!link || !BUILT_IN_ICON) return;
    let live = true;
    const set = (href: string) => {
      if (!live) return;
      link.href = href;
      // An address has no type in it: the browser reads it from the image.
      if (href === BUILT_IN_ICON) link.type = "image/svg+xml";
      else if (href.startsWith("data:")) link.type = href.slice(5, href.indexOf(";"));
      else link.removeAttribute("type");
    };
    const next = ([first, ...rest]: string[]) => {
      if (!first) return set(BUILT_IN_ICON);
      const img = new Image();
      img.onload = () => set(first);
      img.onerror = () => live && next(rest);
      img.src = first;
    };
    next(key ? key.split("\n") : []);
    return () => {
      live = false;
    };
  }, [key]);
}
