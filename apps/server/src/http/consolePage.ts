/**
 * The page of each console (the classic /admin/ and the new /console/) with two facts written on its <html>:
 * - `data-console-theme="<name>"`, the installation's theme, nothing for the default one. So the page paints in its theme
 *   at once, with no extra request and no script; the stylesheets each console loads hold every theme's variables under it.
 * - `data-console-version="<version>"`, the server's version. So the console knows which version it is itself, also in a
 *   tab the browser brought back from its cache after an upgrade, and offers a reload when the server's is another.
 * And one on the classic console's alone: `data-new-console`, when this server serves /console/. So its sign-in page can
 * name that page while the server is too busy to be asked.
 */
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import type { Context } from "hono";
import { DEFAULT_THEME } from "../lib/consoleTheme.js";

const onHtml = (html: string, name: string, value: string): string =>
  html.replace(/<html\b([^>]*)>/i, (_, attrs: string) => `<html${attrs.replace(new RegExp(`\\s${name}="[^"]*"`, "i"), "")} ${name}="${value}">`);

/** The page's HTML with the theme on its <html> element (the name is one of THEME_NAMES: letters, digits and dashes). */
export function withConsoleTheme(html: string, theme: string): string {
  if (theme === DEFAULT_THEME || !/^[a-z0-9-]+$/.test(theme)) return html;
  return onHtml(html, "data-console-theme", theme);
}

/** The page's HTML with the server's version on its <html> element. */
export function withConsoleVersion(html: string, version: string): string {
  return /^[\w.+-]+$/.test(version) ? onHtml(html, "data-console-version", version) : html;
}

/** The classic console's HTML, said to be beside the new one. */
export const withNewConsole = (html: string): string => onHtml(html, "data-new-console", "");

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
 * Answers a console's page: the file (read once in production), with the server's `version` and the theme `theme()`
 * gives; its ETag covers all of it, so a browser revalidates and gets the new page after an upgrade or a change of theme. `headers`: fixed, or made from the page as served.
 * `besideNew`: this server serves the new console too.
 */
export function themedPage(file: string, version: string, theme: () => Promise<string>, headers: Record<string, string> | ((html: string) => Record<string, string>), besideNew = false) {
  const production = process.env.NODE_ENV === "production";
  let html: Promise<string> | null = null;
  return async (c: Context): Promise<Response | null> => {
    const read = (production && html) || readFile(file, "utf8");
    if (production) html = read;
    let text: string;
    try {
      text = withConsoleTheme(withConsoleVersion(await read, version), await theme());
      if (besideNew) text = withNewConsole(text);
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
