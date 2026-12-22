/**
 * The classic console as production loads it (1.0.56): the files scripts/bundleConsole.mjs writes in `dist/admin/` at
 * build time, one stylesheet, one script and the translation instead of about 80 files, so opening the console asks
 * little of a server or a shared host that takes few requests at once. Their names carry a hash of the content: browsers
 * keep them for good, and a new version has new names. The source files stay served as before (a tab open since before an
 * upgrade may still ask for one). Run from the sources, as in development, there is no bundle and the page loads the modules.
 */
import { existsSync, readdirSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Context } from "hono";
import { serveDir } from "./static.js";

/** dist/http -> dist/admin */
const BUILT = join(dirname(fileURLToPath(import.meta.url)), "..", "admin");

/**
 * The bundle's folder; null when CONSOLE_BUNDLE is off (`on`) or there is no bundle. A built server without it (its
 * build cut short, a folder left out of a copy) says so once at start; one run from its sources (src/) has none to miss.
 */
export function resolveConsoleBundle(on: boolean, log: { warn(msg: string): void }, dir = BUILT): string | null {
  if (!on) return null;
  if (existsSync(join(dir, "index.html"))) return dir;
  if (basename(dirname(dir)) !== "src") log.warn("the console's bundle was not found (dist/admin/, made by the build): /admin/ gives its source files, about 80 requests for a first visit");
  return null;
}

/**
 * Answers a file of the bundle, or null when the name is not one of its files: those the build wrote with a compressed
 * form beside them, whatever their names. The page is not one: it is served with the installation's theme (consolePage.ts).
 */
export function serveConsoleBundle(dir: string, headers: Record<string, string>) {
  const files = new Set(readdirSync(dir).filter((f) => f.endsWith(".br")).map((f) => f.slice(0, -".br".length)));
  const serve = serveDir({ root: dir, cacheControl: () => "public, max-age=31536000, immutable", headers, compressed: true });
  return async (c: Context, rel: string): Promise<Response | null> => (files.has(rel) ? serve(c, rel) : null);
}
