/**
 * The page of each console (the classic /admin/ and the new /console/) with the installation's theme written into it:
 * `data-console-theme="<name>"` on <html>, nothing for the default theme. So the page paints in its theme at once, with
 * no extra request and no script; the stylesheets each console loads hold every theme's variables under that attribute.
 */
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import type { Context } from "hono";
import { DEFAULT_THEME } from "../lib/consoleTheme.js";

/** The page's HTML with the theme on its <html> element (the name is one of THEME_NAMES: letters, digits and dashes). */
export function withConsoleTheme(html: string, theme: string): string {
  if (theme === DEFAULT_THEME || !/^[a-z0-9-]+$/.test(theme)) return html;
  return html.replace(/<html\b([^>]*)>/i, (_, attrs: string) => `<html${attrs.replace(/\sdata-console-theme="[^"]*"/i, "")} data-console-theme="${theme}">`);
}

/**
 * Answers a console's page: the file (read once in production), with the theme `theme()` gives; its ETag covers both,
 * so a browser revalidates and gets the new theme after a change.
 */
export function themedPage(file: string, theme: () => Promise<string>, headers: Record<string, string>) {
  const production = process.env.NODE_ENV === "production";
  let html: Promise<string> | null = null;
  return async (c: Context): Promise<Response | null> => {
    const read = (production && html) || readFile(file, "utf8");
    if (production) html = read;
    let text: string;
    try {
      text = withConsoleTheme(await read, await theme());
    } catch {
      if (production) html = null;
      return null;
    }
    const etag = `W/"${createHash("sha256").update(text).digest("base64url").slice(0, 22)}"`;
    const out = { "content-type": "text/html; charset=utf-8", "cache-control": "no-cache", etag, "x-content-type-options": "nosniff", ...headers };
    if (c.req.header("if-none-match") === etag) return new Response(null, { status: 304, headers: out });
    return new Response(c.req.method === "HEAD" ? null : text, { status: 200, headers: out });
  };
}
