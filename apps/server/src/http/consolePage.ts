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
 * The page's rule `csp` with the hash of each script written in the page (`<script>` without attributes) as a source of
 * scripts, so these run and no other inline script does. Hashed as browsers do: the text as read, its line ends as \n.
 */
export function allowInlineScripts(csp: string, html: string): string {
  const scripts = html.replace(/\r\n?/g, "\n").split("<script>").slice(1).map((rest) => rest.slice(0, rest.indexOf("</script")));
  const hashes = scripts.map((code) => ` 'sha256-${createHash("sha256").update(code).digest("base64")}'`);
  return csp.replace(/script-src [^;]*/, (rule) => rule + hashes.join(""));
}

/**
 * Answers a console's page: the file (read once in production), with the theme `theme()` gives; its ETag covers both,
 * so a browser revalidates and gets the new theme after a change. `headers`: fixed, or made from the page as served.
 */
export function themedPage(file: string, theme: () => Promise<string>, headers: Record<string, string> | ((html: string) => Record<string, string>)) {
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
    const out = { "content-type": "text/html; charset=utf-8", "cache-control": "no-cache", etag, "x-content-type-options": "nosniff", ...(typeof headers === "function" ? headers(text) : headers) };
    if (c.req.header("if-none-match") === etag) return new Response(null, { status: 304, headers: out });
    return new Response(c.req.method === "HEAD" ? null : text, { status: 200, headers: out });
  };
}
