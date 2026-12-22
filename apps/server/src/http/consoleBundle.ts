/**
 * The classic console as production loads it (1.0.56): the files scripts/bundleConsole.mjs writes in `dist/admin/` at
 * build time, one stylesheet and one script instead of about 80 files, so opening the console asks little of a server
 * or a shared host that takes few requests at once. Their names carry a hash of the content: browsers keep them for
 * good, and a new version has new names. The source files stay served as before (a tab open since before an upgrade
 * may still ask for one). Run from the sources, as in development, there is no bundle and the page loads the modules.
 */
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Context } from "hono";
import { serveDir } from "./static.js";

/** The bundle's files, by name; the page itself is served with the installation's theme (consolePage.ts). */
const FILE = /^[a-z]+\.[0-9a-f]{10}\.(?:js|css)$/;

/** dist/http -> dist/admin; null when the server runs from its sources or was built without the bundle. */
export function resolveConsoleBundle(): string | null {
  const dir = join(dirname(fileURLToPath(import.meta.url)), "..", "admin");
  return existsSync(join(dir, "index.html")) ? dir : null;
}

/** Answers a file of the bundle, or null when the name is not one of its files. */
export function serveConsoleBundle(dir: string, headers: Record<string, string>) {
  const serve = serveDir({ root: dir, cacheControl: () => "public, max-age=31536000, immutable", headers, compressed: true });
  return async (c: Context, rel: string): Promise<Response | null> => (FILE.test(rel) ? serve(c, rel) : null);
}
