/**
 * Why a page gave no text, told from its HTML, for the source to say so (SourceSyncError `needs_javascript`). Only
 * for a page the reader found no text in: a page with text is read as it is, whatever scripts it has.
 */

/** How much of a page is looked at: the signs are near its start, and a large page is not scanned whole. */
const LOOK_AT = 256 * 1024;

/** A `<noscript>` element's content, up to its end or 2,000 characters. */
const NOSCRIPT = /<noscript\b[^>]*>([\s\S]{0,2000}?)<\/noscript\s*>/gi;
/** Words of a `<noscript>` that asks for JavaScript, in any language: the name itself. */
const ASKS_FOR_JAVASCRIPT = /java\s*script/i;
/**
 * An empty element a script fills: the mount point of the common frameworks (React, Vue, Next.js, Nuxt, Gatsby,
 * Angular, Svelte, Quasar), with nothing but white space inside.
 */
const EMPTY_MOUNT = /<(div|main|section)\b[^>]*?\sid\s*=\s*(["']?)(?:root|app|__next|__nuxt|___gatsby|svelte|q-app)\2(?=[\s>/])[^>]*>\s*<\/\1\s*>|<app-root\b[^>]*>\s*<\/app-root\s*>/i;
/** A script the page loads or runs. */
const SCRIPT = /<script\b/i;

/**
 * Whether a page without text shows its content only with JavaScript: it loads a script and either a `<noscript>`
 * asks for JavaScript or the element a script fills is empty. Without such a sign it is a page without text, and
 * nothing is guessed.
 */
export function needsJavaScript(html: string): boolean {
  const head = html.length > LOOK_AT ? html.slice(0, LOOK_AT) : html;
  if (!SCRIPT.test(head)) return false;
  for (const m of head.matchAll(NOSCRIPT)) if (ASKS_FOR_JAVASCRIPT.test(m[1] ?? "")) return true;
  return EMPTY_MOUNT.test(head);
}

/** Whether a response is an HTML page (the reader's other kinds, PDF and Word, have no scripts). */
export const isHtml = (contentType: string): boolean => /^\s*(text\/html|application\/xhtml\+xml)\b/i.test(contentType);
