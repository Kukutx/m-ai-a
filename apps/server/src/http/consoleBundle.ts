/**
 * The classic console as production loads it (1.0.56): the files scripts/bundleConsole.mjs writes in `dist/admin/` at
 * build time, one stylesheet, one script and the translation instead of about 80 files, so opening the console asks
 * little of a server or a shared host that takes few requests at once. Their names carry a hash of the content: browsers
 * keep them for good, and a new version has new names. The source files stay served as before (a tab open since before an
 * upgrade may still ask for one). Run from the sources, as in development, there is no bundle and the page loads the modules.
 */
import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { brotliDecompressSync, gunzipSync } from "node:zlib";
import type { Context } from "hono";
import { serveDir } from "./static.js";

/** dist/http -> dist/admin */
const BUILT = join(dirname(fileURLToPath(import.meta.url)), "..", "admin");

/** The forms the build writes of each file, and how each is read. */
const FORMS: [ending: string, unpack: (b: Buffer) => Buffer][] = [["", (b) => b], [".br", (b) => brotliDecompressSync(b)], [".gz", (b) => gunzipSync(b)]];
/** The names the build gives: `name.<first 10 digits of the content's SHA-256>.type`. */
const namesIn = (text: string) => [...text.matchAll(/[\w-]+\.[0-9a-f]{10}\.(?:js|css|json)\b/g)].map((m) => m[0]);

/**
 * The first file of the bundle that is missing or not whole, in any of its forms; null when all are there. The files are
 * those the page names and those its script does (the translations). A browser refuses a file other than the one the build
 * wrote (integrity), so one damaged or changed by hand would close the console to everyone, as a missing one does.
 */
function brokenFile(dir: string): string | null {
  const files = new Set(namesIn(readFileSync(join(dir, "index.html"), "utf8")));
  // The names a file adds are looked at in the same loop.
  for (const file of files) {
    for (const [ending, unpack] of FORMS) {
      try {
        const content = unpack(readFileSync(join(dir, file + ending)));
        if (!file.includes(`.${createHash("sha256").update(content).digest("hex").slice(0, 10)}.`)) return file + ending;
        if (file.endsWith(".js") && !ending) for (const name of namesIn(content.toString("utf8"))) files.add(name);
      } catch {
        return file + ending;
      }
    }
  }
  return null;
}

/**
 * The bundle's folder; null, for the source files, when CONSOLE_BUNDLE is off (`on`) or the bundle is not there whole. A
 * built server without it, or without one of its files (a build cut short, a copy that left something out), says so once
 * at start; one run from its sources (src/) has none to miss.
 */
export function resolveConsoleBundle(on: boolean, log: { warn(msg: string): void }, dir = BUILT): string | null {
  if (!on) return null;
  if (existsSync(join(dir, "index.html"))) {
    const broken = brokenFile(dir);
    if (broken) log.warn(`the console's bundle is not whole (dist/admin/${broken} is missing or damaged; the build makes it): /admin/ gives its source files, about 80 requests for a first visit`);
    return broken ? null : dir;
  }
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
