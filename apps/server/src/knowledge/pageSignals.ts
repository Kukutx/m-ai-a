/**
 * Why a page gave no text, told from its HTML, for the source to say so (SourceSyncError `needs_javascript`). Only
 * for a page the reader found no text in: a page with text is read as it is, whatever scripts it has. The reader's
 * worker asks (readText.ts); every scan here is linear in the page.
 */

/** A page with less text than this (in characters, white space at its ends aside) stores no document. */
export const MIN_PAGE_TEXT = 20;

/** How much of a page is looked at: the signs are near its start, and a large page is not scanned whole. */
const LOOK_AT = 256 * 1024;

/** A script the page loads or runs. */
const SCRIPT = /<script\b/i;
/** Where a `<noscript>` starts and ends. A tag is read up to the next `<` or `>`, so no character is read for two tags. */
const NOSCRIPT = /<(\/?)noscript\b[^<>]*>/gi;
/** A `<noscript>` longer than this holds the page itself for who has no scripts, not a notice. */
const NOTICE_MAX = 2000;
/** Words of a `<noscript>` that asks for JavaScript, in any language: the name itself. */
const ASKS_FOR_JAVASCRIPT = /java\s*script/i;
/** An element with nothing but white space inside, of those a script may fill: its name and its attributes. */
const EMPTY = /<(div|main|section|app-root)\b([^<>]*)>\s*<\/\1\s*>/gi;
/** The mount point of the common frameworks (React, Vue, Next.js, Nuxt, Gatsby, Svelte, Quasar); Angular's is `<app-root>`. */
const MOUNT_ID = /\sid\s*=\s*(["']?)(?:root|app|__next|__nuxt|___gatsby|svelte|q-app)\1(?:[\s/]|$)/i;

/**
 * Whether a page without text shows its content only with JavaScript: it loads a script and either a `<noscript>`
 * asks for JavaScript or the element a script fills is empty. Without such a sign it is a page without text, and
 * nothing is guessed.
 */
export function needsJavaScript(html: string): boolean {
  const head = html.length > LOOK_AT ? html.slice(0, LOOK_AT) : html;
  if (!SCRIPT.test(head)) return false;
  let from = -1;
  for (const m of head.matchAll(NOSCRIPT)) {
    if (!m[1]) {
      if (from < 0) from = m.index + m[0].length;
    } else if (from >= 0) {
      if (m.index - from <= NOTICE_MAX && ASKS_FOR_JAVASCRIPT.test(head.slice(from, m.index))) return true;
      from = -1;
    }
  }
  for (const m of head.matchAll(EMPTY)) if (m[1]!.toLowerCase() === "app-root" || MOUNT_ID.test(m[2]!)) return true;
  return false;
}
